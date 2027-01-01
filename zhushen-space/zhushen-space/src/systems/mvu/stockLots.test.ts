import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, reconcileWallet, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { applyMvuPatch } from './protocol';
import { nativePatch } from './nativePatch';
import { prepareMvuSettlement } from './narrative';
import { buildMvuSnapshot } from './snapshot';
import { retrySelection } from './moduleRetry';
import { issue } from './settlementGroups';

const a = 'I_B1_11', b = 'I_B1_110';
const first: InventoryItem = { id: a, name: '银叶草', quantity: 8, category: '材料', gradeDesc: '白色',
  effect: '炼药', tags: [], equipped: false, addedAt: 1 };
const second = { ...first, id: b, quantity: 5, gradeDesc: '绿色', effect: '强化炼药' };
const bag = () => useItems.getState();
const ref = (编号: string, 数量 = 2) => ({ 编号, 数量 });
const sale = (交出: object[], 金额 = 20) => ({ op: 'insert', path: '/交易事件/-', value: { 类型: '出售', 交出, 金额, 货币: '乐园币' } });
const debit = (id: string, value = -2, table = '物品') => ({ op: 'delta', path: '/' + table + '/' + id + '/数量', value });
const money = (value: number) => ({ op: 'delta', path: '/主角/乐园币', value });
const code = (ops: object[]) => '<UpdateVariable><Analysis>核对库存</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const story = '你卖出两株银叶草（' + b + '），收入20乐园币。';
function plan(ops: object[], text = story, relaxed = false, native = false, input = '') {
  return prepareMvuSettlement(text, { update: code(ops) }, input, [], { strict: true, relaxed, native });
}
function settle(ops: object[], text = story, relaxed = false, native = false) {
  const mvu = plan(ops, text, relaxed, native);
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('部分出售', () => new TurnSettlement(7).apply(text, 'narrative', { mvu }));
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(bag().recentlyDeleted).toEqual([]);
  return mvu;
}
beforeEach(() => {
  useItems.setState({ items: structuredClone([first, second]), panelEvents: [], recentlyDeleted: [],
    currency: { ...bag().currency, 乐园币: 100 } });
  useMisc.setState({ worldName: '北港', turnCount: 7 });
  useNpc.setState({ npcs: {} });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  localStorage.clear();
});

it.each([false, true])('原编号和余量回显只结算一次，宽松=%s', relaxed => {
  settle([sale([ref('/stat_data/物品/' + b)]), debit(b, -2, '装备'), money(20)], story, relaxed);
  expect(bag().items).toEqual([first, { ...second, quantity: 3 }]);
  expect(bag().currency.乐园币).toBe(120);
});

it.each([false, true])('同名分组按原编号分别交割并合计货款，宽松=%s', relaxed => {
  settle([sale([ref(a, 1), ref(b)])], '你共卖出三株银叶草，收入20乐园币。', relaxed);
  expect(bag().items.map(it => it.quantity)).toEqual([7, 3]);
  expect(bag().currency.乐园币).toBe(120);
});

it.each([false, true])('旧格式两笔同名出售按编号分摊，不把第一笔价格套给两组，宽松=%s', relaxed => {
  settle([debit(a, -1), debit(b), money(27)], '你卖出一株银叶草（' + a + '），收入7乐园币。' + story, relaxed);
  expect(bag().items.map(it => it.quantity)).toEqual([7, 3]);
  expect(bag().currency.乐园币).toBe(127);
});

it('宽松旧格式按本组核对售价，另付手续费不抵扣应收货款', () => {
  const text = story + '随后支付5乐园币手续费。';
  expect(plan([debit(b), money(15)], text, true).apply).toBeUndefined();
  settle([debit(b), money(20), money(-5)], text, true);
  expect(bag().items.map(it => it.quantity)).toEqual([8, 3]);
  expect(bag().currency.乐园币).toBe(115);
});

it.each([false, true])('同名另一组不能代扣、重扣、遮掩超卖或入账，宽松=%s', relaxed => {
  for (const ops of [[sale([ref(a)])], [sale([ref(b)]), debit(a)], [sale([ref(b, 5)])],
    [sale([ref(b, 6)])], [sale([ref(a), ref(b)])], [sale([ref(b)]), debit(b), debit(b, -2, '背包')],
    [sale([ref(b)]), { op: 'remove', path: '/物品/' + b }]]) {
    expect(plan(ops, story, relaxed).apply, JSON.stringify(ops)).toBeUndefined();
  }
  expect(plan([sale([ref(a)])], '你卖出两株银叶草。', relaxed, false, '卖出 ' + b + ' 两株银叶草').apply).toBeUndefined();
  expect(bag().items).toEqual([first, second]);
  expect(bag().currency.乐园币).toBe(100);
});

it('交易引用也要在本轮可见，不能靠同名或完整本地库存越过投影', () => {
  const view = buildMvuSnapshot().data;
  const visible = { ...view, 背包: { [a]: (view.背包 as Record<string, object>)[a] } };
  for (const id of [b, '/物品/' + b]) {
    const result = prepareMvuSettlement(story, { sentView: { separate: true, data: visible },
      update: code([sale([ref(id)])]) }, '', [], { strict: true, relaxed: true });
    expect(result.apply).toBeUndefined();
  }
});

