import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import { useSettings } from '../store/settingsStore';
import type { ChatMessage } from '../systems/chatMessage';
import { aiRepairInput } from '../systems/mvu/aiRepairInput';
import { envelopeProblem, readMvuEnvelope } from '../systems/mvu/envelope';
import { locateMvuGroupDraft, locateMvuIssue, locationText, type MvuCodeLocation } from '../systems/mvu/locate';
import { legacySceneFailure, publicMvuOperation, publicMvuText } from '../systems/mvu/publicPaths';
import { isMvuStoryRefusal, storyRefusalReason } from '../systems/mvu/refusal';
import type { MvuIssue } from '../systems/mvu/settlementGroups';
import { retrySelection } from '../systems/mvu/moduleRetry';
import { repairOutput } from '../systems/mvu/repairOutput';
import { describeIssue, readIssueRows } from './mvuPresentation';
import MvuDiagnosisPanel, { Evidence } from './MvuDiagnosisPanel';
import MvuHistoryScan from './MvuHistoryScan';
import { diagnosisSummary, receiptTotal, storyLines } from './mvuDiagnosis';
import './MvuPresentation.css';

const autoOpenKey = 'lunhui-mvu-code-open';
function autoOpen() {
  try { return localStorage.getItem(autoOpenKey) === '1'; }
  catch { return false; }
}

function CopyCode({ code }: { code: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timeout = setTimeout(() => setFeedback(''), 2600);
    return () => clearTimeout(timeout);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('已复制');
    } catch {
      setFeedback('复制失败，请手动选择代码复制');
    }
  }
  return <>
    <span role="status" className="text-dim">{feedback}</span>
    <button type="button" onClick={copy}
      className="rounded border border-edge px-2.5 py-1.5 text-god hover:border-god/60 hover:bg-god/10">复制代码</button>
  </>;
}

function CodeText({ code, label }: { code: string; label: string }) {
  return <pre tabIndex={0} aria-label={label} translate="no" data-no-i18n
    className="max-h-[40vh] select-text overflow-auto whitespace-pre-wrap rounded bg-void p-3 font-mono text-[13px] leading-relaxed text-slate-200 [overflow-wrap:anywhere]"><code>{code}</code></pre>;
}

// 只转换本地拼出的重算结果。原始回包仍可逐字检查，执行与回放均使用未改写的记录。
function mergedPreview(code: string) {
  try {
    const { patch } = readMvuEnvelope(code, 'strict');
    if (!Array.isArray(patch)) return code;
    const visible = patch.map(item => item && typeof item === 'object' && !Array.isArray(item)
      ? publicMvuOperation(item) : item);
    return code.replace(/<JSONPatch>[\s\S]*<\/JSONPatch>/, () => '<JSONPatch>' + JSON.stringify(visible) + '</JSONPatch>');
  } catch { return code; }
}

function RejectedUpdate({ code, reason, onClose }: { code: string; reason: string; onClose(): void }) {
  return <div className="space-y-2 border-t border-amber-300/25 bg-amber-400/5 px-3 py-2">
    <div className="flex items-center gap-2">
      <strong className="text-amber-300">重 Roll 失败，已保留原结果</strong>
      <button type="button" className="ml-auto shrink-0 px-2 py-1.5 text-dim hover:text-god"
        onClick={onClose}>关闭提示</button>
    </div>
    <p role="status" className="leading-relaxed text-amber-200 [overflow-wrap:anywhere]">{publicMvuText(reason)}</p>
    {!!code.trim() && <>
      <CodeText code={code} label="重 Roll 未应用的 MVU 代码" />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-dim">本次代码未写入存档</span>
        <CopyCode code={code} />
      </div>
    </>}
  </div>;
}

type Receipt = NonNullable<NonNullable<ChatMessage['mvu']>['receipt']>;

