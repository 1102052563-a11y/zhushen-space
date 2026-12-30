import { useItems } from '../../store/itemStore';
import { usePlayer } from '../../store/playerStore';
import { object, type Row } from './contextRows';
import { confirmConsumption, MissingConsumptionEvidence } from './itemLifecycle';
import type { VerifiedPatch } from './protocol';

// 生活用品按普通物品入库。换穿与换包只改变外观，不能把上一套当作已消耗的库存。
const clothing = /(?:衣|外套|夹克|衬衫|制服|工装|作业服|背心|马甲|裤|裙|鞋|靴|袜|帽|手套|围巾|腰带|皮带|帆布包|背包|肩包|挎包|手提包|提袋|行李包|旅行包)(?:子)?(?:$|[（(【])/;
const disposal = /耗尽|耗光|消耗|用掉|用尽|用完|用光|吃光|喝光|饮尽|拆解|分解|献祭|熔炼|销毁|损毁|报废|毁掉|摧毁|丢[弃掉]|扔[掉进到入]|舍弃|失去|遗失|被夺|被抢|赠[给予]|[送交递]给|交还|归还|退还/;
const bag = /(?:帆布包|背包|肩包|挎包|手提包|提袋|行李包|旅行包)(?:$|[（(【])/;

// 换包时模型有时把旧容器及随身物一并清零。仅在确有换包动作，或新旧包同时出现在补丁里时处理。
function replacingBag(after: Row, prev: Row, next: Row, story: string) {
  if (!Array.isArray(after.新增物品) || !after.新增物品.some(it => bag.test(String(object(it).名称)))) return false;
  return /换包|(?:转装|装进|塞进|移入|放进|收进|换到|转移到).{0,12}包/.test(story) ||
    Object.entries(prev).some(([id, it]) => bag.test(String(object(it).名称)) && object(next[id]).数量 === 0);
}

export function protectOutfit(before: Row, after: Row, patch: VerifiedPatch, sold: ReadonlySet<string>,
  input: string, story: string, notes: string[]) {
  const prev = object(before.背包), next = object(after.背包);
  const changing = /换穿|换装|穿戴|换上|换下|脱下|穿上|戴上|戴好|戴妥|摘下|背上|换掉|收起|收进|装进/.test(story) ||
    Array.isArray(after.新增物品) && after.新增物品.some(it => clothing.test(String(object(it).名称)));
  if (!changing) return;
  const rebag = replacingBag(after, prev, next, story);
  const items = useItems.getState().items;
  const playerName = usePlayer.getState().profile.name;
  const kept: string[] = [];
  for (const [index, op] of patch.operations.entries()) {
    if (op.op !== 'replace' && op.op !== 'delta') continue;
    const id = /^\/背包\/(I_B1_\d+)\/数量$/.exec(op.path)?.[1];
    if (!id || sold.has(id)) continue;
    const old = object(prev[id]), row = object(next[id]);
    if (old.已锁定 || old.已装备 || old._已收纳 || old.锁定字段 || typeof old.数量 !== 'number' ||
        typeof row.数量 !== 'number' || old.数量 <= row.数量 || row.数量 < 0 ||
        (op.op === 'delta' ? op.value !== row.数量 - old.数量 : op.value !== row.数量)) continue;
    const item = items.find(it => it.id === id);
    if (!item || item.quantity !== old.数量 || item.name !== old.名称) continue;
    const mask = /口罩(?:$|[（(【])/.test(item.name) && (item.category === '凡物' || item.category === '消耗品');
    const carried = rebag && row.数量 === 0 && (item.category === '凡物' || item.category === '重要物品');
    if (mask ? row.数量 !== old.数量 - 1 : !carried && (item.category !== '凡物' || item.quantity !== 1 || !clothing.test(item.name))) continue;
    // 保留其他合法操作。多次改同一数量、联动改名/耐久、整行替换仍由原校验处理。
    const base = '/背包/' + id;
    const related = patch.operations.filter(p => p.op !== 'move' && (p.path === base || p.path.startsWith(base + '/')));
    if (related.some(p => p !== op && (p.op !== 'replace' || p.path !== base + '/备注'))) continue;
    // 换包的回复可能只写“数量 -1”，没有配套备注。戴着旧口罩或转装不能再扣一枚。
    if (mask && !rebag && !related.some(p => p !== op)) continue;
    if (mask || story.split(/[。！？；，,\n]/u).some(part =>
      (part.includes(item.name) || part.includes(id)) && disposal.test(part))) {
      try {
        confirmConsumption(item, items, story, input, old.数量 - row.数量, playerName);
        continue;
      } catch (error) {
        if (!(error instanceof MissingConsumptionEvidence)) throw error;
      }
    }
    row.数量 = old.数量;
    patch.operations[index] = { op: 'replace', path: op.path, value: old.数量 };
    // 没有取用依据时，不让备注写入错误的剩余数量。
    if (mask) for (const note of related) {
      if (note.op === 'replace' && note.path === base + '/备注') note.value = row.备注 = old.备注;
    }
    kept.push(item.name);
  }
  if (kept.length) notes.push('换装未核实消耗或交付，已保留' + kept.join('、') + '的原库存');
}
