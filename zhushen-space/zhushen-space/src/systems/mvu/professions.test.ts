import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useCharacters } from '../../store/characterStore';
import { useSubProfTree } from '../../store/subProfTreeStore';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildProfessions, planProfessions } from './professions';
import { withMvuBounds } from './limits';

const chars = useCharacters.getState(), tree = useSubProfTree.getState();
const profession = () => useCharacters.getState().characters.B1.subProfessions![0];
const mark = () => useSubProfTree.getState().progress.B1?.evoSeenTier?.制茶师;
const prepare = (narrative: string, ops: unknown[]) => {
  const before = buildProfessions().data;
  const after = parseMvuReply(narrative + '<UpdateVariable><Analysis>Tea</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', before);
  return planProfessions(before, after, narrative);
};
const edit = (value: unknown, field = '基础增量', name = '雪茶') =>
  ({ op: 'replace', path: '/副职业/制茶师/配方/' + name + '/' + field, value });
const add = (name = '桂花茶') => ({
  op: 'insert', path: '/副职业/制茶师/新增配方/-',
  value: { 名称: name, 档位: '生疏', 材料: '桂花', 产物: '回甘', 描述: '芳香' },
});

beforeEach(() => {
  chars.addSubProfession('B1', { name: '制茶师', category: '制造', tier: '新手', recipeLabel: '茶谱',
    desc: '茶艺', effect: '制茶', recipes: [] });
  chars.addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', progress: 10, tier: '熟练',
    materials: '茶叶', output: '微凉', desc: '好喝' });
});
afterEach(() => {
  useCharacters.setState(chars, true);
  useSubProfTree.setState(tree, true);
});

it('副职业和配方保留所有原始词条，同时读出实时配方树档位', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const { data, rules } = buildProfessions();
  expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.副职业');
  expect(data).toMatchObject({ 副职业: { 制茶师: { _档位: '熟练', _总熟练度: 0, _配方称呼: '茶谱', _效果: '制茶',
    _类别: '制造', _描述: '茶艺', _当前档: '熟练', _成长倍率: 1.4, _待全配方质变: true,
    配方: { 雪茶: { 档位: '熟练', _编号: 'R1', 产物: '微凉', 材料: '茶叶', 描述: '好喝', _熟练度: 10 } },
  } } });
});

it('原有档位倍率只结算一次，升档质变不重置配方熟练度', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const apply = prepare('你反复冲泡雪茶。', [edit(5), edit('清明', '产物')]);
  expect(profession().recipes[0].progress).toBe(10);
  runStateTransaction('副职业', apply);
  expect(profession().recipes[0]).toMatchObject({ id: 'R1', progress: 17, materials: '茶叶', output: '清明', desc: '好喝' });
  expect(mark()).toBe(1);
  expect(() => apply()).toThrow();
  expect(() => prepare('日常散步。', [edit('更好', '产物')])).toThrow();
});

it('升级后全部配方质变成功才消耗升档，事务中断可恢复', () => {
  chars.addRecipe('B1', '制茶师', { id: 'R2', name: '黑茶', progress: 95 });
  tree.addSubProfMastery('B1', '制茶师', 50);
  runStateTransaction('第一轮', prepare('无事。', [edit('清明', '产物')]));
  expect(mark()).toBeUndefined();
  expect(profession().recipes[0]).toMatchObject({ output: '清明', progress: 10 });
  expect(buildProfessions().data).toMatchObject({ 副职业: { 制茶师: { _待全配方质变: true, 配方: { 雪茶: { _本档已质变: true } } } } });
  expect(() => prepare('无事。', [edit(true, '_本档已质变', '黑茶')])).toThrow();
  const apply = prepare('你制作了黑茶。', [edit(10, '基础增量', '黑茶'), edit('舒畅', '产物', '黑茶')]);
  expect(() => runStateTransaction('副职业', () => { apply(); throw Error('回退'); })).toThrow();
  expect(mark()).toBeUndefined();
  expect(profession().recipes[1].progress).toBe(95);
  runStateTransaction('副职业', apply);
  expect(mark()).toBe(1);
  expect(profession().recipes[1].progress).toBe(100);
  expect(buildProfessions().data).toMatchObject({ 副职业: { 制茶师: { _待全配方质变: false } } });
});