// 老存档没有结算报告，导入的记录也可能不完整。避免将原始补丁或模型长文本插入摘要。
const numericCorrection = (s: unknown) => typeof s === 'string' && / → [^（）]+（(?:上限|下限|取整|精度)）$/.test(s);
function ReceiptDetails({ receipt }: { receipt: Receipt }) {
  const lines = (list: string[]) => Array.isArray(list)
    ? list.slice(0, 21).filter(s => typeof s === 'string').map(s => publicMvuText(s).slice(0, 90)) : [];
  const changes = lines(receipt.changes), checks = lines(receipt.checks), gaps = lines(receipt.gaps);
  const repairs = Array.isArray(receipt.repairs) ? receipt.repairs.filter(s => typeof s === 'string').map(publicMvuText) : [];
  const numbers = repairs.filter(numericCorrection);
  const paymentCheck = checks.find(line => line.includes('正文货款 ') && line.includes('余额'));
  if (!changes.length && !checks.length && !gaps.length && !repairs.length) return null;
  const groups = [
    { title: '数值自动修正 · 原值 → 修正值', rows: numbers, color: 'text-god' },
    { title: '本地修复与处理 · 原始代码已保留', rows: repairs.filter(row => !numericCorrection(row)), color: 'text-god' },
    { title: '本轮已写入', rows: changes, color: 'text-god' },
    { title: '待核对 · 仅提示，未自动修改', rows: checks, color: 'text-gold' },
    { title: '结算时的档案空缺', rows: gaps, color: 'text-dim' },
  ];
  return <details className="group border-t border-edge bg-void/25" data-mvu-receipt="">
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2.5 hover:bg-god/5">
      <span className="font-medium text-god">结算报告</span>
      {!!repairs.length && <span className="shrink-0 rounded border border-god/25 bg-god/5 px-1.5 text-god">本地已修复</span>}
      {!!changes.length && <span className="min-w-0 flex-1 truncate text-dim">{changes[0]}</span>}
      {!!checks.length && <span className="rounded border border-gold/30 bg-gold/5 px-1.5 py-0.5 text-gold">待核对 {receiptTotal(checks)}</span>}
      {!checks.length && !!gaps.length && <span className="text-dim">档案有空缺</span>}
      <span aria-hidden="true" className="ml-auto text-dim group-open:rotate-180">▾</span>
      {paymentCheck && <span className="basis-full text-gold leading-relaxed [overflow-wrap:anywhere] group-open:hidden">
        {paymentCheck}
      </span>}
    </summary>
    <div className="space-y-3 px-3 pb-3">
      {groups.map(({ title, rows, color }) => !!rows.length && <section key={title}>
        <h4 className={'mb-1.5 text-xs font-medium ' + color}>{title}</h4>
        <ul className="m-0 grid max-h-72 list-none gap-1.5 overflow-y-auto border-l border-edge pl-3 leading-relaxed [overflow-wrap:anywhere]">
          {rows.map((text, i) => <li key={i}>{text}</li>)}
        </ul>
      </section>)}
    </div>
  </details>;
}

interface Props {
  id: number;
  story: string;
  latest: boolean;
  result: NonNullable<ChatMessage['mvu']>;
  canUndo?: boolean;
  onReRoll?: (id: number, issueIndex?: number, action?: 'repair') => void;
  onRefine?: (id: number) => void;
  onRepairMvu?: (id: number) => void;
  onApplyEditedMvu?: (id: number, code: string, issueIndex?: number, replayOriginal?: string) => Promise<{ ok: boolean; message?: string; issues?: MvuIssue[] }>;
  mvuBlockReason?: string;
}

