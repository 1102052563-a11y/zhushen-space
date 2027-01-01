import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks, lkItemField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, reconcileWallet, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { prepareMvuSettlement } from './narrative';
import { buildInventory, planInventory } from './inventory';

const bag = () => useItems.getState();
const first: InventoryItem = { id: 'I_B1_11', name: '银叶草', category: '材料', effect: '炼药', gradeDesc: '白色',
  quantity: 9998, equipped: false, tags: [], addedAt: 3 };
const second = { ...first, id: 'I_B1_110', quantity: 5, gradeDesc: '绿色' };
const add = (数量: number, 品级 = '白色', 效果 = '炼药') => ({
  op: 'insert', path: '/物品/-', value: { 名称: first.name, 类型: '材料', 品级, 效果, 数量 },
});
const purchase = (编号: string, 数量: number, 金额 = 20) => ({ op: 'insert', path: '/交易事件/-',
  value: { 类型: '购买', 收到: [{ 编号, 数量 }], 货币: '乐园币', 金额 } });
const delta = (value: number) => ({ op: 'delta', path: '/物品/' + first.id + '/数量', value });
const quantities = () => bag().items.map(it => it.quantity);

function plan(ops: object[], text: string, relaxed = false) {
  const update = '<UpdateVariable><Analysis>按本轮所得入库</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(text, { update }, '', [], { strict: true, relaxed });
}
function settle(ops: object[], text: string, relaxed: boolean) {
  const mvu = plan(ops, text, relaxed);
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.apply).toBeTypeOf('function');
  runStateTransaction('物品入库', () => new TurnSettlement(9).apply(text, 'narrative', { mvu }));
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(new Set(bag().items.map(it => it.id)).size).toBe(bag().items.length);
}

beforeEach(() => {
  useItems.setState({ items: structuredClone([first, second]), panelEvents: [], recentlyDeleted: [],
    currency: { ...bag().currency, 乐园币: 100 } });
  useMisc.setState({ worldName: '北港', turnCount: 9 });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset(); walletReset(); clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useLocks.setState(useLocks.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  localStorage.clear();
});

for (const relaxed of [false, true]) {
  it.each(['拾取', '开启宝箱获得', '领取任务奖励获得'])('%s同名不同品级、效果分开，兼容堆补满后分组，宽松=' + relaxed, action => {
    settle([add(4), add(2, '蓝色'), add(1, '绿色', '解毒')], '你' + action + '了三种银叶草。', relaxed);
    expect(quantities()).toEqual([9999, 5, 3, 2, 1]);
    expect(bag().items[1]).toEqual(second);
    expect(bag().items.slice(2).map(it => [it.gradeDesc, it.effect])).toEqual([['白色', '炼药'], ['蓝色', '炼药'], ['绿色', '解毒']]);
  });
  it('购买新货按原始新增索引核账，拆堆不让后一行串号，宽松=' + relaxed, () => {
    settle([add(10002), add(2, '蓝色'), purchase('/物品/0', 10002), purchase('/物品/1', 2, 7)],
      '你买下两种银叶草，共支付27乐园币。', relaxed);
    expect(quantities()).toEqual([9999, 5, 9999, 2, 2]);
    expect(bag().items.at(-1)?.gradeDesc).toBe('蓝色');
    expect(bag().currency.乐园币).toBe(73);
  });
  it('指定已有堆购买或回写余量时只补该编号，宽松=' + relaxed, () => {
    settle([purchase(first.id, 3), delta(3)], '你购买三株银叶草，支付20乐园币。', relaxed);
    expect(quantities()).toEqual([9999, 5, 2]);
    expect(bag().currency.乐园币).toBe(80);
  });
  it('直接增加已有堆跨越两次上限时数量完整，宽松=' + relaxed, () => {
    settle([delta(10001)], '你领取了银叶草。', relaxed);
    expect(quantities()).toEqual([9999, 5, 9999, 1]);
  });
  it('同名既有堆按兼容项累计，相同批次分行也只发实际总量，宽松=' + relaxed, () => {
    settle([add(2, '绿色'), add(3, '绿色')], '你先后拾取两株、三株绿色银叶草。', relaxed);
    expect(quantities()).toEqual([9998, 10]);
  });
  it('超大数量不能钳制前后变成相同成交量，宽松=' + relaxed, () => {
    expect(plan([add(10001), purchase('/物品/0', 10002)], '你购买银叶草。', relaxed).apply).toBeUndefined();
    expect(plan([add(1000000000)], '你领取银叶草。', relaxed).apply).toBeUndefined();
    expect(quantities()).toEqual([9998, 5]);
    expect(bag().currency.乐园币).toBe(100);
  });
  it('相同数量的两笔购买分别核对价格，重复奖励不重复发放，宽松=' + relaxed, () => {
    expect(plan([add(2), add(2)], '你拾取两株银叶草。', relaxed).apply).toBeUndefined();
    settle([add(2), add(2), purchase('/物品/0', 2), purchase('/物品/1', 2, 7)],
      '你分两批购买银叶草。', relaxed);
    expect(quantities()).toEqual([9999, 5, 3]);
    expect(bag().currency.乐园币).toBe(73);
  });
  it('新增不能覆盖旧组属性，也不能重复同一笔数量更新，宽松=' + relaxed, () => {
    expect(plan([delta(1), { op: 'replace', path: '/物品/' + first.id + '/品级', value: '蓝色' }],
      '你拾到蓝色银叶草。', relaxed).apply).toBeUndefined();
    expect(plan([add(2, '绿色'), purchase('/物品/0', 2), { ...delta(2), path: '/物品/' + second.id + '/数量' }],
      '你购买两株绿色银叶草。', relaxed).apply).toBeUndefined();
  });
}

it('开箱回执与纯名称登记并存时不再删掉同名的任务奖励', () => {
  runStateTransaction('开箱入库', () => bag().addItem({ ...first, id: undefined, quantity: 3 }));
  expect(quantities()).toEqual([9999, 5, 2]);
  const ops = [add(3), add(2, '蓝色'), add(1, '白色', '解毒')];
  const update = '<UpdateVariable><Analysis>回顾开箱与领取任务奖励</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const text = '你回顾刚才开箱获得的银叶草。委托报酬也已送达。';
  const mvu = prepareMvuSettlement(text, { update }, '', [first.name], { strict: true });
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('混合回执', () => new TurnSettlement(9).apply(text, 'narrative', { mvu }));
  expect(quantities()).toEqual([9999, 5, 2, 2, 1]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('锁定堆不参与补货，再次执行和规划后状态变化不能重复发货', () => {
  useItems.setState({ items: [{ ...first, locked: true }, second] });
  const data = buildInventory().data;
  const create = () => planInventory(data, { ...data, 新增物品: [add(2).value] });
  const post = create(), late = create();
  post();
  expect(quantities()).toEqual([9998, 5, 2]);
  expect(() => post()).toThrow();
  expect(() => late()).toThrow();
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('合并目标新增数量锁后不得改写', () => {
  const data = buildInventory().data;
  const apply = planInventory(data, { ...data, 新增物品: [add(2, '绿色').value] });
  useLocks.getState().lock(lkItemField(second.id, 'quantity'));
  expect(() => apply()).toThrow();
  expect(quantities()).toEqual([9998, 5]);
});
