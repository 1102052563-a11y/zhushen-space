import { afterEach, beforeEach, expect, it } from 'vitest';
import { useGame } from '../../store/gameStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { buildInventory, planInventory } from './inventory';
import { prepareMvuSettlement } from './narrative';
import { withRelaxedMvu } from './relaxed';

const ore: InventoryItem = { id: 'I_B1_11', name: '寒铁矿', category: '材料', quantity: 5, gradeDesc: '白色',
  effect: '锻造材料', equipped: false, tags: [], acquisition: '东矿', addedAt: 1 };
const second = 'I_B1_110';
const medicine: InventoryItem = { ...ore, name: '止血药', category: '消耗品', effect: '恢复5点生命值' };
const bag = () => useItems.getState();
const delta = (id: string, value: number) => ({ op: 'delta', path: '/物品/' + id + '/数量', value });
const replace = (id: string, value: number) => ({ op: 'replace', path: '/背包/' + id + '/数量', value });
const remove = (id: string) => ({ op: 'remove', path: '/物品/' + id });
function setup(item = ore, other: Partial<InventoryItem> = {}) {
  useItems.setState({ items: [item, { ...item, id: second, quantity: 3, acquisition: '西矿', ...other }],
    recentlyDeleted: [], panelEvents: [] });
  seedItemsIfEmpty(bag().items);
}
function plan(story: string, input: string, relaxed: boolean, ...ops: object[]) {
  const update = '<UpdateVariable><Analysis>核验编号</Analysis><JSONPatch>' + JSON.stringify(ops) +
    '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(story, { update }, input, [], { strict: true, relaxed });
}
function commit(result: ReturnType<typeof plan>, left: number[]) {
  expect(result.plan.pending).toBeUndefined();
  runStateTransaction('使用材料或用药', result.apply!);
  expect(bag().items.map(i => i.quantity)).toEqual(left);
  expect(reconcileItems(bag().items)).toEqual([]);
}
beforeEach(() => { useGame.getState().setPlayerField('hp', 15); });
afterEach(() => {
  itemCoreReset();
  useGame.setState(useGame.getInitialState(), true);
  useItems.setState(useItems.getInitialState(), true);
  localStorage.clear();
});

it.each([false, true])('同名材料不能用同一份消耗凭据重复扣两组，也不能跨编号，宽松=%s', relaxed => {
  setup();
  const story = '你消耗了一块寒铁矿。';
  expect(plan(story, '', relaxed, delta(ore.id, -1), delta(second, -1)).apply).toBeUndefined();
  expect(plan(story, '消耗 ' + second + ' 的一块寒铁矿', relaxed, delta(ore.id, -1)).apply).toBeUndefined();
  expect(plan('你消耗一块寒铁矿（' + second + '）。', '', relaxed, delta(ore.id, -1)).apply).toBeUndefined();
  expect(plan('你消耗一块寒铁矿（I_B1_111）。', '', relaxed, delta(ore.id, -1)).apply).toBeUndefined();
  expect(plan(story, '', relaxed, remove(second)).apply).toBeUndefined();
  commit(plan(story, '', relaxed, delta(second, -1)), [5, 2]);
  expect(bag().items[0]).toBe(ore);
  expect(bag().recentlyDeleted).toEqual([]);
});

it.each([false, true])('同名分两组部分扣除，合计用量核对一次，宽松=%s', relaxed => {
  setup();
  const story = '本轮锻造共消耗了三块寒铁矿。';
  expect(plan(story, '', relaxed, delta(ore.id, -3), remove(second)).apply).toBeUndefined();
  commit(plan(story, '', relaxed, delta(ore.id, -1), replace(second, 1)), [4, 1]);
});

it.each([false, true])('同名物品逐笔明示编号，部分和整组分别对账，宽松=%s', relaxed => {
  setup();
  const story = '你消耗了一块寒铁矿（I_B1_11），接着消耗了三块寒铁矿（I_B1_110）。';
  expect(plan(story, '', relaxed, delta(ore.id, -3), delta(second, -1)).apply).toBeUndefined();
  commit(plan(story, '', relaxed, delta(ore.id, -1), remove(second)), [4]);
  expect(bag().recentlyDeleted).toMatchObject([{ id: second, quantity: 3, deleteKind: 'used' }]);
});

