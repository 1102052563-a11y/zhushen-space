import { generationLog, reportGenerationFailure } from '../generationDiagnostics';
import { useSettings } from '../../store/settingsStore';
import { repairOutput } from './repairOutput';
import type { ChatMessage } from '../chatMessage';
import { serviceErrorReason } from '../completionStatus';
import { StateTransactionError } from '../stateTransactionCore';
import type { MvuReroll, MvuSettlement, MvuSource } from './narrative';
import { mvuVariableRefusalReason } from './refusal';

// 仅在本次发布期间关联纠错请求，回放和存档都不携带当前窗口的日志编号。
export const correctionTrace = new WeakMap<MvuSource, number>();
export const emptyReplyTrace = new WeakMap<MvuSource, number>();
type Floor = NonNullable<ChatMessage['mvu']>;
type OriginalFloor = Pick<Floor, 'pending' | 'issues' | 'replayId'>;
const floorTrace = new WeakMap<OriginalFloor, number>();
const replayTrace = new WeakMap<MvuReroll, { id: number; original?: number; empty?: number }>();

// 只绑定本窗口实际领到的重放对象，不把日志编号写入存档或跨窗口恢复标志。
export function bindMvuRepairTrace(reroll: MvuReroll, id: number | undefined, floor: Floor) {
  if (reroll.repair && id) replayTrace.set(reroll, { id, original: floorTrace.get(floor) });
}

// 重算预检后还要备份、回退、执行业务规则和写入。回执只交给当前窗口的重放接收器。
export function rerollReceipt(source: MvuSource, floor?: OriginalFloor) {
  const id = source.traceId, empty = emptyReplyTrace.get(source), original = floor && floorTrace.get(floor);
  return {
    bind(reroll: MvuReroll) {
      if (id && !reroll.repair && !reroll.selection?.manual) replayTrace.set(reroll, { id, empty, original });
    },
    failed(error: unknown) { noteReplayFailure(id, error, '写入', '重算'); },
  };
}

// 本地错误可能夹带角色、物品名、自由路径、私密内容或接口原文。只返回已知类别的固定文案。
export function noteMvuRepairFailure(id: number | undefined, cause: unknown, stage: '校验' | '写入' = '校验') {
  noteReplayFailure(id, cause, stage, 'AI 修复');
}

function noteReplayFailure(id: number | undefined, cause: unknown, stage: '校验' | '写入',
  kind: '重算' | 'AI 修复', recovery?: 'restored' | 'failed') {
  const reason = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const detail = /实际消耗|扣除.*归属|扣减依据/.test(reason) ? '扣减物品缺少实际消耗、归属或编号依据'
    : /天赋第\d+项缺等级/.test(reason) ? '首轮建档的主角天赋缺少有效等级'
    : /超出所选范围|操作数量、顺序|遗漏原第/.test(reason) ? '返回的操作数量、路径、顺序或对象与修复范围不符'
    : /没有可写入的操作|操作数组|JSON|UpdateVariable|更新块/.test(reason) ? '返回的操作格式、字段或数量不符合要求'
    : /发生变化|已变化|已改变|快照/.test(reason) ? '请求期间回合或变量已变化'
    : stage === '写入' ? '备份或重放写入未完成' : '本轮变量校验未通过';
  const hint = recovery === 'failed' ? '自动恢复未完成，请先核对重算前备份。'
    : recovery === 'restored' ? '已恢复重算前存档。请展开「MVU 结算」核对。' : '请展开「MVU 结算」核对。';
  noteMvuFailure(id, kind + '未应用。' + detail + '。' + hint, recovery === 'failed' ? '写入' : stage);
}

export class MvuReplayWriteError extends Error {}

