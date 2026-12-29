import { afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { retrySelection } from './moduleRetry';
import { prepareMvuSettlement } from './narrative';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const bag: InventoryItem = {
  id: 'I_B1_01', name: '旧帆布包', category: '凡物', quantity: 1, gradeDesc: '白色',
  tags: [], equipped: false, effect: '收纳物品', addedAt: 1,
};
const quantity = '/物品/I_B1_01/数量';
const remove = { op: 'remove', path: '/物品/I_B1_01' };
const zero = { op: 'replace', path: quantity, value: 0 };
const minus = { op: 'delta', path: quantity, value: -1 };
const newBag = { op: 'insert', path: '/物品/-', value: {
  名称: '新背包', 类型: '凡物', 品级: '白色', 数量: 1, 效果: '装东西',
} };
const code = (...ops: unknown[]) =>
  '<UpdateVariable><Analysis>换装</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function start(item = bag) {
  useItems.setState({ items: [{ ...item }], recentlyDeleted: [] });
  seedItemsIfEmpty(useItems.getState().items);
}
afterEach(() => {
  useItems.setState(useItems.getInitialState());
  itemCoreReset();
});

it.each([zero, minus])('换装不消耗旧物，保留新购和其他修改，预览与实际写入一致 $op', op => {
  start();
  const update = code(op, { op: 'replace', path: '/物品/I_B1_01/备注', value: '已收起' }, newBag);
  let preview: unknown;
  const result = prepareMvuSettlement('你换上新背包，收起旧帆布包，没有丢弃旧帆布包。', { update }, '换包', [],
    { strict: true, relaxed: true, preview: p => { preview = p.operations[0]; } });
  expect(result.repairs?.join()).toContain('已保留旧帆布包的原库存');
  expect(preview).toMatchObject({ op: 'replace', path: '/背包/I_B1_01/数量', value: 1 });
  expect(useItems.getState().items).toEqual([bag]);
  result.apply!();
  expect(useItems.getState().items).toMatchObject([
    { id: bag.id, quantity: 1, notes: '已收起' }, { name: '新背包', quantity: 1 },
  ]);
  expect(useItems.getState().recentlyDeleted).toEqual([]);
});

it.each(['你换装后丢弃了旧帆布包。', '你把旧帆布包扔进垃圾桶，换上新背包。'])('实际丢弃按编号扣除一次 %s', story => {
  start();
  const result = prepareMvuSettlement(story, { update: code(minus, newBag) }, '换包', [], { strict: true, relaxed: true });
  result.apply!();
  expect(useItems.getState().items).toMatchObject([{ name: '新背包', quantity: 1 }]);
});

it.each([{ ...bag, locked: true }, { ...bag, name: '旧衣柜' }, { ...bag, name: '回复药剂', category: '消耗品' as const },
  { ...bag, quantity: 2 }, { ...bag, archived: true }])('换装不能跳过锁定或其他消耗校验 %#', item => {
  start(item);
  const result = prepareMvuSettlement('你换上新背包。', { update: code(minus, newBag) }, '换包', [],
    { strict: true, relaxed: true });
  expect(result.plan.pending).toMatch(/锁定|消耗|扣除|收纳/);
  expect(result.apply).toBeUndefined();
  expect(useItems.getState().items).toEqual([item]);
});

function selection(op = zero) {
  return retrySelection({ code: code(op, newBag), separate: true, issues: [issue(300, '扣除缺少依据', '跳过', [0])] }, 0);
}

it.each([zero, minus])('AI 修复仅将同编号最后一件的删除还原为原数量操作 $op', op => {
  start();
  const retry = selection(op);
  expect(retry.paths).toEqual([quantity]);
  const { data } = buildMvuSnapshot();
  const response = code(remove);
  const merged = retry.combine(response, data, { aiRepair: true });
  expect(merged.code).toContain(JSON.stringify([op, newBag]));
  expect(merged.selection.response).toBe(response);
  expect(() => retry.combine(response, data)).toThrow('超出所选范围');
  expect(() => retry.combine(response, data, { native: true, aiRepair: true })).toThrow('超出所选范围');
  for (const invalid of [code({ ...remove, path: '/物品/I_B1_02' }), code({ ...remove, value: 0 }), code(remove, newBag)]) {
    expect(() => retry.combine(invalid, data, { aiRepair: true })).toThrow('超出所选范围');
  }
  expect(() => selection({ ...zero, value: 1 }).combine(response, data, { aiRepair: true })).toThrow('超出所选范围');
});

it.each([{ ...bag, quantity: 2 }, { ...bag, locked: true }])('多件或已上锁的物品不能整行删除 %#', item => {
  start(item);
  expect(() => selection().combine(code(remove), buildMvuSnapshot().data, { aiRepair: true })).toThrow('超出所选范围');
});
