import { privatePath } from './privateCast';
import { archiveField } from '../privateArchive';
import { scenePresence } from './castScene';
import { normalizeNpcLoadout } from './castLoadout';
import { check, isModelNpcName, line, record } from './castFields';
import { isRelaxedMvu } from './relaxed';

type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => v !== null && typeof v === 'object' && !Array.isArray(v);
const idPattern = /^[CG]\d{1,12}$/;
const uidPattern = /^char_[a-zA-Z0-9_-]{1,64}$/;
const namePattern = /^[\p{Script=Han}·•]{1,24}$/u;

export const isNpcNameKey = (key: string) => namePattern.test(key) || (isRelaxedMvu() && isModelNpcName(key));

/** Exact snapshot key or a unique, exact public name. Never derive a local ID from char_123. */
export function resolveNpcKey(key: string, names: Record<string, string>): string | undefined {
  if (idPattern.test(key)) return Object.hasOwn(names, key) ? key : undefined;
  if (!namePattern.test(key) && !isModelNpcName(key)) return;
  const matches = Object.keys(names).filter(id => idPattern.test(id) && names[id] === key);
  if (matches.length > 1) throw Error('姓名对应多个人物，请使用 NPC 表中的原编号');
  return matches[0];
}

const legacyText = new Map([
  ['外貌', '外观'], ['外观描写', '外貌详情'], ['人物介绍', '背景'], ['人物介绍与能力', '背景'],
  ['位置', '附加信息/位置'], ['种族', '附加信息/种族'], ['立场', '附加信息/立场'],
  ['所属势力', '附加信息/所属势力'], ['势力', '附加信息/所属势力'],
]);

// 胸牌须有明确的中文前缀和分段数字，不能用它定位人物或绑定 UID。
// 纯数字、C/G 编号、char_ 键和其他不明编号仍交给原来的保护字段校验。
export function isNpcBadge(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{Script=Han}]{2,12}[·•]\d{1,6}(?:-\d{1,8}){1,2}$/u.test(value);
}

// 主角档案和 NPC 对同一组图像标签使用不同字段名。只归一化人物档案顶层，
// 保留原操作和原值，让生图标签继续经过文本、锁定和自动提词冲突检查。
function npcImageTags(raw: Data, note?: (message: string) => void): Data {
  if (!Object.hasOwn(raw, '生图提示词')) return raw;
  const { 生图提示词, ...row } = raw;
  check(!Object.hasOwn(row, '生图标签') || row.生图标签 === 生图提示词, '生图提示词与生图标签冲突，请核对');
  note?.('NPC 生图提示词按生图标签保存');
  return { ...row, 生图标签: 生图提示词 };
}

