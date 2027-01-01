import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { buildGear, planGear } from './gear';
import { prepareMvuSettlement } from './narrative';
import { withRelaxedMvu } from './relaxed';
import { planTrades } from './trades';

const chest = { 名称: '隧道守卫宝箱', 类型: '特殊物品', 细分类型: '宝箱', 品级: '白色', 数量: 3, 效果: '开启可获得战利品' };
const stack: InventoryItem = { id: 'I_B1_11', name: chest.名称, category: '特殊物品', gradeDesc: chest.品级,
  subType: chest.细分类型, effect: chest.效果, quantity: 3, equipped: false, tags: [], addedAt: 1 };
const bag = () => useItems.getState();
const buy = (数量: number) => [
  { op: 'insert', path: '/装备/-', value: chest },
  { op: 'insert', path: '/物品/-', value: { 名称: '止血草', 类型: '材料', 数量: 2, 品级: '白色', 效果: '制药' } },
  { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 30, 货币: '乐园币',
    收到: [{ 编号: '/装备/0', 数量 }, { 编号: '/物品/0', 数量: 2 }] } },
];
const plan = (story: string, ops: object[], relaxed: boolean) => prepareMvuSettlement(story,
  { update: '<UpdateVariable><Analysis>核对数量</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>' },
  '', [], { strict: true, relaxed });

beforeEach(() => {
  useItems.setState({ items: [], recentlyDeleted: [], currency: { ...bag().currency, 乐园币: 50 } });
  useMisc.setState({ turnCount: 7, worldName: '北港' });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  localStorage.clear();
});

it.each([false, true])('两条新增队列的第 0 项分别对账，买三箱开一箱，宽松=%s', relaxed => {
  const story = '你付了30乐园币，买下三只隧道守卫宝箱和两株止血草。';
  for (const n of [1, 2, 4]) expect(plan(story, buy(n), relaxed).apply).toBeUndefined();
  const purchase = plan(story, buy(3), relaxed);
  expect(purchase.plan.pending).toBeUndefined();
  runStateTransaction('买入宝箱', () => new TurnSettlement(7).apply(story, 'narrative', { mvu: purchase }));
  expect(bag().currency.乐园币).toBe(20);
  expect(bag().items).toHaveLength(2);
  expect(bag().items.find(i => i.name === '止血草')?.quantity).toBe(2);
  const item = bag().items.find(i => i.name === chest.名称)!;
  expect(item.quantity).toBe(3);
  const open = plan('你打开一只隧道守卫宝箱，还有两只未开。', [
    { op: 'delta', path: '/装备/' + item.id + '/数量', value: -1 },
  ], relaxed);
  expect(open.plan.pending).toBeUndefined();
  runStateTransaction('开启一箱', open.apply!);
  expect(bag().items.find(i => i.id === item.id)).toMatchObject({ ...item, quantity: 2 });
  expect(bag().recentlyDeleted).toEqual([]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('只保留可开启宝箱的整堆数量，普通装备仍为单件，错表的工具不能按装备入库', () => {
  const before = buildGear('').data;
  const receive = (row: object) => planGear(before, { ...before, 新增装备: [row] });
  for (const change of [{ 数量: -1 }, { 数量: 0 }, { 数量: 1.5 }, { 数量: 10000 }, { 槽位: 'weapon:off1' }, { 类型: '工具' }])
    expect(() => receive({ ...chest, ...change })).toThrow();
  receive({ ...chest, 类型: '武器', 名称: '旧刀', 标签: ['宝箱'] })();
  expect(bag().items).toMatchObject([{ name: '旧刀', quantity: 1 }]);
});

it.each([false, true])('拒绝超扣、小数、收纳中扣减和装备跨表改类，宽松=%s', relaxed => {
  withRelaxedMvu(relaxed, () => {
    for (const archived of [false, true]) {
      useItems.setState({ items: [{ ...stack, archived }] });
      const before = buildGear('').data;
      const change = (fields: object) => {
        const next = structuredClone(before);
        Object.assign((next.装备 as Record<string, object>)[stack.id], fields);
        return planGear(before, next, '打开了一只宝箱。');
      };
      for (const 数量 of archived ? [0, 2] : [-1, 0.5, '1.5'])
        expect(() => change({ 数量 })).toThrow();
      expect(() => change({ 类型: '工具' })).toThrow();
      expect(bag().items[0].quantity).toBe(3);
    }
  });
});

it('部分成交与直写余量相同时仅扣一次，不放行超扣、小数和已收纳的交付', () => {
  useItems.setState({ items: [stack] });
  const before = { ...buildGear('').data, 主角: { 乐园币: 50, 灵魂钱币: 0 }, 世界: {} };
  const sale = (left: number, 数量: number, archived = false) => {
    const event = { 类型: '出售', 金额: 30, 货币: '乐园币', 交出: [{ 编号: stack.id, 数量 }] };
    const prev: Record<string, unknown> = structuredClone(before);
    Object.assign((prev.装备 as Record<string, object>)[stack.id], { _已收纳: archived });
    const next: Record<string, unknown> = { ...structuredClone(prev), 交易事件: [event] };
    Object.assign((next.装备 as Record<string, object>)[stack.id], { 数量: left });
    planTrades(prev, next, '你卖了隧道守卫宝箱，收取30乐园币。');
    return next;
  };
  expect(sale(2, 1)).toMatchObject({ 装备: { [stack.id]: { 数量: 2 } }, 主角: { 乐园币: 80 } });
  expect(() => sale(3, 1, true)).toThrow('已收纳');
  for (const left of [-1, 0.4]) expect(() => sale(left, 3)).toThrow('数量');
});
