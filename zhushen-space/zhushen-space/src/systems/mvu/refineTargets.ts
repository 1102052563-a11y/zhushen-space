import { useCharacters } from '../../store/characterStore';
import { useFaction } from '../../store/factionStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { isLockedKey, lkCharSkill, lkCharTrait, lkFactionField, lkItemField, lkNpcField, lkPlayerField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc, type NpcOwnedItem } from '../../store/npcStore';
import { usePlayer, type StatusEffect } from '../../store/playerStore';
import { useVariables } from '../../store/variableStore';
import { isPetLike } from '../petEvolution';
import { createRelationResolver, isRelationName, normalizeRelationName } from '../relationTargets';
import { availableMvuNpc } from './cast';
import { castName, castNames } from './castScene';
import { object, type Row } from './contextRows';
import { factionFacts, factionIdentity } from './factionLore';
import { buildMvuSnapshot } from './snapshot';
import { snapshotConflict } from './snapshotGuard';

export interface RefineEntry {
  编号: number;
  目标: string;
  原文: string;
  依据: Row;
  最多字数: number;
  // 仅本地预览与提交时使用，序列化请求不会包含函数或人物表。
  newRelations?: (text: string) => string;
  factionValue?: (text: string) => string;
}

const factionFields = [
  ['leader', '首领'], ['members', '核心成员'], ['type', '类型'], ['scale', '规模'], ['territory', '地盘'],
  ['resources', '资源'], ['assets', '资产'], ['goal', '目标'], ['background', '背景'],
] as const;

function validFactionValue(value: string) {
  return value && !/^(?:无|未知|不详|不明|暂缺|暂无|未公开|未透露|待定|没有|无资料|[-—?？]+)$|(?:^|[^\w])[BCGF]\d+(?![\w])|[\p{N}+＋%％]|可能是|疑似|推测|尚不明确/iu.test(value);
}

function mapList<T>(rows: T[], update: (source: T) => T) {
  const result = rows.map(update);
  return result.some((row, i) => row !== rows[i]) ? result : rows;
}

function unique<T>(rows: T[], key: (row: T) => string, update: (source: T) => T) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
  return mapList(rows, row => key(row) && counts.get(key(row)) === 1 ? update(row) : row);
}

function facts(data: Row): Row {
  return Object.fromEntries(Object.entries(data).filter(([, v]) =>
    typeof v === 'string' && !!v.trim() && !/^data:/i.test(v)).map(([k, v]) => [k, String(v).slice(0, 600)]));
}

// 只补完整的新分段。姓名、别名和档案编号使用图谱自身的匹配规则，保留剧情已改写的关系。
function missingRelations(text: string, room: number, existing: string[], key: (name: string) => string) {
  const seen = new Set(existing.map(key));
  let result = '';
  for (const part of text.split(/[;；]/)) {
    const fields = part.split(/[:：]/).map(v => v.trim());
    const [name, label] = fields;
    if (fields.length !== 2 || !label || !isRelationName(name) ||
        /^(?:[BCG]\d+|主角|玩家|本人|自己|未知|不详|姓名|某人|无)$/iu.test(name) ||
        /^(?:未知|不详|关系|无)$|[\p{N}%％+＋]/u.test(label)) continue;
    const target = key(name);
    if (!target || seen.has(target)) continue;
    const segment = (result ? ';' : '') + name + ':' + label;
    if (result.length + segment.length > room) continue;
    seen.add(target);
    result += segment;
  }
  return result;
}

