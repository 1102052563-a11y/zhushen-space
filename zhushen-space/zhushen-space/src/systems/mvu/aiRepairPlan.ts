import { useMvuRollFailure } from '../../store/mvuRollFailure';
import type { ChatMessage } from '../chatMessage';
import { rejectedRepair, requestAiRepair } from './aiRepair';
import { aiRepairInput, type AiRepairInput } from './aiRepairInput';
import { object } from './contextRows';
import { readMvuEnvelope } from './envelope';
import { mvuGuardMode, mvuGuardOptions } from './guardMode';
import { depletionPath, retainNewNpcArchive, retrySelection, sameJson } from './moduleRetry';
import type { MvuBaseline, MvuReroll } from './narrative';
import { nativePatch, readNativePatch } from './nativePatch';
import { parseMvuReply } from './protocol';
import { publicMvuPath } from './publicPaths';
import { bindMvuRepairTrace, noteMvuRepairFailure } from './settlementDiagnostics';
import { pathOf } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';
import { snapshotConflict } from './snapshotGuard';
import { replayConflict, type ReplayProfiles } from './replayProfiles';

type Floor = NonNullable<ChatMessage['mvu']>;
type Candidate = Pick<MvuReroll, 'code' | 'selection' | 'repair'>;

// 预检拒绝时不会触发回退，不能用未执行的回复覆盖楼层或重算记录。
// 信息只随本楼行动前快照存活。不同组分开，整楼修复也有独立的记录。
const preflight = new WeakMap<MvuBaseline, {
  floor: Floor; signature: string; live: MvuBaseline;
  failure: ReturnType<typeof useMvuRollFailure.getState>['failure'];
  groups: Map<string, ReturnType<typeof rejectedRepair>>;
}>();

// 多个出错组可以合并请求一次。把不属于目标的原操作留在本地，仍用模块重算的身份、路径和顺序校验。
function repairGroups(floor: Floor, request: AiRepairInput) {
  const { indices, issues } = request;
  if (!indices) return;
  const other = floor.issues!.filter(i => !issues.includes(i));
  const target = issues.length === 1 ? issues[0] : {
    ...issues[0], module: '待核对的模块', reason: request.reason, indices,
  };
  return retrySelection({ ...floor, issues: [target, ...other] }, 0);
}

// 仅纠正原本已清零、修复却留 1 的同一条指令。正文必须明确点名主角用尽整堆。
// 不从备注或玩家计划推断，也不追加指令。合并后仍要核验本轮用量、收据、交易及锁。
function keepConfirmedRemoval(request: AiRepairInput, code: string, separate: boolean, before: MvuBaseline, story: string) {
  if (!/用[光完尽]|耗[尽光]|喝光|吃光|饮尽/.test(story)) return code;
  let original: unknown;
  try { original = readMvuEnvelope(request.code, separate ? 'separate' : 'joint').patch; }
  catch { return code; }
  const rows = readMvuEnvelope(code, 'separate').patch;
  if (!Array.isArray(original) || !Array.isArray(rows)) return code;
  const expected = original;
  const inventory = object(before.data.背包);
  let changed = false;
  for (const [i, row] of rows.entries()) {
    const op = object(row);
    if (op.op !== 'replace' || op.value !== 1 || Object.keys(op).length !== 3) continue;
    const base = depletionPath(expected[request.groupOnly ? i : request.indices?.[i] ?? i], before.data);
    if (!base || publicMvuPath(pathOf(row)) !== base + '/数量') continue;
    const name = object(inventory[base.split('/')[2]]).名称;
    if (typeof name !== 'string' || !name || Object.values(inventory).filter(it => object(it).名称 === name).length !== 1) continue;
    const sentences = story.match(/[^。！？!?；;\n]+[？?]?/gu)?.filter(s => s.includes(name)) ?? [];
    if (sentences.length !== 1 || /[？?]|剩下|仍有|还剩|留下|保留/.test(sentences[0])) continue;
    const text = sentences[0].trim().replace(name, '◆');
    if (!/^(?:你|我|主角|契约者)(?:已经?|终于)?(?:(?:把|将)(?:全部的?|所有的?)?◆(?:全部|彻底|都)?(?:用[光完尽]|(?:消)?耗[光尽]|喝光|吃光|饮尽)了?|(?:用[光完尽]|(?:消)?耗[光尽]|喝光|吃光|饮尽)了?(?:全部的?|所有的?)?◆)$/.test(text)) continue;
    rows[i] = { op: 'remove', path: base };
    changed = true;
  }
  return changed ? '<UpdateVariable><Analysis>物品用尽</Analysis><JSONPatch>' + JSON.stringify(rows) +
    '</JSONPatch></UpdateVariable>' : code;
}