it('错表纠正只接受原编号的扣减，不跨组、改详情、绕锁或伪造归属', () => {
  const before = buildMvuSnapshot().data;
  const row = (before.背包 as Record<string, object>)[b];
  const op = debit(b, -2, '装备');
  expect(applyMvuPatch([op], before).背包).toMatchObject({ [a]: { 数量: 8 }, [b]: { 数量: 3 } });
  for (const flag of [{ _编号: a }, { 已锁定: true }, { _已收纳: true }, { 锁定字段: '数量' }])
    expect(() => applyMvuPatch([op], { ...before, 背包: { [b]: { ...row, ...flag } } })).toThrow();
  expect(() => applyMvuPatch([op], { ...before, 装备: { [b]: row } })).toThrow();
  for (const ops of [[debit(b), op], [debit(b), debit(b, -2, '背包')], [debit(b, 1, '装备')],
    [debit('银叶草')], [debit('I_C1_11')], [debit(b, -0.5, '装备')], [debit(b, -6, '装备')],
    [{ op: 'replace', path: '/装备/' + b + '/备注', value: '已售' }]])
    expect(() => applyMvuPatch(ops, before)).toThrow();
});

it('旧楼重算不得把已选交易的交出编号偷换为另一同名组', () => {
  const data = buildMvuSnapshot().data;
  const retry = retrySelection({ code: code([sale([ref(b)])]), separate: true,
    issues: [issue(300, '交易数量与背包变更冲突', '跳过', [0])] }, 0);
  expect(() => retry.combine(code([sale([ref(a)])]), data)).toThrow(/超出/);
  expect(retry.combine(code([sale([ref(b, 1)])]), data).code).toContain(b);
});

it('原生库存只按唯一目标解析，编号写成路径仍对应原组', () => {
  const before = buildMvuSnapshot().data;
  expect(() => nativePatch(before, [debit('银叶草')])).toThrow(/同名/);
  expect(nativePatch(before, [debit(b, -2, '装备')]).after.背包).toMatchObject({ [b]: { 数量: 3 } });
  settle([sale([ref('/物品/' + b)])], story, false, true);
  expect(bag().items).toEqual([first, { ...second, quantity: 3 }]);
  expect(bag().currency.乐园币).toBe(120);
});

it('原生同名出售不能按首组自动扣除、跨组超卖或只入账', () => {
  for (const row of [ref('银叶草'), ref(b, 6), ref(b, 1.5), ref('I_B1_111'), ref('/物品/I_B1_111')])
    expect(plan([sale([row])], story, false, true).apply).toBeUndefined();
  expect(bag().currency.乐园币).toBe(100);
  expect(bag().items).toEqual([first, second]);
});

it.each(['赠送', '转移'])('原生%s按两端编号交接，同名未指定不能按首行自动交付', 类型 => {
  const x = 'I_C1_11', y = 'I_C1_110';
  useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true, items: [
    { ...second, id: x, quantity: 8 }, { ...second, id: y, quantity: 3 },
  ] });
  const transfer = (peer?: string) => ({ op: 'insert', path: '/交易事件/-', value: {
    类型, 对方: 'C1', 交出: [{ 编号: b, 数量: 2, 对方物品编号: peer }],
  } });
  const text = '你把两株银叶草交给林川。';
  for (const peer of [undefined, 'I_C2_11']) expect(plan([transfer(peer)], text, false, true).apply).toBeUndefined();
  settle([transfer(y)], text, false, true);
  expect(bag().items).toEqual([first, { ...second, quantity: 3 }]);
  expect(useNpc.getState().npcs.C1.items?.map(it => [it.id, it.quantity])).toEqual([[x, 8], [y, 5]]);
});

it.each(['交出', '收到'])('原生分批%s时，指定和自动定位到同一对方原编号的数量一起核对', side => {
  const x = 'I_C1_11', y = 'I_C1_110';
  useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true, items: [
    { ...first, id: x, quantity: 8 }, { ...second, id: y, quantity: 3 },
  ] });
  const transfer = (count: number, peer?: string) => ({ op: 'insert', path: '/交易事件/-', value: {
    类型: '转移', 对方: peer || side === '交出' ? 'C1' : '林川', [side]: [{ 编号: b, 数量: count, 对方物品编号: peer }],
  } });
  const text = '你和林川分批交接银叶草。';
  const out = side === '交出';
  if (!out) expect(plan([transfer(2, y), transfer(2)], text, false, true).apply).toBeUndefined();
  settle([transfer(1, y), transfer(1)], text, false, true);
  expect(bag().items.map(it => it.quantity)).toEqual([8, out ? 3 : 7]);
  expect(useNpc.getState().npcs.C1.items?.map(it => [it.id, it.quantity])).toEqual([[x, 8], [y, out ? 5 : 1]]);
});
