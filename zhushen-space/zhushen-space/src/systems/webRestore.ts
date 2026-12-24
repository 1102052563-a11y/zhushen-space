import { webStoryChanges } from './oldStory';
import type { Changes } from '../platform/sqlite';
import type { SaveSlot, SlotMeta } from './saveManager';
import { beginRestore, cancelRestore, finishRestore, pendingRestore, type ChatVersion } from './webChatStorage';
import { captureWebUndo, finishWebUndoCleanup, saveDb, type UndoCleanup } from './saveDb';
import { planRestoredUndo, type RestoredHistory, type WebArchivePlan } from './webHistoryParts';
import { prepareArchiveImages } from './webArchiveImages';
import { resetHistoryIndex } from './webHistoryIndex';
import { applyWebImages, planWebImages } from './imageDb';

interface UndoChange { id: string; value: SaveSlot | null }
type PackedSlot = SlotMeta & { data: WebArchivePlan['body'] & Pick<SaveSlot['data'], 'stores'> };
interface ClearRecovery { backup: string; updatedAt: number; head: SlotMeta }
export interface RestoreJournal {
  states: Changes;
  undo?: UndoChange;
  images?: Changes;
  /** 兼容早期先删回退点、再提交清空的未完成记录。 */
  clearUndo?: ClearRecovery;
  /** 空对话与此凭据已一起落盘，剩余工作只有清理原回退点。 */
  cleanupUndo?: UndoCleanup;
}

// 保留日志后只能先恢复，不能在混合进度上继续存档。
export class WebRestoreIncomplete extends Error {
  constructor(error: unknown, cleared = false) {
    const status = cleared ? '对话已清空，原回退点尚未清理。' : '上一次读档未完成，已保留恢复记录。';
    super(status + (error instanceof Error ? error.message : String(error)), { cause: error });
  }
}

// 新标签页启动与当前页切档共用同一把锁，避免把正在切换的进度当成中断的进度。
async function exclusive(work: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request('drpg-web-restore', work);
    return;
  }
  await work();
}

// 先删除或缩小，再扩容。接近 localStorage 配额时也能在相同总容量内对调两项。
function applyStates(changes: Changes) {
  const growth: [string, string][] = [];
  for (const [key, value] of Object.entries(changes)) {
    const current = localStorage.getItem(key);
    if (current === value) continue;
    if (value === null) localStorage.removeItem(key);
    else if (current !== null && value.length <= current.length) localStorage.setItem(key, value);
    else growth.push([key, value]);
  }
  for (const [key, value] of growth) localStorage.setItem(key, value);
}

async function applyUndo({ id, value }: UndoChange, history?: RestoredHistory['undo']) {
  if (value) await saveDb.put(value, history && await planRestoredUndo(value.data.messages, history));
  else await saveDb.del(id);
}

// 清空前的手动档已持有回退点的共享正文和图片。失败时只接回它的末页，不把长档展开到内存。
async function restoreClearUndo({ backup, updatedAt, head }: ClearRecovery) {
  if (await saveDb.get(head.id, { packed: true })) return;
  const slot = await saveDb.get<PackedSlot>(backup, { packed: true });
  const body = slot?.data.undo;
  if (!slot || slot.updatedAt !== updatedAt || !body) throw new Error('未找到清空前的原始恢复档。');
  const { stores, messages, history } = body;
  const plan: WebArchivePlan = {
    body: { messages, history }, start: history?.count ?? 0, blocks: [],
    images: await prepareArchiveImages([], messages),
  };
  await saveDb.put({ ...head, data: { stores, messages: [] } }, plan);
}

async function rollback({ states, undo, images, clearUndo }: RestoreJournal) {
  // 各步均可重放。只有全部恢复后才能删除日志，失败或中途关页留到下次启动重试。
  applyStates(states);
  if (undo) await applyUndo(undo);
  if (clearUndo) await restoreClearUndo(clearUndo);
  if (images) await applyWebImages(images);
  await cancelRestore();
}

async function finishCleanup(cleanup: UndoCleanup) {
  try {
    await finishWebUndoCleanup(cleanup);
    await cancelRestore(cleanup);
  } catch (error) {
    throw new WebRestoreIncomplete(error, true);
  }
}

