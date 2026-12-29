/* 对话按消息 id 增量保存，桌面用 SQLite，网页用 IndexedDB。
   启动时会先导入旧库，再加载游戏，顶层只依赖持久化接口。 */
import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { openLegacyDb } from './saveDb';
import { previewStamp } from './streamPreview';
import { assertCompleteChat, markPartialChat, readMessageWindow, WINDOW_SIZE, type MessageWindow } from './messageWindow';
import type { ChatMessage } from './chatMessage';
import { editFloor } from './chatFloors';

import { ARCHIVE, DB_NAME, STORE, db, txDone } from './webChatStorage';
import { CHAT_IMAGES, IMAGE_DB_VERSION, hydrateWebMessages } from './webChatImages';
import { readWebSpan, webEditMessage, webPatchMessages, webReplaceMessages } from './webMessageWindow';

export interface StoredMsg { id: number; role: 'user' | 'assistant'; content: string; think?: string }
export interface ArchivedMsg { seq?: number; role: 'user' | 'assistant'; content: string; world?: string }

// 全量读取、导出和桌面旧库迁移都要把本楼图片还原成可独立使用的 URL。
async function readWebChat(database: IDBDatabase, includeArchive = false) {
  const tables = includeArchive ? [STORE, ARCHIVE] : [STORE];
  const hasImages = database.version >= IMAGE_DB_VERSION;
  if (hasImages) tables.push(CHAT_IMAGES);
  const tx = database.transaction(tables, 'readonly');
  const store = tx.objectStore(STORE);
  const messages: IDBRequest<StoredMsg[]> = store.getAll();
  const archive: IDBRequest<ArchivedMsg[]> | undefined = includeArchive ? tx.objectStore(ARCHIVE).getAll() : undefined;
  const done = txDone(tx);
  if (hasImages) {
    const hydrated = new Promise<StoredMsg[]>((resolve, reject) => {
      messages.onerror = () => reject(messages.error);
      messages.onsuccess = () => resolve(hydrateWebMessages(store, messages.result));
    });
    await Promise.all([done, hydrated]);
  } else await done;
  // getAll 按各自的主键 id 和 seq 升序读取。
  return { messages: messages.result, archive: archive?.result ?? [] };
}

async function write(name: string, change: (store: IDBObjectStore) => void) {
  const tx = (await db()).transaction(name, 'readwrite');
  try { change(tx.objectStore(name)); }
  catch (error) { tx.abort(); throw error; }
  await txDone(tx);
}

/** 迁移只读旧库，不触碰新库或当前消息缓存。v1 还没有正文归档。 */
export async function legacyChat(): Promise<{ messages: StoredMsg[]; archive: ArchivedMsg[] }> {
  const d = await openLegacyDb(DB_NAME);
  if (!d) return { messages: [], archive: [] };
  try {
    return await readWebChat(d, d.objectStoreNames.contains(ARCHIVE));
  } finally { d.close(); }
}

// diff 的计算、实际写入、更新缓存必须处于同一队列，避免并发流式写入用旧缓存误判。
// 下一个操作即便上一次失败也能继续，但本次调用方仍收到真实异常。
let tail = Promise.resolve();
let drained = tail;
export function hasPendingChatWrites() {
  return tail !== drained || !!retryMessages || !!verifyPreview;
}
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  // 读库、归档、换档和常规写入都是合并边界。此前排队的预览仍会按原顺序提交。
  queuedPreview = undefined;
  const result = tail.then(job);
  tail = result.then(() => {}, () => {});
  return result;
}

// 只记录已提交的内容。两端都复制 JSON 容器、复用不可变的正文和图片字符串，
// 避免每次更新都重新序列化所有楼层，并在缓存中再保留一整套 base64。
type Snapshots = Map<number, StoredMsg | string>;
let committed: Snapshots = new Map();
let committedVersion: object | undefined;
let retryMessages: StoredMsg[] | undefined;
let verifyPreview: StoredMsg[] | undefined;
let awaitingReload = false;
/** 跨库回滚本身失败时，不能让旧页面的增量消息盖掉等待重启恢复的对话。 */
export function suspendChatUntilReload() {
  awaitingReload = true;
}
let initialRead: 'pending' | 'ready' | 'failed' = 'pending';

