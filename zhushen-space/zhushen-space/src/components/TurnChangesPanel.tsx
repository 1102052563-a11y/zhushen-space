import { revealChanges } from './readingFeedback';
import { useEffect, useRef, useState } from 'react';
import { FiArrowRight, FiClock, FiEdit2, FiRotateCcw, FiX } from 'react-icons/fi';
import { TURN_CHANGE_CAP, useTurnChanges, type TurnChange, type TurnChangeRecord } from '../store/turnChangesStore';
import { correctTurnChange } from '../systems/turnChanges';
import FieldTrend from './FieldTrend';

interface Props {
  onClose: () => void;
  busy?: boolean;
  mvuMode?: boolean;
  currentTurn?: number;
  onRecalculate?: (phase: string) => void;
}

const sources: Record<string, string> = {
  panel: '面板操作', narrative: '正文', 'item-phase': '物品演化', 'item-phase-retry': '物品重试', 'player-phase': '主角演化',
  'npc-phase': '人物演化', quest: '任务推进', misc: '杂项演化', settlement: '结算',
  manual: '手动调整', player: '主角', item: '物品', npc: '人物', vitals: '生命与能量',
  'npc-entry': '人物出入场', 'misc-phase': '杂项演化', 'quest-phase': '任务推进',
};
const stages: Record<string, string> = {
  'item-phase': 'item', 'item-phase-retry': 'item', 'player-phase': 'player', 'npc-phase': 'npc',
  item: 'item', player: 'player', npc: 'npc', quest: 'misc', misc: 'misc',
  'quest-phase': 'misc', 'misc-phase': 'misc',
};
const statuses = { applied: '已生效', corrected: '已修正', pending: '待处理', skipped: '已跳过', rejected: '已拒绝' };
const colors = { applied: 'text-emerald-300', corrected: 'text-god', pending: 'text-amber-300', skipped: 'text-dim', rejected: 'text-rose-300' };
const button = 'inline-flex items-center justify-center gap-1 rounded-md border border-edge bg-panel2/60 px-2.5 py-1.5 text-xs text-slate-200 hover:border-god/60 hover:text-god disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'rounded-md border border-edge bg-void px-2.5 py-2 text-sm text-slate-200 focus:border-god focus:outline-none';
const display = (v: TurnChange['before']) => v == null ? '无' : v === '' ? '空字符串' : v === true ? '是' : v === false ? '否' : String(v);

