import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { useVariableMode } from '../../store/variableMode';
import { planCast, buildCast } from './cast';
import { nativeCastData, applyNativeCast, validateNativeArchives } from './nativeCast';
import { nativePatch } from './nativePatch';
import { buildMvuSnapshot } from './snapshot';
import { applyMvuPatch } from './protocol';
import { captureContext, projectMvuContext } from './context';
import { prepareMvuSettlement } from './narrative';
import { partition } from './settlementGroups';

const op = (path: string, value: unknown, verb = 'insert') => ({ op: verb, path: '/NPC/' + path, value });
const insert = op('C20/私密档案', { 喜好: '观潮' });
const strength = op('C20/生物强度', 'T1·兵卒');
const actors = () => useNpc.getState().npcs;
const code = (ops: object[]) => '<UpdateVariable><Analysis>Check.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ turnCount: 65, worldName: '轮回乐园', mvuRepaired: undefined });
  useNpc.setState({ npcs: Object.fromEntries(['C20', 'C21'].map((id, i) => [id, {
    ...defaultNpcRecord(id), name: i ? '陈岚' : '叶青', gender: '女' as const, age: '30岁', onScene: true,
    bioStrength: '', realm: '一阶·Lv.2|向导',
  }])) });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it.each(['随正文', '独立更新', '重算'] as const)('%s 的精简档案提示明确空对象与生物强度应按现有键补录', phase => {
  const base = buildMvuSnapshot('问导师');
  const ctx = captureContext(base.data);
  ctx.options.dynamicRules = ctx.options.tieredNpcs = true;
  const prompt = projectMvuContext(base, '问导师', '', phase, ctx).prompt;
  expect(prompt).toContain('已有 NPC 的生物强度与私密档案');
  expect(prompt).toContain('也用 replace，不用 insert');
});

it.each([false, true])('同一回合先标记离场再补入两个旧 NPC 档案及强度，保持序号和原文，宽松 %s', relaxed => {
  const base = buildCast('').data, notes: string[] = [];
  const ops = [op('C20/在场', false, 'replace'), insert, op('C21/私密档案', { 喜好: '听雨' }), strength];
  const raw = structuredClone(ops);
  const after = applyMvuPatch(ops, base, undefined, notes, { relaxed, strict: true, preview: preview => {
    expect(preview.indices).toEqual([4, 12, 17, 20]);
    expect(preview.operations.map(o => o.op)).toEqual(['replace', 'replace', 'replace', 'replace']);
  } }, [4, 12, 17, 20]);
  expect(ops).toEqual(raw);
  expect(notes.map(n => n.split('：')[0])).toEqual(['第13条', '第18条', '第21条']);
  expect(notes.join()).not.toMatch(/听雨|观潮/);
  planCast(base, after, '叶青离开了大厅，陈岚留在原地。')();
  expect(actors().C20).toMatchObject({ onScene: false, privateArchive: { 喜好: '观潮' }, bioStrength: 'T1·兵卒' });
  expect(actors().C21.privateArchive).toMatchObject({ 喜好: '听雨' });
});

function apply(ops: object[], native: boolean) {
  const data = buildCast('').data;
  if (!native) return planCast(data, applyMvuPatch(ops, data), '叶青与我交谈。')();
  nativeCastData(data);
  const { after, errors } = nativePatch(data, ops);
  if (errors.length) throw Error(errors[0]);
  validateNativeArchives(data, after);
  applyNativeCast(data, after);
}
it.each([false, true])('部分旧档只补空，相同值幂等，冲突和锁定不可覆盖，原生 %s', native => {
  useNpc.getState().upsertNpc('C20', { privateArchive: { 当前心事: '等船', 亲密次数: 0 } });
  apply([strength, insert, insert], native);
  apply([strength, insert], native);
  expect(actors().C20.privateArchive).toMatchObject({ 当前心事: '等船', 喜好: '观潮', 亲密次数: 0 });
  for (const change of [
    op('C20/私密档案', { 喜好: '听雨' }), op('C20/私密档案/喜好', '听雨'),
    op('C20/私密档案', { 亲密次数: 1 }), op('C20/生物强度', 'T2·精英'),
  ]) expect(() => apply([change], native)).toThrow();
  useLocks.getState().lock(lkNpcField('C21', 'privateArchive'));
  useLocks.getState().lock(lkNpcField('C21', 'bioStrength'));
  expect(() => apply([op('C21/私密档案', { 喜好: '听雨' })], native)).toThrow();
  expect(() => apply([op('C21/生物强度', 'T1·兵卒')], native)).toThrow();
  expect(actors().C20.privateArchive).toMatchObject({ 喜好: '观潮', 亲密次数: 0 });
});

it('冲突的档案不覆盖，宽松结算保留该人物其他独立变化', () => {
  useNpc.getState().upsertNpc('C20', { privateArchive: { 喜好: '旧记录' } });
  const update = code([op('C20/当前动机', '等待返航', 'replace'), insert, strength]);
  const result = prepareMvuSettlement('叶青转过身，决定等待返航。', { update }, '询问近况', [], { relaxed: true, lenient: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues?.map(i => i.indices)).toEqual([[1]]);
  result.apply!();
  expect(actors().C20).toMatchObject({ motiveNow: '等待返航', privateArchive: { 喜好: '旧记录' }, bioStrength: 'T1·兵卒' });
});

it('同一档案的多条写入与有依赖的阶位、身份或交易仍按组处理', () => {
  const snapshot = buildMvuSnapshot();
  const groups = (...ops: object[]) => partition(ops, snapshot, '', '').groups.map(row => row.indices);
  expect(groups(insert, strength, op('C20/私密档案/喜好', '听雨'))).toEqual([[0, 2], [1]]);
  for (const field of ['阶位', '年龄', '性别', '物品/0/数量']) {
    expect(groups(insert, strength, op('C20/' + field, 1, 'replace'))).toEqual([[0, 1, 2]]);
  }
});

it('不能利用同轮第二个 insert 覆盖先前值或写入保留字段', () => {
  const base = buildMvuSnapshot().data;
  for (const ops of [
    [insert, op('C20/私密档案/喜好', '听雨')], [strength, op('C20/生物强度', 'T2·精英')],
    [op('C20/私密档案', { _编号: 'C21' })], [op('C99/生物强度', 'T1·兵卒')],
    [op('C20/生物强度', '不合法')], [op('C20/私密档案', { 未定义字段: '无' })],
  ]) expect(() => applyMvuPatch(ops, base, undefined, [], { relaxed: true })).toThrow();
});
