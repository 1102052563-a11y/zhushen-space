/* Agent 时间线常驻在输入框上方，展开后才订阅工作区文件。 */
import { useEffect, useRef, useState } from 'react';
import { isDesktop } from '../platform';
import { useAgentRun, type AgentRunJournal } from '../store/agentRunStore';
import { useSettings } from '../store/settingsStore';
import type { AgentRunEvent } from '../systems/agent/agentTypes';
import { MAIN_ARTIFACT_PATH } from '../systems/agent/agentWorkspace';

const TONE_CLS: Record<AgentRunEvent['tone'], string> = {
  info: 'text-slate-300',
  active: 'text-sky-300',
  success: 'text-emerald-300',
  warn: 'text-amber-300',
  error: 'text-rose-300',
};

const STATUS_TXT: Record<string, string> = {
  running: '运行中', completed: '✅ 完成', partial: '⚠ 部分成功（已保留成稿）', failed: '❌ 失败', cancelled: '⏹ 已取消',
};

function EventLog({ run }: { run: AgentRunJournal }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [toolsOnly, setToolsOnly] = useState(false);
  const events = toolsOnly
    ? run.events.filter(ev => /^(tool|delegate|review|commit|persist|finish)/.test(ev.type))
    : run.events;
  useEffect(() => {
    const list = listRef.current;
    if (list && run.status === 'running') list.scrollTop = list.scrollHeight;
  }, [run.events, run.status, toolsOnly]);

  return (
    <>
      <label className="flex items-center gap-1.5 py-1.5 text-dim cursor-pointer w-fit">
        <input type="checkbox" checked={toolsOnly} onChange={event => setToolsOnly(event.target.checked)} />
        仅看工具和委派
        <span className="text-dim/80">· 已调用 {run.toolCalls} 次工具 · 已提交 {run.commits} 次</span>
      </label>
      <div ref={listRef} className="max-h-44 overflow-y-auto space-y-0.5">
        {!events.length && <div className="text-dim">{toolsOnly ? '暂无工具调用' : run.status === 'running' ? 'Agent 正在思考…' : '暂无运行记录'}</div>}
        {events.map((ev) => (
          <div key={ev.id} className="flex gap-2 items-baseline">
            <span className="text-dim shrink-0 w-8 text-right">R{ev.round}</span>
            <span className={`${TONE_CLS[ev.tone]} break-words min-w-0`}>
              {ev.label}
              {ev.detail && <span className="ml-2 text-dim">{ev.detail}</span>}
            </span>
          </div>
        ))}
        {run.errorCode && <div className="text-rose-300/80 pt-0.5 break-words">错误码：{run.errorCode}</div>}
      </div>
    </>
  );
}

type Files = Readonly<Record<string, string>>;

export function AgentFiles({ files, memory }: { files: Files; memory: boolean }) {
  const [selected, setSelected] = useState('');
  const paths = Object.keys(files).sort();
  const path = paths.includes(selected) ? selected : paths.includes(MAIN_ARTIFACT_PATH) ? MAIN_ARTIFACT_PATH : paths[0];
  const label = memory ? '分支记忆' : '主工作区';
  return (
    <div className="space-y-1.5 pt-1.5">
      <p className="text-[11px] text-dim leading-relaxed">
        {memory
          ? '当前分支已保存的记忆。Agent 正常完成后才会更新，读档和回退会恢复当时的内容。'
          : '主 Agent 的临时文件，只读。下次运行或刷新时清空。只有 persist/ 中的内容可以成为分支记忆。'}
      </p>
      {path ? (
        <>
          <div className="flex gap-2 items-center">
            <select aria-label={`选择${label}文件`} value={path} onChange={event => setSelected(event.target.value)}
              className="min-w-0 flex-1 bg-panel border border-edge rounded px-1.5 py-1 text-slate-200 focus:border-cyan-600/50">
              {paths.map(file => <option key={file} value={file}>{file}</option>)}
            </select>
            <span className="shrink-0 text-dim">{files[path].length} 字符</span>
          </div>
          <pre key={path} tabIndex={0} aria-label={`${label}文件内容`}
            className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded bg-black/20 px-2 py-1.5 text-slate-300 leading-relaxed">
            {files[path] || '（空文件）'}
          </pre>
        </>
      ) : <div className="text-dim py-1">{memory ? '本分支暂无跨回合记忆' : '暂无工作区快照'}</div>}
    </div>
  );
}

