import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { castNames, castIdentities, castName } from './castScene';
import { keyOf, plain } from './castFields';
import { restingPet } from './castPet';
import { importantDeeds } from './heroDeeds';
import { npcTier, type NpcTier } from './npcTier';
import type { ContextSelection } from './contextTypes';
import { compactMap, entries, matcher, object, relevance, selectKeys, tail, type Row } from './contextRows';

interface Person {
  names: string[];
  protected: boolean;
  last: number;
  tier?: NpcTier;
}
export type CastIndex = Record<string, Person>;

// 不把档案标成 archived。这里只记录原快照允许索引的编号，重算时也不从结算后的世界借资料。
export function indexCast(data: Row): CastIndex {
  const people = useNpc.getState().npcs;
  const known = castIdentities(Object.values(people), usePlayer.getState().profile.name);
  const involved = matcher(JSON.stringify([data.任务, data._面板已结算]));
  const ids = [...Object.keys(object(data._离场NPC)), ...Object.keys(object(data.在场NPC)), ...Object.keys(object(data.宠物))];
  const result: CastIndex = {};
  for (const id of ids) {
    const n = people[id];
    if (!n || (Object.hasOwn(object(data._离场NPC), id) && plain(castName(n)) !== object(data._离场NPC)[id])) continue;
    const names = castNames(n).filter(name => known.get(keyOf(name)) === id);
    const important = !!(n.keepForever || n.isBond || n.isFriend || n.partyMember || n.affiliatedTeam ||
      involved(id) || names.some(name => involved('', name)) ||
      /恋人|夫妻|伴侣|契约|债务|欠款|未交付/.test(n.relations ?? ''));
    result[id] = { names, last: n.lastSeenTurn ?? 0, protected: important, tier: npcTier(n) };
  }
  return result;
}

function character(row: Row, detailed: boolean, context: ContextSelection) {
  const main = selectKeys(row, '姓名','身份','类别','种类','主人','在场','关系','好感度','状态','HP','EP','_HP上限','_EP上限',
    '_原卡编号','_锁定','_已初始化空栏','职业','阶位','性别','年龄','私密档案','限时状态','外观','当前动机','短期目标','_好友','_羁绊','战斗中',
    '信任','尊重','情欲','沉沦','基础属性','_属性锁定','新增经历','新增记忆','新增物品','新增技能','新增天赋','新增称号','新增限时状态');
  if (!detailed) return {
    ...main,
    附加信息: selectKeys(object(row.附加信息), '位置','所属势力','立场'),
    背包: compactMap(row.背包, r => selectKeys(r, '名称','数量','已装备','槽位','耐久','已锁定','锁定字段','_强化等级')),
    技能: compactMap(row.技能, r => selectKeys(r, '名称','等级','品级','消耗','冷却','_锁定','锁定字段')),
    天赋: compactMap(row.天赋, r => selectKeys(r, '名称','品级','_锁定')),
    称号: compactMap(row.称号, r => selectKeys(r, '名称','已佩戴')),
  };
  const n = Math.min(4, Math.floor(context.options.recentDeeds * context.scale));
  const memory = object(row._记忆);
  const result: Row = { ...row, _经历: importantDeeds(Array.isArray(row._经历) ? row._经历 : [], Math.min(n, 3)), _记忆: {
    shortTerm: tail(memory.shortTerm, n), longTerm: tail(memory.longTerm, 1), core: tail(memory.core, 2),
  } };
  for (const k of ['_旧版近况','_头像标签','_头像提示词','_形象特征']) delete result[k];
  return result;
}

export function selectCast(data: Row, c: ContextSelection, index: CastIndex, light?: ReadonlySet<string>) {
  const { direct, prior, limit } = relevance(c);
  const match = (id: string, fn: ReturnType<typeof matcher>) => fn(id) || index[id]?.names.some(name => fn('', name));
  const weight = (id: string) => match(id, direct) ? 5 : (c.options.autoWake && match(id, prior)) ? 4 :
    index[id]?.protected ? 3 : 1;
  const age = (id: string) => Math.max(0, c.turn - (index[id]?.last ?? 0));
  const sort = (a: string, b: string) => weight(b) - weight(a) || age(a) - age(b);
  const roster = [...entries(data.在场NPC), ...entries(data.宠物).filter(([, row]) => row.在场 !== false)];
  const detail = new Set(roster.map(([id]) => id).filter(id => !light?.has(id)).sort(sort).slice(0, limit(c.options.npcDetail)));
  const cast = (rows: unknown, pets = false) => compactMap(rows, (r, id) =>
    pets && r.在场 === false ? restingPet(r) : character(r, detail.has(id) || weight(id) === 5 || !!r.战斗中, c));
  let sleeping = 0, awakened = 0, rest = limit(c.options.npcIndex);
  const outside: Row = {};
  const names = object(data._离场NPC);
  for (const id of Object.keys(names).sort(sort)) {
    const p = index[id];
    const idle = age(id);
    const asleep = !p?.protected && idle >= c.options.sleepTurns;
    const hit = c.options.autoWake && weight(id) >= 4;
    if (!p?.protected && !hit && (asleep || rest-- <= 0)) { sleeping++; continue; }
    if (asleep && hit) awakened++;
    outside[id] = names[id];
  }
  if (c.options.autoWake) awakened += roster.filter(([id, row]) =>
    !row.在场 && !index[id]?.protected && age(id) >= c.options.sleepTurns && match(id, direct)).length;
  const view = { 在场NPC: cast(data.在场NPC), 宠物: cast(data.宠物, true), _离场NPC: outside };
  return { view, sleeping, awakened };
}
