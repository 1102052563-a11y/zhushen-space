import { canUsePrivateArchive, ensurePrivateArchive } from '../privateArchive';
import { privateColumn, privatePatch } from './privateCast';
import { useCharacters, type CharacterData, type Title, type Trait } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, looksDead, useNpc, type NpcRecord } from '../../store/npcStore';
import type { PlayerAttrs, StatusEffect } from '../../store/playerStore';
import { parseDurationMinutes, parseDurationTurns, statusClockMinutes } from '../gameClock';
import { isPetLike } from '../petEvolution';
import { isHomeWorld } from '../playerVitals';
import { dimensions, dimKeys, equal, type Data } from './castFields';
import { profileFields, profileView } from './castProfile';
import { castRows } from './castRows';
import { object } from './contextRows';
import { nativeInventory, nativeSkills } from './nativeAssets';

// 这些字段只在本地原生结算时补齐，避免离场/未列入提示词的角色丢失 delta 的基数。
export function nativeCastData(data: Data) {
  const chars = useCharacters.getState().characters;
  const present = object(data.在场NPC), pets = object(data.宠物);
  for (const n of Object.values(useNpc.getState().npcs)) {
    if (['__proto__', 'prototype', 'constructor'].includes(n.id)) continue;
    const target = isPetLike(n) ? pets : present;
    const current = object(target[n.id]);
    const complete = Object.hasOwn(current, '背包');
    target[n.id] = {
      ...(!complete ? { ...profileView(n), ...castRows(n, chars[n.id]) } : {}),
      姓名: n.name, 身份: n.realm?.split('|')[1] ?? n.profession ?? '', 类别: n.npcTag ?? '',
      主人: n.ownerId ?? '', 在场: n.onScene, 好感度: n.favor, 状态: n.status, 关系: n.relations,
      ...(n.mvuUid ? { _原卡编号: n.mvuUid } : {}),
      ...current,
      ...(n.deedLog?.length ? { _经历: structuredClone(n.deedLog) } : {}),
      HP: n.hp ?? current.HP ?? 0, EP: n.mp ?? current.EP ?? 0,
      _HP上限: n.maxHp ?? current._HP上限 ?? 0, _EP上限: n.maxMp ?? current._EP上限 ?? 0,
      已死亡: !!n.isDead, 队友: !!n.partyMember,
    };
  }
  data.在场NPC = present;
  data.宠物 = pets;
}

const string = (v: unknown): string => v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
const bool = (v: unknown) => !!v && !['false', '0', '否'].includes(v as string);
const num = (v: unknown) => {
  const value = Number(string(v));
  return Number.isFinite(value) ? value : 0;
};
function changes(old: Data, row: Data) {
  const keys = new Set([...Object.keys(old), ...Object.keys(row)]);
  return Object.fromEntries([...keys].filter(k => !equal(old[k], row[k])).map(k => [k, row[k]]));
}
function textFields(diff: Data, map: Record<string, string>) {
  return Object.fromEntries(Object.entries(map).filter(([k]) => Object.hasOwn(diff, k))
    .map(([k, field]) => [field, string(diff[k])]));
}

function attributes(value: unknown): Partial<PlayerAttrs> {
  const row = object(value);
  const attrs: Partial<PlayerAttrs> = {};
  for (const k of dimKeys) {
    const raw = row[dimensions[k]] ?? row[k];
    if (raw != null) attrs[k] = num(raw);
  }
  return attrs;
}

