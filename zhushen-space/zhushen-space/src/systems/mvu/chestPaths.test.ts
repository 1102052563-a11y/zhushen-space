import { afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { retrySelection } from './moduleRetry';
import { prepareMvuSettlement } from './narrative';
import { nativePatch } from './nativePatch';
import { applyMvuPatch, type VerifiedPatch } from './protocol';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const id = 'I_B1_11', name = '烂木谷溃兵木箱';
const stack: InventoryItem = { id, name, category: '特殊物品', subType: '宝箱', quantity: 5, tags: [],
  effect: '可开启', gradeDesc: '绿色', equipped: false, addedAt: 1 };
const bag = () => useItems.getState();
const goods = '/物品/' + id, gear = '/装备/' + id;
const remove = { op: 'remove', path: goods };
const debit = (path = goods, value: unknown = -2) => ({ op: 'delta', path: path + '/数量', value });
const remain = (path = goods, value: unknown = 3) => ({ op: 'replace', path: path + '/数量', value });
const reward = { op: 'insert', path: '/物品/-', value: { 名称: '止血草', 类型: '材料', 数量: 2, 品级: '白色', 效果: '制药' } };
const code = (...ops: object[]) => '<UpdateVariable><Analysis>开箱</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function setup(category: InventoryItem['category'] = '特殊物品') {
  useItems.setState({ items: [{ ...stack, category }], recentlyDeleted: [], panelEvents: [] });
  seedItemsIfEmpty(bag().items);
  return buildMvuSnapshot().data;
}
afterEach(() => {
  itemCoreReset();
  useItems.setState(useItems.getInitialState(), true);
  localStorage.clear();
});

it.each([debit(), remain(), debit('/stat_data' + goods, '-2'), remain('/背包/' + id, '3')])(
  '只核销已开的两只，保留原编号和原操作位置 $op $path', op => {
    const before = setup();
    const original = structuredClone({ op, before });
    let preview: VerifiedPatch | undefined;
    const notes: string[] = [];
    const after = applyMvuPatch([op], before, undefined, notes, { preview: p => { preview = p; } }, [6]);
    expect(preview).toMatchObject({ indices: [6], operations: [{ op: op.op, path: gear + '/数量' }] });
    expect(after.装备).toMatchObject({ [id]: { _编号: id, 数量: 3 } });
    expect(notes.join()).toMatch(/第7条.*I_B1_11.*余 3/);
    expect({ op, before }).toEqual(original);
  });

it.each(['特殊物品', '消耗品'] as const)('两表互指按实际库存结算，$0 五开二再开三', category => {
  setup(category);
  const path = category === '特殊物品' ? goods : gear;
  const apply = (text: string, ...ops: object[]) => {
    const plan = prepareMvuSettlement(text, { update: code(...ops) }, '开箱', [], { strict: true, relaxed: false });
    expect(plan.plan.pending).toBeUndefined();
    runStateTransaction('开箱', plan.apply!);
    expect(reconcileItems(bag().items)).toEqual([]);
  };
  apply('你只开启了两个' + name + '，余三个，获得两株止血草。', debit(path), reward);
  expect(bag().items).toMatchObject([{ ...stack, category, quantity: 3 }, { name: '止血草', quantity: 2 }]);
  expect(bag().recentlyDeleted).toEqual([]);
  apply('你又打开了三个' + name + '。', { op: 'remove', path });
  expect(bag().items.map(i => i.name)).toEqual(['止血草']);
  expect(bag().recentlyDeleted).toMatchObject([{ id, quantity: 3, deleteKind: 'used' }]);
});

it.each([true, false])('明确只开两箱时整堆移除和错误余量不发奖，宽松=%s', relaxed => {
  setup();
  for (const op of [remove, debit(gear, -3), remain(goods, 0)]) {
    const plan = prepareMvuSettlement('你只开启了两个' + name + '，余下三个。', { update: code(op, reward) },
      '开两只', [], { strict: true, relaxed });
    expect(plan.apply).toBeUndefined();
  }
  expect(bag().items).toEqual([stack]);
});

it('不猜编号，不跨表改详情、增量、重复扣减、绕过锁或覆盖已有编号', () => {
  const before = setup();
  const tests = [[debit(), remain(gear)], [remove, debit()], [debit(gear), remove], [debit(gear, -6)],
    [debit(goods, -1.2)], [debit(goods, 1)], [remain(goods, 6)], [remain(goods, -1)],
    [debit('/物品/I_C1_11')], [debit('/物品/' + name)], [{ ...reward, path: goods }],
    [{ op: 'replace', path: goods + '/备注', value: '已开' }]];
  for (const ops of tests) expect(() => applyMvuPatch(ops, before, undefined, [], { relaxed: true })).toThrow();
  const box = (before.装备 as Record<string, object>)[id];
  for (const flag of [{ _编号: 'I_B1_12' }, { 已装备: true }, { 已锁定: true }, { _已收纳: true },
    { 锁定字段: '数量' }, { 类型: '武器', 标签: ['宝箱'] }, { 名称: '宝箱钥匙', 细分类型: '钥匙' }]) {
    expect(() => applyMvuPatch([debit()], { ...before, 装备: { [id]: { ...box, ...flag } } })).toThrow();
  }
  expect(() => applyMvuPatch([debit()], { ...before, 背包: { [id]: box } })).toThrow(/编号重复/);
  expect(() => applyMvuPatch([debit()], before, () => {})).toThrow();
  expect(prepareMvuSettlement('你只打开了两个' + name, { update: code(debit(), reward),
    sentView: { separate: true, data: { ...before, 装备: {} } } }, '开箱', [], { strict: true }).apply).toBeUndefined();
});

it('旧楼可按原编号把误删改成真实余量，改表不能换编号或扩大扣量', () => {
  const data = setup();
  const retry = (op: object) => retrySelection({ code: code(op), separate: true,
    issues: [issue(300, '父路径不存在', '跳过', [0])] }, 0);
  expect(retry(remove).combine(code(remain(gear)), data).code).toContain(gear + '/数量');
  expect(retry(debit()).combine(code(remain(gear)), data).code).toContain(gear + '/数量');
  expect(() => retry(debit()).combine(code(remain(gear, 0)), data)).toThrow(/超出/);
  expect(() => retry(remove).combine(code(debit('/装备/I_B1_12')), data)).toThrow(/超出/);
});

it('原生按实际表逐条操作，跨表重扣、错编号和普通武器均不命中', () => {
  const before = setup();
  const result = nativePatch(before, [debit(), debit(gear), { op: 'remove', path: '/物品/I_B1_110' }]);
  expect(result.after.装备).toMatchObject({ [id]: { 数量: 3 } });
  expect(result.patch.operations).toEqual([debit(gear)]);
  expect(result.errors).toHaveLength(2);
  expect(nativePatch(before, [remove]).after.装备).toEqual({});
  expect(nativePatch(before, [remain()]).after.装备).toMatchObject({ [id]: { 数量: 3 } });
  expect(() => nativePatch({ ...before, 装备: { [id]: { 类型: '武器', 名称: '短剑', 标签: ['宝箱'] } } }, [remove])).toThrow();
  const npc = { 在场NPC: { C1: { 背包: { I_C1_11: { 数量: 4 } } } } };
  for (const group of ['物品栏', '装备'])
    expect(nativePatch(npc, [debit('/NPC/C1/' + group + '/I_C1_11')]).after).toMatchObject({
      在场NPC: { C1: { 背包: { I_C1_11: { 数量: 2 } } } },
    });
});