// 能读出原操作时，防止模型通过删除未报错的操作来让整楼通过。格式损坏仍允许修复。
function checkCoverage(request: AiRepairInput, code: string, separate: boolean, before: MvuBaseline) {
  const key = (op: unknown) => depletionPath(op, before.data) ?? publicMvuPath(pathOf(op));
  let original: unknown;
  try { original = readMvuEnvelope(request.code, separate ? 'separate' : 'joint').patch; }
  catch { return; }
  if (!Array.isArray(original)) return;
  const next = readMvuEnvelope(code, 'separate').patch;
  if (!Array.isArray(next)) throw Error('修复结果未提供完整的操作数组。');
  // 整楼被拦截时，仍可能带有可精确定位的逐项错误。仅检查路径会让同路径的
  // 已确认收支被改值、调序或重复执行。此时原位保护其余操作，键顺序不影响比较。
  const reason = [request.reason, ...request.issues.map(i => i.reason)].join(' ');
  const flagged = new Set(request.issues.flatMap(i => i.indices ?? []));
  for (const m of reason.matchAll(/JSONPatch\s*第\s*(\d+)\s*条/g)) flagged.add(Number(m[1]) - 1);
  if (flagged.size && [...flagged].every(i => Number.isSafeInteger(i) && i >= 0 && i < original.length)) {
    if (original.length !== next.length) throw Error('修复结果改变原操作数量，请保留原顺序逐条修复。');
    original.forEach((op, i) => {
      if (!flagged.has(i) && !sameJson(op, next[i]))
        throw Error('修复结果改动未报错的原第 ' + (i + 1) + ' 条操作，请核对后重试。');
    });
    return;
  }
  const count = new Map<string, number>();
  for (const op of next) {
    const path = key(op);
    count.set(path, (count.get(path) ?? 0) + 1);
  }
  for (const m of reason.matchAll(/第\s*(\d+)\s*条/g)) flagged.add(Number(m[1]) - 1);
  original.forEach((op, i) => {
    const path = key(op);
    if (!path || flagged.has(i) || reason.includes(path)) return;
    const available = count.get(path);
    if (!available) throw Error('修复结果遗漏原第 ' + (i + 1) + ' 条操作，请核对后重试。');
    count.set(path, available - 1);
  });
}

function restoreOriginalArchives(request: AiRepairInput, code: string, separate: boolean) {
  let original: unknown;
  try { original = readMvuEnvelope(request.code, separate ? 'separate' : 'joint').patch; }
  catch { return code; }
  const rows = readMvuEnvelope(code, 'separate').patch;
  if (!Array.isArray(original) || !Array.isArray(rows) || original.length !== rows.length) return code;
  const prior = original;
  const next = rows.map((row, i) => retainNewNpcArchive(prior[i], row));
  if (next.every((row, i) => row === rows[i])) return code;
  return '<UpdateVariable><Analysis>保留原始人物档案</Analysis><JSONPatch>' + JSON.stringify(next) +
    '</JSONPatch></UpdateVariable>';
}

function checkWhole(code: string, before: MvuBaseline) {
  const policy = mvuGuardOptions(true);
  let count = 0;
  if (policy.native) {
    const { patch, errors } = nativePatch(before.data, readNativePatch(code, true));
    if (errors.length) throw Error(errors[0]);
    count = patch.operations.length;
  } else {
    parseMvuReply(code, before.data, undefined, undefined, { ...policy, separate: true,
      preview: patch => { count = patch.operations.length; } });
  }
  if (!count) throw Error('修复结果没有可写入的操作。');
}