function TimelineDetails({ run }: { run?: AgentRunJournal }) {
  const workspace = useAgentRun(s => s.workspace);
  const memory = useAgentRun(s => s.persistFiles);
  const [view, setView] = useState<'events' | 'workspace' | 'memory'>(run ? 'events' : 'memory');
  const tabs = [
    ['events', '运行记录'],
    ['workspace', `工作区 ${Object.keys(workspace).length}`],
    ['memory', `分支记忆 ${Object.keys(memory).length}`],
  ] as const;
  return (
    <div className="px-2 pb-1.5">
      <div className="flex gap-1 border-b border-edge">
        {tabs.map(([key, title]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
            disabled={!run && key !== 'memory'}
            className={`border-b px-1.5 py-1.5 transition-colors disabled:opacity-50 ${view === key
              ? 'border-cyan-400 text-cyan-200' : 'border-transparent text-dim enabled:hover:text-slate-200'}`}>
            {title}
          </button>
        ))}
      </div>
      {view === 'events' && run && <EventLog run={run} />}
      {view === 'workspace' && <AgentFiles files={workspace} memory={false} />}
      {view === 'memory' && <AgentFiles files={memory} memory />}
    </div>
  );
}

export function AgentTimeline() {
  const enabled = useSettings(s => s.agentNarrative?.enabled);
  const active = useAgentRun(s => s.active);
  const lastRun = useAgentRun(s => s.runs[0]);
  const hasMemory = useAgentRun(s => Object.keys(s.persistFiles).length > 0);
  const [open, setOpen] = useState(false);
  const run = active ?? lastRun;
  if (!enabled || (!run && !hasMemory)) return null;

  const last = run?.events[run.events.length - 1];
  const paused = run?.status === 'cancelled' && run.events.some(ev => ev.type === 'pause');
  const headline = active
    ? `🤖 Agent 运行中 · 第 ${active.rounds || 1} 轮 · ${last?.label ?? '准备中…'}`
    : run
      ? `🤖 上次 Agent 运行：${paused ? '⏸ 已暂停' : STATUS_TXT[run.status]} · ${run.rounds} 轮 · ${run.commits} 次提交${run.durationMs ? ` · ${Math.round(run.durationMs / 1000)}s` : ''}`
      : '🤖 Agent 分支记忆';

  return (
    <div className="mb-1 min-w-0 border border-edge rounded bg-panel2/60 text-xs">
      <div className="flex items-center">
        <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
          className="min-w-0 flex-1 flex items-center gap-2 px-2 py-1 text-left hover:bg-panel2 transition-colors"
          title={open ? '收起 Agent 时间线' : '查看运行记录、工作区和分支记忆'}>
          <span className={`truncate flex-1 ${active ? 'text-sky-300 animate-pulse' : 'text-dim'}`}>{headline}</span>
          <span className="text-dim shrink-0">{run ? '工作区' : '查看'} {open ? '▾' : '▸'}</span>
        </button>
        {active && isDesktop() && (
          <button type="button" title="保留已完成的完整轮次。继续时会重新请求尚未完成的当前轮。"
            className="shrink-0 px-2 py-1 border-l border-edge text-amber-300 hover:bg-amber-500/10 transition-colors"
            onClick={() => window.dispatchEvent(new Event('lunhui:pause-agent'))}>
            暂停并保留进度
          </button>
        )}
      </div>
      {open && <TimelineDetails key={run?.id} run={run} />}
    </div>
  );
}