// 只枚举明确允许追加的字段。编号由本地分配，返回值不能指定路径、属性名或存档 ID。
// 两遍遍历使用同一套映射。提交时从最新对象创建浅副本，等待期间补完的图片等不会丢失。
export function refinementScope(additions = new Map<number, string>()) {
  const player = usePlayer.getState().profile;
  const world = useMisc.getState();
  const npcs = useNpc.getState().npcs;
  const cast = Object.entries(npcs).filter(([id, n]) => id === n.id && availableMvuNpc(n));
  const resolve = createRelationResolver(Object.values(npcs), player.name);
  // 不使用正文的精简窗口。把本世界仍可寻址的角色一并纳入冲突检测，不发出整份快照。
  const snapshot = buildMvuSnapshot(cast.map(([id]) => id).join(' '));
  const { data } = snapshot;
  const entries: RefineEntry[] = [];
  const identity: string[] = [];
  const writes: (() => void)[] = [];
  function append<T extends object>(row: T, key: keyof T, name: string, context: Row, limit = 512, factionValue?: RefineEntry['factionValue']): T {
    const value = row[key] ?? '';
    if (typeof value !== 'string' || limit - value.length < 15 || /^data:/i.test(value)) return row;
    const id = entries.length + 1;
    entries.push({ 编号: id, 目标: name, 原文: value, 依据: facts(context), 最多字数: Math.min(200, limit - value.length - 1), factionValue });
    const update = additions.get(id);
    const more = update && factionValue ? factionValue(update) : update;
    if (!more) return row;
    const separator = value && !/[。！？；.!?\s]$/u.test(value) ? '。' : '';
    return { ...row, [key]: value + separator + more };
  }

  function loadout(id: string, owner: string) {
    const current = useCharacters.getState().characters[id];
    if (!current) return;
    const pinned = (field: string) => isLockedKey(id === 'B1' ? lkPlayerField(field) : lkNpcField(id, field));
    const skills = pinned('skills') ? current.skills : unique(current.skills ?? [], s => s.id, s => {
      if (!s.name || ['effect', 'desc', 'effectDetail'].some(k => isLockedKey(lkCharSkill(id, s.name, k)))) return s;
      identity.push(id, s.id);
      return append(s, 'effectDetail', owner + ' · 技能「' + s.name + '」', {
        类型: s.skillType, 等级: s.level, 品级: s.rarity, 描述: s.desc, 效果: s.effect, 消耗: s.cost,
        冷却: s.cooldown, 目标: s.target, 伤害: s.damage, 属性加成: s.attrBonus, 各层效果: s.layerEffects, 备注: s.note,
      });
    });
    const traits = pinned('traits') ? current.traits : unique(current.traits ?? [], t => t.name, t => {
      if (['effect', 'desc', 'effectDetail'].some(k => isLockedKey(lkCharTrait(id, t.name, k)))) return t;
      return append(t, 'effectDetail', owner + ' · 天赋「' + t.name + '」', {
        类型: t.category, 品级: t.rarity, 来源: t.source, 描述: t.desc, 效果: t.effect, 属性加成: t.attrBonus, 备注: t.note,
      });
    });
    const titles = pinned('titles') || !current.titles ? current.titles : unique(current.titles, t => t.name, t =>
      append(t, 'desc', owner + ' · 称号「' + t.name + '」', { 来源: t.source, 效果: t.effect, 额外效果: t.bonusEffect }));
    const subs = current.subProfessions;
    const subProfessions = id !== 'B1' || !subs || pinned('subProfessions') ? subs : mapList(subs, sp => {
      if (!sp.recipes) return sp;
      const recipes = unique(sp.recipes, r => r.id, r =>
        append(r, 'desc', sp.name + ' · 配方「' + r.name + '」', { 材料: r.materials, 产物: r.output, 档位: r.tier }));
      return recipes === sp.recipes ? sp : { ...sp, recipes };
    });
    if (skills !== current.skills || traits !== current.traits || titles !== current.titles || subProfessions !== subs) {
      const next = { ...current, skills, traits, titles, subProfessions };
      writes.push(() => useCharacters.setState(s => ({ characters: { ...s.characters, [id]: next } })));
    }
  }

  function items<T extends InventoryItem | NpcOwnedItem>(list: T[], owner: string, hero = false) {
    return unique(list, it => it.id, it => {
      const gear = Object.hasOwn(object(data.装备), it.id);
      if (!it.name || it.locked || (hero && !gear && !Object.hasOwn(object(data.背包), it.id)) ||
          ['effect', 'intro', 'effectDetail'].some(k => isLockedKey(lkItemField(it.id, k)))) return it;
      identity.push(it.id);
      return append(it, 'effectDetail', owner + ' · ' + ((hero ? gear : it.equipped) ? '装备' : '物品') + '「' + it.name + '」',
        { 类型: it.category, 品级: it.gradeDesc, 效果: it.effect, 外观: it.appearance, 简介: it.intro, 词缀: it.affix,
          主动效果: it.activeEffect, 使用需求: it.requirement, 来源: it.acquisition });
    });
  }

  function statuses(list: StatusEffect[], owner: string) {
    return unique(list, s => s.id, s => append(s, 'desc', owner + ' · 限时状态「' + s.name + '」',
      { 来源: s.source, 类型: s.type, 效果: s.effect, 时长: s.durationDesc }));
  }

  loadout('B1', '主角');
  const bag = useItems.getState().items;
  const nextBag = items(bag, '主角', true);
  if (nextBag !== bag) writes.push(() => useItems.setState({ items: nextBag }));
  let profile = player;
  const hero = { 姓名: player.name, 身份: player.identity, 职业: player.profession, 种族: player.race, 性格: player.personality };
  for (const [key, label, hint] of [
    ['appearance', '外观', player.appearance], ['background', '背景', player.background],
    ['raceDetail', '种族详情', player.race], ['personalityDetail', '性格详情', player.personality],
  ] as const) {
    if (!isLockedKey(lkPlayerField(key)) && (player[key] || hint))
      profile = append(profile, key, '主角 · ' + label, hero, key === 'appearance' ? 512 : 2048);
  }
  if (player.statusEffects && !isLockedKey(lkPlayerField('statusEffects'))) {
    const next = statuses(player.statusEffects, '主角');
    if (next !== player.statusEffects) profile = { ...profile, statusEffects: next };
  }
  if (profile !== player) writes.push(() => usePlayer.setState({ profile }));

  for (const [id, n] of cast) {
    const owner = (isPetLike(n) ? '宠物' : 'NPC') + '「' + n.name.split('|')[0] + '」';
    const pinned = (key: string) => isLockedKey(lkNpcField(id, key));
    identity.push(id);
    loadout(id, owner);
    let next = n;
    const info = { 职业: n.profession, 阶位: n.realm, 性格: n.personality, 常驻外貌: n.baseAppearance, 背景: n.background };
    const original = n.relations ?? '';
    const separator = original && !/[;；]\s*$/.test(original) ? ';' : '';
    const room = 240 - original.length - separator.length;
    if (!isPetLike(n) && !pinned('relations') && room >= 3 && !/^data:/i.test(original)) {
      const number = entries.length + 1;
      const ids = original.split(/[;；\n]/).map(part => part.split(/[:：]/)[0].trim());
      const known = ids.filter(target => /^[CG]\d+$/.test(target) && npcs[target] && availableMvuNpc(npcs[target]))
        .map(target => target + '=' + castName(npcs[target])).join('、');
      const key = (name: string) => resolve(name, n) || normalizeRelationName(name);
      const newRelations = (text: string) => missingRelations(text, room, ['B1', id, ...castNames(n), ...ids], key);
      entries.push({ 编号: number, 目标: owner + ' · 关系图谱', 原文: original, 最多字数: room, newRelations,
        依据: facts({ 世界: n.worldName || world.worldName, 当前时间: world.worldTime, 身份: n.title,
          背景: n.background, 职业: n.profession, 当前动机: n.motiveNow, 已有编号: known }) });
      const update = additions.get(number);
      const more = update && newRelations(update);
      if (more) next = { ...next, relations: original + separator + more };
    }
    for (const [key, label] of [
      ['personality', '性格'], ['background', '背景'], ['appearanceDetail', '外貌详情'], ['motiveNow', '当前动机'],
      ['shortGoal', '短期目标'], ['longGoal', '长期目标'], ['principles', '原则底线'], ['selfNarration', '自述'],
      ['review', '评价'], ['innerThought', '内心想法'],
    ] as const) {
      if (!pinned(key) && (n[key] || (key === 'appearanceDetail' && n.baseAppearance)))
        next = append(next, key, owner + ' · ' + label, info, 2048);
    }
    if (!pinned('items') && n.items) {
      const list = items(n.items, owner);
      if (list !== n.items) next = { ...next, items: list };
    }
    if (!pinned('statusEffects') && n.statusEffects) {
      const list = statuses(n.statusEffects, owner);
      if (list !== n.statusEffects) next = { ...next, statusEffects: list };
    }
    if (next !== n) writes.push(() => useNpc.setState(s => ({ npcs: { ...s.npcs, [id]: next } })));
  }

  for (const id of Object.keys(object(data.势力))) {
    const f = useFaction.getState().factions[id];
    let next = f;
    const scope = world.worldName || f.worldName;
    const info = facts({ 世界: scope, 当前时间: world.worldTime, 地点: object(data.世界).地点, 名称: f.name,
      ...Object.fromEntries(factionFields.map(([key, label]) => [label, f[key]])),
      近期大事: f.deeds?.slice(-3).map(d => d.description).join('。') });
    const reference = factionFacts(scope, Object.values(info).join('\n'), f.name);
    const known = factionIdentity(scope, f.name);
    for (const [key, label] of factionFields) {
      if (isLockedKey(lkFactionField(id, key)) || (f[key]?.trim() && key !== 'background' && key !== 'goal')) continue;
      const hint = object(reference)[label];
      // 对版本或时点有歧义的组织，不能从现场人员反推总负责人。通用组织仍可由模型查证。
      if (key === 'leader' && known && !hint) continue;
      const factionValue = (value: string) => {
        if (key === 'leader' && typeof hint === 'string') return hint;
        if (!validFactionValue(value)) return '';
        if (key === 'leader' && (!isRelationName(value) || /^(?:队长|首领|负责人|本人|主角|玩家|未登场|不确定)$/.test(value))) return '';
        return value;
      };
      next = append(next, key, '势力「' + f.name + '」 · ' + label,
        { ...info, 原作参考: hint }, key === 'background' ? 1024 : 512, factionValue);
    }
    if (next !== f) writes.push(() => useFaction.setState(s => ({ factions: { ...s.factions, [id]: next } })));
  }
  const tasks = unique(world.tasks, t => t.id, t => {
    if (t.locked || !Object.hasOwn(object(data.任务), t.id)) return t;
    const info = { 描述: t.desc, 进度: t.progress, 状态: t.status, 当前目标: t.rings?.find(r => r.status === 'active')?.goal };
    return append(t, 'refinement', '任务「' + t.name + '」 · 补充说明', info);
  });
  const contractors = world.contractors.note ? append(world.contractors, 'note', '世界 · 契约者动向',
    { 世界: world.worldName }, 320) : world.contractors;
  if (tasks !== world.tasks || contractors !== world.contractors) writes.push(() => useMisc.setState({ tasks, contractors }));
  const vars = useVariables.getState().variables;
  const variables = unique(vars, v => v.key, v => {
    // 文本枚举、标志和预设旋钮可能参与条件判断，只处理明确用作描述的自定义文本。
    if (!Object.hasOwn(object(data.自定义变量), v.key) || v.key.startsWith('_') || v.type !== 'string' ||
        !v.value || !/(?:描述|背景|详情|介绍|简介|说明|外观|小传)$/.test(v.label || v.key)) return v;
    return append(v, 'value', '自定义变量 · ' + (v.label || v.key), { 定义: v.desc });
  });
  if (variables !== vars) writes.push(() => useVariables.setState({ variables }));

  const signature = JSON.stringify([identity, entries]);
  return { entries, snapshot, signature, apply() { for (const write of writes) write(); } };
}

export function checkRefinement(scope: ReturnType<typeof refinementScope>, additions?: Map<number, string>) {
  const live = refinementScope(additions);
  if (scope.signature !== live.signature || snapshotConflict(scope.snapshot, live.snapshot))
    throw Error('变量、角色或锁定设置已变化。已保留当前进度，请重新细化。');
  return live;
}
