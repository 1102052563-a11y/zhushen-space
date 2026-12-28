import { readMvuEnvelope } from './envelope';
import { initialArchiveFields } from './castProfile';
import { expandFillOperation } from './fillAliases';
import { repairNpcItems } from './npcItemTypes';
import { publicMvuOperation, publicMvuText } from './publicPaths';
import { patchLabel } from './protocol';

type Kind = 'batch' | 'single';
type Candidate = { op: unknown; index: number; problem?: string };
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

// 新人物在协议中是一条操作。缺少身份、姓名证据或携带其他人物编号时整人拒绝。
// 自动修复和预览时先验证本人，再单独试算每个可选字段和每件装备，保留同组合法条目。
function salvageNewcomer(entry: Candidate, verify: (candidate: Candidate) => void, skipped: string[]) {
  const { index, op } = entry;
  if (!isRow(op) || op.op !== 'insert' || op.path !== '/新增NPC/-' || Object.keys(op).length !== 3 || !isRow(op.value)) return;
  const { 姓名, 身份, ...optional } = op.value;
  if (!姓名 || !身份 || Object.keys(optional).some(key => /^(?:_|id$|uid$|编号|主人|人物编号|在场|状态|死亡|归属)/i.test(key) ||
    ['constructor', 'prototype'].includes(key))) return;
  // 不可先用姓名、身份建出空壳，再以“可选字段无效”为由丢弃首建资格或私密档案。
  const value: Row = { 姓名, 身份 };
  for (const key of initialArchiveFields) if (Object.hasOwn(optional, key)) {
    value[key] = optional[key];
    delete optional[key];
  }
  const keys = Object.entries(optional);
  if (!keys.length || keys.reduce((n, [, v]) => n + (Array.isArray(v) ? v.length + 1 : 1), 0) > 80) return;
  const candidate = { index, op: { ...op, value } };
  try { verify(candidate); } catch { return; }
  const rejected: string[] = [];
  for (const [key, input] of keys) {
    const list = ['新增物品', '新增技能', '新增天赋'].includes(key) && Array.isArray(input);
    const items = list ? input as unknown[] : [input];
    const kept: unknown[] = [];
    for (const [i, child] of items.entries()) {
      value[key] = list ? [...kept, child] : child;
      try { verify(candidate); if (list) kept.push(child); }
      catch (error) {
        const path = '/新增NPC/-/' + key + (list ? '/' + i : '');
        rejected.push(issue({ index, op: { path } }, error));
        if (kept.length) value[key] = [...kept];
        else delete value[key];
      }
    }
  }
  if (!rejected.length) return;
  skipped.push(...rejected);
  return candidate;
}

function issue(candidate: Candidate, error: unknown) {
  const reason = error instanceof Error ? publicMvuText(error.message) : '操作无法验证';
  return patchLabel(candidate.index, candidate.op) + '，' +
    reason.replace(/^MVU (?:人物|变量)更新失败：/, '').replace(/^JSONPatch 第\d+条 [^，]*，/, '');
}

// 严格校验未通过后，自动修复和预览均保留已通过的前缀，
// 将后面的区间二分，逐步定位冲突。每次都在同一份只读快照上试算，绝不调用写入函数。
export function selectFillCandidates<T>(code: string, kind: Kind, manual: boolean, names: Record<string, string>,
  build: (input: string) => T, satisfied?: Set<string>) {
  const raw = readMvuEnvelope(code, 'strict').patch;
  if (!Array.isArray(raw)) throw Error('需要完整的补全操作数组。');
  const candidates: Candidate[] = [], fixes: string[] = [], skipped: string[] = [];
  for (const [index, value] of raw.entries()) {
    const batch = expandFillOperation(value, kind, names);
    for (const note of batch.notes) fixes.push('第' + (index + 1) + '条 · ' + note);
    for (const op of batch.operations) {
      // 只略过本次明确已达标的、未锁定的本人追加组。其他路径仍按原权限校验。
      if (isRow(op) && op.op === 'insert' && typeof op.path === 'string' && satisfied?.has(op.path) &&
          Object.keys(op).length === 3 && isRow(op.value) && typeof op.value.名称 === 'string') {
        skipped.push(patchLabel(index, op) + '，该类数量已达标，不重复增加。');
      } else {
        const fixed = repairNpcItems(op, message => fixes.push('第' + (index + 1) + '条 · ' + message));
        candidates.push({ index, op: fixed, problem: batch.problem });
      }
    }
  }
  if (skipped.length) fixes.push('已排除 ' + skipped.length + ' 条无需追加的达标项目。');
  const original = !fixes.length && candidates.every(({op, index}) => op === raw[index]);
  function test(list: Candidate[]) {
    const rejected = list.find(entry => entry.problem);
    if (rejected) throw Error(rejected.problem);
    // 重新排版可能把超出 JS 范围的数字变成 null。不得对其作降级解释。
    const normalized = list === candidates && original ? code
      : code.replace(/<JSONPatch>[\s\S]*?<\/JSONPatch>/, () => '<JSONPatch>' +
        JSON.stringify(list.map(entry => entry.op), (_, v) => {
          if (typeof v === 'number' && !Number.isFinite(v)) throw Error('数值超出范围');
          return v;
        }) + '</JSONPatch>');
    return { code: normalized, plan: build(normalized) };
  }
  // 仅将已通过校验的副本改写为公共路径。原始回包留给诊断，试算和提交始终使用内部路径。
  function result(list: Candidate[]) {
    const { plan, code: normalized } = test(list);
    const visible = normalized.replace(/<JSONPatch>[\s\S]*?<\/JSONPatch>/, () => '<JSONPatch>' +
      JSON.stringify(list.map(({ op }) => isRow(op) ? publicMvuOperation(op) : op)) + '</JSONPatch>');
    return { code: visible, plan, fixes: fixes.map(publicMvuText), skipped: skipped.map(publicMvuText) };
  }
  try {
    return result(candidates);
  } catch (error) {
    if (!candidates.length) throw error;
    if (candidates.length > 512) throw Error('补档操作超过 512 条，无法安全拆分。');
  }

  const accepted: Candidate[] = [];
  function visit(start: number, end: number) {
    const range = candidates.slice(start, end);
    try {
      test(accepted.concat(range));
      accepted.push(...range);
    } catch (error) {
      if (range.length > 1) {
        const mid = start + Math.floor(range.length / 2);
        visit(start, mid);
        visit(mid, end);
        return;
      }
      const reason = issue(range[0], error);
      if (!manual) throw Error(reason);
      if (kind === 'batch') {
        const recovered = salvageNewcomer(range[0], candidate => test([...accepted, candidate]), skipped);
        if (recovered) { accepted.push(recovered); return; }
      }
      skipped.push(reason);
    }
  }
  visit(0, candidates.length);
  if (!accepted.length) {
    const more = skipped.length > 5 ? '，另有 ' + (skipped.length - 5) + ' 条未通过' : '';
    throw Error('没有可写入的操作。' + skipped.slice(0, 5).join('。') + more);
  }
  fixes.push('保留 ' + accepted.length + ' 条通过校验的操作，排除 ' + skipped.length + ' 条不适用的操作。');
  return result(accepted);
}
