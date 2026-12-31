import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { lkItemField, useLocks } from '../../store/lockStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { prepareMvuSettlement } from './narrative';
import { applyMvuPatch, type VerifiedPatch } from './protocol';
import { buildMvuSnapshot } from './snapshot';

const chest: InventoryItem = { id: 'I_B1_01', name: '带霜的兽皮宝箱', category: '特殊物品', subType: '宝箱',
  gradeDesc: '绿色', quantity: 1, effect: '开启后获得物品', tags: [], equipped: false, addedAt: 1 };
const path = '/装备/' + chest.id;
const remove = { op: 'remove', path };
const zero = { op: 'replace', path: path + '/数量', value: 0 };
const pendant = { op: 'insert', path: '/装备/-', value: { 名称: '寒松辟邪玉佩', 类型: '饰品', 品级: '绿色', 细分类型: '玉佩',
  数量: 1, 效果: '装备时敏捷+1，体质+1。', 攻防: '防御力 4-6', 耐久: '20/20', 评分: '29', 获得途径: '开启带霜的兽皮宝箱',
  已装备: false, 槽位: '' } };
const herbs = { op: 'insert', path: '/物品/-', value: { 名称: '止血草', 类型: '消耗品', 细分类型: '草药', 数量: 2,
  品级: '白色', 效果: '外敷或嚼服，6秒内恢复30点生命值，小幅止血。', 获得途径: '开启带霜的兽皮宝箱' } };
const story = '你打开了带霜的兽皮宝箱，获得寒松辟邪玉佩与两株止血草。';
const code = (ops: object[]) => '<UpdateVariable><Analysis>开箱</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const bag = () => useItems.getState();
const plan = (ops: object[], relaxed = true) =>
  prepareMvuSettlement(story, { update: code(ops) }, '开启宝箱', [], { strict: true, relaxed });

beforeEach(() => {
  useItems.setState({ items: [{ ...chest }], recentlyDeleted: [] });
  seedItemsIfEmpty(bag().items);
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useItems.setState(useItems.getInitialState());
  itemCoreReset();
  localStorage.clear();
});

it.each([false, true])('装备表开箱按原编号核销一次，未穿戴玉佩和两株草药一起入库，宽松=%s', relaxed => {
  const ops = [remove, pendant, herbs], raw = code(ops);
  const result = plan(ops, relaxed);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  expect(bag().items).toEqual([chest]);
  expect(code(ops)).toBe(raw);
  runStateTransaction('开箱', result.apply!);
  expect(bag().items).toHaveLength(2);
  expect(bag().items).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: pendant.value.名称, quantity: 1, equipped: false }),
    expect.objectContaining({ name: herbs.value.名称, quantity: 2 }),
  ]));
  expect(bag().recentlyDeleted).toMatchObject([{ id: chest.id, quantity: 1, deleteKind: 'used' }]);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(plan(ops, relaxed).apply).toBeUndefined();
});

it('新增装备仅兼容未穿戴的布尔回显，拒绝矛盾槽位', () => {
  expect(plan([zero, pendant, herbs]).plan.pending).toBeUndefined();
  for (const change of [{ 槽位: 'accessory:#1' }, { 已装备: true }, { 已装备: 'false' }, { _编号: chest.id }])
    expect(plan([remove, { ...pendant, value: { ...pendant.value, ...change } }, herbs]).apply).toBeUndefined();
});

it('只把完整快照中的同编号装备转为核销，预览保留原序号与只读资料', () => {
  const before = buildMvuSnapshot().data;
  const notes: string[] = [];
  let preview: VerifiedPatch | undefined;
  const next = applyMvuPatch([remove], before, undefined, notes, { preview: p => { preview = p; } }, [8]);
  expect(preview).toMatchObject({ indices: [8], operations: [zero] });
  expect(notes.join()).toContain('第9条');
  expect(next.装备).toMatchObject({ [chest.id]: { _编号: chest.id, 数量: 0 } });
  expect(before.装备).toMatchObject({ [chest.id]: { _编号: chest.id, 数量: 1 } });
  expect(() => applyMvuPatch([remove], { 装备: before.装备 })).toThrow(/只读/);
  expect(() => applyMvuPatch([remove], { ...before, 装备: { [chest.id]: { _编号: 'I_B1_02', 数量: 1 } } })).toThrow(/原编号/);
});

it('错号、重复扣除、同件改写和锁定不放行，也不会单独发放奖励', () => {
  for (const ops of [[remove, remove], [remove, zero], [zero, remove], [{ ...remove, value: 0 }],
    [{ ...remove, path: '/装备/I_B1_02' }], [{ ...remove, path: path + '/_编号' }],
    [remove, { op: 'replace', path: path + '/备注', value: '开过' }]]) {
    expect(plan([...ops, pendant, herbs]).apply, JSON.stringify(ops)).toBeUndefined();
  }
  const pending = plan([remove, pendant, herbs]);
  useLocks.getState().lock(lkItemField(chest.id, 'effect'));
  expect(() => runStateTransaction('开箱', pending.apply!)).toThrow(/锁定/);
  expect(plan([remove, pendant, herbs]).apply).toBeUndefined();
  expect(bag().items).toEqual([chest]);
  expect(bag().recentlyDeleted).toEqual([]);
});

it('装备整件移除不能绕过本轮可见范围、穿戴和收纳限制', () => {
  const hidden = { ...buildMvuSnapshot().data, 装备: {} };
  const result = prepareMvuSettlement(story, { update: code([remove, pendant, herbs]), sentView: { data: hidden, separate: true } },
    '开启宝箱', [], { strict: true, relaxed: true });
  expect(result.apply).toBeUndefined();
  for (const flag of [{ locked: true }, { archived: true }, { equipped: true, equipSlot: 'weapon:off1' }]) {
    useItems.setState({ items: [{ ...chest, ...flag }] });
    expect(plan([remove, pendant, herbs]).apply).toBeUndefined();
  }
});
