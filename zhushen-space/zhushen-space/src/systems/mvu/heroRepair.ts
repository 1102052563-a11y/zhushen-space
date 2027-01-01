import { itemGradeAlias, skillLevelAlias, slotAlias, integerAlias } from './rowAliases';
import { itemCategoryAlias, withoutItemDefaults } from './npcItemTypes';
import { heroFields, npcProfileFillFields } from './profileReview';
import { isRelaxedMvu } from './relaxed';
import { sceneFacts } from './castScene';
import { slotAcceptsCategory } from '../equipSlots';
import { chestTarget } from './chestPaths';
import { stackTarget } from './stockPaths';

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const validKey = (s: string) => !!s && s.length <= 128 && !/^_|[\p{Cc}\p{Cf}<>/~]/u.test(s) &&
  s !== 'constructor' && s !== 'prototype';

// 只有清晰对应现有字段、没有第二条相同写入的别名才能转正。禁止按名称猜测任意自定义变量。
const vitals = new Map([['HP', '生命值'], ['生命', '生命值'], ['血量', '生命值'],
  ['MP', '法力值'], ['EP', '法力值'], ['法力', '法力值'], ['蓝量', '法力值'], ['SAN', '理智值'], ['理智', '理智值']]);
function correctedPath(path: string, data: Row) {
  const vital = /^\/主角\/([^/]+)$/.exec(path);
  if (vital && object(data.主角) && !Object.hasOwn(data.主角, vital[1])) {
    const key = vitals.get(vital[1].toUpperCase());
    if (key && typeof data.主角[key] === 'number') return '/主角/' + key;
  }
  const energy = /^\/能量条\/([^/]+)\/(当前值|当前)$/.exec(path);
  if (energy && validKey(energy[1]) && object(data.能量条)) {
    const name = energy[1];
    if (Object.hasOwn(data.能量条, name)) return '/能量条/' + name + '/当前值';
    const matches = Object.entries(data.能量条).filter(([, r]) => object(r) && r.名称 === name);
    if (matches.length === 1 && validKey(matches[0][0])) return '/能量条/' + matches[0][0] + '/当前值';
  }
  return path;
}
// 只补已经明确的状态中的空段，绝不凭空添加表情、时长、判定或效果。
function status(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || /[\p{Cc}\u2028\u2029]/u.test(value)) return value;
  const parts = value.split(/[;；]/);
  const result: string[] = [];
  for (const part of parts) {
    const match = /^([^:：|()（）]+[:：]\s*\S{1,4}?\s*[（(])([^()（）]*)([）)])$/u.exec(part.trim());
    if (!match) return value;
    const segments = match[2].split(/[|｜]/);
    if (segments.length > 4) return value;
    while (segments.length < 4) segments.push('');
    result.push(match[1] + segments.join('|') + match[3]);
  }
  return result.join('；');
}

