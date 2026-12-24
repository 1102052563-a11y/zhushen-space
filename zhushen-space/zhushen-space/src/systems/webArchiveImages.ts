import type { ChatMessage } from './chatMessage';

export const ARCHIVE_IMAGES = 'archiveImages';
const HANDLE = 'lunhui-archive-image:v1:';
const handle = (url: unknown): url is string => typeof url === 'string' && url.startsWith(HANDLE);
const inline = (url: unknown): url is string => typeof url === 'string' && /^data:image\//i.test(url);

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

type Rows = ChatMessage[] | undefined;

function visit(rows: Rows, see: (url: string) => void) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (Array.isArray(row?.images)) for (const image of row.images) see(image?.url);
    if (Array.isArray(row?.inputImages)) for (const url of row.inputImages) see(url);
  }
}

export function rejectArchiveHandles(rows: Rows) {
  visit(rows, url => {
    if (handle(url)) throw Error('存档含本机配图引用，请从游戏中导出完整存档后再导入。');
  });
}

// 图片只随正文迁移。角色立绘等独立图库继续沿用原存档结构。
function replace(rows: ChatMessage[], resolve: (url: string) => string) {
  let next: ChatMessage[] | undefined;
  rows.forEach((row, i) => {
    if (!row || (!Array.isArray(row.images) && !Array.isArray(row.inputImages))) return;
    const copy = { ...row };
    if (Array.isArray(row.images)) copy.images = row.images.map(im => im?.url ? { ...im, url: resolve(im.url) } : im);
    if (Array.isArray(row.inputImages)) copy.inputImages = row.inputImages.map(resolve);
    (next ??= rows.slice())[i] = copy;
  });
  return next ?? rows;
}

interface ImageKeys {
  inline: Map<string, string>;
  inherited: Set<string>;
}

// 只对本次出现的不同 data URL 计算一次内容键。摘要必须在存档事务开始之前完成。
export async function prepareArchiveImages(groups: Rows[], savedUndo?: Rows): Promise<ImageKeys | undefined> {
  const urls = new Map<string, string>(), inherited = new Set<string>();
  for (const rows of [...groups, savedUndo]) visit(rows, url => {
    if (inline(url)) urls.set(url, '');
    else if (handle(url)) {
      if (rows !== savedUndo) throw Error('对话中含有未还原的本机配图引用，已停止存档。');
      inherited.add(url);
    }
  });
  if (!urls.size && !inherited.size) return;
  for (const url of urls.keys()) {
    if (crypto.subtle) {
      const data = new TextEncoder().encode(url);
      const digest = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
      urls.set(url, HANDLE + hex);
    } else {
      // 局域网 HTTP 可能没有 Web Crypto 摘要。采样只用于选桶，写入时仍逐字核对完整 URL。
      const mid = Math.floor(url.length / 2);
      urls.set(url, HANDLE + 'local-' + url.length + '-' + url.slice(mid, mid + 16));
    }
  }
  return { inline: urls, inherited };
}

// 图片与槽、分块、引用在同一事务中生效。只查看已有摘要键，不把大图读回内存。
export async function writeArchiveImages(tx: IDBTransaction, keys: ImageKeys): Promise<Map<string, string>> {
  const store = tx.objectStore(ARCHIVE_IMAGES);
  const resolved = new Map<string, string>();
  await Promise.all(Array.from(keys.inherited, async key => {
    if (await read(store.getKey(key)) === undefined) throw Error('回退点的存档配图缺失，已取消写入。');
  }));
  for (const [url, candidate] of keys.inline) {
    let key = candidate;
    if (candidate.startsWith(HANDLE + 'local-')) {
      for (let i = 1; ; i++) {
        const existing = await read(store.get(key));
        if (existing === undefined) { store.add(url, key); break; }
        if (existing === url) break;
        key = candidate + '-' + i;
      }
    } else if (await read(store.getKey(key)) === undefined) store.add(url, key);
    resolved.set(url, key);
  }
  return resolved;
}

export function compactArchiveRows(rows: ChatMessage[], keys: Map<string, string>, refs: Set<string>) {
  return replace(rows, url => {
    const key = keys.get(url) ?? url;
    if (handle(key)) refs.add(key);
    return key;
  });
}

// IDB 返回的是当前读取的独立副本。正文、内嵌回退点和批量导出共用一次图片读取。
export async function expandArchiveImages(tx: IDBTransaction, groups: Rows[]) {
  const targets = new Map<string, ((url: string) => void)[]>();
  function add(key: string, set: (url: string) => void) {
    const list = targets.get(key);
    if (list) list.push(set);
    else targets.set(key, [set]);
  }
  // 仅记录需要回填的字段。纯文本楼层不再参与第二次遍历，也不为每个含图存档复制整段数组。
  for (const rows of groups) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (Array.isArray(row?.images)) for (const image of row.images) {
        if (handle(image?.url)) add(image.url, url => { image.url = url; });
      }
      const inputs = row?.inputImages;
      if (Array.isArray(inputs)) inputs.forEach((key, i) => {
        if (handle(key)) add(key, url => { inputs[i] = url; });
      });
    }
  }
  if (!targets.size) return;
  const store = tx.objectStore(ARCHIVE_IMAGES);
  const resolved = await Promise.all(Array.from(targets, async ([key, setters]) => {
    const url = await read(store.get(key));
    if (!inline(url)) throw Error('存档配图缺失，无法还原完整对话。');
    return { url, setters };
  }));
  for (const { url, setters } of resolved) for (const set of setters) set(url);
}
