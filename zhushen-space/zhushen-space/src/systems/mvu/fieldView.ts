import { readableNumbers } from './readableNumbers';
import { object, type Row } from './contextRows';

// 只记录当轮按行动、预算和人物分级选出的资料。主角与 NPC 可先后省略字段，
// 缺项检查和单字段宏均回到第一步省略之前，不会唤回早已裁掉的条目或访问实时存档。
const sources = new WeakMap<Row, Row>();
export const beforeFields = (data: Row) => sources.get(data) ?? data;
export function rememberFields(previous: Row, next: Row): Row {
  if (next !== previous) sources.set(next, beforeFields(previous));
  return next;
}

// 这里只处理公开路径。整表、人物和整条物品宏仍使用精简结果。
export function explicitField(keys: string[]) {
  if (keys[0] === '主角档案') return keys.length >= 2;
  if (['物品','装备','技能'].includes(keys[0])) return keys.length >= 3;
  if (keys[0] !== 'NPC' && keys[0] !== '宠物') return false;
  if (keys.length < 3) return false;
  if (['物品','技能','天赋','称号','限时状态'].includes(keys[2])) return keys.length >= 5;
  return (keys[2] !== '附加信息' && keys[2] !== '_记忆') || keys.length >= 4;
}

export const emptyText = (v: unknown) => typeof v === 'string' && !v.trim();
const emptyObject = (v: unknown) => !!v && typeof v === 'object' && Object.keys(v).length === 0;
export const missing = (v: unknown) => v == null || emptyText(v) || emptyObject(v);
const sameText = (a: unknown, b: unknown) => typeof a === 'string' && !!a.trim() && a === b;

export function locks(row: Row) {
  const keys = new Set<string>();
  for (const list of [row._锁定, row.锁定字段, row._锁定字段]) {
    for (const key of Array.isArray(list) ? list : typeof list === 'string' ? list.split(/[,，、;；|]/) : []) {
      if (typeof key === 'string') keys.add(key.trim());
    }
  }
  return keys;
}

export function entryView(source: Row, id: string) {
  const row = { ...source }, locked = locks(source);
  for (const [key, value] of Object.entries(source)) {
    if (locked.has(key) || ['名称','槽位','_锁定','锁定字段','_锁定字段','数值'].includes(key)) continue;
    if (key === '_编号' && value === id) delete row[key];
    else if (key.startsWith('_') ? missing(value) : emptyText(value)) delete row[key];
    else if ((key === '描述' || key === '简介') && sameText(value, source.效果)) delete row[key];
  }
  if (row._数值 && typeof row._数值 === 'object' && !Array.isArray(row._数值)) {
    const numbers = readableNumbers(row, object(row._数值), true);
    if (numbers) row._数值 = numbers;
    else delete row._数值;
  }
  return row;
}
