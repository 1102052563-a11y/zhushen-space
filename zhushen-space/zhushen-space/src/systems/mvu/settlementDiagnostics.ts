import { generationLog, reportGenerationFailure } from '../generationDiagnostics';
import type { ChatMessage } from '../chatMessage';
import { serviceErrorReason } from '../completionStatus';
import type { MvuReroll, MvuSettlement, MvuSource } from './narrative';
import { mvuVariableRefusalReason } from './refusal';

// 仅在本次发布期间关联纠错请求，回放和存档都不携带当前窗口的日志编号。
export const correctionTrace = new WeakMap<MvuSource, number>();
export const emptyReplyTrace = new WeakMap<MvuSource, number>();
type Floor = NonNullable<ChatMessage['mvu']>;
const floorTrace = new WeakMap<Floor, number>();
const repairTrace = new WeakMap<MvuReroll, { id: number; original?: number }>();

// 只绑定本窗口实际领到的重放对象，不把日志编号写入存档或跨窗口恢复标志。
export function bindMvuRepairTrace(reroll: MvuReroll, id: number | undefined, floor: Floor) {
  if (reroll.repair && id) repairTrace.set(reroll, { id, original: floorTrace.get(floor) });
}

// 本地错误可能夹带角色、物品名、自由路径、私密内容或接口原文。只返回已知类别的固定文案。
export function noteMvuRepairFailure(id: number | undefined, cause: unknown, stage: '校验' | '写入' = '校验') {
  const reason = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const detail = /实际消耗|扣除.*归属|扣减依据/.test(reason) ? '扣减物品缺少实际消耗、归属或编号依据'
    : /天赋第\d+项缺等级/.test(reason) ? '首轮建档的主角天赋缺少有效等级'
    : /超出所选范围|操作数量、顺序|遗漏原第/.test(reason) ? '返回的操作数量、路径、顺序或对象与修复范围不符'
    : /没有可写入的操作|操作数组|JSON|UpdateVariable|更新块/.test(reason) ? '返回的操作格式、字段或数量不符合要求'
    : /发生变化|已变化|已改变|快照/.test(reason) ? '请求期间回合或变量已变化'
    : stage === '写入' ? '备份或重放写入未完成' : '本轮变量校验未通过';
  noteMvuFailure(id, 'AI 修复未应用。' + detail + '。请展开「MVU 结算」核对。', stage);
}

export function rejectMvuRepair(reroll: MvuReroll, cause: unknown) {
  const trace = repairTrace.get(reroll);
  if (trace) noteMvuRepairFailure(trace.id, cause, cause instanceof Error && /写入|事务/.test(cause.message) ? '写入' : '校验');
}

export function confirmMvuRecovery(source: MvuSource) {
  const id = source.correction?.accepted ? source.traceId : emptyReplyTrace.get(source);
  if (!id) return;
  try {
    const original = generationLog.snapshot().find(row => row.id === id);
    if (original?.problem && !original.recovered) generationLog.recovered([id]);
  } catch { /* 恢复标记仅用于本地展示。 */ }
}

export function noteMvuFailure(traceId: number | undefined, problem: string, stage: '校验' | '写入' = '校验', partialMvu = false) {
  if (!traceId) return;
  try {
    // 日志已清空或被淘汰时，reportGenerationFailure 会创建新记录。此处只更新仍存在的请求。
    const event = generationLog.snapshot().find(row => row.id === traceId);
    if (!event || (event.problem === problem && event.stage === stage && !!event.mvuResult === partialMvu)) return;
    reportGenerationFailure({ traceId, error: problem, stage, partialMvu });
  } catch { /* 诊断订阅者异常不能阻断纠错、正文发布或自动保存。 */ }
}

export function reportMvuSettlement(source: MvuSource, result: MvuSettlement, rolledBack = false, floor?: Floor) {
  const { pending } = result.plan;
  const issues = result.issues ?? [];
  if (source.reroll) {
    const trace = repairTrace.get(source.reroll);
    if (!trace) return;
    if (pending || rolledBack) return rejectMvuRepair(source.reroll, pending);
    if (floor && issues.length && trace.original) floorTrace.set(floor, trace.original);
    try { generationLog.appliedMvuRepair(trace.id, !!issues.length, trace.original); }
    catch { /* 日志异常不得影响结算。 */ }
    return;
  }
  const corrected = source.correction?.accepted;
  if (!pending && !issues.length) {
    if (!rolledBack) confirmMvuRecovery(source);
    return;
  }
  // 单组纠错成功后，未选中的旧问题仍归原始请求。预检通过后发生的新冲突归本次纠错请求。
  const traceId = (corrected && (rolledBack || pending) && correctionTrace.get(source)) || source.traceId;
  if (floor && traceId) floorTrace.set(floor, traceId);
  if (pending === mvuVariableRefusalReason || pending === serviceErrorReason.mvu) return noteMvuFailure(traceId, pending);
  const first = issues[0];
  // 只引用本地模块和错误码。错误原因可能包含自定义路径、变量内容或服务端消息。
  const detail = first ? ' · ' + first.code + ' · ' + first.module : '';
  const title = pending ? 'MVU 未更新' : 'MVU 有 ' + issues.length + ' 项待核对';
  // 自动纠错前的预检还没有提交可用操作。
  noteMvuFailure(traceId, title + detail + '。请展开「MVU 结算」查看原因。', rolledBack ? '写入' : '校验', !!floor && !pending);
}