type Honors = { traits: Trait[]; titles: Title[]; statusEffects: StatusEffect[] };
// 已有记录按快照键定位，补丁增量只覆盖实际变化字段。新增队列允许重名，保留原先的隐藏数据。
function editRows<T extends { name: string }>(
  table: string, list: T[], before: Data, after: Data, write: (diff: Data, key: string, old?: T) => T,
) {
  const raw = after[table], add = after['新增' + table];
  if (equal(before[table], raw) && equal(before['新增' + table], add)) return list;
  const old = object(before[table]), next = object(raw);
  const result: T[] = [];
  const keys = new Set(Object.keys(old));
  function save(row: Data, key: string, current?: T) {
    if (!bool(row.移除) && !bool(row.解除))
      result.push(write(changes(object(old[key]), row), key, current));
  }
  for (const item of list) {
    const id = 'id' in item ? String(item.id) : item.name;
    const key = keys.has(id) ? id : [...keys].find(k => (object(old[k])._编号 ?? object(old[k]).名称) === id);
    if (key == null) { result.push(item); continue; }
    keys.delete(key);
    if (!Object.hasOwn(next, key)) continue;
    if (equal(next[key], old[key])) result.push(item);
    else save(object(next[key]), key, item);
  }
  for (const [key, row] of Object.entries(next)) if (!Object.hasOwn(old, key)) save(object(row), key);
  for (const values of [raw, add]) if (Array.isArray(values)) {
    for (const row of values) save(typeof row === 'string' ? { 名称: row } : object(row), '');
  }
  return result;
}

export function nativeHonors(before: Data, after: Data, rows: Honors, id = 'B1'): Honors {
  const traits = editRows('天赋', rows.traits, before, after, (d, key, old) => {
    const item: Trait = { name: key, desc: '', effect: '', rarity: '', addedAt: Date.now(), ...old,
      ...textFields(d, { 名称: 'name', 品级: 'rarity', 类型: 'category', 等级: 'level', 效果: 'effect',
        描述: 'desc', 来源: 'source', 属性加成: 'attrBonus', 备注: 'note' }) };
    if ('数值' in d || '_数值' in d) {
      item.numeric = { ...old?.numeric, ...object(d._数值), ...object(d.数值), kind: 'talent' };
    }
    return item;
  });
  const titles = editRows('称号', rows.titles, before, after, (d, key, old) => ({
    name: key, rarity: '', addedAt: Date.now(), ...old,
    ...textFields(d, { 名称: 'name', 品级: 'rarity', 获得时间: 'obtainedTime', 来源: 'source', 效果: 'effect',
      额外效果: 'bonusEffect', 描述: 'desc' }),
    ...('已佩戴' in d ? { equipped: bool(d.已佩戴) } : {}),
  }));
  const used = new Set(rows.statusEffects.map(s => s.id));
  let cursor = 1;
  const statusEffects = editRows('限时状态', rows.statusEffects, before, after, (d, key, old) => {
    let sid = old?.id || string(d._编号 ?? d.编号 ?? key);
    if (!sid) {
      do { sid = 'ST_' + id + '_' + String(cursor++).padStart(2, '0'); } while (used.has(sid));
    }
    used.add(sid);
    const { turnCount, worldTime, paradiseTime } = useMisc.getState();
    const item: StatusEffect = { id: sid, name: key, startTurn: turnCount, addedAt: Date.now(), ...old,
      ...textFields(d, { 名称: 'name', 类型: 'type', 表情: 'emoji', 效果: 'effect', 描述: 'desc',
        来源: 'source', 时长: 'durationDesc', 倾向: 'tone' }) };
    if ('标签' in d) item.tags = Array.isArray(d.标签) ? d.标签.map(string) : string(d.标签).split(/[,，、]/);
    if ('属性加成' in d) item.attrs = attributes(d.属性加成);
    if ('时长' in d) {
      const start = statusClockMinutes(worldTime, paradiseTime);
      const minutes = parseDurationMinutes(item.durationDesc);
      item.startTurn = turnCount;
      item.durationTurns = parseDurationTurns(item.durationDesc) ?? undefined;
      item.startGameMin = start;
      item.expireAtMin = start !== null && minutes !== null ? start + minutes : null;
    }
    if ('_开始回合' in d) item.startTurn = num(d._开始回合);
    if ('_持续回合' in d) item.durationTurns = num(d._持续回合);
    if ('_起始分钟' in d) item.startGameMin = num(d._起始分钟);
    if ('_到期分钟' in d) item.expireAtMin = num(d._到期分钟);
    return item;
  });
  return { traits, titles, statusEffects };
}

