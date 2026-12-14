import { useState } from 'react';
import type { AgentMeta } from '../systems/agent/agentCheckpoint';
import type { NarrativeMeta } from '../systems/narrativeCheckpoint';

interface Props {
  pending: AgentMeta | NarrativeMeta;
  failure?: string;
  onResume(): Promise<void>;
  onDiscard(): Promise<void>;
  onSettings(): void;
}

export function AgentRecovery({ pending, failure, onResume, onDiscard, onSettings }: Props) {
  const agent = 'round' in pending;
  const [collapsed, setCollapsed] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  if (collapsed) return (
    <button type="button" className="fixed z-[500] right-4 top-14 rounded border border-god/60 bg-panel py-2 px-3 text-sm text-god"
      onClick={() => setCollapsed(false)}>{agent ? '有一份 Agent 进度待处理' : '本回合正文待处理'}</button>
  );
  const button = 'rounded-md border border-edge px-3 py-2 hover:text-god disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/65 p-4">
      <section role="dialog" aria-modal="true" aria-label={agent ? '恢复 Agent 正文' : '恢复本回合正文'} className="max-h-[85dvh] overflow-y-auto w-full max-w-md rounded-xl border border-god/40 bg-panel p-5 shadow-xl text-sm text-slate-200 space-y-4">
        <header className="flex items-center justify-between">
          <h2 className="font-bold text-god text-base">{agent ? '继续上次的 Agent 正文' : '本回合正文尚未完成'}</h2>
          <button type="button" disabled={busy} className="text-xs text-dim hover:text-white" onClick={() => setCollapsed(true)}>稍后处理</button>
        </header>
        <div className="bg-void/50 border border-edge rounded-lg p-3 space-y-2">
          <p className="break-words">{pending.presetName || '默认预设'}</p>
          <p className="text-xs text-dim">本机保存于 {new Date(pending.updatedAt).toLocaleString('zh-CN', { hour12: false })}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-god">
            {agent ? <><span>已完成 {pending.round} 轮</span><span>工具 {pending.toolCalls} 次</span><span>提交 {pending.commits} 次</span></>
              : <><span>第 {pending.turnCount} 回合</span><span>输入楼层 #{pending.anchorId}</span></>}
          </div>
        </div>
        <p className="leading-relaxed">{discard
          ? '放弃后将移除这次运行的检查点和未结算的草稿。玩家输入、之前的存档与跨回合记忆会保留。'
          : agent ? '从第 ' + (pending.round + 1) + ' 轮恢复，沿用原输入、工作区和剩余预算。未完成的一轮会通过当前设置的接口重新请求，可能再次计费。'
            : '使用已保存的上下文和原附件，通过当前正文接口重新生成整段回复，替换未完成的草稿。沿用本回合检定和规划，不会重复计回合。服务商可能再次计费。'}</p>
        {!error && failure && <p role="alert" className="text-amber-300 break-words">{failure}</p>}
        {!discard && <p className="text-xs text-dim">如需继续，先不要切换存档或开启新游戏，这会清除本机检查点。</p>}
        {error && <p role="alert" className="text-amber-300 break-words">{error}</p>}
        <footer className="flex flex-wrap items-center gap-2">
          {discard ? <>
            <button type="button" className={button} disabled={busy} onClick={() => setDiscard(false)}>返回</button>
            <button type="button" className={button + ' ml-auto text-rose-300'} disabled={busy} onClick={() => void act(onDiscard)}>确认放弃续写</button>
          </> : <>
            <button type="button" className={button} disabled={busy} onClick={() => setDiscard(true)}>放弃续写</button>
            <button type="button" className={button} disabled={busy} onClick={onSettings}>设置</button>
            <button type="button" className={button + ' ml-auto border-god/50 text-god bg-god/10'} disabled={busy} onClick={() => void act(onResume)}>{busy ? '正在恢复…' : agent ? '恢复并继续' : '重新请求本回合'}</button>
          </>}
        </footer>
      </section>
    </div>
  );
}
