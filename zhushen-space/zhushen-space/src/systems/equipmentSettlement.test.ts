import { beforeEach, expect, it } from 'vitest';
import { type InventoryItem, type SocketedGem, useItems } from '../store/itemStore';
import { useSettings } from '../store/settingsStore';
import { applyItemCommands, parseAllItemCommands, pickTargetItem } from './stateParser';
import { destroyEquipmentUnit, splitEquipmentUnit } from './equipmentSettlement';
import { runStateTransaction } from './stateTransaction';
import { panelGuard } from './panelGuard';

const bag = useItems.getState;
const gem: SocketedGem = { name: '星辉石', tier: '蓝色', gemId: 'I_B1_08', slot: '通用', attr: '力量', statText: '力量+3', high: false };
const blade: InventoryItem = { id: 'I_B1_04', name: '长刀', quantity: 1, gradeDesc: '绿色', category: '武器', effect: '', equipped: false, tags: [], addedAt: 1 };
const second = { ...blade, id: 'I_B1_05', gradeDesc: '蓝色' };
beforeEach(() => {
  useItems.setState({ items: [blade, second], panelEvents: [], recentlyDeleted: [] });
});

it('穿戴按指定编号，不默认第一件，也不按丢失的编号换穿同名装备', () => {
  const auto = useSettings.getState().allowAutoEquip;
  useSettings.setState({ allowAutoEquip: true });
  try {
    const run = (id?: string) => applyItemCommands(parseAllItemCommands(
      '<upstore>equipItem(' + JSON.stringify({ itemId: id, name: blade.name, slot: 'weapon', weaponHand: 'main' }) + ')</upstore>'));
    run();
    expect(bag().items.some(it => it.equipped)).toBe(false);
    run(second.id);
    expect(bag().items.filter(it => it.equipped).map(it => it.id)).toEqual([second.id]);
    useItems.setState({ items: [blade] });
    run(second.id);
    expect(bag().items[0].equipped).toBe(false);
  } finally {
    useSettings.setState({ allowAutoEquip: auto });
  }
});
it('消耗、销毁不能按模糊名、冲突编号或过期编号选同名装备与宝石', () => {
  expect(pickTargetItem([blade, second], undefined, '长刀')).toBeNull();
  expect(pickTargetItem([blade, second], second.id, '长刀')).toBe(second);
  expect(pickTargetItem([blade, { ...second, id: blade.id }], blade.id)).toBeNull();
  expect(pickTargetItem([blade], second.id, blade.name)).toBeNull();
  expect(pickTargetItem([{ ...blade, name: '短刀' }, second], blade.id, second.name, true)).toBeNull();
  expect(pickTargetItem([blade], '长刀')).toBe(blade);
  expect(pickTargetItem([blade, second].map(it => ({ ...it, category: '宝石' })), '长刀')).toBeNull();
});
it('旧档叠装拆分后只记消耗一件，两个同源孔位各返一颗，不生成可恢复副本', () => {
  const old = { ...second, quantity: 3, gems: [gem, gem] };
  useItems.setState({ items: [blade, old] });
  const extract = () => runStateTransaction('精髓提取', () => destroyEquipmentUnit(splitEquipmentUnit(old), '提取返还'));
  extract();
  const rows = bag().panelEvents[0].items;
  expect(rows.filter(i => i.name === old.name)).toEqual([{ id: old.id, left: 0, delta: -1, name: old.name }]);
  expect(rows.filter(i => i.name === gem.name).reduce((n, i) => n + i.delta, 0)).toBe(2);
  expect(bag().items.filter(i => i.category === '武器')).toMatchObject([blade, { quantity: 2, gems: undefined }]);
  expect(bag().recentlyDeleted).toEqual([]);
  expect(extract).toThrow();
  expect(bag().panelEvents).toHaveLength(1);
});
it('第二个孔记录损坏时撤销拆组、首颗入库和面板记录', () => {
  const old = { ...second, quantity: 3, gems: [gem, { ...gem, name: '' }] };
  useItems.setState({ items: [blade, old] });
  expect(() => runStateTransaction('精髓提取', () => destroyEquipmentUnit(splitEquipmentUnit(old), '提取返还'))).toThrow();
  expect(bag().items).toEqual([blade, old]);
  expect(bag().panelEvents).toEqual([]);
});
it('面板拆石后原生整行重复回写不能恢复已取出的宝石或覆盖装备等级', () => {
  const row = { 名称: second.name, 数量: 1, _镶嵌孔: 2, _强化等级: 4, _进阶次数: 1 };
  const before = { 装备: { [second.id]: row, [blade.id]: row } };
  const copy = { ...row, _嵌入宝石: [gem], _镶嵌孔: 1, _强化等级: 5, _进阶次数: 2 };
  const next = { 装备: { [second.id]: { ...copy }, [blade.id]: { ...copy } } };
  const guard = panelGuard([{ id: 'txn', source: '宝石取出', coins: [],
    items: [{ id: second.id, name: second.name, delta: 0, left: 1, changed: true }] }]);
  guard.stripMvu(before, next, [], true);
  expect(next.装备[second.id]).toEqual(row);
  expect(next.装备[blade.id]).toEqual(copy);
});
