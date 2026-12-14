import { useEffect, useState, useSyncExternalStore } from 'react';
import { modelTasks, TASK_HISTORY_LIMIT, type TaskStatus, type TaskSummary } from '../platform/modelTasks';
import { backgroundQueue, FOREGROUND_BURST } from '../systems/apiThrottle';

const names = { narrative: '正文生成', agent: 'Agent', background: '后台对话', auxiliary: '媒体与辅助请求' };
const stages: Record<TaskStatus, string> = {
  authorizing: '检查授权', queued: '等待中', running: '等待响应', receiving: '接收中',
  completed: '已完成', cancelled: '已取消', failed: '失败', interrupted: '已中断', paused: '已暂停',
};
const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(1) + ' 秒';
const button = 'text-xs rounded-md border border-edge bg-void/50 px-2.5 py-1.5 text-slate-200 hover:border-god/60 hover:text-god disabled:opacity-40';
const calendar = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

function exportLog(tasks: TaskSummary[]) {
  const file = new Blob([modelTasks.exportHistory(tasks)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'lunhui-tasks-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function TaskRow({ task, now, position = 0 }: { task: TaskSummary; now: number; position?: number }) {
  const [confirming, setConfirming] = useState(false);
  const { id, stage, kind, created, started, firstByte, ended, attempts } = task;
  const pause = kind === 'narrative';
  const color = stage === 'failed' || stage === 'interrupted' ? 'text-amber-300' : stage === 'cancelled' || stage === 'queued' ? 'text-dim' : 'text-god';
  return <li className="flex flex-wrap items-center gap-2 border-t border-edge/70 py-2.5 first:border-t-0">
    <div className="flex-1 min-w-36">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-200">{task.category ?? names[kind]}</span>
        <span className="text-xs text-dim font-mono">#{id}</span>
        <span className={'text-xs ' + color}>{position ? '后台排队第 ' + position + ' 位' : stages[stage]}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-dim tabular-nums">
        {ended !== undefined && <span>{calendar.format(task.createdAt)}</span>}
        <span>{stage === 'interrupted' ? '已记录' : '总计'} {seconds((ended ?? now) - created)}</span>
        {started !== undefined && <span>发出前 {seconds(started - created)}</span>}
        {started !== undefined && firstByte !== undefined && <span>首包 {seconds(firstByte - started)}</span>}
        {attempts > 1 && <span>请求 {attempts} 次</span>}
      </div>
    </div>
    {position > 1 && <button type="button" className={button} onClick={() => backgroundQueue.promote(id)}>置顶</button>}
    {task.cancellable && (confirming
      ? <div className="flex gap-3 text-xs">
          <button type="button" className="text-dim hover:text-white" onClick={() => setConfirming(false)}>保留</button>
          <button type="button" className="text-blood hover:underline" onClick={() => modelTasks.cancel(id)}>{pause ? '确认暂停' : '确认取消'}</button>
        </div>
      : <button type="button" className="text-xs text-dim rounded border border-edge px-2.5 py-1 hover:border-blood/70 hover:text-blood"
          onClick={() => setConfirming(true)}>{pause ? '暂停并保留' : '取消任务'}</button>)}
  </li>;
}

export default function ModelTaskPanel() {
  const tasks = useSyncExternalStore(modelTasks.subscribe, modelTasks.snapshot);
  const queue = useSyncExternalStore(backgroundQueue.subscribe, backgroundQueue.snapshot);
  const [batch, setBatch] = useState<readonly number[]>();
  const [confirmClear, setConfirmClear] = useState(false);
  const [kind, setKind] = useState('');
  const [stage, setStage] = useState('');
  const [now, setNow] = useState(() => performance.now());
  const active = tasks.filter(t => t.ended === undefined);
  const history = tasks.filter(t => t.ended !== undefined);
  const filtered = history.filter(t => (!kind || kind === t.kind) && (!stage || stage === t.stage));
  const positions = new Map(queue.waiting.map((id, i) => [id, i + 1]));
  active.sort((a, b) => (positions.get(a.id) ?? 0) - (positions.get(b.id) ?? 0));
  const waiting = active.filter(t => t.stage === 'queued' || t.stage === 'authorizing').length;
  const busy = active.length > 0;
  useEffect(() => {
    if (!busy) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = () => setNow(performance.now());
    function syncClock() {
      if (timer !== undefined) clearInterval(timer);
      if (document.hidden) return;
      refresh();
      timer = setInterval(refresh, 500);
    }
    syncClock();
    document.addEventListener('visibilitychange', syncClock);
    return () => {
      document.removeEventListener('visibilitychange', syncClock);
      if (timer !== undefined) clearInterval(timer);
    };
  }, [busy]);

  return <section className="space-y-3 mb-6" aria-label="本机 AI 请求">
    <div className="rounded-lg border border-edge bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="mr-auto text-sm font-bold text-slate-200">当前任务</h2>
        <span className="text-xs text-god">运行中 {active.length - waiting}</span>
        <span className="text-xs text-dim">等待中 {waiting}</span>
      </div>
      <div className="flex flex-wrap gap-2 items-center mt-3">
        <button type="button" className={button + (queue.paused ? ' border-god/60 text-god' : '')}
          onClick={() => backgroundQueue.setPaused(!queue.paused)}>{queue.paused ? '恢复后台队列' : '暂停后台队列'}</button>
        {!batch && <button type="button" className={button} disabled={!queue.waiting.length}
          onClick={() => setBatch(queue.waiting)}>取消排队任务 · {queue.waiting.length}</button>}
        {batch && <>
          <button type="button" className={button} onClick={() => setBatch(undefined)}>保留</button>
          <button type="button" className={button + ' text-rose-300'} onClick={() => {
            backgroundQueue.cancelWaiting(batch); setBatch(undefined);
          }}>确认取消所选 {batch.length} 项中仍排队的任务</button>
        </>}
      </div>
      <p className="my-2 text-xs leading-5 text-dim">正文前置任务优先。两边都有任务等待时，每放行 {FOREGROUND_BURST} 项前置任务，就轮到 1 项后台任务。置顶只调整后台顺序。</p>
      <p className="my-2 text-xs leading-5 text-dim">暂停只影响未开始的后台对话，可能延迟演化结算。正文、Agent、正文前置和已发出的请求照常运行。离开此页任务继续，退出客户端会中断请求。</p>
      {queue.paused && <p role="status" className="mb-2 text-xs text-amber-300">后台队列已暂停 · 等待放行 {queue.waiting.length} 项</p>}
      {busy ? <ul>{active.map(t => <TaskRow key={t.id} task={t} now={now} position={positions.get(t.id)} />)}</ul>
        : <div className="rounded bg-void/60 px-3 py-4 text-center text-sm text-dim">当前没有正在处理的请求</div>}
    </div>
    <div className="rounded-lg border border-edge bg-panel px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-200">运行日志 · {filtered.length} / {history.length}</h2>
        {!!history.length && !confirmClear && <button type="button" className="text-xs text-dim hover:text-god" onClick={() => setConfirmClear(true)}>清空记录</button>}
        {confirmClear && <div className="flex gap-2">
          <button type="button" className={button} onClick={() => setConfirmClear(false)}>保留</button>
          <button type="button" className={button + ' text-rose-300'} onClick={() => { modelTasks.clearHistory(); setConfirmClear(false); }}>确认清空全部日志</button>
        </div>}
      </div>
      <p className="mt-1.5 text-xs leading-5 text-dim">本机保留最近 {TASK_HISTORY_LIMIT} 条任务的类型、时间、请求次数和结果。日志不含地址、密钥或对话内容。中断记录不会自动重发。</p>
      {!modelTasks.persistenceAvailable() && <p role="alert" className="text-xs text-amber-300">本机日志暂时无法保存，当前会话仍可查看。</p>}
      <div className="my-3 flex flex-wrap items-center gap-2">
        <select aria-label="按任务类型筛选" className={button + ' bg-panel'} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="">全部类型</option>
          {Object.entries(names).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="按结果筛选" className={button + ' bg-panel'} value={stage} onChange={e => setStage(e.target.value)}>
          <option value="">全部结果</option>
          {(['completed', 'paused', 'failed', 'cancelled', 'interrupted'] as const).map(key => <option key={key} value={key}>{stages[key]}</option>)}
        </select>
        <button type="button" className={button + ' ml-auto'} disabled={!filtered.length} onClick={() => exportLog(filtered)}>导出筛选结果</button>
      </div>
      {!filtered.length && <p className="my-4 text-center text-xs text-dim">{history.length ? '没有符合筛选条件的任务' : '暂无运行记录'}</p>}
      <ul className="max-h-[36dvh] overflow-y-auto">{filtered.map(t => <TaskRow key={t.id} task={t} now={now} />)}</ul>
    </div>
  </section>;
}
