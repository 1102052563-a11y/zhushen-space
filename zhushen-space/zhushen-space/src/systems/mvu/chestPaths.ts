import type { ItemCategory } from '../../store/itemStore';
import { isChest } from '../chestEngine';
import { isEquippableCategory } from '../equipSlots';
import { object, type Row } from './contextRows';

// 只在原表确认可开启的箱子。带「宝箱」标签的武器、饰品等仍须按装备处理。
export function chestRow(value: unknown): boolean {
  const row = object(value);
  return typeof row.类型 === 'string' && typeof row.名称 === 'string' && !!row.名称 &&
    (row.类型 === '特殊物品' || !isEquippableCategory(row.类型) && row.类型 !== '宝石') &&
    isChest({ name: row.名称, category: row.类型 as ItemCategory, equipped: !!row.已装备,
      subType: typeof row.细分类型 === 'string' ? row.细分类型 : '',
      tags: Array.isArray(row.标签) ? row.标签 : [] });
}

export function gearChest(row: unknown): boolean {
  return object(row).类型 === '特殊物品' && chestRow(row);
}

// 仅定位原编号的整件/数量。新增队列、人物背包、详情字段都不参与跨表匹配。
export function chestTarget(data: Row, path: string) {
  const match = /^\/(物品|背包|装备)\/(I_B1_\d+)(\/数量)?$/.exec(path);
  if (!match) return;
  const [, source, id, field = ''] = match;
  const bag = object(data.背包), gear = object(data.装备);
  const table = gearChest(gear[id]) ? '装备' : chestRow(bag[id]) ? '背包' : undefined;
  if (!table) return;
  const row = object((table === '装备' ? gear : bag)[id]);
  const duplicate = Object.hasOwn(bag, id) && Object.hasOwn(gear, id);
  const valid = !duplicate && row._编号 === id && typeof row.数量 === 'number' &&
    Number.isSafeInteger(row.数量) && row.数量 > 0;
  const available = valid && !row.已装备 && !row.已锁定 && !row._已收纳 && !row.锁定字段;
  const base = '/' + table + '/' + id;
  return { id, table, row, duplicate, valid, available, base, path: base + field,
    alias: (source === '装备') !== (table === '装备') };
}