const fields = new Map<string, string>([
  ...profileFields,
  ['姓名', 'name'], ['名称', 'name'], ['类别', 'npcTag'], ['人物类型', 'npcTag'], ['种类', 'profession'],
  ['主人', 'ownerId'], ['主人编号', 'ownerId'], ['在场', 'onScene'], ['好感度', 'favor'], ['好感', 'favor'],
  ['状态', 'status'], ['关系', 'relations'], ['HP', 'hp'], ['EP', 'mp'], ['MP', 'mp'], ['HP_Cur', 'hp'], ['EP_Cur', 'mp'],
  ['_HP上限', 'maxHp'], ['HP上限', 'maxHp'], ['HP_Max', 'maxHp'], ['_EP上限', 'maxMp'], ['EP上限', 'maxMp'],
  ['EP_Max', 'maxMp'], ['_属性点', 'attrPoints'], ['_技能点', 'skillPoints'], ['_真实属性点', 'realAttrPoints'],
  ['_属性锁定', 'attrsLocked'], ['_已建档属性', 'attrsEstablished'],
  ['_原卡编号', 'mvuUid'], ['UID', 'mvuUid'], ['_归属世界', 'worldName'], ['_好友', 'isFriend'],
  ['_羁绊', 'isBond'], ['_长期保留', 'keepForever'], ['_队伍职责', 'partyRole'], ['_已发初始装备', 'kitDone'],
  ['_最近在场回合', 'lastSeenTurn'], ['已死亡', 'isDead'], ['队友', 'partyMember'], ['归档', 'archived'],
  ['外观描写', 'appearance5'], ['人物介绍', 'background'], ['小传', 'lifeStory'], ['心声', 'innerVoice'],
]);
const numbers = new Set(['favor', 'hp', 'mp', 'maxHp', 'maxMp', 'trust', 'respect', 'lust', 'corruption',
  'luckDelta', 'attrPoints', 'skillPoints', 'realAttrPoints', 'lastSeenTurn']);
const switches = new Set(['onScene', 'inCombat', 'partyMember', 'isDead', 'archived', 'attrsLocked', 'attrsEstablished',
  'isFriend', 'isBond', 'keepForever', 'kitDone']);

function profile(n: NpcRecord, before: Data, row: Data, fresh: boolean, pet: boolean, world: string) {
  const diff = changes(before, row);
  const { turnCount } = useMisc.getState();
  for (const [label, value] of Object.entries(diff)) {
    const field = fields.get(label);
    if (!field || field === 'privateArchive' || field === 'extra' || field === 'attrs' || label === '退出队伍') continue;
    Reflect.set(n, field, numbers.has(field) ? num(value) : switches.has(field) ? bool(value) : string(value));
  }
  if (diff.性别 === '女性' || diff.性别 === '男性') n.gender = diff.性别 === '女性' ? '女' : '男';
  if (fresh) {
    n.npcTag ||= pet ? '宠物' : isHomeWorld(world) ? '契约者' : '土著';
    if (n.npcTag === '土著') n.worldName ??= world;
    if (pet || n.npcTag === '随从') n.ownerId ??= 'B1';
    n.profession ??= string(row.身份);
  }
  if ('私密档案' in diff) {
    if (pet) throw Error('宠物不能填写私密档案');
    n.privateArchive = privatePatch(n, diff.私密档案);
  }
  if ('身份' in diff || '位阶' in diff || '等级' in diff || (fresh && !n.realm)) {
    const [rank, role] = n.realm.split('|');
    const tier = string(diff.位阶 ?? rank.split('·')[0]) || '一阶';
    const level = string(diff.等级 ?? rank.split('·')[1] ?? '1').replace(/^Lv\.?\s*/i, '');
    const head = ('等级' in diff || '位阶' in diff || !rank) ? tier + '·Lv.' + level : rank;
    n.realm = head + '|' + string(diff.身份 ?? role ?? n.profession);
  }
  if ('基础属性' in diff) {
    n.attrs = { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5, ...n.attrs, ...attributes(diff.基础属性) };
    if (!('_已建档属性' in diff)) n.attrsEstablished = true;
  }
  if ('_真实属性' in diff) n.realAttrs = attributes(diff._真实属性);
  if ('_HP系数' in diff) n.hpRatio = attributes(diff._HP系数);
  if ('_EP系数' in diff) n.epRatio = attributes(diff._EP系数);
  if ('新增心声' in diff || '心声' in diff) n.innerVoiceAt = turnCount;
  const extra = changes(object(before.附加信息), object(row.附加信息));
  for (const k of ['位置', '所属势力', '势力', '种族', '立场', '爱好', '模板', '霸主级', '备注', '描述']) {
    if (k in diff) extra[k] = diff[k];
  }
  if (Object.keys(extra).length) {
    n.extra = { ...n.extra };
    for (const [key, value] of Object.entries(extra)) {
      if (privateColumn(key)) continue;
      if (value == null) delete n.extra[key];
      else Object.defineProperty(n.extra, key, { value: string(value), enumerable: true, configurable: true, writable: true });
    }
  }
  if ('离场' in diff || '是否已离场' in diff) n.onScene = !bool(diff.离场 ?? diff.是否已离场);
  if (bool(diff.退出队伍)) {
    n.partyMember = false;
    delete n.partyNextWorld;
    delete n.partyRole;
    delete n.partyWorld;
  }
  if ('状态' in diff && !('已死亡' in diff)) n.isDead = looksDead(n.status) || (n.isDead == null ? undefined : false);
  if ('已死亡' in diff || '状态' in diff) {
    if (n.isDead) {
      n.deadTurn ??= turnCount;
      if (!('HP' in diff || 'HP_Cur' in diff)) n.hp = 0;
      if (!('在场' in diff)) n.onScene = false;
      if (!('队友' in diff)) n.partyMember = false;
    } else delete n.deadTurn;
  }
  if (fresh || '在场' in diff || '离场' in diff) n.lastSeenTurn = turnCount;
  n.updatedAt = Date.now();
}

