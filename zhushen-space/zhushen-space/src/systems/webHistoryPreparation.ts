import type { ChatMessage } from './chatMessage';
import type { MessageState } from './webChatStorage';
import { BLOCK, type HistoryIndex } from './webHistoryIndex';

type Batch = (base: number, size: number, after?: number) => Promise<ChatMessage[]>;
type Preparation = {
  index: HistoryIndex;
  state: MessageState;
  timer?: ReturnType<typeof setTimeout>;
  start(): void;
  reading?: Promise<void>;
};
let active: Preparation | undefined;

// 只等正在读取的一批，不等待下一帧、空闲通知、动态加载或后续扫描。
// 在存档的只读事务之前收口，不能持有 IDB 事务等待另一个异步工作。
export function finishHistoryPreparation(expected: string) {
  const job = active;
  if (!job || job.state.version !== expected) return;
  active = undefined;
  clearTimeout(job.timer);
  return job.reading?.catch(() => { /* 存档按当前版本重新获取缺失块 */ });
}

export function prioritizeHistoryPreparation() {
  if (active && !active.state.inherited) active.start();
}

// 首屏可见后才利用空闲时间。卸载、切换版本、读档或已开始手动预读时不抢占首屏。
export function prepareVisibleHistory(version: string) {
  const job = active;
  if (!job || job.state.version !== version || job.state.inherited || job.timer === undefined ||
      typeof window.requestIdleCallback !== 'function') return;
  let idle: number | undefined;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      idle = window.requestIdleCallback(() => {
        if (job === active && job.timer !== undefined) job.start();
      });
    });
  });
  return () => {
    cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}

export function scheduleHistoryPreparation(index: HistoryIndex, state: MessageState, read: Batch) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || index.consumed) return;
  clearTimeout(active?.timer);
  let running = false;
  function start() {
    if (job !== active || running || index.consumed || document.hidden) return;
    const expired = index.takeExpired();
    if (job.timer === undefined && !expired) return;
    clearTimeout(job.timer);
    job.timer = undefined;
    running = true;
    void prepare(job, read, expired)
      .catch(() => { /* 编辑、切档或存储忙，下次按需读取 */ })
      .finally(() => { running = false; });
  }
  const job: Preparation = { index, state, timer: setTimeout(start, 1500), start };
  active = job;
}

async function prepare(job: Preparation, read: Batch, expired?: ReadonlySet<number>) {
  const { index, state: { total, inherited } } = job;
  const current = () => active === job && !index.consumed && !document.hidden;
  const { coveredHistory } = await import('./saveDb');
  if (!current()) return;
  const covered = Math.max(inherited?.count ?? 0, await coveredHistory(index.origin));
  if (!current()) return;
  const end = Math.min(Math.floor((total - BLOCK) / BLOCK) * BLOCK, BLOCK * 96);
  const needed = (base: number) => {
    if (!expired && !index.masks.has(base)) return true;
    if (base < covered) return false;
    return expired ? expired.has(base) && !index.hasRows(base) : !index.hasPrepared(base);
  };
  if (expired) await index.restoreIdle(base => current() && base < end && needed(base));
  let after: number | undefined;
  for (let base = 0; base < end;) {
    if (!current()) return;
    if (!needed(base)) { base += BLOCK; after = undefined; continue; }
    let size = BLOCK;
    while (size < 4 * BLOCK && base + size < end && needed(base + size)) size += BLOCK;
    job.reading = read(base, size, after).then(async rows => {
      // 只交接成功读完的私有副本。切档时旧索引已释放，不能把旧批次带到新分支。
      if (index.consumed || !rows.length) return;
      after = rows[rows.length - 1].id;
      for (let i = 0; i < size; i += BLOCK) {
        index.observe(base + i, rows.slice(i, i + BLOCK), base + i >= covered);
      }
      if (!expired) await index.packOverflow(base, rows, covered);
    });
    await job.reading;
    job.reading = undefined;
    base += size;
    if (current() && base < end) await new Promise<void>(resolve => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 200 });
      else setTimeout(resolve, 16);
    });
  }
}
