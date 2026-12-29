import { generationLog, reportGenerationFailure } from '../generationDiagnostics';
import { serviceErrorReason } from '../completionStatus';
import type { MvuSettlement, MvuSource } from './narrative';
import { mvuVariableRefusalReason } from './refusal';

// 仅在本次发布期间关联纠错请求，回放和存档都不携带当前窗口的日志编号。
export const correctionTrace = new WeakMap<MvuSource, number>();
export const emptyReplyTrace = new WeakMap<MvuSource, number>();

export function confirmMvuRecovery(source: MvuSource) {
  const id = source.correction?.accepted ? source.traceId : emptyReplyTrace.get(source);
  if (!id) return;
  try {
    const original = generationLog.snapshot().find(row => row.id === id);
    if (original?.problem && !original.recovered) generationLog.recovered([id]);
  } catch { /* 恢复标记仅用于本地展示。 */ }
}

export function noteMvuFailure(traceId: number | undefined, problem: string, stage: '校验' | '写入' = '校验') {
  if (!traceId) return;
  try {
    // 日志已清空或被淘汰时，reportGenerationFailure 会创建新记录。此处只更新仍存在的请求。
    const event = generationLog.snapshot().find(row => row.id === traceId);
    if (!event || (event.problem === problem && event.stage === stage)) return;
    reportGenerationFailure({ traceId, error: problem, stage });
  } catch { /* 诊断订阅者异常不能阻断纠错、正文发布或自动保存。 */ }
}

export function reportMvuSettlement(source: MvuSource, result: MvuSettlement, rolledBack = false) {
  if (source.reroll) return;
  const { pending } = result.plan;
  const issues = result.issues ?? [];
  const corrected = source.correction?.accepted;
  if (!pending && !issues.length) {
    if (!rolledBack) confirmMvuRecovery(source);
    return;
  }
  // 单组纠错成功后，未选中的旧问题仍归原始请求。预检通过后发生的新冲突归本次纠错请求。
  const traceId = (corrected && (rolledBack || pending) && correctionTrace.get(source)) || source.traceId;
  if (pending === mvuVariableRefusalReason || pending === serviceErrorReason.mvu) return noteMvuFailure(traceId, pending);
  const first = issues[0];
  // 只引用本地模块和错误码。错误原因可能包含自定义路径、变量内容或服务端消息。
  const detail = first ? ' · ' + first.code + ' · ' + first.module : '';
  const title = pending ? 'MVU 未更新' : 'MVU 有 ' + issues.length + ' 项待核对';
  noteMvuFailure(traceId, title + detail + '。请展开「MVU 结算」查看原因。', rolledBack ? '写入' : '校验');
}