it.each([false, true])('同名药剂有原编号，按选中组的配置生效一次，宽松=%s', relaxed => {
  setup(medicine, { effect: '恢复12点生命值' });
  const story = '你喝下了两瓶止血药。';
  const input = '喝两瓶止血药（I_B1_110）';
  const qty = delta(second, -2);
  expect(plan(story, '', relaxed, qty).apply).toBeUndefined();
  expect(plan(story, input, relaxed, delta(ore.id, -2)).apply).toBeUndefined();
  expect(plan('你喝下了两瓶止血药（I_B1_11）。', input, relaxed, delta(ore.id, -2)).apply).toBeUndefined();
  expect(plan('你喝下了两瓶止血药（I_B1_11）。', input, relaxed, qty).apply).toBeUndefined();
  expect(plan('你只喝下一瓶药剂。', input, relaxed, qty).apply).toBeUndefined();
  commit(plan(story, input, relaxed, qty, { op: 'replace', path: '/主角/生命值', value: 75 }), [5, 1]);
  expect(useGame.getState().player.hp).toBe(39);
});

it.each([false, true])('药剂泛称优先按输入原编号确认，宽松=%s', relaxed => {
  setup(medicine, { effect: '恢复12点生命值' });
  commit(plan('你喝下一瓶药剂。', '喝止血药 I_B1_110', relaxed, delta(second, -1)), [5, 2]);
  expect(useGame.getState().player.hp).toBe(27);
});

it.each([false, true])('同名同药效分组使用，与其他药剂和泛称区分，宽松=%s', relaxed => {
  setup(medicine);
  expect(plan('你喝下药剂。', '', relaxed, delta(second, -1)).apply).toBeUndefined();
  expect(plan('你喝下一瓶止血药。', '', relaxed, delta(ore.id, -1), delta(second, -1)).apply).toBeUndefined();
  commit(plan('你喝下三瓶止血药。', '', relaxed, delta(ore.id, -2), delta(second, -1)), [3, 2]);
  expect(useGame.getState().player.hp).toBe(30);
});

it.each([false, true])('同名物品一组转出、另一组自用，转出不参与消耗数量，宽松=%s', relaxed => {
  setup();
  const before = buildInventory().data as { 背包: Record<string, { 数量: number }> };
  const next = structuredClone(before);
  next.背包[ore.id].数量 = 3;
  next.背包[second].数量 = 2;
  withRelaxedMvu(relaxed, () => planInventory(before, next,
    '你交给老王两块寒铁矿（I_B1_11），随后消耗了一块寒铁矿。', new Set([ore.id]),
    '转交 I_B1_11 的两块寒铁矿，再用一块寒铁矿', [], () => {}))();
  expect(bag().items.map(it => it.quantity)).toEqual([3, 2]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it.each([false, true])('取用数量与库存总数出现在同一句时按直接用量扣减，宽松=%s', relaxed => {
  setup();
  const story = relaxed ? '你从五块寒铁矿中只用了两块来锻造。' : '你从五块寒铁矿中只用掉了两块。';
  expect(plan(story, '', relaxed, remove(ore.id)).apply).toBeUndefined();
  commit(plan(story, '', relaxed, delta(ore.id, -2)), [3, 3]);
});

it('同一分句列出两组原编号，共用两块与各用两块有不同的含义', () => {
  setup();
  const text = '你从 I_B1_110 和 I_B1_11 两组中共用掉了两块寒铁矿。';
  expect(plan(text, '', false, delta(ore.id, -2), delta(second, -2)).apply).toBeUndefined();
  expect(plan(text.replace('共用掉', '各用掉'), '', false, delta(ore.id, -1), delta(second, -1)).apply).toBeUndefined();
  commit(plan(text, '', false, delta(ore.id, -1), delta(second, -1)), [4, 2]);
});

it('正文分别给出用药编号和用量时，各组独立核对原药效', () => {
  setup(medicine, { effect: '恢复12点生命值' });
  const story = '你喝下一瓶止血药（I_B1_11），随后又服用两瓶止血药（I_B1_110）。';
  expect(plan(story, '', false, delta(ore.id, -2), delta(second, -1)).apply).toBeUndefined();
  commit(plan(story, '', false, delta(ore.id, -1), delta(second, -2)), [4, 1]);
  expect(useGame.getState().player.hp).toBe(44);
});

it('同一编号的主语省略不影响对实际用量的核对', () => {
  setup(medicine, { effect: '恢复12点生命值' });
  const story = '你拿起 I_B1_110 这组止血药，喝下其中两瓶。';
  expect(plan(story, '', false, delta(ore.id, -2)).apply).toBeUndefined();
  commit(plan(story, '', false, delta(second, -2)), [5, 1]);
  expect(useGame.getState().player.hp).toBe(39);
});