// 只把自动展开偏好应用到末楼。翻阅历史时不挂载长代码，也不让旧楼随新回复开合。
export default function MvuCode({ id, story, result, latest, canUndo, onReRoll, onRefine, onRepairMvu, onApplyEditedMvu, mvuBlockReason }: Props) {
  const hintId = useId();
  const guardMode = useSettings(s => s.mvuGuardMode);
  const [expandedId, setExpandedId] = useState<number>();
  const expanded = expandedId === id;
  const failure = useMvuRollFailure(s => latest && s.failure?.id === id && !s.failure.action ? s.failure : undefined);
  const [dismissed, setDismissed] = useState<typeof failure>();
  const repairSource = failure && aiRepairInput(id, result, failure);
  const refining = useMvuRollFailure(s => latest && s.refining?.id === id ? s.refining : undefined);
  const refined = Array.isArray(result.refinement?.updates)
    ? result.refinement.updates.filter(v => typeof v === 'string') : [];
  const native = guardMode === 'native';
  const refused = !native && isMvuStoryRefusal(story);
  const canOperate = latest && !refused;
  const [automatic, setAutomatic] = useState(() => latest && autoOpen());
  const [open, setOpen] = useState(automatic || (latest && refused));
  const [saveFailed, setSaveFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [replayDraft, setReplayDraft] = useState<{ original: string; source: string }>();
  const [draftCode, setDraftCode] = useState('');
  const [editGroup, setEditGroup] = useState<{ index: number; source: string; label: string }>();
  const [editError, setEditError] = useState('');
  const [editIssues, setEditIssues] = useState<MvuIssue[]>([]);
  const [location, setLocation] = useState<MvuCodeLocation>();
  const [editBusy, setEditBusy] = useState(false);
  const [autoOpenedKey, setAutoOpenedKey] = useState('');
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const code = typeof result.code === 'string' ? result.code : '';
  const edited = typeof result.appliedCode === 'string' && result.appliedCode !== code;
  const hasCode = !!code.trim();
  const hasApplied = edited && !!result.appliedCode?.trim();
  const rawIssues = Array.isArray(result.issues) ? result.issues : [];
  const canSupply = !hasCode && !!result.separate && !!result.pending && !result.receipt &&
    rawIssues.some(item => item?.code === 'MVU-101');
  // 一起生成也可能只回正文，与独立更新共用变量重算。
  const canRetryMissing = canSupply || (!result.separate && !hasCode && !!result.pending && !result.receipt &&
    rawIssues.some(item => item?.code === 'MVU-100'));
  const candidate = canSupply && failure ? failure.code : '';
  const editorSource = code || candidate;
  const pending = typeof result.pending === 'string' ? publicMvuText(result.pending) : '';
  const problem = useMemo(() => pending && !native && !refused ? envelopeProblem(code, !!result.separate, pending) : undefined,
    [pending, native, refused, code, result.separate]);
  const issues = rawIssues.flatMap((e, index) => e && typeof e.reason === 'string' &&
    typeof e.code === 'string' && typeof e.module === 'string'
    ? [{ ...e, index, reason: publicMvuText(e.reason), module: publicMvuText(e.module) }] : []);
  // 已列出的失败原因由原行播报，避免插入空的 alert，或重复朗读同一条。
  const pendingIssue = pending && !refused ? issues.find(item => item.reason.includes(pending)) : undefined;
  const extraProblem = problem && !pending.includes(problem) ? problem : '';
  const partial = !pending && !!issues.length;
  const info = diagnosisSummary(result, issues.length);
  const excerpts = useMemo(() => expanded && (issues.length || info.review) ? storyLines(story) : [],
    [expanded, issues.length, info.review, story]);
  const patch = useMemo(() => expanded && issues.length ? readIssueRows(code, !!result.separate) : [],
    [expanded, issues.length, code, result.separate]);
  const aiRepair = result.correction?.kind === 'AI 修复';
  const aiApplied = aiRepair && result.correction?.accepted;
  const combined = useMemo(() => open && aiApplied && !pending ? repairOutput(code, result.issues) : undefined,
    [open, aiApplied, pending, code, result.issues]);
  const shownCode = combined ?? (open && result.retry ? mergedPreview(code) : code);
  const status = partial ? '部分应用' : !hasCode && !hasApplied ? '无更新块' : pending ? '未应用'
    : aiApplied ? '已应用 · AI 修复' : edited ? '已应用 · 人工修正'
    : refused && !result.receipt ? '正文拒答'
    : /<JSONPatch>\s*\[\s*\]\s*<\/JSONPatch>\s*<\/UpdateVariable>\s*$/.test(code) ? '已应用 · 无变更' : '已应用';
  const oldNpcFailure = canOperate && !!onRepairMvu && hasCode && !problem &&
    (pending.includes('NPC的字段或编号不正确') || legacySceneFailure(pending));
  const corrected = Array.isArray(result.receipt?.repairs) ? result.receipt.repairs.filter(numericCorrection).length : 0;
  const warning = !!(issues.length || failure || pending || refused || (!hasCode && !hasApplied) || result.receipt?.checks?.length || result.receipt?.gaps?.length);
  const summary = failure ? '重 Roll 失败'
    : issues.length ? (pending ? '未应用' : '部分应用') + ' · ' + issues.length + ' 项待核对'
    : oldNpcFailure ? '未应用 · 可本地核对' : pending ? '未应用 · 待核对' : refused ? '正文拒答'
    : info.review ? '已应用 · ' + info.review + ' 项待核对' : info.gaps ? '已应用 · ' + info.gaps + ' 项空缺'
    : aiApplied ? status
    : info.automatic ? '已应用 · 自动' + result.correction!.kind + '成功'
    : corrected ? '已应用 · 数值修正 ' + corrected + ' 项'
    : edited || result.retry?.manual ? '已应用 · 人工修正'
    : info.local ? '已应用 · 本地修正 ' + info.local + ' 处'
    : info.hasReceipt ? '已应用 · 正常' : status;
  const source = result.separate ? '独立请求' : '随正文生成';
  // 手动模式会自动打开原文。只在有改动或正在校验时保护草稿。
  const dirty = editing && draftCode !== (replayDraft?.source ?? editGroup?.source ?? editorSource);
  const blockReason = mvuBlockReason?.trim() || (dirty || editBusy ? '请先应用或取消正在编辑的 MVU 代码。'
    : failure?.recoveryIncomplete ? '存档尚未恢复完整，请先读档。'
    : !canUndo ? '没有与本楼匹配的重算快照或回退点，无法重 Roll MVU。'
    : !onReRoll ? '当前操作结束后可重 Roll MVU。' : '');
  const canPaste = canOperate && !native && !blockReason && !pending && !result.issues?.length &&
    (hasCode || hasApplied) && !!onApplyEditedMvu && !failure?.recoveryIncomplete;

  const firstIssue = rawIssues.find(issue => issue?.level === '拦截') ?? rawIssues[0] ?? issues[0];

  function repairButton(index?: number) {
    const group = index !== undefined;
    const input = aiRepairInput(id, result, failure, index);
    const reason = blockReason || ('error' in input ? input.error : '');
    return <button type="button" disabled={!!reason} aria-describedby={blockReason ? hintId : undefined}
      title={reason || (group ? '让 AI 根据本组报错修复对应操作，保留其他组' : '让 AI 根据报错修复已生成的 MVU 代码，保留正文')}
      onClick={() => {
        setEditing(false);
        onReRoll?.(id, index, 'repair');
      }}
      className={'shrink-0 bg-god/5 font-medium text-god hover:bg-god/10 disabled:cursor-not-allowed disabled:opacity-40 ' +
        (group ? 'mvu-review-repair min-h-9 rounded border border-god/30 px-2' : 'min-h-10 rounded-r-lg border-l border-edge px-2.5 sm:px-3')}>
      {group ? 'AI 修复此组' : 'AI 修复'}
    </button>;
  }

  function locateIn(next: string, issue?: Partial<MvuIssue>, operation?: number) {
    return locateMvuIssue(next, !!result.separate, issue, operation);
  }

  function openEditor(issue?: Partial<MvuIssue>, operation?: number, replay = false) {
    const next = replay ? failure?.code ?? '' : editorSource;
    setReplayDraft(replay ? { original: code, source: next } : undefined);
    setEditGroup(undefined);
    setDraftCode(next);
    setEditError('');
    setEditIssues([]);
    setLocation(locateIn(next, issue ?? { reason: pending }, operation));
    setEditing(true);
  }

  function editSkipped(item: typeof issues[number]) {
    setReplayDraft(undefined);
    setEditIssues([]);
    setEditError('');
    try {
      const source = retrySelection(result, item.index).draft();
      setEditGroup({ index: item.index, source, label: item.module + ' · 原第 ' + item.indices?.map(i => i + 1).join('、') + ' 条' });
      setDraftCode(source);
      setLocation(locateMvuGroupDraft(source, item));
    } catch (error) {
      setEditGroup(undefined);
      setDraftCode('');
      setEditError(error instanceof Error ? error.message : '无法定位该组。');
    }
    setEditing(true);
  }

  // 保留拦截模式下，本地自动修正无法通过时直接打开定位编辑器，不等玩家再找错误。
  useEffect(() => {
    if (!canOperate || !pending || !hasCode || refused || guardMode !== 'manual' || !onApplyEditedMvu) return;
    const key = id + '|' + pending + '|' + (Array.isArray(result.issues) ? result.issues.length : 0);
    if (autoOpenedKey === key) return;
    setAutoOpenedKey(key);
    setExpandedId(id);
    openEditor(firstIssue, firstIssue?.indices?.[0]);
    // openEditor 只读取本次渲染的原文与错误；用 key 保证同一失败只自动打开一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canOperate, pending, hasCode, refused, guardMode, onApplyEditedMvu, id, result.issues, autoOpenedKey]);

  useEffect(() => {
    const el = editorRef.current;
    if (!editing || !el) return;
    if (editGroup) el.scrollIntoView?.({ block: 'center' });
    if (!location) return;
    try {
      el.focus({ preventScroll: true });
      el.setSelectionRange(location.start, location.end);
      const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
      el.scrollTop = Math.max(0, (location.line - 4) * lineHeight);
      el.scrollLeft = 0;
    } catch { /* 静态预览或受限浏览器不支持选区滚动时保持全文可编辑 */ }
  }, [editing, location, editGroup]);

  async function submitEdit() {
    if (!onApplyEditedMvu || editBusy) return;
    setEditBusy(true);
    try {
      const result = await onApplyEditedMvu(id, draftCode, editGroup?.index, replayDraft?.original);
      if (result.ok) {
        setEditError('');
        setEditIssues([]);
        setEditing(false);
        return;
      }
      const nextIssues = result.issues ?? [];
      const first = nextIssues.find(issue => issue.level === '拦截') ?? nextIssues[0];
      setEditError(result.message || '修改后的代码仍未通过校验。');
      setEditIssues(nextIssues);
      setLocation(locateIn(draftCode, first ?? { reason: result.message ?? '' }, first?.indices?.[0]));
    } catch (error) {
      setEditError(error instanceof Error ? error.message : '修改后的代码仍未通过校验。');
    } finally {
      setEditBusy(false);
    }
  }

  function reloadEditor() {
    setDraftCode(replayDraft?.source ?? editGroup?.source ?? editorSource);
    setEditError('');
    setEditIssues([]);
    setLocation(replayDraft ? undefined : editGroup ? locateMvuGroupDraft(editGroup.source, result.issues?.[editGroup.index])
      : locateIn(editorSource, firstIssue, firstIssue?.indices?.[0]));
  }

  function setPreference(enabled: boolean) {
    try {
      localStorage.setItem(autoOpenKey, enabled ? '1' : '0');
      setAutomatic(enabled);
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  }

  return <div className="mvu-settlement mt-2 min-w-0 rounded-lg border border-edge bg-panel/40 text-xs">
    <div className="mvu-settlement-heading flex items-center" data-warning={warning || undefined}>
    <button type="button" aria-controls={hintId + '-body'} aria-expanded={expanded}
      aria-label={expanded ? '收起 MVU 结算' : '展开 MVU 结算'} aria-describedby={hintId + '-status'}
      onClick={() => setExpandedId(expanded ? undefined : id)}
      className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 text-left hover:bg-god/5 focus-visible:ring-1 focus-visible:ring-god">
      <svg width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.5" fill="none"
        className="shrink-0 text-god" aria-hidden="true"><path d="m10 2 8 4-8 4-8-4zM2 10l8 4 8-4M2 14l8 4 8-4" /></svg>
      <span className="shrink-0 font-medium text-god">MVU 结算</span>
      <span id={hintId + '-status'} role="status" className={'truncate ' + (warning ? 'text-gold' : 'text-dim')}>
        {refining ? '细化中 ' + refining.part + '/' + refining.total : summary + (refined.length ? ' · 已细化 ' + refined.length + ' 项' : '')}
      </span>
      <span className="ml-auto shrink-0 text-dim">{expanded ? '收起' : '展开'}</span>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
        aria-hidden="true" className={'shrink-0 text-god transition-transform ' + (expanded ? 'rotate-180' : '')}>
        <path d="m3 6 5 5 5-5" />
      </svg>
    </button>
    {refining ? <button type="button" className="min-h-10 shrink-0 border-l border-edge px-3 text-gold hover:bg-gold/10"
      onClick={refining.stop}>停止细化</button> :
      canOperate && !pending && (hasCode || hasApplied) && <button type="button"
        className="min-h-10 shrink-0 rounded-r-lg border-l border-edge bg-god/5 px-3 font-medium text-god hover:bg-god/10 disabled:cursor-not-allowed disabled:opacity-40"
        title={onRefine ? '使用 MVU API 细化描述、补充原著人物关系，预览后再应用' : '请先完成当前操作并启用单机 MVU'}
        disabled={!onRefine || editing || !!failure?.recoveryIncomplete} onClick={() => onRefine?.(id)}>细化</button>}
    </div>
    {!expanded && canOperate && canRetryMissing && !hasApplied && !blockReason && !failure?.recoveryIncomplete && (
      <div className="flex flex-wrap items-center gap-2 border-t border-edge px-3 py-1.5">
        <span className="flex-1 min-w-[8rem] leading-relaxed text-dim">正文已保留。变量尚未更新，重试会再次请求模型。</span>
        <button type="button" onClick={() => onReRoll?.(id)}
          className="min-h-9 shrink-0 rounded-md border border-god/40 px-3 text-god hover:bg-god/10">只重试变量</button>
      </div>
    )}
    <div hidden={!expanded} id={hintId + '-body'} className="border-t border-edge">
    {expanded && <MvuDiagnosisPanel result={result} info={info} story={excerpts} latest={latest}
      refused={refused} failed={!!failure} grouped={issues.some(item => !!item.indices?.length)} />}
    {!!refined.length && <details className="border-b border-edge px-3 py-2">
      <summary className="cursor-pointer py-1 text-god">最近细化 · 已补充 {refined.length} 项</summary>
      <ul className="max-h-[40vh] divide-y divide-edge overflow-y-auto">
        {refined.map((text, i) => <li key={i} className="whitespace-pre-wrap py-2 leading-relaxed [overflow-wrap:anywhere]">{text}</li>)}
      </ul>
    </details>}
    {failure && repairSource && <div className="flex flex-wrap items-center gap-2 border-t border-amber-300/25 px-3 py-2 leading-relaxed text-amber-200">
      <span>{'error' in repairSource ? repairSource.error : repairSource.groupOnly
        ? 'AI 修复将使用最近一次重 Roll 的分组代码' : 'AI 修复将使用最近一次重 Roll 的整楼代码'}</span>
      {dismissed === failure && <button type="button" onClick={() => setDismissed(undefined)}
        className="ml-auto min-h-9 shrink-0 rounded border border-edge px-2 text-god hover:bg-god/10">查看重 Roll 结果</button>}
    </div>}
    {failure && dismissed !== failure && <RejectedUpdate code={failure.code} reason={failure.reason}
      onClose={() => setDismissed(failure)} />}
    {(refused || (pending && (extraProblem || !pendingIssue))) && <div role="alert" className="space-y-1 border-t border-gold/20 bg-gold/5 px-3 py-2 leading-relaxed text-gold [overflow-wrap:anywhere]">
      {refused ? <>
        <p>{storyRefusalReason}</p>
        {latest && <p>在回合栏点「重新生成正文」，手机上先展开「本回合操作」。若没有回退点，可读取本轮之前的存档再发送。</p>}
      </> : <>
        {extraProblem && <p>{extraProblem}</p>}
        {!pendingIssue && <p>{pending}</p>}
      </>}
    </div>}
    {result.correction && <section className="border-t border-edge px-3 py-2 text-dim [overflow-wrap:anywhere]">
      <p>{aiRepair ? 'AI 修复' : 'AI ' + result.correction.kind} · {result.correction.accepted ? '已通过预检' : '保留原结果'} · 追加请求 1 次</p>
      <p>{result.correction.reason}</p>
      {!!result.correction.original && <details>
        <summary className="cursor-pointer py-1 text-god">查看{aiRepair ? ' AI 修复' : '自动' + result.correction.kind}前的原始代码</summary>
        <CodeText code={result.correction.original} label={aiRepair ? 'AI 修复前的原始代码' : '自动修复前的原始代码'} />
      </details>}
    </section>}
    {!!issues.length && <section aria-label="MVU 校验结果" className="mvu-review">
      <ul className="m-0 list-none p-0">
        {issues.map(item => {
          const rows = Array.isArray(item.indices) ? item.indices.filter(i => Number.isSafeInteger(i) && i >= 0) : [];
          const soft = item.level === '保留';
          const { title, detail, comparison, paths } = describeIssue(item.reason, rows, patch);
          const canEdit = canOperate && hasCode && onApplyEditedMvu && (!partial || !!rows.length);
          return <li key={item.index}>
            <div className="mvu-review-module">
              <span>{item.module}</span>
              <span className="font-mono text-dim">{item.code}</span>
              <span className={item.level === '拦截' ? 'text-red-400' : 'text-gold'}>
                {soft ? '保留档案 · 跳过子项' : item.level === '跳过' ? '已跳过' : '已拦截'}
              </span>
            </div>
            <div role={pendingIssue === item && !extraProblem ? 'alert' : undefined}>
              <h4>{title}</h4>
              {detail && !comparison && <p className="whitespace-pre-wrap">{detail}</p>}
              {comparison && <dl className="mvu-review-fields">
                <div><dt>原回复</dt><dd>{comparison.original}</dd></div>
                <div><dt>{comparison.label}</dt><dd>{comparison.value}</dd></div>
              </dl>}
              {expanded && <Evidence message={item.reason} story={excerpts} />}
            </div>
            {canOperate && (!!rows.length || canEdit) && <div className="mvu-review-actions">
              {!!rows.length && <>
                <button type="button" disabled={!!blockReason} title={blockReason || '仅请求这一组的修正代码'}
                  aria-describedby={blockReason ? hintId : undefined}
                  onClick={() => onReRoll?.(id, item.index)}>
                  只重算此组
                </button>
                {repairButton(item.index)}
              </>}
              {canEdit && <button type="button" className="mvu-review-edit"
                disabled={partial && !!blockReason} title={partial ? blockReason || '只修改未写入组，无需重新请求变量' : '打开可编辑代码并定位到这一项'}
                aria-describedby={partial && blockReason ? hintId : undefined}
                onClick={() => partial ? editSkipped(item) : openEditor(item, rows[0])}>
                定位并修改
              </button>}
            </div>}
            {item.index === issues.at(-1)?.index && <div className="mvu-review-note">
              <p>{pending ? '本批未写入' : result.correction ? '可用更新已应用' : '其余更新已应用 · 本地处理未额外调用 AI'}</p>
              {canOperate && issues.some(i => i.indices?.length) && <p>
                {partial && '定位并修改只编辑未写入组，无需重新请求变量。'}单组重算会请求一次 AI。确认后按原回退点重放，其他组沿用原代码。本轮之后的面板操作可能回退。
              </p>}
            </div>}
            {!!rows.length || title !== item.reason ? <details className="mvu-review-diagnostic">
              <summary>{rows.length ? '第 ' + rows.map(i => i + 1).join('、') + ' 条指令与' : ''}
                {paths.length ? '完整路径' : '完整原因'}</summary>
              <p className="whitespace-pre-wrap">{item.reason}</p>
              {paths.map((row, i) => <code key={i} data-no-i18n translate="no">
                {row.number}. {row.operation}　{row.path}
              </code>)}
            </details> : null}
          </li>;
        })}
      </ul>
    </section>}
    {latest && expanded && <MvuHistoryScan />}
    <div className="mvu-floor-tools flex flex-wrap items-stretch">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="flex min-w-0 flex-[1_1_8rem] flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-3 py-2.5 text-left hover:bg-god/5">
        <span className="whitespace-nowrap font-mono text-god">MVU 代码</span>
        <span className={refused || pending || (!hasCode && !hasApplied) ? 'text-amber-300' : 'text-slate-300'}>{status}</span>
        <span className={latest ? 'ml-auto hidden text-dim sm:inline' : 'ml-auto text-dim'}>{source}</span>
        <span aria-hidden="true" className="text-dim">{open ? '▴' : '▾'}</span>
      </button>
      {canOperate && <div className="ml-auto flex flex-wrap justify-end">
        <button type="button" disabled={!!blockReason} onClick={() => onReRoll?.(id)}
          aria-describedby={blockReason ? hintId : undefined}
          title={blockReason || '保留本轮正文，重新请求 MVU 变量更新'}
          className="min-h-10 shrink-0 border-l border-edge px-2.5 text-god hover:bg-god/10 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3">
          重 Roll MVU
        </button>
        {repairButton()}
      </div>}
    </div>
    {canOperate && canSupply && onApplyEditedMvu && !editing && <div className="flex flex-wrap items-center gap-2 border-t border-edge px-3 py-2">
      <p className="flex-[1_1_10rem] text-dim">{candidate
        ? '可修改本楼未通过的重算代码。预览确认后再写入，不会重新请求模型。'
        : '独立更新没有返回代码。可粘贴本楼完整的变量回复，校验并预览后再确认。'}</p>
      <button type="button" onClick={() => openEditor(candidate ? { reason: failure?.reason } : undefined)}
        className="min-h-10 rounded-md border border-gold/40 bg-gold/5 px-3 py-2 font-medium text-gold hover:bg-gold/10">
        {candidate ? '修改重算代码' : '粘贴更新代码'}
      </button>
    </div>}
    {canOperate && pending && hasCode && (onRepairMvu || onApplyEditedMvu) && <div className="flex flex-wrap items-center gap-2 border-t border-edge px-3 py-2">
      <p className="flex-[1_1_10rem] text-dim">{native ? '原生模式仍会检查首轮档案是否完整，不对照正文、校验字段锁或修正数值。' : guardMode === 'manual'
        ? '自动夹取后仍有错误。已按当前模式定位到原始代码；可修改后重新校验，也可以只修本地可确定的格式/数值问题。'
        : oldNpcFailure
          ? '这是旧版的人物校验记录。可按原 MVU 回复预览并修复，离场和返场以回复中的标记为准，无需再次生成。'
          : '检查原始代码，确认后才写入。本地处理，不调用 AI。'}</p>
      <span className="flex flex-wrap items-center gap-2">
        {onApplyEditedMvu && <button type="button" onClick={() => openEditor(firstIssue, firstIssue?.indices?.[0])}
          className="min-h-10 rounded-md border border-gold/40 bg-gold/5 px-3 py-2 font-medium text-gold hover:bg-gold/10">
          {guardMode === 'manual' ? '定位错误并人工修改' : '人工修改代码'}
        </button>}
        {!problem && onRepairMvu && <button type="button" onClick={() => onRepairMvu(id)}
          className="min-h-10 rounded-md border border-god/40 bg-god/5 px-3 py-2 font-medium text-god hover:bg-god/10">
          修复并重新应用 MVU
        </button>}
      </span>
    </div>}
    {canPaste && !editing && <div className="flex flex-wrap items-center gap-2 border-t border-edge px-3 py-2">
      <p className="flex-[1_1_10rem] text-dim">可用本楼完整的重算回复替换原结算，无需请求 AI。</p>
      <button type="button" onClick={() => openEditor({ reason: failure?.reason }, undefined, true)}
        className="min-h-10 rounded-md border border-gold/40 bg-gold/5 px-3 py-2 font-medium text-gold hover:bg-gold/10">
        粘贴重算代码
      </button>
    </div>}
    {editing && canOperate && onApplyEditedMvu && <section aria-label="人工修正 MVU" className="space-y-2 border-t border-gold/25 bg-gold/5 px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="text-gold">人工修正 MVU 代码</strong>
        <span className="text-dim" role="status">{location ? '已定位：' + locationText(location) : '未定位到具体字段，可从原文修改。'}</span>
      </div>
      <p className="leading-relaxed text-dim">{replayDraft
        ? '请粘贴本楼完整的 UpdateVariable 更新块。确认后将从本轮行动前重放，之后的手动改动可能回退，请先另存进度。'
        : partial ? editGroup && editGroup.label + '。仅列出待核对操作，请保留原顺序、路径和对象。其他组沿用原代码。' : '数值越界仍会先自动夹取。请修正仍无法通过校验的字段、条目或格式。原始返回不会被覆盖。'}</p>
      {!!editError && <div role="alert" className="space-y-1 rounded border border-red-400/25 bg-red-400/5 px-2.5 py-2 leading-relaxed text-red-300 [overflow-wrap:anywhere]">
        <p>{publicMvuText(editError)}</p>
        {!!editIssues.length && <ul className="m-0 grid list-none gap-1 p-0">
          {editIssues.slice(0, 8).map((item, index) => <li key={index} className="flex flex-wrap items-start gap-2">
            <span className="min-w-0 flex-1">{publicMvuText(item.reason)}</span>
            <button type="button" onClick={() => setLocation(locateIn(draftCode, item, item.indices?.[0]))}
              className="shrink-0 rounded border border-gold/35 px-2 py-1 text-gold hover:bg-gold/10">定位</button>
          </li>)}
        </ul>}
      </div>}
      <textarea ref={editorRef} aria-label="可编辑的 MVU 代码" spellCheck={false} translate="no" data-no-i18n wrap="off"
        value={draftCode} onChange={e => setDraftCode(e.target.value)}
        className="h-64 w-full resize-y rounded border border-edge bg-void p-3 font-mono text-[13px] leading-relaxed text-slate-200 outline-none focus:border-gold/60" />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={reloadEditor} disabled={editBusy}
          className="mr-auto min-h-10 rounded border border-edge px-3 py-2 text-dim hover:border-gold/40 hover:text-gold disabled:opacity-50">{(replayDraft?.source ?? editorSource) ? '还原原文' : '清空草稿'}</button>
        <button type="button" onClick={() => { setEditing(false); setEditError(''); setEditIssues([]); }} disabled={editBusy}
          className="min-h-10 rounded border border-edge px-3 py-2 text-dim hover:border-gold/40 hover:text-gold disabled:opacity-50">取消</button>
        <button type="button" onClick={() => { void submitEdit(); }} disabled={editBusy || (partial && !editGroup)}
          className="min-h-10 rounded border border-gold/45 bg-gold/10 px-3 py-2 font-medium text-gold hover:bg-gold/15 disabled:opacity-50">
          {native ? '预览并应用' : editBusy ? '正在校验…' : '校验并应用'}
        </button>
      </div>
    </section>}
    {!pending && result.receipt && <ReceiptDetails receipt={result.receipt} />}
    {canOperate && blockReason && <p id={hintId} role="status" className="px-3 pb-2 leading-relaxed text-dim [overflow-wrap:anywhere]">
      {blockReason}
    </p>}
    {open && <div className="space-y-2 border-t border-edge px-3 py-2">
      {latest && <div className="text-dim sm:hidden">{source}</div>}
      {combined && <p className="text-dim">修复后合并代码 · 已按原顺序保留正确操作{partial && '，其余待核对项另列'}</p>}
      {hasCode && <CodeText code={shownCode} label={result.retry ? '本次合并代码' : aiApplied ? 'AI 修复后的 MVU 代码' : result.correction?.accepted ? 'MVU 自动修正代码' : 'MVU 原始代码'} />}
      {combined && partial && <details>
        <summary className="cursor-pointer py-2 text-god">查看含待核对项的整楼代码</summary>
        <CodeText code={mergedPreview(code)} label="含待核对项的整楼代码" />
      </details>}
      {edited && typeof result.appliedCode === 'string' && <details>
        <summary className="cursor-pointer py-1.5 text-gold">查看人工修正后的已应用代码</summary>
        <CodeText code={result.appliedCode} label="人工修正后的已应用 MVU 代码" />
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2"><CopyCode code={result.appliedCode} /></div>
      </details>}
      {result.retry && typeof result.retry.response === 'string' && typeof result.retry.original === 'string' &&
        <details><summary className="cursor-pointer py-2 text-god">{aiApplied ? '查看模型原始返回与修复前代码' : '查看分组重算前的代码与' + (result.retry.manual ? '人工修正' : '本次 AI 返回')}</summary>
          <CodeText code={result.retry.response} label={result.retry.manual ? '人工修正' : '本次 AI 返回'} />
          <CodeText code={result.retry.original} label="重算前代码" />
        </details>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {latest && <label className="mr-auto flex cursor-pointer items-center gap-2 py-1.5 text-dim">
          <input type="checkbox" checked={automatic} onChange={e => setPreference(e.target.checked)} />
          展开结算时自动显示代码
        </label>}
        {saveFailed && <span role="status" className="text-amber-300">无法保存本机偏好</span>}
        {hasCode && <CopyCode code={shownCode} />}
      </div>
    </div>}
    </div>
  </div>;
}