export function planAiRepair(id: number, floor: Floor, index?: number) {
  const guard = mvuGuardMode();
  const { failure, history } = useMvuRollFailure.getState();
  const selection = aiRepairInput(id, floor, failure, index);
  if ('error' in selection) throw Error(selection.error);
  const request = selection;
  if (request.failedRoll && history && (history.id !== id || history.replayId !== floor.replayId))
    throw Error('失败记录与本楼不匹配，请重新核对。');
  const groups = repairGroups(floor, request);
  const original = floor.code, replayId = floor.replayId, pending = floor.pending;
  const issues = JSON.stringify(floor.issues);
  const current = (live?: Floor) => !!live && live.code === original && live.replayId === replayId &&
    live.pending === pending && JSON.stringify(live.issues) === issues && guard === mvuGuardMode() &&
    useMvuRollFailure.getState().failure === failure;
  const scope = request.indices
    ? '只替换第 ' + request.indices.map(i => i + 1).join('、') + ' 条操作，其他操作沿用原代码。'
    : '保留本楼正文、选项和配图，只修正变量代码。';
  const source = request.failedRoll ? '上次重算失败的' + (request.groupOnly ? '分组' : '整楼') : '本楼的';
  const desc = '将把' + source +
    ' MVU 代码、对应报错、行动前变量和本轮剧情交给 MVU 接口修复一次，可能产生费用。' + scope +
    '通过校验后从行动前重放，后续私信、交易和手动改动可能回退。重放前会备份，失败时自动恢复。';
  let acceptedTrace: number | undefined;
  async function run(before: MvuBaseline, input: string, narrative: string, signal: AbortSignal,
    valid: () => boolean, profiles?: ReplayProfiles): Promise<Candidate | undefined> {
    const live = buildMvuSnapshot(input);
    const signature = JSON.stringify([id, replayId, guard, original, pending, issues, input, narrative, before.rules, before.data]);
    const group = request.indices?.join() ?? 'whole';
    const prior = preflight.get(before);
    const rejected = prior?.floor === floor && prior.signature === signature && prior.failure === failure &&
      !snapshotConflict(prior.live, live) ? prior.groups : new Map<string, ReturnType<typeof rejectedRepair>>();
    const { code, traceId } = await requestAiRepair(before, input, narrative, request, signal, groups?.paths, rejected.get(group));
    if (signal.aborted) return;
    let checking = false;
    try {
      if (!valid()) throw Error('回合或待修复的代码已变化，请重新确认。');
      const conflict = replayConflict(live, buildMvuSnapshot(input), profiles);
      if (conflict) throw Error('请求期间游戏状态发生变化，涉及 ' + conflict);
      checking = true;
      const separate = !!request.failedRoll || !!floor.separate;
      const part = groups ? groups.repairPart(code, guard === 'relaxed') :
        guard === 'relaxed' ? restoreOriginalArchives(request, code, separate) : code;
      const fixed = guard === 'native' ? part : keepConfirmedRemoval(request, part, separate, before, narrative);
      if (!groups) {
        checkWhole(fixed, before);
        checkCoverage(request, fixed, separate, before);
      }
      const result: Candidate = groups ? groups.combine(fixed, before.data, { ...mvuGuardOptions(true), aiRepair: true }) : { code: fixed };
      if (result.selection) result.selection.response = code;
      preflight.delete(before);
      acceptedTrace = traceId;
      return { ...result, repair: { original: request.code, reason: request.reason } };
    } catch (error) {
      if (checking) {
        rejected.set(group, rejectedRepair(code, error, groups?.paths));
        preflight.set(before, { floor, signature, failure, live, groups: rejected });
      }
      noteMvuRepairFailure(traceId, error);
      throw error;
    }
  }
  return { current, desc, run,
    bind(reroll: MvuReroll) { bindMvuRepairTrace(reroll, acceptedTrace, floor); },
    failed(error: unknown) { noteMvuRepairFailure(acceptedTrace, error, '写入'); },
  };
}