function category(value: unknown, group: '背包' | '装备') {
  if (typeof value !== 'string') return value;
  if (group === '背包') {
    // 主角旧档允许单列的原生类别，不能用 NPC 的兼容表将它们覆盖。
    if (['丹药', '灵药', '符箓', '阵具', '功法'].includes(value)) return value;
  }
  const result = itemCategoryAlias(value);
  if (!result) return value;
  if (group === '背包' && result === '工具') return result; // 保留旧装备路径对工具的兼容。
  const gear = ['武器', '防具', '饰品', '载具', '法宝', '特殊物品', '其他物品', '工具'].includes(result);
  return (group === '装备') === gear ? result : value;
}
function mapFields(value: unknown, convert: (key: string, v: unknown) => unknown) {
  if (!object(value)) return value;
  let output = value;
  for (const [k, v] of Object.entries(value)) {
    const fixed = convert(k, v);
    if (fixed === v) continue;
    if (output === value) output = { ...value };
    output[k] = fixed;
  }
  return output;
}
const dimension = /^(?:力量|敏捷|体质|智力|魅力|幸运)$/;
function field(group: string, key: string, v: unknown, delta = false): unknown {
  if (group === '限时状态') {
    if (key === '属性加成') return mapFields(v, (k, n) => dimension.test(k) ? integerAlias(n, true) : n);
    if (key.startsWith('属性加成/') && dimension.test(key.slice(5))) return integerAlias(v, true);
    return v;
  }
  if (key === '数值' || key === '数值/summonProfile')
    return mapFields(v, (k, n) => field(group, key + '/' + k, n));
  if (key === '数值/grade') return integerAlias(v, delta);
  if (group === '技能') {
    if (key === '等级' && !delta) return skillLevelAlias(v);
    if (['数值/maxTargets', '数值/summonProfile/count'].includes(key)) return integerAlias(v, delta);
  } else if (group === '装备' || group === '背包') {
    if (key === '数量') return integerAlias(v, delta);
    if (key === '槽位' && group === '装备') return slotAlias(v);
    if (key === '品级' && typeof v === 'string') return itemGradeAlias(v);
    if (key === '类型') return category(v, group);
    if ((key === '评分' || key === '杀敌数') && typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
  }
  return v;
}
function tradeField(key: string, v: unknown) {
  if (key === '金额') return integerAlias(v);
  if ((key === '交出' || key === '收到') && Array.isArray(v)) {
    const items = v.map(item => mapFields(item, (k, n) => k === '数量' ? integerAlias(n) : n));
    if (items.some((item, i) => item !== v[i])) return items;
  }
  return v;
}
function insertion(path: string, value: Row, note: (message: string) => void) {
  if (isRelaxedMvu() && path === '/新增经历/-' && typeof value._加入时间 === 'number' &&
      Number.isSafeInteger(value._加入时间) && value._加入时间 >= 0) {
    const deed = { ...value };
    delete deed._加入时间;
    note('忽略新增经历回填的加入时间，由本地记录');
    return deed;
  }
  if (path === '/新增物品/-') value = withoutItemDefaults(value, false, note);
  if (path === '/交易事件/-') return mapFields(value, tradeField);
  const m = /^\/新增(物品|装备|技能|限时状态)\/-$/.exec(path);
  if (!m) return value;
  const group = m[1] === '物品' ? '背包' : m[1];
  const result = mapFields(value, (k, v) => field(group, k, v)) as Row;
  // 遗忘是已有技能的操作开关。新技能只允许省略快照里原样回显的布尔默认值。
  if (group === '技能' && result.遗忘 === false) {
    const row = { ...result };
    delete row.遗忘;
    note('新增技能忽略重复的「遗忘」默认值 false');
    return row;
  }
  if (value.类型 !== result.类型) {
    if (result.细分类型 === '' || !Object.hasOwn(result, '细分类型')) result.细分类型 = value.类型;
    note('将' + value.类型 + '归入' + result.类型 + (result.类型 === '凡物' ? '，保留资料供核对，不自动穿戴' : ''));
  }
  // 只接受与新增装备槽位完全相符的只读回显。是否允许穿戴仍由装备模块核对。
  const equipped = result.已装备 === true && (!Object.hasOwn(result, '数量') || result.数量 === 1) &&
    typeof result.槽位 === 'string' && typeof result.类型 === 'string' && slotAcceptsCategory(result.槽位, result.类型);
  const unequipped = result.已装备 === false && (result.槽位 === '' || !Object.hasOwn(result, '槽位'));
  if (group === '装备' && (result.数量 === 1 || equipped || unequipped)) {
    const row = { ...result };
    if (row.数量 === 1) delete row.数量;
    if (equipped || unequipped) {
      delete row.已装备;
      note('新增装备按槽位校验穿戴，忽略重复的已装备标记');
    }
    return row;
  }
  return result;
}

function unlockedText(row: Row, key: string, value: string, locks: unknown) {
  if (!Object.hasOwn(row, key) || !Array.isArray(locks) || locks.includes(key)) return false;
  const old = row[key];
  return typeof old === 'string' && (!old.trim() || old === value);
}

// 精简变量表可省略空栏。只补可见、未锁定的物品说明，不转换数量或效果。
function itemText(data: Row, path: string, value: string, paths: Map<string, number>) {
  const item = /^\/(背包|装备)\/(I_B1_\d+)\/(备注|外观|简介)$/.exec(path);
  if (!item) return;
  const [, group, id, key] = item;
  const rows = data[group];
  if (paths.has('/' + group) || paths.has('/' + group + '/' + id) ||
      !object(rows) || !Object.hasOwn(rows, id)) return;
  const row = rows[id];
  if (!object(row) || row.已锁定 !== false || row._已收纳 !== false || !Object.hasOwn(row, key) ||
      (row.锁定字段 !== undefined && (typeof row.锁定字段 !== 'string' || row.锁定字段.split('、').includes(key)))) return;
  const previous = row[key];
  if (previous === '') return value;
  // 发射、磨损等连续记录常被写成 insert。保留已有备注，原样重发时不重复追加。
  if (group !== '装备' || key !== '备注' || typeof previous !== 'string') return;
  if (previous === value || previous.endsWith('；' + value)) return previous;
  return value.startsWith(previous + '；') ? value : previous + '；' + value;
}

function fillableText(data: Row, path: string, value: string, paths: Map<string, number>, story: string) {
  const npc = /^\/在场NPC\/(C\d{1,12})\/([^/]+|附加信息\/(?:种族|所属势力)|背包\/I_C\d{1,12}_\d+\/备注)$/.exec(path);
  if (npc) {
    const [, id, key] = npc;
    if (paths.has('/在场NPC') || paths.has('/在场NPC/' + id) || !object(data.在场NPC) ||
        !Object.hasOwn(data.在场NPC, id)) return false;
    const row = data.在场NPC[id];
    if (!object(row)) return false;
    // 精简视图省略预留空栏。仅补固定角色字段，不猜测位置或自定义资料。
    if (key.startsWith('附加信息/')) {
      const locks = row._锁定;
      return row.在场 === true && object(row.附加信息) && !paths.has('/在场NPC/' + id + '/附加信息') &&
        Array.isArray(locks) && !locks.includes('附加信息') && !locks.includes(key) &&
        unlockedText(row.附加信息, key.slice(5), value, locks);
    }
    if (key.startsWith('背包/')) {
      const itemId = key.split('/')[1], bag = '/在场NPC/' + id + '/背包';
      if (row.在场 !== true || !itemId.startsWith('I_' + id + '_') || !object(row.背包) ||
          !Object.hasOwn(row.背包, itemId) || paths.has(bag) || paths.has(bag + '/' + itemId) ||
          !Array.isArray(row._锁定) || row._锁定.includes('背包') || row._锁定.includes(key)) return false;
      const item = row.背包[itemId];
      if (!object(item) || item._编号 !== itemId || item.已锁定 !== false) return false;
      const pins = item.锁定字段;
      return unlockedText(item, '备注', value, pins === undefined ? [] :
        typeof pins === 'string' ? pins.split('、') : null);
    }
    // 生图标签是普通回合可写文本，不扩展独立补档权限。
    if (key !== '生图标签' && !npcProfileFillFields.includes(key)) return false;
    if (!unlockedText(row, key, value, row._锁定)) return false;
    if (row.在场 === true) return true;
    // 上回合已离场，本轮正文又见面。只纠正公开的空文本栏，不能据此自动返场。
    // 独立更新仍须逐条通过发送视图权限检查。单纯提及、远程通信和回忆不能触发。
    const prefix = '/在场NPC/' + id;
    return !!story && row.在场 === false && typeof row.姓名 === 'string' &&
      ['外貌详情', '生图标签', '对主角称呼', '自述', '范例台词', '原则底线'].includes(key) &&
      paths.has(prefix + '/外观') && paths.has(prefix + '/新增记忆/-') &&
      sceneFacts([row.姓名], story, row.性别).local;
  }
  const parts = /^\/(主角档案|主角)\/([^/]+)$/.exec(path);
  if (!parts || paths.has('/' + parts[1])) return false;
  const [, root, key] = parts;
  if (root === '主角档案' ? !Object.hasOwn(heroFields, key) : key !== '外观' && key !== '状态') return false;
  const row = data[root], profile = data.主角档案;
  if (!object(row) || !object(profile)) return false;
  const locks = root === '主角档案' ? profile._锁定 : profile._主角锁定;
  return unlockedText(row, key, value, locks);
}

/** 原样保留未识别的字段和操作，留给后续结构、锁、库存、交易及正文依据检查。 */
export function heroRepairer(patch: unknown[], data: Row, story = '') {
  const paths = new Map<string, number>();
  const relaxed = isRelaxedMvu();
  for (const entry of patch) if (object(entry)) {
    for (const raw of relaxed && entry.op === 'move' ? [entry.from, entry.to] : [entry.path]) {
      if (typeof raw !== 'string') continue;
      const path = correctedPath(raw, data);
      paths.set(path, (paths.get(path) ?? 0) + 1);
    }
  }
  return (row: Row, note: (message: string) => void) => {
    if (typeof row.path !== 'string') return row;
    let value = row.value;
    let path = row.path;
    if (relaxed && row.op === 'insert' && typeof value === 'string' && value.trim() && paths.get(path) === 1) {
      const text = itemText(data, path, value, paths);
      if (text !== undefined || fillableText(data, path, value, paths, story)) {
        note(path + (text !== undefined && text !== value ? ' 保留已有装备备注，合并本轮记录' : ' 为已有文本栏，insert 改用 replace'));
        value = text ?? value;
        row = { ...row, op: 'replace', value };
      }
    }
    if (row.op === 'insert' && object(value)) value = insertion(path, value, note);
    else if (row.op === 'replace' || row.op === 'delta' || row.op === 'insert') {
      const fixed = correctedPath(path, data);
      if (row.op !== 'insert' && fixed !== path && paths.get(fixed) === 1) {
        path = fixed;
        note('按已有字段匹配 ' + path);
      }
      const leaf = /^\/(背包|装备|技能|限时状态)\/([^/]+)\/(.+)$/.exec(path);
      if (leaf && validKey(leaf[2]) && object(data[leaf[1]]) &&
          (Object.hasOwn(data[leaf[1]] as Row, leaf[2]) || leaf[3] === '数量' &&
            (chestTarget(data, path)?.available || stackTarget(data, path)?.available)))
        value = field(leaf[1], leaf[3], value, row.op === 'delta');
      if (row.op === 'replace' && path === '/主角/状态') value = status(value);
    }
    if (value !== row.value) note(path + ' 已规范字段格式');
    return value === row.value && path === row.path ? row : { ...row, path, value };
  };
}