function Row({ row, id, index, busy }: { row: TurnChange; id: number; index: number; busy?: boolean }) {
  const [action, setAction] = useState<'edit' | 'undo'>();
  const [draft, setDraft] = useState(String(row.after ?? ''));
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  const numeric = typeof row.after === 'number';
  const target = row.target;
  const begin = (kind: 'edit' | 'undo') => {
    setDraft(String(row.after ?? ''));
    setResult(undefined);
    setAction(kind);
  };
  function commit() {
    if (busy || !action) return;
    const value = numeric ? (draft.trim() ? Number(draft) : NaN) : typeof row.after === 'boolean' ? draft === 'true' : draft;
    const response = correctTurnChange(id, index, action === 'undo' ? undefined : value);
    setResult(response);
    if (response.ok) setAction(undefined);
  }
  const delta = numeric && typeof row.before === 'number' ? Number(row.after) - row.before : null;
  return <li data-diff={!delta ? undefined : delta < 0 ? 'down' : 'up'} className="py-3 px-4 space-y-2">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="flex-1 text-sm text-slate-200 break-all">{row.label}</span>
      {target && !action && !result?.ok && <div className="flex gap-1.5">
        <button type="button" className={button} disabled={busy} onClick={() => begin('edit')}><FiEdit2 /> 修正</button>
        <button type="button" className={button} disabled={busy} onClick={() => begin('undo')}><FiRotateCcw /> 撤销</button>
      </div>}
      {!target && <span className="text-xs text-dim/80" title={row.readOnly}>仅查看</span>}
    </div>
    <div className="flex flex-wrap items-center gap-2 font-mono text-[13px] break-all">
      {row.proposal != null && <span className="text-sky-300">AI 提议 {display(row.proposal)}</span>}
      <span className="text-dim">实际</span>
      <span className="text-dim" aria-label="原值">{display(row.before)}</span>
      <FiArrowRight className="shrink-0 text-dim/60" />
      <span className="text-slate-100" aria-label="新值">{display(row.after)}</span>
      {delta != null && <span className={delta < 0 ? 'text-amber-300' : 'text-emerald-300'}>{delta > 0 ? '+' : ''}{Number(delta.toPrecision(8))}</span>}
    </div>
    {row.rule && <p className="text-xs leading-relaxed text-god/90 break-words">程序核对 · {row.rule}</p>}
    {target && action && <form className="flex items-center flex-wrap gap-2 bg-void/70 p-2.5 rounded-lg text-xs" onSubmit={e => { e.preventDefault(); commit(); }}>
      {action === 'undo' ? <span className="break-all">将这项恢复为「{display(row.before)}」</span>
        : typeof row.after === 'boolean'
          ? <select aria-label="新值" value={draft} className={input} onChange={e => setDraft(e.target.value)}>
            <option value="true">是</option><option value="false">否</option>
          </select>
          : <label className="flex flex-wrap items-center gap-2">
            改为
            <input aria-label={row.label + ' 的新值'} type={numeric ? 'number' : 'text'} value={draft} className={input + ' w-40 max-w-full'}
              min={target.min} max={target.max} maxLength={160} required={numeric} step={target.kind === 'variable' ? 'any' : 1}
              onChange={e => setDraft(e.target.value)} />
            {(target.min != null || target.max != null) && <span className="text-dim">{target.min ?? '不限'} ～ {target.max ?? '不限'}</span>}
          </label>}
      <button className={button + ' border-god/50'} disabled={busy} type="submit">确认{action === 'undo' ? '撤销' : '修正'}</button>
      <button className={button} type="button" onClick={() => { setAction(undefined); setResult(undefined); }}>取消</button>
      <p className="basis-full text-dim">仅写入这一项，正文和后续事件保持原样。若该项已变化，本次操作将停止。</p>
    </form>}
    {result && <p role="status" className={'text-xs ' + (result.ok ? 'text-emerald-300' : 'text-amber-300')}>{result.message}</p>}
  </li>;
}

function Rerun({ record, busy, currentTurn, onRecalculate }: { record: TurnChangeRecord } & Omit<Props, 'onClose'>) {
  const [confirm, setConfirm] = useState(false);
  const phase = stages[record.source];
  if (!phase || !onRecalculate || record.turn !== currentTurn) return null;
  if (!confirm) return <button type="button" className={button} disabled={busy} onClick={() => setConfirm(true)}>重算本回合{sources[phase]}阶段</button>;
  return <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
    <span>将按当前正文重新运行整个{sources[phase]}阶段，可能调用模型并改动多项数据。</span>
    <button className={button} type="button" disabled={busy} onClick={() => { setConfirm(false); onRecalculate(phase); }}>确认重算</button>
    <button className={button} type="button" onClick={() => setConfirm(false)}>取消</button>
  </div>;
}

export default function TurnChangesPanel(props: Props) {
  const records = useTurnChanges(s => s.records);
  return <TurnChangesView records={records} {...props} />;
}

