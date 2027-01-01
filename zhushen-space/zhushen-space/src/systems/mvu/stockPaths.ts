import { isStackableCat } from '../../store/itemStore';
import { isEquippableCategory } from '../equipSlots';
import { chestRow, chestTarget } from './chestPaths';
import { object, type Row } from './contextRows';

// 堆叠只认主角行的实际键与原编号。装备、宝箱、人物物品和新增队列各有自己的规则。
export function stackTarget(data: Row, path: string) {
  const match = /^\/(物品|背包|装备)\/(I_B1_\d+)(\/数量)?$/.exec(path);
  if (!match) return;
  const [, source, id, field = ''] = match;
  const row = object(object(data.背包)[id]);
  if (typeof row.类型 !== 'string' || !row.类型 || !isStackableCat(row.类型) ||
      isEquippableCategory(row.类型) || chestRow(row)) return;
  const duplicate = Object.hasOwn(object(data.装备), id);
  const valid = !duplicate && row._编号 === id && typeof row.名称 === 'string' && !!row.名称 &&
    typeof row.数量 === 'number' && Number.isSafeInteger(row.数量) && row.数量 > 0;
  const available = valid && !row.已锁定 && !row.已装备 && !row._已收纳 && !row.锁定字段;
  const base = '/背包/' + id;
  return { id, table: '背包', row, duplicate, valid, available, base, path: base + field, alias: source === '装备' };
}

// 交易行中的旧物有时写成完整路径。数字索引只指向本轮的新增队列，绝不作为旧物编号。
export function tradeStockId(data: Row, key: string) {
  const path = key.replace(/^\/stat_data\//, '/');
  const found = /^\/(物品|背包|装备)\/(I_B1_\d+)$/.exec(path);
  if (!found) return key;
  const [, table, id] = found;
  const gear = object(data.装备), bag = object(data.背包);
  if (Object.hasOwn(gear, id) && Object.hasOwn(bag, id)) return key;
  const own = object((table === '装备' ? gear : bag)[id]);
  if (own._编号 === id || stackTarget(data, path)?.available || chestTarget(data, path)?.available) return id;
  return key;
}