it('拒绝未制作、伪造档位与嵌套职业，记录越界熟练度修正', () => {
  expect(() => prepare('没有制作雪茶。', [edit(3)])).toThrow();
  for (const story of ['购买了雪茶。', '只是提到雪茶。', '回顾刚在工坊制作的雪茶。', '你交付了已入库的雪茶。', '他拿来一张名为雪茶的配方。']) {
    expect(() => prepare(story, [edit(5)])).toThrow('熟练度');
  }
  const notes: string[] = [];
  withMvuBounds(notes, () => {
    prepare('你制作雪茶。', [edit(21)])();
    expect(profession().recipes[0].progress).toBe(30);
    prepare('你制作雪茶。', [edit(-1)])();
    expect(profession().recipes[0].progress).toBe(33);
  });
  expect(notes).toEqual(['雪茶基础增量 21 → 20（上限）', '雪茶基础增量 -1 → 3（下限）']);
  expect(() => prepare('你制作雪茶。', [{ op: 'insert', path: '/副职业/伪造', value: {} }])).toThrow();
  expect(() => prepare('你制作雪茶。', [edit('大师', '档位')])).toThrow();
  const apply = prepare('你改良了雪茶。', [edit('更清香', '产物')]);
  tree.addSubProfMastery('B1', '制茶师', 50);
  expect(() => apply()).toThrow('变化');
});

it('树外配方须明确学会，不能借此绕过树内点亮或创建同名条目', () => {
  expect(() => prepare('你得到了桂花茶配方。', [add()])).toThrow();
  expect(() => prepare('学会了雪茶配方。', [add('雪茶')])).toThrow();
  expect(() => prepare('学会了雪茶配方。', [add('配方：雪茶')])).toThrow('已存在');
  expect(() => prepare('学会了初级治疗药剂配方。', [add('图纸：初级治疗药剂')])).toThrow('配方树');
  expect(() => prepare('学会了初级治疗药剂配方。', [add('初级治疗药剂')])).toThrow();
  const apply = prepare('你学会了桂花茶。', [add()]);
  runStateTransaction('副职业', apply);
  expect(profession().recipes[1]).toMatchObject({ name: '桂花茶', progress: 0, tier: '生疏', materials: '桂花',
    output: '回甘', desc: '芳香' });
});

it('已点亮配方首次补录有据可查的空栏，保留原熟练度和配方编号', () => {
  chars.addRecipe('B1', '制茶师', { id: 'R2', name: '桂花茶', progress: 14 });
  const patch = [edit('桂花与茶叶', '材料', '桂花茶'), edit('清香回甘', '产物', '桂花茶')];
  expect(() => prepare('翻阅了桂花茶配方。', patch)).toThrow();
  expect(() => prepare('听说桂花茶以桂花与茶叶制成，清香回甘。', patch)).toThrow();
  prepare('桂花茶配方列出桂花与茶叶，产物清香回甘。', patch)();
  expect(profession().recipes[1]).toMatchObject({ id: 'R2', name: '桂花茶', progress: 14, materials: '桂花与茶叶', output: '清香回甘' });
  expect(() => prepare('桂花茶用了茶粉。', [edit('茶粉', '材料', '桂花茶')])).toThrow();
  expect(mark()).toBeUndefined();
});

it('创角职业不自动解锁配方树，空表提示只包含未解锁规则', () => {
  useCharacters.setState({ characters: {} });
  const { data, rules } = buildProfessions();
  expect(data.副职业).toEqual({});
  expect(rules).toContain('尚无已解锁');
  expect(() => planProfessions(data, { 副职业: { 制茶师: {} } }, '你以前是制茶师。')).toThrow();
});
