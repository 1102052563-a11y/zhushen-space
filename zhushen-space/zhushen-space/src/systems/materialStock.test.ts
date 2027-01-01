import { beforeEach, afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { addProduct, commitProduction, consumeMaterials, materialFingerprint, payManufacturing } from './manufacturingCommon';
import { reconcileItems, seedItemsIfEmpty, itemCoreReset } from './ledger/itemCore';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from './ledger/walletCore';
import { settleGemSynthesis } from './gemSettlement';
import { stabilizerCost } from './gemEngine';
import { panelGuard } from './panelGuard';

const bag = useItems.getState;
const gem: InventoryItem = { id: 'I_B1_01', category: '宝石', name: '铁晶', gradeDesc: '白色',
  effect: '力量+1', gemAttr: '力量', gemSlot: '通用', quantity: 4, equipped: false, tags: [], addedAt: 3 };
const b = { ...gem, id: 'I_B1_02', quantity: 1 };
const c = { ...gem, id: 'I_B1_03', gradeDesc: '绿色', quantity: 8 };
function reset(items: InventoryItem[], balance = 5000) {
  useItems.setState({ items, panelEvents: [], currency: { ...bag().currency, 乐园币: balance } });
  seedItemsIfEmpty(items);
  seedWalletIfEmpty({ ...bag().currency });
}
function audit(duplicates = 0) {
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(new Set(bag().items.map(i => i.id)).size).toBe(bag().items.length - duplicates);
}
beforeEach(() => { useLocks.setState({ locks: {} }); });
afterEach(() => {
  itemCoreReset(); walletReset();
  useItems.setState(useItems.getInitialState(), true);
  useLocks.setState({ locks: {} });
});

it('旧档宝石两组按槽计数，保留异品级组，稳定剂与升级产物各一笔', () => {
  reset([gem, b, c]);
  const result = settleGemSynthesis([gem, b, gem], true);
  expect(bag().items.map(i => i.quantity)).toEqual([2, 8, 1]);
  expect(bag().items[1]).toBe(c);
  expect(bag().items[2]).toMatchObject({ gradeDesc: '绿色', name: result.gem.item.name });
  expect(bag().items[2].id).not.toBe(b.id);
  expect(bag().currency.乐园币).toBe(5000 - stabilizerCost('白色'));
  expect(bag().panelEvents[0].items.map(i => i.delta)).toEqual([-2, -1, 1]);
  audit();
});
it('同组可放三颗，剩一颗时再次提交不得发放第二颗成品', () => {
  reset([gem, c]);
  const slots = [gem, gem, gem];
  settleGemSynthesis(slots, false);
  expect(bag().items[0].quantity).toBe(1);
  expect(() => settleGemSynthesis(slots, false)).toThrow();
  expect(bag().items).toHaveLength(3);
  expect(bag().panelEvents).toHaveLength(1);
  audit();
});
it.each(['缺料', '不足额', '品级变化', '效果变化', '借入', '数量锁', '同对象重复编号', '混级'])('宝石合成遇到%s时不扣料、不收费、不发成品', kind => {
  const row = kind === '借入' ? { ...b, id: b.id + '__mp_loan_1' } : b;
  const stock = kind === '品级变化' ? { ...row, gradeDesc: '绿色' } :
    kind === '效果变化' ? { ...row, effect: '敏捷+1' } : row;
  const items = [gem, stock, c];
  if (kind === '数量锁') useLocks.getState().lock(lkItemField(row.id, 'quantity'), 1);
  reset(items, kind === '不足额' ? 0 : 5000);
  // 正常写入时仓库会先按编号去重，模拟读取到尚未规范化的旧库存。
  if (kind === '同对象重复编号') {
    bag().items.push(row);
    itemCoreReset();
    seedItemsIfEmpty(bag().items);
  }
  const before = [...bag().items];
  const coins = bag().currency;
  expect(() => settleGemSynthesis([gem, row, kind === '缺料' ? row : kind === '混级' ? c : gem], true)).toThrow();
  expect(bag().items).toEqual(before);
  expect(bag().currency).toEqual(coins);
  expect(bag().panelEvents).toEqual([]);
  audit(kind === '同对象重复编号' ? 1 : 0);
});
it('入库失败时同事务的多组扣料与费用全部回滚', () => {
  reset([gem, b, c]);
  const result = commitProduction('合成入库', () => {
    consumeMaterials([gem, b].map(row => ({ itemId: row.id, name: row.name, gradeDesc: row.gradeDesc, qty: 1 })), false);
    payManufacturing('乐园币', -57, '工艺');
    addProduct({ ...gem, name: '无效成品', quantity: 0 });
  });
  expect(result.ok).toBe(false);
  expect(bag().items).toEqual([gem, b, c]);
  expect(bag().currency.乐园币).toBe(5000);
  expect(bag().panelEvents).toEqual([]);
  audit();
});
it('产物补满后分组，不覆盖同名异品级、异效果，重复入库核对每个编号', () => {
  const alloy: InventoryItem = { ...gem, category: '材料', name: '合金', quantity: 9998 };
  const blue = { ...alloy, id: b.id, gradeDesc: '蓝色' };
  const hard = { ...alloy, id: c.id, effect: '硬化' };
  reset([blue, alloy, hard]);
  expect(commitProduction('合成入库', () => {
    addProduct({ ...alloy, quantity: 10001 });
    addProduct({ ...alloy, quantity: 2 });
  })).toEqual({ ok: true });
  expect(bag().items.map(i => i.quantity)).toEqual([9998, 9999, 9998, 9999, 3]);
  expect(bag().items[0]).toBe(blue);
  expect(bag().items[2]).toBe(hard);
  audit();
});
it('选材后同编号数值被替换须停止，属性键顺序变化不影响核对', () => {
  const first = { ...gem, numeric: { power: 20, grade: 1 } };
  const current = { ...gem, numeric: { grade: 1, power: 20 } };
  expect(materialFingerprint(first)).toBe(materialFingerprint(current));
  reset([{ ...current, numeric: { grade: 1, power: 5 } }]);
  expect(() => consumeMaterials([{ itemId: gem.id, gradeDesc: gem.gradeDesc, name: gem.name, qty: 3,
    itemFingerprint: materialFingerprint(first) }], false)).toThrow();
  expect(bag().items[0].quantity).toBe(4);
  audit();
});
it.each(['合成入库', '锻造研习', '炼金研习', '宝石合成'])('%s跨组后重复扣料回执不能整组删除余量或扣邻组', source => {
  const old = { 名称: gem.name, 类型: source === '宝石合成' ? '宝石' : '材料', 品级: gem.gradeDesc, 数量: 1 };
  const rows = { [gem.id]: old, [c.id]: { ...old, 品级: c.gradeDesc, 数量: 8 } };
  const event = { source, id: 'record', coins: [], items: [{ id: gem.id, name: gem.name, delta: -3, left: 1 }] };
  const guard = panelGuard([event], '回顾上次的操作');
  expect(guard.debitEcho(gem.id, gem.name, 1, -3)).toBe(true);
  expect(guard.debitEcho(c.id, gem.name, 1, -3)).toBe(false);
  for (const native of [false, true]) {
    const next = { 背包: { [c.id]: rows[c.id] } };
    guard.stripMvu({ 背包: rows }, next, [], native);
    expect(next.背包).toEqual(rows);
  }
});