/** 启动时在导入任何 Zustand store 之前执行，正常启动只查询一条日志。 */
export function recoverWebRestore(): Promise<void> {
  return exclusive(async () => {
    const journal = await pendingRestore();
    if (journal?.cleanupUndo) await finishCleanup(journal.cleanupUndo);
    else if (journal) await rollback(journal);
    // 先将原值写入恢复日志，再释放旧数据，接近本地容量上限的设备也能升级。
    const changes = webStoryChanges(localStorage);
    if (!changes) return;
    const states = Object.fromEntries(Object.keys(changes).map(k => [k, localStorage.getItem(k)]));
    await beginRestore({ states });
    try {
      applyStates(changes);
      await cancelRestore();
    } catch (error) {
      await rollback({ states });
      throw error;
    }
  });
}

/** 与读档共用跨页锁及恢复日志。只处理当前对话和回退点，独立图库、世界归档和状态保持原样。 */
export function clearWebConversation(backup: string, undoId: string, expected: ChatVersion, current: () => boolean) {
  return exclusive(async () => {
    if (await pendingRestore()) throw new WebRestoreIncomplete('存在待恢复记录。');
    const [slot, captured] = await Promise.all([
      saveDb.get<PackedSlot>(backup, { packed: true }),
      captureWebUndo<PackedSlot>(undoId),
    ]);
    const count = (body?: WebArchivePlan['body']) => (body?.history?.count ?? 0) + (body?.messages.length ?? 0);
    if (!slot || count(slot.data) !== expected.total || !current()) throw new Error('对话或恢复档已变化，已取消清空。');
    if (!captured && slot.data.undo) throw new Error('保存期间回退点已移除，已取消清空。');
    if (captured) {
      const { data } = captured.slot;
      const saved = slot.data.undo;
      // 完整备份、分页备份的正文封装可能不同。比较楼数、末楼和状态内容，不依赖键顺序。
      if (!saved || count(saved) !== count(data) || saved.messages.at(-1)?.id !== data.messages.at(-1)?.id ||
          Object.keys(saved.stores).length !== Object.keys(data.stores).length ||
          Object.keys(saved.stores).some(key => saved.stores[key] !== data.stores[key])) {
        throw new Error('回退点已变化，已取消清空。');
      }
    }
    // 这一步之前没有删除原回退点。中止、断电或关闭页面均不需要从手动档还原任何记录。
    await finishRestore([], undefined, undefined, { expected, current, cleanupUndo: captured?.cleanup });
    resetHistoryIndex();
    if (captured) await finishCleanup(captured.cleanup);
  });
}

/** 仅在读档时为跨库操作写入撤销日志。原聊天和归档保留到最后的同库提交点。 */
export function restoreWebSlot(
  data: SaveSlot['data'], states: Changes, undo: UndoChange | undefined, snapshotKey: (key: string) => boolean,
  history?: RestoredHistory,
): Promise<void> {
  return exclusive(async () => {
    if (await pendingRestore()) throw new WebRestoreIncomplete('存在待恢复记录。');
    const before: RestoreJournal = { states: {} };
    for (const [key, value] of Object.entries(states)) {
      const current = localStorage.getItem(key);
      if (current !== value) before.states[key] = current;
    }
    if (undo) before.undo = { id: undo.id, value: await saveDb.get<SaveSlot>(undo.id) ?? null };
    const images = data.images && await planWebImages(data.images, snapshotKey);
    if (images) before.images = images.before;
    await beginRestore(before);
    let wroteUndo = false;
    let wroteImages = false;
    try {
      applyStates(states);
      if (undo) {
        await applyUndo(undo, history?.undo);
        wroteUndo = true;
      }
      if (images) {
        await applyWebImages(images.after);
        wroteImages = true;
      }
      await finishRestore(data.messages ?? [], data.narrativeArchive, history?.main);
    } catch (error) {
      try {
        // 已明确中止的事务没有改动，不必重复尝试同样失败的写入。
        await rollback({ states: before.states, undo: wroteUndo ? before.undo : undefined, images: wroteImages ? before.images : undefined });
      } catch (recoveryError) {
        throw new WebRestoreIncomplete(recoveryError);
      }
      throw error;
    }
  });
}