function copyContainers<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyContainers) as T;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyContainers(v)])) as T;
}

function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameContent(a[i], b[i])) return false;
    return true;
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) =>
    Object.hasOwn(b, key) && sameContent((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

// IndexedDB 也可存入 Date 等带特殊序列化行为的对象。仅对普通消息使用容器比较，
// 旧存档中带扩展类型的楼层仍按原来的 JSON 字符串比较，以免把不同日期都视为空对象。
function plainData(value: unknown): boolean {
  if (value == null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.every(plainData);
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Object.values(value).every(plainData);
}

function snapshots(messages: StoredMsg[], previous?: Snapshots): Snapshots {
  const next: Snapshots = new Map();
  const desktop = isDesktop();
  for (const message of messages) {
    const old = previous?.get(message.id);
    if (!desktop && !plainData(message)) next.set(message.id, JSON.stringify(message));
    else if (old && sameContent(old, message)) next.set(message.id, old);
    else next.set(message.id, copyContainers(message));
  }
  return next;
}

export function loadAll(): Promise<StoredMsg[]> {
  return loadMessages(false);
}

// 聊天界面使用短引用。图库、导出等旁路调用 loadAll 仍取得可独立使用的图片。
export function loadForDisplay(): Promise<StoredMsg[]> {
  return loadMessages(isDesktop());
}

export async function currentChatRows(): Promise<ChatMessage[]> {
  await flushChatWrites();
  return live?.rows ?? loadForDisplay();
}

let displayBaseline = false;
let completeWebVersion: string | undefined;
/** 完整列表也要按本页最后读到或写入的版本核对，不能临时采用其他窗口刚提交的版本。 */
export function committedChatVersion(): string | undefined {
  return completeWebVersion;
}

let reading: MessageWindow | undefined;
// reading 是本轮不可变的起点，live 只跟随已经成功提交的末页。浏览窗口没有写权限。
let live: { rows: ChatMessage[]; version: string } | undefined;
let previouslyPaged = false;

interface CheckpointTicket { id: string; revision: number; floorId?: number; draftKey?: string }
let finishedDraft: Pick<CheckpointTicket, 'floorId' | 'draftKey'> | undefined;

/** 原生端可能在消费检查点的事务内删除草稿。下一次尾页提交必须使用该事务的版本。 */
export async function consumeCheckpoint(
  kind: 'finish' | 'discard', meta: CheckpointTicket,
) {
  const { id, revision, floorId, draftKey } = meta;
  await flushChatWrites();
  return enqueue(async () => {
    if (awaitingReload || retryMessages) throw new Error('进度尚未保存，请稍后重试。');
    if (verifyPreview) await patch(verifyPreview, undefined, undefined, reading);
    const action = { kind, id, revision };
    const result = await sqlite<{ version: string } | undefined>({
      op: 'narrative', action, ...(live && { expected: live.version }),
    });
    if (live) {
      if (!result?.version || typeof result.version !== 'string') throw new Error('没有收到检查点提交后的对话版本，请重新载入。');
      live.version = result.version;
    }
    // React 的最后一个预览可能在消费票据后才提交，不能重新写入这条已清除的草稿。
    if (draftKey && floorId != null) {
      finishedDraft = { floorId, draftKey };
      const saved = committed.get(floorId);
      if (saved && typeof saved !== 'string' && saved.role === 'assistant' &&
          (saved as ChatMessage).narrativeDraft === draftKey) committed.delete(floorId);
      committedVersion = undefined;
    }
  });
}

function setBaseline(rows: StoredMsg[]) {
  completeWebVersion = undefined;
  committed = snapshots(rows);
  committedVersion = previewStamp(rows).current;
  verifyPreview = undefined;
}

function startReading(page: MessageWindow) {
  setBaseline(page.rows as StoredMsg[]);
  reading = page;
  live = { rows: page.rows, version: page.version };
  previouslyPaged = true;
  displayBaseline = true;
}

/** 自动重算和重发需要完整历史。已有累计回合数的网页无需扫描旧楼统计玩家发言。 */
export async function openConversation(allowPaging: boolean, hasCount = false): Promise<{ messages: ChatMessage[]; page?: MessageWindow }> {
  if (!allowPaging) return { messages: await loadForDisplay() };
  return enqueue(async () => {
    if (retryMessages || awaitingReload) throw new Error('进度正在切换或有尚未提交的对话。');
    try {
      const page = await readMessageWindow(!isDesktop() && hasCount ? { countUsers: false } : {});
      if (page.start > 0) startReading(page);
      else {
        setBaseline(page.rows as StoredMsg[]);
        if (!isDesktop()) completeWebVersion = page.version;
        displayBaseline = true;
        reading = undefined;
        live = undefined;
      }
      initialRead = 'ready';
      return { messages: page.rows, page: reading };
    } catch (error) {
      initialRead = 'failed';
      throw error;
    }
  });
}

/** 保存只接受当前界面对应的已提交数组。即使旧回调在展开后才执行，也不能把末页存成整局。 */
export async function liveChatVersion(rows?: ChatMessage[]): Promise<string | undefined> {
  await flushChatWrites();
  if (awaitingReload) throw new Error('存档已切换，请等待重新载入。');
  if (!live) {
    if (rows) assertCompleteChat(rows);
    if (rows && rows.length >= 256 && completeWebVersion && previewStamp(rows).current === committedVersion) {
      return completeWebVersion;
    }
    return;
  }
  if (rows && live.rows !== rows) throw new Error('当前对话已变化，请重新保存。');
  return live.version;
}

/** 队列内编辑单楼。旧版界面到新页安装前仍然只读。 */
export function editMessage(page: MessageWindow, id: number, content: string) {
  return enqueue(async () => {
    if (reading !== page || live?.rows !== page.rows || live.version !== page.version || awaitingReload || retryMessages) {
      throw new Error('对话已变化，请重新定位要编辑的楼层。');
    }
    const result = isDesktop()
      ? await sqlite<{ version: string; isLastUser: boolean }>({ op: 'messageEdit', expected: page.version, id, content })
      : await webEditMessage(page.version, id, content);
    // 即使只改了窗口外的楼层，存档版本也已改变。旧回调持有的数组不能通过 liveChatVersion 校验。
    const updated = editFloor(page.rows, id, content);
    const rows = updated === page.rows ? page.rows.slice() : updated;
    markPartialChat(rows);
    const next = { ...page, rows, version: result.version, focusId: id };
    startReading(next);
    return { page: next, isLastUser: result.isLastUser };
  });
}

/** 重新取一页以恢复分页浏览，同时释放本回合多出的楼层。切换前再次确认没有新提交。 */
export async function settleTail(page: MessageWindow, rows: ChatMessage[], idle: () => boolean, apply: (next: MessageWindow) => void) {
  await flushChatWrites();
  return enqueue(async () => {
    if (!idle() || reading !== page || live?.rows !== rows || awaitingReload || retryMessages) return;
    const next = await readMessageWindow({ expected: live.version });
    if (!idle()) return;
    if (next.total !== page.start + rows.length || next.rows.at(-1)?.id !== rows.at(-1)?.id) {
      throw new Error('末页记录与当前进度不一致，请重新载入。');
    }
    startReading(next);
    apply(next);
  });
}

/** 需要整局的操作复用主键游标，切换前核对最新已提交的末页。 */
export function expandConversation(page: MessageWindow): Promise<ChatMessage[]> {
  return enqueue(async () => {
    if (reading !== page || !live || awaitingReload || retryMessages) throw new Error('对话已切换或写入未完成，请稍后再试。');
    const total = page.start + live.rows.length;
    const all = isDesktop() ? await sqlite<StoredMsg[]>({ op: 'messages', deferImages: true }) : (await readWebChat(await db())).messages;
    // 游标已验证全量读取内部的一致性，再确认它和界面最初看到的仍是同一份对话。
    const check = await readMessageWindow({ expected: live.version, limit: 1 });
    if (check.total !== total || all.length !== total ||
        all.some((m, i) => !Number.isSafeInteger(m?.id) || (i > 0 && m.id <= all[i - 1].id)) ||
        live.rows.some((m, i) => m.id !== all[page.start + i].id)) {
      throw new Error('本机对话未完整读取，已停止切换。');
    }
    setBaseline(all);
    if (!isDesktop()) completeWebVersion = live.version;
    reading = undefined;
    live = undefined;
    return all;
  });
}

/** 返回封面后释放全量基线。读盘期间出现新编辑或返回游戏时保留原数组。 */
export async function releaseConversation(rows: ChatMessage[], stillIdle: () => boolean, apply: (page: MessageWindow) => void): Promise<void> {
  if ((rows.length <= WINDOW_SIZE && !previouslyPaged) || !stillIdle()) return;
  await flushChatWrites();
  return enqueue(async () => {
    const eligible = () => stillIdle() && !reading && !retryMessages && !awaitingReload &&
      !verifyPreview && committedVersion === previewStamp(rows).current;
    if (!eligible()) return;
    const page = await readMessageWindow({ countUsers: false });
    if (!eligible() || !page.start || page.total !== rows.length ||
        page.rows.some((m, i) => m.id !== rows[page.start + i].id)) return;
    startReading(page);
    apply(page);
  });
}

// 读档事务已成功，仍阻止旧视图写入。网页与桌面均重新取出已还原附件的完整对话，
// 不能把旧分页、压缩图片占位或上一轮的流式增量缓存交给新一轮。
export async function resumeRestoredChat(install: (rows: ChatMessage[]) => void) {
  await enqueue(async () => {
    if (!awaitingReload) throw Error('没有待接管的回合。');
    const page = isDesktop() ? undefined : await readMessageWindow({ countUsers: false });
    const rows = page
      ? page.start ? await readWebSpan(page.version, 0, page.total) : page.rows
      : await sqlite<StoredMsg[]>({ op: 'messages', deferImages: true });
    setBaseline(rows as StoredMsg[]);
    completeWebVersion = page?.version;
    displayBaseline = true;
    finishedDraft = undefined;
    install(rows);
    awaitingReload = false;
  });
}

function loadMessages(deferImages: boolean): Promise<StoredMsg[]> {
  return enqueue(async () => {
    try {
      const all = isDesktop()
        ? await sqlite<StoredMsg[]>({ op: 'messages', ...(deferImages && { deferImages: true }) })
        : (await readWebChat(await db())).messages;
      // 旁路读取不能把整套图片塞回增量写入基线。首次界面载入始终使用与界面相同的表示。
      if (!reading && !displayBaseline) setBaseline(all);
      if (deferImages) displayBaseline = true;
      initialRead = 'ready';
      return all;
    } catch (error) {
      // 已有有效缓存时，图库等旁路读取失败不能阻断正在游戏的增量写入。
      if (initialRead !== 'ready') initialRead = 'failed';
      throw error;
    }
  });
}

type OnCompact = (replacements: ReadonlyMap<string, string>) => void;
type ImageMessage = StoredMsg & { images?: { url: string }[]; inputImages?: string[] };

function inlineImage(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('data:image/');
}

function hasInlineImage(msg: ImageMessage) {
  return (Array.isArray(msg.images) && msg.images.some(image => inlineImage(image?.url)))
    || (Array.isArray(msg.inputImages) && msg.inputImages.some(inlineImage));
}

// 回执只指向此次已写入的私有快照。等待 IPC 期间界面可能已改图，不能按下标改界面原对象。
function applyImageReceipts(put: ImageMessage[], receipts: unknown) {
  const replacements = new Map<string, string>();
  if (!Array.isArray(receipts)) return replacements;
  const rows = new Map(put.map(row => [row.id, row]));
  for (const receipt of receipts) {
    if (!Array.isArray(receipt) || receipt.length !== 4) continue;
    const [id, field, index, token] = receipt;
    const row = rows.get(id);
    if (!row || !Number.isSafeInteger(index) || index < 0 ||
      typeof token !== 'string' || !/^lunhui-img:v1:[A-Za-z0-9_-]{32}$/.test(token)) continue;
    if (field === 'images' && Array.isArray(row.images)) {
      const image = row.images[index];
      if (!inlineImage(image?.url)) continue;
      replacements.set(image.url, token);
      image.url = token;
    } else if (field === 'inputImages' && Array.isArray(row.inputImages)) {
      const url = row.inputImages[index];
      if (!inlineImage(url)) continue;
      replacements.set(url, token);
      row.inputImages[index] = token;
    }
  }
  return replacements;
}

async function patch(messages: StoredMsg[], onCompact?: OnCompact, previous?: object, page?: MessageWindow) {
  if (awaitingReload) return;
  if (page) {
    if (page !== reading || !live || messages[0]?.id !== page.rows[0].id ||
        messages.some((m, i) => !Number.isSafeInteger(m.id) || (i && messages[i - 1].id >= m.id))) {
      throw new Error('当前末页已切换或楼层顺序异常，已停止写入。');
    }
  } else {
    assertCompleteChat(messages);
    if (reading) throw new Error('尚在分页阅读，已阻止不完整的对话写入。');
  }
  if (initialRead === 'failed') throw new Error('对话尚未成功读取，已暂停增量保存。');
  const last = messages.at(-1);
  // 只有上一个精确版本已写入，才允许跳过前缀。失败、切换基线、夹入编辑后退回逐楼校对。
  const incremental = previous && previous === committedVersion && !retryMessages &&
    messages.length === committed.size && last && committed.has(last.id);
  retryMessages = messages;
  verifyPreview = undefined;
  const source = incremental ? [last] : messages;
  const next = snapshots(source, committed);
  const put = source.filter(m => {
    if (finishedDraft && m.id === finishedDraft.floorId && m.role === 'assistant' &&
        (m as ChatMessage).narrativeDraft === finishedDraft.draftKey) {
      const old = committed.get(m.id);
      if (old) next.set(m.id, old);
      else next.delete(m.id);
      return false;
    }
    return next.get(m.id) !== committed.get(m.id);
  });
  const remove: number[] = [];
  if (!incremental) {
    for (const id of committed.keys()) if (!next.has(id)) remove.push(id);
  }
  let replacements: ReadonlyMap<string, string> | undefined;
  if (put.length || remove.length) {
    if (isDesktop()) {
      const rows = put.map(m => next.get(m.id) as ImageMessage);
      const compact = onCompact && rows.some(hasInlineImage);
      const fields = { put: rows, remove, ...(compact && { compactImages: true }) };
      let receipts: unknown;
      if (page && live) {
        const result = await sqlite<{ version: string; receipts?: unknown }>({
          op: 'messagesPatchTail', expected: live.version, firstId: page.rows[0].id, ...fields,
        });
        live.version = result.version;
        receipts = result.receipts;
      } else receipts = await sqlite<unknown>({ op: 'messagesPatch', ...fields });
      if (compact) replacements = applyImageReceipts(rows, receipts);
    } else {
      const saved = put.map(row => {
        const copy = next.get(row.id);
        return copy && typeof copy !== 'string' ? copy : row;
      });
      const version = await webPatchMessages(saved, remove, live?.version ?? completeWebVersion, page?.rows[0].id);
      if (live) live.version = version;
      else completeWebVersion = version;
    }
  }
  if (incremental) committed.set(last.id, next.get(last.id)!);
  else committed = next;
  committedVersion = previewStamp(messages).current;
  if (page && live) live.rows = messages;
  retryMessages = undefined;
  // 流式期间只留最近一次列表。关闭或结算前补做完整校对，兼容其他模块原地修改嵌套字段。
  if (incremental) verifyPreview = messages;
  if (replacements?.size) onCompact?.(replacements);
}

interface PreviewWrite {
  page?: MessageWindow;
  messages: StoredMsg[];
  onCompact?: OnCompact;
  previous: object;
  current: object;
}
let queuedPreview: { write: PreviewWrite; task: Promise<void> } | undefined;

function enqueuePreview(write: PreviewWrite): Promise<void> {
  const task = enqueue(() => {
    // 一旦开始写，后续预览必须用新的队列位置，不能修改在途请求或它的图片回执。
    if (queuedPreview?.write === write) queuedPreview = undefined;
    return patch(write.messages, write.onCompact, write.previous, write.page);
  });
  queuedPreview = { write, task };
  return task;
}

/** 写失败时不推进 diff 缓存；后续消息更新或关闭前可用最新完整快照重试。 */
export function putChanged(messages: StoredMsg[], onCompact?: OnCompact): Promise<void> {
  return queueChanged(messages, onCompact);
}

export function putTailChanged(page: MessageWindow, rows: ChatMessage[], onCompact?: OnCompact) {
  markPartialChat(rows);
  return queueChanged(rows as StoredMsg[], onCompact, page);
}

function queueChanged(messages: StoredMsg[], onCompact?: OnCompact, page?: MessageWindow): Promise<void> {
  const { previous, current } = previewStamp(messages);
  const last = messages.at(-1);
  if (!previous || !last || hasInlineImage(last)) return enqueue(() => patch(messages, onCompact, undefined, page));
  // 仅合并连续、尚未开始写入的同一末楼预览。所有等待者都观察最后一帧的提交结果。
  if (queuedPreview && queuedPreview.write.page === page && queuedPreview.write.current === previous) {
    queuedPreview.write.messages = messages;
    queuedPreview.write.onCompact = onCompact;
    queuedPreview.write.current = current;
    return queuedPreview.task;
  }
  return enqueuePreview({ messages, onCompact, previous, current, page });
}

/** 关闭前等待先前写入，若最后一批增量失败则再试一次，仍失败交由调用方处置。 */
export async function flushChatWrites(): Promise<void> {
  queuedPreview = undefined;
  // 关闭请求到达时流式输出可能刚好还有最后一笔写入，等待期间新增的任务也要纳入。
  for (;;) {
    const pending = tail;
    await pending;
    if (pending !== tail) continue;
    if (!retryMessages && !verifyPreview) {
      drained = pending;
      return;
    }
    await enqueue(async () => {
      const latest = retryMessages ?? verifyPreview;
      if (latest) await patch(latest, undefined, undefined, reading);
    });
  }
}

/** 读档的跨表原子事务也进同一队列。commit 直接写库，不可在内部等待 chatDb 操作。
 *  成功后直到刷新前可阻止旧界面的延迟消息再次覆盖已切换的存档。 */
export function commitChatRestore(messages: StoredMsg[], commit: () => Promise<void>, untilReload = false): Promise<void> {
  return enqueue(async () => {
    assertCompleteChat(messages);
    if (awaitingReload) throw new Error('存档已切换，请等待重新载入。');
    const next = snapshots(messages);
    await commit();
    completeWebVersion = undefined;
    reading = undefined;
    live = undefined;
    previouslyPaged = false;
    committed = next;
    committedVersion = previewStamp(messages).current;
    retryMessages = undefined;
    verifyPreview = undefined;
    initialRead = 'ready';
    awaitingReload = untilReload;
  });
}

// 原生事务已写入全部消息。旧界面在 reload 前不再建立或修改聊天基线。
export function commitNativeRestore(write: () => Promise<void>) {
  return commitChatRestore([], write, true);
}

export function replaceAll(messages: StoredMsg[]): Promise<void> {
  return commitChatRestore(messages, async () => {
    if (isDesktop()) return sqlite({ op: 'messagesReplace', messages });
    await webReplaceMessages(messages);
  });
}

export function clearAll(): Promise<void> {
  return replaceAll([]);
}

/** 正文归档按 seq 升序读取。读失败必须上报，防止备份把读取异常当作空归档。 */
export function loadArchive(): Promise<ArchivedMsg[]> {
  return enqueue(async () => {
    if (isDesktop()) return sqlite<ArchivedMsg[]>({ op: 'archive' });
    const tx = (await db()).transaction(ARCHIVE, 'readonly');
    const req = tx.objectStore(ARCHIVE).getAll();
    await txDone(tx);
    return req.result;
  });
}

type ArchiveEntry = { role: string; content: string; world?: string };

function writeArchive(entries: ArchiveEntry[], replace: boolean): Promise<void> {
  return enqueue(async () => {
    if (awaitingReload) return;
    // 剥去旧 seq，让存储层按传入顺序分配新序号。
    const clean = entries.map((m) => ({ role: m.role, content: m.content, world: m.world || '' }));
    if (isDesktop()) return sqlite({ op: replace ? 'archiveReplace' : 'archiveAppend', entries: clean });
    await write(ARCHIVE, (store) => {
      if (replace) store.clear();
      for (const m of clean) store.put(m);
    });
  });
}

export function appendArchive(entries: ArchiveEntry[]): Promise<void> {
  const clean = entries.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content?.trim());
  return clean.length ? writeArchive(clean, false) : Promise.resolve();
}

export function replaceArchive(entries: ArchivedMsg[]): Promise<void> {
  return writeArchive(entries, true);
}

export function clearArchive(): Promise<void> {
  return replaceArchive([]);
}