function notes(n: NpcRecord, ch: CharacterData, diff: Data) {
  const meta = (r: Data) => ({
    time: string(r.time ?? r.时间), location: string(r.location ?? r.地点), addedAt: num(r.addedAt ?? Date.now()),
  });
  if ('_经历' in diff) {
    n.deedLog = Array.isArray(diff._经历) ? diff._经历.map(value => {
      const r = object(value);
      return { ...meta(r), description: string(r.description ?? r.描述 ?? value) };
    }) : [];
  }
  if ('_记忆' in diff) {
    const memory = object(diff._记忆);
    const layer = (values: unknown) => Array.isArray(values) ? values.map(value => {
      const r = object(value);
      return { ...meta(r), content: string(r.content ?? r.内容 ?? value) };
    }) : [];
    ch.memory = { shortTerm: layer(memory.shortTerm), longTerm: layer(memory.longTerm), core: layer(memory.core) };
  }
  for (const key of ['经历', '新增经历', '记忆', '新增记忆']) {
    if (!(key in diff)) continue;
    const rows = Array.isArray(diff[key]) ? diff[key] : [diff[key]];
    for (const value of rows) {
      const row = object(value);
      const common = { time: string(row.time ?? row.时间 ?? useMisc.getState().worldTime), location: string(row.location ?? row.地点), addedAt: Date.now() };
      const content = string(row.content ?? row.description ?? row.描述 ?? row.内容 ?? value);
      if (key.endsWith('经历')) {
        n.deedLog = [...(n.deedLog ?? []), { ...common, description: content }];
      } else {
        const memory = ch.memory ?? { shortTerm: [], longTerm: [] };
        ch.memory = { ...memory, shortTerm: [...memory.shortTerm, { ...common, content }] };
      }
    }
  }
  if (n.deedLog && ('_经历' in diff || '经历' in diff || '新增经历' in diff)) {
    n.deeds = n.deedLog.slice(-6).map(d => (d.time || d.location ? '[' + d.time + '@' + d.location + '] ' : '') + d.description).join('\n');
  }
}