export function TurnChangesView({ records, onClose, mvuMode, ...props }: Props & { records: TurnChangeRecord[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<'changes' | 'trend'>('changes');
  const showTrend = mvuMode && view === 'trend';
  const title = mvuMode ? '变量变化' : '回合变更记录';
  const [eventId, setEventId] = useState('');
  const [status, setStatus] = useState('');
  const [count, setCount] = useState(12);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (!showTrend && dialog.current?.open) revealChanges(dialog.current, !!(eventId || status));
  }, [eventId, status, showTrend]);
  const filtered = records.filter(r => (!eventId || r.eventId === eventId ||
    r.evidence?.split('，').some(item => item.startsWith(eventId + ' '))) && (!status || r.status === status));
  const eventIds = [...new Set(records.map(r => r.eventId))];
  return <dialog data-sheet="history" ref={dialog} aria-labelledby="turn-changes-title" onCancel={e => { e.preventDefault(); onClose(); }}
    className="m-auto w-[min(94vw,800px)] max-w-none p-0 rounded-xl border border-edge bg-panel text-slate-100 shadow-2xl backdrop:bg-black/75">
    <section className="flex flex-col max-h-[88dvh]">
      <header data-sheet-head="" className="border-b border-edge bg-panel2/30 p-4 sm:px-6">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold text-base" id="turn-changes-title"><FiClock className="text-god" /> {title}</h2>
          <button type="button" data-sheet-close="" aria-label={'关闭' + title} className={button} onClick={onClose}><FiX className="text-base" /></button>
        </div>
        {mvuMode && <div className="pc-segments mt-3" role="group" aria-label="变量变化视图">
          <button type="button" aria-pressed={!showTrend} onClick={() => setView('changes')}>变更记录</button>
          <button type="button" aria-pressed={showTrend} onClick={() => setView('trend')}>字段趋势</button>
        </div>}
        <div hidden={showTrend}>
          <p className="my-2 text-xs leading-relaxed text-dim">仅保留本次游戏最近 {TURN_CHANGE_CAP} 条记录。可单项调整生命、能量、货币、已有物品数量和自定义变量。交易、联动修改、人物与任务档案仅供查看。</p>
          <div className="flex flex-wrap gap-2 items-center">
            <select className={input + ' flex-1 min-w-0'} value={eventId} aria-label="按事件筛选" onChange={e => { setEventId(e.target.value); setCount(12); }}>
              <option value="">全部事件</option>
              {eventIds.map(id => <option key={id} value={id}>{id}</option>)}
            </select>
            <select className={input} value={status} aria-label="按状态筛选" onChange={e => { setStatus(e.target.value); setCount(12); }}>
              <option value="">全部状态</option>
              {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <span className="text-xs text-dim">{filtered.length} 条</span>
          </div>
          {props.busy && <p role="status" className="text-xs text-amber-200 mt-2">生成或演化进行中，结束后可修正或重算。</p>}
        </div>
      </header>
      {mvuMode && <div hidden={!showTrend} className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <FieldTrend />
      </div>}
      <div hidden={showTrend} className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5 space-y-3">
        {!filtered.length && <p className="text-center py-10 text-sm text-dim">{records.length ? '没有符合筛选条件的记录。' : '本次游戏尚无记录。发生变更后，这里会显示来源和前后数值。'}</p>}
        {filtered.slice(0, count).map(record => <article data-outcome={record.status} key={record.id} className="rounded-lg border border-edge bg-void/30 overflow-hidden">
          <div className="px-4 py-3 bg-panel2/50 text-xs space-y-1.5">
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
              <span className="font-mono text-god">第 {record.turn} 回合</span>
              <strong>{sources[record.source] || record.source}</strong>
              <span className={colors[record.status]}>{statuses[record.status]}</span>
              <span className="text-dim ml-auto">#{record.id} · {new Date(record.at).toLocaleTimeString()}</span>
            </div>
            <button type="button" title="筛选这个事件" onClick={() => { setEventId(record.eventId); setStatus(''); }}
              className="font-mono text-dim text-left break-all hover:text-god">事件 {record.eventId}</button>
            {record.reason && <p className="break-words">{record.reason}</p>}
            {record.evidence && <p className="break-all text-dim font-mono">依据 · {record.evidence}</p>}
          </div>
          <ul className="divide-y divide-edge">{record.changes.map((row, i) => <Row key={i} row={row} index={i} id={record.id} busy={props.busy} />)}</ul>
          {record.omitted > 0 && <p className="px-4 py-2 text-xs text-dim">另有 {record.omitted} 项未展开。</p>}
          {props.onRecalculate && record.turn === props.currentTurn && stages[record.source] && <footer className="border-t border-edge py-2 px-4">
            <Rerun record={record} {...props} />
          </footer>}
        </article>)}
        {filtered.length > count && <button type="button" className={button + ' w-full'} onClick={() => setCount(count + 12)}>查看更多</button>}
      </div>
    </section>
  </dialog>;
}
