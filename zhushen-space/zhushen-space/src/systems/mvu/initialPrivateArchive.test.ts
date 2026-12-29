import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { PRIVATE_ARCHIVE_FIELDS } from '../privateArchive';
import { buildCast, planCast } from './cast';
import { nativeCastData, applyNativeCast, validateNativeArchives } from './nativeCast';
import { nativePatch } from './nativePatch';
import { planLocalProfiles } from './profileFill';
import { applyMvuPatch } from './protocol';
import { withRelaxedMvu } from './relaxed';

const story = '向导林溪来到码头，与船长颜青交谈。';
const person = { 姓名: '林溪', 身份: '向导', 性别: '女', 年龄: '26岁', 形态: '人形' };
const complete = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k,
  k === '处女' ? '是' : /次数|人数|开发|百分比|羞耻度|情欲值/.test(k) ? 0 : '林溪的' + k]));
const add = (data: object) => ({ op: 'insert', path: '/NPC/林溪', value: { ...person, ...data } });
const all = () => useNpc.getState().npcs;

beforeEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useMisc.setState({ turnCount: 1, worldName: '海岸' });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it.each([{}, { 私密档案: { 喜好: '读书' } }, { 私密档案: { ...complete, 喜好: '待补录' } },
  { 私密档案: { ...complete, 喜好: '未知' } }, { 私密档案: { ...complete, 喜好: '已记录' } },
  { 私密档案: { ...complete, 关系定位: 0 } }, { 私密档案: { ...complete, 体态: '正常' } },
  { 私密档案: { ...complete, 私密心声: '无' } },
  { 私密档案: Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, '未知'])) }])(
  '缺档或占位数据在普通、宽松、原生预检均不能生成空壳 %#', data => {
    const before = buildCast('').data;
    const ops = [add(data)];
    const after = applyMvuPatch(ops, before);
    expect(() => planCast(before, after, story)).toThrow(/私密档案/);
    expect(() => withRelaxedMvu(true, () =>
      planCast(before, after, story, false, undefined, undefined, [], []))).toThrow(/私密档案/);
    nativeCastData(before);
    const native = nativePatch(before, ops);
    expect(() => validateNativeArchives(before, native.after)).toThrow(/私密档案/);
    expect(() => applyNativeCast(before, native.after)).toThrow(/私密档案/);
    expect(all()).toEqual({});
    expect(useCharacters.getState().characters).toEqual({});
  });

it('原生模式按整批最终对象校验，后续同轮操作可写入完整档案，旧档不重复首建', () => {
  const before = buildCast('').data;
  nativeCastData(before);
  const { after, errors } = nativePatch(before, [add({}), { op: 'replace', path: '/NPC/林溪/私密档案', value: complete }]);
  expect(errors).toEqual([]);
  validateNativeArchives(before, after);
  expect(all()).toEqual({});
  applyNativeCast(before, after);
  expect(all().C1.privateArchive).toEqual(complete);
  useNpc.getState().upsertNpc('C2', { name: '颜青', gender: '女', age: '35' });
  const prior = buildCast('').data;
  nativeCastData(prior);
  const changed = nativePatch(prior, [{ op: 'replace', path: '/NPC/C2/好感度', value: 3 }]).after;
  validateNativeArchives(prior, changed);
  applyNativeCast(prior, changed);
  expect(all().C2.favor).toBe(3);
});

it('普通档案自动容错不能剥掉性别、年龄或私密档案来创建缺档人物', () => {
  for (const data of [{}, { 私密档案: { 喜好: '读书' } }]) {
    const code = JSON.stringify([add({ ...data, 性格: '沉稳' })]);
    expect(() => planLocalProfiles(code, code, story)).toThrow(/私密档案/);
  }
  expect(all()).toEqual({});
  const code = JSON.stringify([add({ 私密档案: complete, HP: 123 })]);
  const plan = planLocalProfiles(code, code, story);
  expect(plan.preview.skipped?.join()).toContain('HP');
  plan.commit();
  expect(all().C1).toMatchObject({ name: '林溪', age: '26岁', gender: '女', privateArchive: complete });
});

it.each([{ 性别: '男' }, { 形态: '非人形' }, { 形态: '兽形' }])(
  '不符合条件的新角色不会被要求生成私密档案 %#', data => {
    const before = buildCast('').data;
    planCast(before, applyMvuPatch([add(data)], before), story)();
    expect(all().C1.privateArchive).toBeUndefined();
  });

it.each([{ 年龄: '未知' }, { 年龄: '16岁' }, { 年龄: '' }])(
  '女性人形新角色不因年龄跳过私密档案首建 %#', data => {
    const before = buildCast('').data;
    expect(() => planCast(before, applyMvuPatch([add(data)], before), story)).toThrow(/私密档案/);
  });