function newNpcDetails(raw: Data, note?: (message: string) => void): Data {
  if (!isRelaxedMvu()) return raw;
  const badge = isNpcBadge(raw.编号);
  const descriptions = ['性格详情', '能力'].filter(key => Object.hasOwn(raw, key));
  const memory = typeof raw.记忆 === 'string';
  if (!badge && !descriptions.length && !memory && !Object.hasOwn(raw, '阵营') && !Object.hasOwn(raw, '动机')) return raw;
  const row = { ...raw };
  function move(key: string, target: Data, field: string) {
    const label = (target === row ? '' : '附加信息/') + field;
    const text = line(row[key], key);
    check(!Object.hasOwn(target, field) || target[field] === text, '新人物的' + key + '与' + label + '冲突，请核对');
    target[field] = text;
    delete row[key];
    note?.('新人物的' + key + '按' + label + '保存' + (key === '编号' ? '，人物编号由客户端分配' : ''));
  }
  if (Object.hasOwn(row, '动机')) move('动机', row, '当前动机');
  if (memory) {
    check(!Object.hasOwn(row, '新增记忆'), '新人物的记忆与新增记忆重复，请核对');
    row.记忆 = [{ 内容: line(row.记忆, '记忆') }];
    note?.('新人物的单条文字记忆按一条记忆保存');
  }
  if (badge || descriptions.length || Object.hasOwn(row, '阵营')) {
    const extra = Object.hasOwn(row, '附加信息') ? { ...record(row.附加信息, '附加信息') } : {};
    if (Object.hasOwn(row, '阵营')) move('阵营', extra, '所属势力');
    if (badge) move('编号', extra, '胸牌');
    // 保留短性格和实际技能表。说明文字不能作为授予技能、天赋或属性的依据。
    for (const key of descriptions) {
      // 两段性格描写均为说明文字，保留原附加信息，另一段独立保存，不覆盖已有补充。
      if (key === '性格详情' && Object.hasOwn(extra, key)) extra[key] = line(extra[key], key);
      const supplement = key === '性格详情' && Object.hasOwn(extra, key) && extra[key] !== line(row[key], key);
      move(key, extra, supplement ? '性格补充' : key);
    }
    row.附加信息 = extra;
  }
  return row;
}
// 原卡允许用技能名、天赋名或装备部位作为键，内部新增仍走条目验证和槽位保护。
function namedEntry(item: Data, field: string, actor: Data, base: string, note?: (message: string) => void) {
  const group = /^(技能|天赋|装备|物品栏|称号)\/([\p{Script=Han}\w·•-]{1,80})$/u.exec(field);
  if (!group || (item.op !== 'add' && item.op !== 'insert')) return;
  const [, sheet, key] = group;
  // /技能/- 等标准追加交给公共路径解析器，具名原卡仍保留槽位和持有者校验。
  if (key === '-') return;
  if (key.startsWith('_') || key === 'prototype' || key === 'constructor' || !Object.hasOwn(item, 'value'))
    throw Error('人物子表键无效或缺少 value');
  if (!object(item.value) && typeof item.value !== 'string') throw Error('每次只允许添加一项');
  const target = sheet === '装备' || sheet === '物品栏' ? '新增物品' : '新增' + sheet;
  const current = actor[sheet === '物品栏' || sheet === '装备' ? '背包' : sheet];
  if (object(current) && Object.hasOwn(current, key)) throw Error('已有条目请按表中原键逐字段修改');
  const normalized = normalizeNpcLoadout({ 姓名: actor.姓名, [sheet]: { [key]: item.value } }, actor._原卡编号, note);
  const rows = normalized[target];
  if (!Array.isArray(rows) || rows.length !== 1) throw Error('每次只允许添加一个有效条目');
  if (sheet !== '装备' && !/^item_/.test(key) && rows[0].名称 !== key) throw Error('人物子表名称与路径不一致');
  return { ...item, op: 'insert', path: base + target + '/-', value: rows[0] };
}