export function rejectMvuReplay(reroll: MvuReroll, cause: unknown, recovery?: 'restored' | 'failed') {
  const trace = replayTrace.get(reroll);
  if (!trace) return;
  replayTrace.delete(reroll);
  // 规则报错本身也会提到“写入”，不能据此推断已进入事务。
  const write = cause instanceof MvuReplayWriteError || cause instanceof StateTransactionError;
  noteReplayFailure(trace.id, cause, write ? '写入' : '校验', reroll.repair ? 'AI 修复' : '重算', recovery);
}

export function confirmMvuRecovery(source: MvuSource) {
  confirmTrace(source.correction?.accepted ? source.traceId : emptyReplyTrace.get(source));
}

function confirmTrace(id?: number) {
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

function publishedRepair(floor: Floor) {
  const code = repairOutput(floor.code, floor.issues);
  if (!code) return;
  // 合并内容可能来自正文接口和独立接口。密钥只用于当次过滤，不随日志保留。
  const { api, textApi, mvuApi, apiLibrary } = useSettings.getState();
  const secrets = [api, textApi, mvuApi, ...apiLibrary].flatMap(ep => ep?.apiKey?.split(/[\s,]+/) ?? []);
  return { code, secrets };
}

export function reportMvuSettlement(source: MvuSource, result: MvuSettlement, rolledBack = false, floor?: Floor, rejected?: string) {
  const { pending } = result.plan;
  const issues = result.issues ?? [];
  let traceId = source.traceId;
  if (source.reroll) {
    const trace = replayTrace.get(source.reroll);
    if (!trace) return;
    if (pending || rejected || rolledBack) return rejectMvuReplay(source.reroll,
      rolledBack ? new MvuReplayWriteError(rejected || pending) : rejected || pending);
    replayTrace.delete(source.reroll);
    // 分组重算仍有原楼未选中的问题。整楼重算若产生待核对项，应由本次请求承担。
    if (!issues.length || source.reroll.selection || source.reroll.repair) {
      if (floor && issues.length && trace.original) floorTrace.set(floor, trace.original);
      confirmTrace(trace.empty);
      try {
        const repair = source.reroll.repair;
        generationLog.appliedMvu(trace.id, repair ? '修复' : '重算', !!issues.length, trace.original,
          repair && floor ? publishedRepair(floor) : undefined);
      }
      catch { /* 日志异常不得影响结算。 */ }
      return;
    }
    traceId = trace.id;
  }
  const corrected = source.correction?.accepted;
  if (corrected && !pending && !rolledBack && floor && source.correction?.kind === '纠错') {
    const id = correctionTrace.get(source);
    if (id) {
      try { generationLog.appliedMvu(id, '修复', !!issues.length, undefined, publishedRepair(floor)); }
      catch { /* 日志异常不得影响结算。 */ }
    }
  }
  if (!pending && !issues.length) {
    if (!rolledBack) {
      confirmMvuRecovery(source);
      if (floor && !corrected && traceId && source.update !== undefined) {
        try { generationLog.appliedMvu(traceId, '更新'); }
        catch { /* 日志异常不得影响结算。 */ }
      }
    }
    return;
  }
  // 单组纠错成功后，未选中的旧问题仍归原始请求。预检通过后发生的新冲突归本次纠错请求。
  if (corrected && (rolledBack || pending)) traceId = correctionTrace.get(source) ?? traceId;
  if (floor && traceId) floorTrace.set(floor, traceId);
  if (pending === mvuVariableRefusalReason || pending === serviceErrorReason.mvu) return noteMvuFailure(traceId, pending);
  const first = issues[0];
  // 只引用本地模块和错误码。错误原因可能包含自定义路径、变量内容或服务端消息。
  const detail = first ? ' · ' + first.code + ' · ' + first.module : '';
  const title = pending ? 'MVU 未更新' : 'MVU 有 ' + issues.length + ' 项待核对';
  // 自动纠错前的预检还没有提交可用操作。
  noteMvuFailure(traceId, title + detail + '。请展开「MVU 结算」查看原因。', rolledBack ? '写入' : '校验', !!floor && !pending);
}
