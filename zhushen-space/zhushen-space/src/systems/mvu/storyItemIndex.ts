import { isEquippableCategory } from '../equipSlots';
import { matcher, object, selectKeys, type Row } from './contextRows';

const plot = /重要物品|任务|主线|支线|委托|剧情|关键|线索|信物|约定|伏笔|遗物|证物|物证|证据|凭证|回执|密信|契约书|通行证|信标|钥匙|地图|藏宝图/;
const generic = /^(?:普通|一般|常见|备用|简易|小型|大型|便携|标准|高级|低级|白色|绿色|蓝色|紫色|金色|稀有|材料|物品|补给|消耗品|工具|一[件个块瓶捆袋包份张枚])$/;

// 仅决定是否多保留详情，不把简称解析为唯一编号。同名和同一简称的候选均保留。
function mentioned(name: string, text: string) {
  for (const part of name.match(/[\p{Script=Han}]+/gu) ?? []) {
    if (part.length >= 2 && text.includes(part) && !generic.test(part)) return true;
    // 长物名中间的“指北针”与去掉产地、规格后的“皮囊”“粗盐”等。
    for (let i = 0; i + 3 <= part.length; i++) {
      const word = part.slice(i, i + 3);
      if (!generic.test(word) && text.includes(word)) return true;
    }
    if (part.length > 2 && [part.slice(0, 2), part.slice(-2)].some(word => !generic.test(word) && text.includes(word))) return true;
  }
  return false;
}

function protectedItem(row: Row) {
  if (row.类型 === '装备' || row.已装备 || row.已佩戴 || row.槽位 || row._战术 || row.战术 ||
      row.已锁定 || row._真名已锁定 || row.任务物品 || row.剧情物品 || row.关键物品 ||
      isEquippableCategory(String(row.类型))) return true;
  if ([row.锁定字段, row._锁定字段, row._锁定].some(v => Array.isArray(v) ? v.length > 0 : !!v)) return true;
  return [row.名称, row.类型, row.细分类型, row.标签, row.状态, row.效果, row.备注, row.简介, row.获得途径, row.外观, row._补充说明]
    .some(value => value && plot.test(String(value)));
}

/** 仅供独立正文的安静场景使用。只从本轮已可见的背包取字段，保留原键和顺序。 */
export function storyItemIndex(data: Row, input: string, recent: string): Row {
  const bag = object(data.背包);
  if (!Object.keys(bag).length) return data;
  const text = [input, recent, JSON.stringify([data.任务, data.新增任务, data._面板已结算, data.伏笔, data.线索, object(data.世界).真相])].join('\n');
  const hit = matcher(text);
  let result = bag;
  for (const [id, value] of Object.entries(bag)) {
    const row = object(value);
    const name = typeof row.名称 === 'string' ? row.名称.trim() : '';
    if (!name || protectedItem(row) || hit(id, name) || mentioned(name, text)) continue;
    const short = selectKeys(row, '名称', '类型', '品级', '数量', '状态', '耐久');
    for (const key of ['_已收纳', '_破损', '_强化等级']) if (row[key]) short[key] = row[key];
    if (row._编号 && row._编号 !== id) short._编号 = row._编号;
    if (Object.keys(short).length === Object.keys(row).length) continue;
    if (result === bag) result = { ...bag };
    result[id] = short;
  }
  return result === bag ? data : { ...data, 背包: result };
}
