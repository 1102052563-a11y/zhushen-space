import { useSyncExternalStore } from 'react';
import { modelTasks } from '../platform/modelTasks';
import { backgroundQueue } from '../systems/apiThrottle';

// 创角、私聊等弹窗也可能等候队列，随时允许直接放行。
export function PausedQueueNotice() {
  const { paused, waiting } = useSyncExternalStore(backgroundQueue.subscribe, backgroundQueue.snapshot);
  if (!paused || !waiting.length) return null;
  return <button type="button" className="fixed z-[12000] top-14 right-4 rounded-lg bg-slate-950/95 px-3 py-2 text-xs text-amber-200 shadow-lg border border-amber-300/40 hover:bg-slate-800"
    onClick={() => backgroundQueue.setPaused(false)}>后台暂停 · {waiting.length} 项等待　恢复队列</button>;
}

// 本组件单独订阅，队列变化不触发整棵对话树重新渲染。
export function TaskShortcut({ onOpen, compact }: { onOpen: () => void; compact?: boolean }) {
  const tasks = useSyncExternalStore(modelTasks.subscribe, modelTasks.snapshot);
  const { paused, waiting } = useSyncExternalStore(backgroundQueue.subscribe, backgroundQueue.snapshot);
  const active = tasks.filter(t => t.ended === undefined).length;
  const detail = paused ? '已暂停 · ' + waiting.length : active ? String(active) : '';
  return <button type="button" title="打开 AI 任务中心" onClick={onOpen}
    className={'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border font-mono transition-colors hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-god ' +
      (compact ? 'px-2 py-1 text-xs max-lg:px-1' : 'bg-slate-950/80 shadow-lg px-4 py-2 text-sm') +
      (paused ? ' border-amber-300/50 text-amber-200' : ' border-god/40 text-god')}>
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M2 5h1m4 0h10M2 10h1m4 0h7M2 15h1m4 0h5" />
    </svg>
    <span className={compact ? 'max-lg:hidden' : ''}>AI 任务中心</span>
    {detail && <span className="tabular-nums text-xs">{detail}</span>}
  </button>;
}