// 对外只有 NPC 字典。内部创建和更新仍进入不同的权限、场景证据和事务校验。
// 路径只在本次快照中解析，不能通过猜测编号修改不在作用域中的人物。
export function npcPathResolver(data: Data) {
  const people = object(data.在场NPC) ? data.在场NPC : {};
  const outside = object(data._离场NPC) ? data._离场NPC : {};
  const names: Record<string, string> = {};
  const bindings = new Map<string, string>();
  for (const [id, value] of Object.entries(people)) {
    if (!idPattern.test(id) || !object(value)) continue;
    if (typeof value.姓名 === 'string') names[id] = value.姓名;
    const uid = value._原卡编号;
    if (typeof uid === 'string' && uidPattern.test(uid)) bindings.set(uid, bindings.has(uid) ? '' : id);
  }
  const absent = Object.fromEntries(Object.entries(outside).filter(([, name]) => typeof name === 'string')) as Record<string, string>;
  if (object(data._离场原卡编号)) for (const [uid, id] of Object.entries(data._离场原卡编号)) {
    if (uidPattern.test(uid) && typeof id === 'string' && idPattern.test(id) && Object.hasOwn(absent, id))
      bindings.set(uid, bindings.has(uid) ? '' : id);
  }
  const allNames = { ...absent, ...names };
  const created = new Set<string>();
  const returning = new Set<string>();
  // 仅纠正误写到顶层的两项心绪。和正式路径或整档写入相撞时，不用指令顺序决定取值。
  const moodWrites = new Map<string, boolean>();
  function moodEntry(id: string, field: string, item: Data, note?: (message: string) => void) {
    if (!isRelaxedMvu() || !/^C\d{1,12}$/.test(id) || (item.op !== 'replace' && item.op !== 'insert')) return;
    const actor = people[id];
    if (!object(actor) || actor.在场 !== true || !object(actor.私密档案)) return;
    const flat = field === '当前心事' || field === '私密心声';
    if (flat && (item.op !== 'replace' || typeof item.value !== 'string' || !item.value.trim() ||
      Object.hasOwn(actor, field) || (object(actor.附加信息) && Object.hasOwn(actor.附加信息, field)))) return;
    const keys = field === '私密档案' && object(item.value) ? Object.keys(item.value).map(archiveField)
      : flat ? [field] : field.startsWith('私密档案/') ? [field.slice('私密档案/'.length)] : [];
    for (const name of keys) {
      if (name !== '当前心事' && name !== '私密心声') continue;
      const key = id + '/' + name;
      check(!moodWrites.has(key) || (!flat && !moodWrites.get(key)), '人物心绪与同轮档案写入冲突');
      moodWrites.set(key, flat);
    }
    if (!flat) return;
    check(Array.isArray(actor._锁定) && !actor._锁定.includes('私密档案'), '私密档案已锁定');
    note?.('NPC ' + field + '按私密档案子字段保存');
    return { ...item, path: '/在场NPC/' + id + '/私密档案/' + field, op: Object.hasOwn(actor.私密档案, field) ? 'replace' : 'insert' };
  }
  const imageFields = new Map<string, { field: string; value: unknown }>();
  function imagePath(id: string, field: string, item: Data, note?: (message: string) => void) {
    if (item.op !== 'replace' && item.op !== 'insert') return field;
    let target = field === '生图提示词' ? '生图标签' : field;
    // 仅纠正宽松模式下放错层级的两个内置字段。旧档已有同名自定义键时仍写原键。
    if (isRelaxedMvu() && item.op === 'replace' && (field === '附加信息/外貌详情' || field === '附加信息/生图标签')) {
      const actor = people[id], name = field.slice('附加信息/'.length);
      if (!object(actor) || !Object.hasOwn(actor, name) || !object(actor.附加信息) || Object.hasOwn(actor.附加信息, name)) return field;
      check(!Array.isArray(actor._锁定) || !actor._锁定.some(k => k === '附加信息' || k === field), '人物附加信息已锁定');
      target = name;
    }
    if (target !== '生图标签' && target !== '外貌详情') return field;
    const key = id + '/' + target;
    const previous = imageFields.get(key);
    check(!previous || previous.field === field || previous.value === item.value,
      (previous?.field ?? '') + '与' + field + '冲突，请核对');
    imageFields.set(key, { field, value: item.value });
    if (field !== target) note?.('NPC ' + field + '按' + target + '保存');
    return target;
  }
  return (item: Data, note?: (message: string) => void): Data => {
    if (typeof item.path !== 'string') return item;
    // 老协议只允许向返场队列追加编号。记忆必须经公开路径和同一原编号的显式返场配对。
    if (/^\/(?:stat_data\/)?返场NPC(?:\/|$)/.test(item.path))
      check(item.op === 'insert' && item.path.endsWith('/-') && typeof item.value === 'string', '返场只接受原编号');
    // 先规范原卡的反向标记，后续仍按真实编号、档案绑定、可见范围和锁定状态写入。
    const scene = /^\/(?:stat_data\/)?(NPC|人物档案库|在场NPC|宠物)\/([^/]+)\/(在场|是否已离场|离场)$/.exec(item.path);
    if (scene && item.op === 'replace' && Object.hasOwn(item, 'value')) {
      const [, table, who, key] = scene;
      const value = scenePresence(key, item.value);
      if (key !== '在场' || value !== item.value) note?.('按 MVU 标记将' + key + '转换为在场 ' + value);
      const root = table === '在场NPC' && idPattern.test(who) ? 'NPC' : table;
      item = { ...item, path: '/' + root + '/' + who + '/在场', value };
    }
    const match = /^\/(?:stat_data\/)?(NPC|人物档案库|在场NPC|新增NPC)\/([^/]+)(\/.*)?$/.exec(item.path as string);
    if (!match) return item;
    const [, root, key, suffix = ''] = match;
    if (root === '新增NPC') {
      if (key !== '-' || suffix) return item;
      const op = item.op === 'add' ? 'insert' : item.op;
      return { ...item, op, path: '/新增NPC/-',
        ...(op === 'insert' && object(item.value) ? { value: newNpcDetails(npcImageTags(item.value, note), note) } : {}) };
    }
    // 旧前端的在场表始终只允许使用原编号。
    if (root === '在场NPC') {
      if (!suffix || !idPattern.test(key)) return item;
      const field = suffix === '/外貌' ? '外观' : privatePath(suffix.slice(1));
      return moodEntry(key, field, item, note) ?? { ...item, path: '/在场NPC/' + key + '/' + imagePath(key, field, item, note) };
    }
    const uid = uidPattern.test(key);
    if (root === '人物档案库' && !uid) throw Error('原卡人物键须为 char_ 编号');
    const matched = uid ? bindings.get(key) : resolveNpcKey(key, allNames);
    const id = matched && Object.hasOwn(people, matched) ? matched : undefined;
    if (matched === '') throw Error('原卡人物编号重复，请核对人物档案');
    if (!suffix) {
      if (item.op !== 'add' && item.op !== 'insert') throw Error('不能整档覆盖或删除 NPC，修改字段请用 /NPC/原编号/字段');
      if (id) throw Error('此 NPC 已建档，请使用 /NPC/' + id + '/字段 更新');
      if (!object(item.value)) throw Error('新人物 value 须为单个人物对象');
      const value = npcImageTags({ ...item.value }, note);
      if (uid) {
        if (Object.hasOwn(value, 'UID') && value.UID !== key) throw Error('value.UID 原卡人物编号与路径不一致');
        value.UID = key;
      } else if (key !== '-') {
        if (!isNpcNameKey(key)) throw Error('新人物用 /NPC/中文姓名，已有编号只能更新本人的字段');
        if (['姓名', '名称'].some(k => Object.hasOwn(value, k) && value[k] !== key)) throw Error('姓名与 NPC 路径不一致');
        if (!Object.hasOwn(value, '名称')) value.姓名 = key;
      }
      if (key !== '-') {
        if (created.has(key)) throw Error(uid ? '同一原卡人物编号不能重复创建' : '同名 NPC 不能重复创建');
        created.add(key);
      }
      return { ...item, op: 'insert', path: '/新增NPC/-', value: uid ? value : newNpcDetails(value, note) };
    }
    const field = legacyText.get(suffix.slice(1)) ?? privatePath(suffix.slice(1));
    if (field === '在场' && item.op !== 'replace') throw Error('在场只能用 replace');
    if (!id) {
      const off = matched && Object.hasOwn(absent, matched) ? matched : undefined;
      if (off && item.op === 'replace' && field === '在场') {
        if (item.value === true) {
          if (root === 'NPC' && key === off) returning.add(off);
          return { ...item, op: 'insert', path: '/返场NPC/-', value: off };
        }
        returning.delete(off);
        if (item.value === false) return { ...item, path: '/在场NPC/' + off + '/在场' };
      }
      if (off && root === 'NPC' && key === off && returning.has(off) && item.op === 'insert' &&
          (field === '记忆/-' || field === '新增记忆/-') && object(item.value))
        return { ...item, path: '/返场NPC/-', value: { 原编号: off, 记忆: item.value } };
      if (off) throw Error('该人物只列在离场索引，确认返场请先按原编号将「在场」改为 true，仅可追加本人本轮记忆');
      throw Error(created.has(key) ? '本轮新人物的字段请放在同一个 value 对象内' : '本轮 NPC 表中未找到该人物，首次建档请插入完整对象');
    }
    const base = '/在场NPC/' + id + '/';
    // 初次写入的单条公开记忆只能进追加队列，不能替换原有三层记忆或接受批量覆盖。
    if (root === 'NPC' && key === id && field === '记忆' && item.op === 'replace' &&
        Array.isArray(item.value) && item.value.length === 1 && object(item.value[0])) {
      const actor = people[id] as Data;
      const memory = actor._记忆;
      const row = item.value[0];
      if (actor.在场 === true && object(memory) && Array.isArray(actor.新增记忆) && !actor.新增记忆.length &&
          [memory.shortTerm, memory.longTerm, memory.core].every(a => Array.isArray(a) && !a.length) &&
          Object.keys(row).length === 3 && [row.时间, row.地点, row.内容].every(v => typeof v === 'string' && v.trim())) {
        note?.(id + ' 初次记忆已按单条追加，保留旧档');
        return { ...item, op: 'insert', path: base + '新增记忆/-', value: row };
      }
    }
    const entry = moodEntry(id, field, item, note) ?? namedEntry(item, field, people[id] as Data, base, note);
    if (entry) return entry;
    const op = item.op === 'add' && /^新增(?:技能|天赋|物品|称号|经历|限时状态|记忆)\/-$/.test(field) ? 'insert' : item.op;
    return { ...item, op, path: base + imagePath(id, field, item, note) };
  };
}
