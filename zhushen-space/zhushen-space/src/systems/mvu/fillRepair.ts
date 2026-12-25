import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { runStateTransaction } from '../stateTransaction';
import type { Data } from './castFields';
import { selectFillCandidates } from './fillCandidates';
import { normalizeFillEnvelope } from './fillEnvelope';
import { publicMvuOperation } from './publicPaths';
import type { PatchContext, VerifiedPatch } from './protocol';

export type LocalFill = { code: string; fromFailure: boolean; minimumOnly?: boolean };
type Failure = NonNullable<ReturnType<typeof useMvuRollFailure.getState>['failure']>;
type Guard = () => boolean;
type State = {
  satisfied?: Set<string>; sceneNames?: Record<string, string>;
  data: { 在场NPC: Record<string, Data>; 主角?: Data }; unchanged: Guard;
};
const origins = new WeakMap<Failure, { narrative: string; unchanged: Guard }>();
const changed = '人物、档案锁或世界已变化，请核对当前档案后重新补全。';

// E1 等编号仅在这次请求的档案快照内有效。关闭诊断后不再保留快照。
export function rememberFillFailure(id: number, code: string, reason: string, narrative: string, unchanged?: Guard, npcId?: string) {
  const failure: Failure = { id, code, reason, action: 'fill', ...(npcId ? { npcId } : {}) };
  if (code && unchanged) origins.set(failure, { narrative, unchanged });
  useMvuRollFailure.setState({ failure });
}

export function checkFillSource(failure: Failure | undefined, id: number, narrative: string, npcId?: string) {
  const origin = failure && origins.get(failure);
  if (!failure || !origin || failure.action !== 'fill' || failure !== useMvuRollFailure.getState().failure ||
      failure.id !== id || failure.npcId !== npcId || origin.narrative !== narrative)
    throw Error('补全返回与本楼或所选人物不匹配，请重新核对。');
  if (!origin.unchanged()) throw Error(changed);
  return failure.code;
}

function describe({ operations }: VerifiedPatch, actors: Record<string, Data>) {
  return operations.map(op => {
    if (op.op !== 'replace' && op.op !== 'insert') throw Error('补全只允许填空和追加。');
    const [, group, id, key, index] = op.path.split('/');
    const npc = group === '在场NPC' && Object.hasOwn(actors, id) ? actors[id] : undefined;
    const entry = key === '补充说明' ? (npc?._待详述 as Record<string, Data>)?.[index] : undefined;
    const target = npc ? String(npc.姓名) + (entry ? ' · ' + entry.名称 : '') + ' · ' : '';
    const visible = publicMvuOperation(op);
    return target + String(visible.path) + ' → ' + JSON.stringify(visible.value);
  });
}

// 生成和手动修复最终都经过相同的严格协议、补档白名单和事务。预览绝不执行 apply。
export function planFill<T extends { count: number }>(raw: string, state: State, kind: 'batch' | 'single',
  build: (code: string, context?: PatchContext) => { outcome(): T; summaries?: string[]; apply?: () => void }, original?: string, automatic = false) {
  const manual = original !== undefined;
  const { code: envelope, repairs } = normalizeFillEnvelope(raw, manual || automatic);
  const fixes = [...repairs];
  if (manual && raw !== original) fixes.unshift('使用修改后的副本，原始返回已保留。');
  const actors = state.data.在场NPC;
  const names = state.sceneNames ?? Object.fromEntries(Object.entries(actors).map(([key, row]) => [key, String(row.姓名)]));
  if (state.data.主角?.姓名) names.B1 = String(state.data.主角.姓名);
  const result = selectFillCandidates(envelope, kind, manual || automatic, names, input => {
    let updates: string[] = [];
    const plan = build(input, manual ? {
      preview(patch) { updates = describe(patch, actors); },
    } : undefined);
    return { ...plan, updates };
  }, state.satisfied);
  const { code, skipped, plan: { outcome, apply, updates, summaries } } = result;
  fixes.push(...result.fixes);
  if (manual && !fixes.length) fixes.push('已在本地核对更新块和操作路径。');
  if (manual && summaries) updates.push(...summaries);
  const exclusions = skipped.length ? { skipped } : {};
  let used = false;
  return { preview: { fixes, updates, ...exclusions }, commit() {
    if (used || !state.unchanged()) throw Error(changed);
    used = true;
    if (apply) runStateTransaction(kind === 'batch' ? 'MVU 补全档案' : 'MVU 补录人物能力与装备', apply);
    return { code: original ?? raw, ...outcome(), ...exclusions, ...(manual ? { localRepair: true } : {}),
      ...(fixes.length ? { repairedCode: code, repairs: fixes } : {}) };
  } };
}
