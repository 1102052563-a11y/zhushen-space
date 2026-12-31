import { onStateCommit } from './stateTransactionCore';
import type { TurnManager } from './turnManager';

// 只由确认落地的面板操作发出。不能订阅整份角色或背包，读档、演化和回滚也会改它们。
let notify: (() => void) | undefined;
export function savePanelChange() {
  if (notify) onStateCommit(notify);
}

/** 复用应用绑定的回合外保存入口。只更新固定自动档，不另建回合备份或覆盖手动档。 */
export function bindPanelAutoSave(turns: TurnManager, enabled: () => boolean, save: () => Promise<void>) {
  let dirty = false;
  let queued = false;
  function allowed() {
    const state = turns.snapshot();
    return enabled() && !state.unfinished && !turns.isSettling() && (!turns.busy || state.operation === 'save');
  }
  function flush() {
    queued = false;
    if (!dirty || notify !== changed) return;
    if (!allowed()) { dirty = false; return; }
    // 另一笔保存可能已取完快照。解锁后再刷一次，保留连点或紧随其后的撤回。
    if (turns.snapshot().operation === 'save') return;
    dirty = false;
    void save().catch(error => console.warn('[Save] 面板操作自动存档失败', error));
  }
  function changed() {
    if (notify !== changed || !allowed()) { dirty = false; return; }
    dirty = true;
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  }
  notify = changed;
  const unsubscribe = turns.subscribe(() => {
    if (dirty && turns.snapshot().operation !== 'save') changed();
  });
  return () => {
    if (notify === changed) notify = undefined;
    unsubscribe();
  };
}