// 原生模式直接把结构化数据映射到两个存储。按角色复制更新，保留其他角色原有对象和本地私有字段。
// 原生模式也在写入主角、财物之前检查私密对象，不能利用同一批改年龄或换编号绕过原档限制。
export function validateNativeArchives(before: Data, after: Data) {
  function validate(value: unknown, old: Data, key: string, pet: boolean) {
    const r = object(value);
    if (equal(old.私密档案, r.私密档案)) return;
    const id = string(r.编号 ?? r._编号 ?? key);
    const prior = useNpc.getState().npcs[id];
    if (pet || (prior && (!canUsePrivateArchive(prior) || key !== id || !prior.onScene)))
      throw Error('当前人物不可写入私密档案');
    const n = { ...(prior ?? defaultNpcRecord(id)) };
    if ('性别' in r) n.gender = r.性别 === '女' || r.性别 === '女性' ? '女' : '';
    if ('年龄' in r) n.age = string(r.年龄);
    if (r.形态 === '兽形' || r.形态 === '非人形' || r.形态 === '人形') n.bodyType = r.形态;
    if ('类别' in r || '人物类型' in r) n.npcTag = string(r.类别 ?? r.人物类型);
    privatePatch(n, r.私密档案);
  }
  for (const group of ['在场NPC', '宠物']) {
    const old = object(before[group]);
    for (const [id, r] of Object.entries(object(after[group]))) validate(r, object(old[id]), id, group === '宠物');
  }
  for (const group of ['新增NPC', '新增宠物']) {
    const rows = after[group];
    if (Array.isArray(rows)) for (const r of rows) validate(r, {}, '', group === '新增宠物');
  }
}

export function applyNativeCast(before: Data, after: Data) {
  const npcs = { ...useNpc.getState().npcs };
  const characters = { ...useCharacters.getState().characters };
  const world = string(object(after.世界).名称 ?? useMisc.getState().worldName);
  const used = new Set([...Object.keys(npcs), ...Object.keys(characters)]);
  let changed = false;
  function write(pet: boolean, key: string, old: Data, row: Data) {
    const prefix = pet ? 'G' : 'C';
    let id = string(row.编号 ?? row._编号 ?? key);
    if (!/^[CG]\d+$/.test(id)) {
      let seq = 1;
      while (used.has(prefix + seq)) seq++;
      id = prefix + seq;
    }
    used.add(id);
    const n = { ...(npcs[id] ?? defaultNpcRecord(id)) };
    if (key && key !== id && !npcs[id]) n.name = key;
    profile(n, old, row, !npcs[id], pet, world);
    const ch: CharacterData = { ...(characters[id] ?? { id, skills: [], traits: [] }) };
    const honors = nativeHonors(old, row, {
      traits: ch.traits, titles: ch.titles ?? [], statusEffects: n.statusEffects ?? [],
    }, id);
    n.items = nativeInventory(id, n.items ?? [], old, row);
    n.statusEffects = honors.statusEffects;
    ch.skills = nativeSkills(id, ch.skills, old, row);
    ch.traits = honors.traits;
    ch.titles = honors.titles;
    notes(n, ch, changes(old, row));
    npcs[id] = ensurePrivateArchive(n, npcs[id]);
    characters[id] = ch;
    changed = true;
  }

  for (const group of ['在场NPC', '宠物']) {
    const pet = group === '宠物';
    const old = object(before[group]), now = object(after[group]);
    for (const id of Object.keys(old)) {
      if (Object.hasOwn(now, id)) continue;
      delete npcs[id];
      delete characters[id];
      changed = true;
    }
    for (const [key, row] of Object.entries(now)) {
      if (!equal(old[key], row)) write(pet, key, object(old[key]), object(row));
    }
    const add = after[pet ? '新增宠物' : '新增NPC'];
    if (Array.isArray(add)) for (const row of add) write(pet, '', {}, object(row));
  }
  if (Array.isArray(after.返场NPC)) {
    for (const id of after.返场NPC) {
      if (typeof id !== 'string' || !Object.hasOwn(npcs, id)) continue;
      npcs[id] = { ...npcs[id], onScene: true, lastSeenTurn: useMisc.getState().turnCount, updatedAt: Date.now() };
      changed = true;
    }
  }
  if (changed) {
    useNpc.setState({ npcs });
    useCharacters.setState({ characters });
  }
}
