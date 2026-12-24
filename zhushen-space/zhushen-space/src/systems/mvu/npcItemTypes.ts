import { ITEM_CATEGORIES, type ItemCategory } from '../../store/itemStore';
import { castFieldLabel, type Data } from './castFields';

export const npcItemTypes = [...ITEM_CATEGORIES, '法宝'] as const;
export const npcItemRule = '物品类型只写' + npcItemTypes.join('/') +
  '。药剂、丹药、灵药写消耗品，护甲写防具，首饰写饰品，原称写细分类型。';

// 只匹配明确的类型词，不从名字、效果或槽位猜测用途。不要把未知类型降为可穿戴的其他物品。
const aliases = new Map<string, ItemCategory>([
  ['护甲', '防具'], ['护具', '防具'], ['战甲', '防具'], ['盔甲', '防具'], ['首饰', '饰品'], ['配饰', '饰品'],
  ['消耗', '消耗品'], ['消耗物品', '消耗品'], ['药剂', '消耗品'], ['药品', '消耗品'], ['药水', '消耗品'],
  ['灵药', '消耗品'], ['丹药', '消耗品'], ['符箓', '消耗品'], ['卷轴', '消耗品'], ['食物', '消耗品'],
  ['药材', '材料'], ['矿石', '材料'], ['兽皮', '材料'], ['素材', '材料'],
  ['任务道具', '重要物品'], ['任务物品', '重要物品'], ['通行凭证', '重要物品'],
  ['道具', '工具'], ['阵具', '工具'], ['功法', '重要物品'], ['杂物', '其他物品'], ['其他', '其他物品'], ['特殊', '特殊物品'],
]);

function object(v: unknown): v is Data {
  return !!v && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}

function alias(value: unknown) {
  return typeof value === 'string' && value.length <= 32 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value)
    ? aliases.get(value.trim()) : undefined;
}

export function normalizeNpcItem(row: Data, note?: (message: string) => void): Data {
  const category = alias(row.类型);
  if (!category) return row;
  const original = String(row.类型).trim();
  const label = typeof row.名称 === 'string' ? '「' + castFieldLabel(row.名称) + '」' : '';
  note?.('物品' + label + '类型由' + original + '改为' + category);
  return { ...row, 类型: category,
    ...(!Object.hasOwn(row, '细分类型') || row.细分类型 === '' ? { 细分类型: original } : {}) };
}

// 只触及人物物品，不重写主角物品、技能的类型或自定义数据。编辑旧物品不能顺带写入其他字段。
export function repairNpcItems(op: unknown, note: (message: string) => void): unknown {
  if (!object(op) || typeof op.path !== 'string' || !Object.hasOwn(op, 'value')) return op;
  const { path, value } = op;
  if (op.op === 'replace' && /^\/(?:在场NPC\/C\d+|宠物\/G\d+)\/背包\/[^/]+\/类型$/.test(path)) {
    const category = alias(value);
    if (!category) return op;
    note('背包物品类型由' + String(value).trim() + '改为' + category);
    return { ...op, value: category };
  }
  if (op.op !== 'insert' || !object(value)) return op;
  if (/^\/(?:在场NPC\/C\d+|宠物\/G\d+)\/新增物品\/-$/.test(path)) {
    const item = normalizeNpcItem(value, note);
    return item === value ? op : { ...op, value: item };
  }
  if ((path === '/新增NPC/-' || path === '/新增宠物/-') && Array.isArray(value.新增物品)) {
    const items = value.新增物品;
    const fixed = items.map((item, i) => object(item)
      ? normalizeNpcItem(item, text => note('第' + (i + 1) + '件' + text)) : item);
    if (fixed.some((row, i) => row !== items[i])) return { ...op, value: { ...value, 新增物品: fixed } };
  }
  return op;
}
