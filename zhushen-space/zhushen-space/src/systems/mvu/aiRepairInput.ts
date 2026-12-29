import type { useMvuRollFailure } from '../../store/mvuRollFailure';
import type { ChatMessage } from '../chatMessage';
import { isModelServiceError } from '../completionStatus';
import { isVariableRefusal } from './refusal';
import type { MvuIssue } from './settlementGroups';

type Floor = NonNullable<ChatMessage['mvu']>;
type Failure = ReturnType<typeof useMvuRollFailure.getState>['failure'];
export type AiRepairInput = {
  code: string;
  reason: string;
  issues: MvuIssue[];
  indices?: number[];
  groupOnly?: boolean;
  failedRoll?: boolean;
};

// 同一份选择规则供按钮、确认和实际请求使用。重算失败后楼层已恢复，失败代码只能配同次诊断。
export function aiRepairInput(id: number, floor: Floor, failure: Failure, index?: number): AiRepairInput | { error: string } {
  const failed = failure?.id === id && !failure.action ? failure : undefined;
  if (failed?.recoveryIncomplete) return { error: '请先恢复重算前的备份。' };
  const all = floor.issues ?? [];
  if (!Array.isArray(all) || all.some(item => !item || typeof item.reason !== 'string' ||
    (item.indices !== undefined && !Array.isArray(item.indices)))) return { error: '本楼报错记录不完整。' };
  const selected = index === undefined ? undefined : all[index];
  if (index !== undefined && !selected?.indices?.length) return { error: '该项没有可定位的操作序号。' };
  const useFailure = typeof failed?.code === 'string' && failed.code.trim() && typeof failed.reason === 'string' && failed.reason.trim() &&
    (!selected || selected.indices!.join() === failed.group) ? failed : undefined;
  const code = useFailure?.code ?? floor.code;
  if (typeof code !== 'string' || !code.trim() || isModelServiceError(code) || isVariableRefusal(code))
    return { error: '没有可修复的 MVU 代码，请使用重 Roll MVU。' };
  if (useFailure && !useFailure.group) return { code, reason: useFailure.reason, issues: [], failedRoll: true };
  if (!selected && !useFailure && typeof floor.pending === 'string' && floor.pending.trim()) {
    if (all.some(i => i.code === 'MVU-120') || /请求期间|生成期间|快照不匹配/.test(floor.pending))
      return { error: '行动前快照已变化，请先核对存档。' };
    return { code, reason: floor.pending, issues: all };
  }
  const issues = selected ? [selected] : all.filter(item => item.indices?.length);
  if (!issues.length) return { error: all.length ? '无法定位出错操作，请核对本楼代码。' : '本楼没有待修复的 MVU 报错。' };
  const indices = issues.flatMap(item => item.indices!).sort((a, b) => a - b);
  if (useFailure?.group && useFailure.group !== indices.join()) {
    const target = issues.find(i => i.indices!.join() === useFailure.group);
    if (!target) return { error: '失败的操作序号与当前楼层不匹配，请重新核对。' };
    return { code, reason: useFailure.reason, issues: [target], indices: target.indices, groupOnly: true, failedRoll: true };
  }
  if (indices.some((n, i) => !Number.isSafeInteger(n) || n < 0 || n === indices[i - 1]))
    return { error: '本楼出错操作的序号无效或重叠。' };
  return { code, reason: useFailure?.reason ?? issues.map(i => i.reason).join('；'), issues, indices,
    ...(useFailure && { groupOnly: true, failedRoll: true }) };
}
