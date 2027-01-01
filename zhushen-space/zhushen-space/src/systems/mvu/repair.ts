import { mvuNumericInput } from './limits';
import { integerAlias } from './rowAliases';
import { repairNpcItems, withoutItemDefaults } from './npcItemTypes';
import { slotAcceptsCategory } from '../equipSlots';
import { keyOf } from './castFields';
import { isRelaxedMvu } from './relaxed';
import { heroRepairer } from './heroRepair';
import { TIERS } from '../derivedStats';
import { isHomeWorld } from '../worldScope';

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const childLists = ['新增技能', '新增天赋', '新增物品', '新增称号', '新增限时状态', '新增经历', '新增记忆'];
const baseKeys = ['op', 'path', 'value'];
const exact = (item: Row) => Object.hasOwn(item, 'value') && Object.keys(item).every(k => baseKeys.includes(k));
const safeText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 64 &&
  !/[\p{Cc}\p{Cf}|<>"\\={}\u2028\u2029]|[A-Za-z_]\w*\s*\(/u.test(v);

// 只用于新建人物。与只读上限相同的满值不参与面板计算，受伤、冲突、缺值仍走正常校验。
function fullVitals(value: Row, note: (text: string) => void) {
  for (const key of ['HP', 'EP']) {
    const max = '_' + key + '上限';
    const full = value[max];
    if (Object.hasOwn(value, max) && typeof full === 'number' && Number.isSafeInteger(full) &&
        full > 0 && value[key] === full && !(key + '_Max' in value) && !(key + '_Cur' in value)) {
      delete value[max];
      delete value[key];
      note('新人物 ' + key + ' 已满，忽略复述的只读上限，由本地档案计算');
    }
  }
}

// 只忽略与新档初值一致的显示列；属性和装备是否已建档仍由客户端决定。
function newCardState(row: Row, note: (text: string) => void) {
  const defaults: Row = {
    _属性锁定: false, _属性点: 0, _真实属性点: 0, _技能点: 0, _已有小传: false,
    _好友: false, _羁绊: false, _长期保留: false, _有头像: false, _助战: false,
    退出队伍: false, 小传: '', 心声: '',
  };
  if (object(row.基础属性) && Object.keys(row.基础属性).length) defaults._已建档属性 = true;
  const items = row.物品 ?? row.新增物品;
  if (Array.isArray(items) ? items.some(object) : object(items) && Object.values(items).some(object)) defaults._已发初始装备 = true;
  const keys = Object.keys(defaults).filter(k => Object.hasOwn(row, k) && row[k] === defaults[k]);
  for (const key of keys) delete row[key];
  if (keys.length) note('新人物略过 ' + keys.length + ' 个重复的初始状态字段，点数和锁定由客户端管理');
  // 首次建档只采用客户端的现场回合和记忆队列，不能从回显初始化历史。
  if (row.在场 === true && typeof row._最近在场回合 === 'number' &&
      Number.isSafeInteger(row._最近在场回合) && row._最近在场回合 >= 0) {
    delete row._最近在场回合;
    note('新人物的最近在场回合由客户端记录，忽略回显');
  }
  if (object(row._记忆) && !Object.keys(row._记忆).length) {
    delete row._记忆;
    note('新人物略过空的只读记忆表');
  }
  for (const group of ['天赋', '新增天赋', '物品', '新增物品']) {
    const table = row[group];
    if (!object(table) && !Array.isArray(table)) continue;
    for (const entry of Object.values(table)) {
      if (!object(entry) || typeof entry.名称 !== 'string' || !entry.名称.trim()) continue;
      if (group.endsWith('天赋') && Array.isArray(entry._锁定) && !entry._锁定.length) {
        delete entry._锁定;
        note('新人物天赋略过空锁定列表');
      }
      if (group.endsWith('物品') && entry._强化等级 === 0) {
        delete entry._强化等级;
        note('新人物物品略过零级强化回显');
      }
    }
  }
  // 非满能量按原卡的相对值换算，绝不以回显上限覆盖本地面板。
  const ep = row.EP, max = row._EP上限;
  if (typeof ep === 'number' && Number.isSafeInteger(ep) && typeof max === 'number' &&
      Number.isSafeInteger(max) && ep >= 0 && ep < max && !('EP_Cur' in row || 'EP_Max' in row || '能量比例' in row)) {
    row.EP_Cur = ep;
    row.EP_Max = max;
    delete row.EP;
    delete row._EP上限;
    note('新人物按 EP 与上限的比例换算初始能量，保留本地上限');
  }
}

// 公开路径在翻译前就会校验保留键。只接受首次建档时与本地规则一致的顶层回显。
export function omitNewNpcEchoes(op: Row, data: Row, note: (text: string) => void) {
  if (!isRelaxedMvu() || (op.op !== 'insert' && op.op !== 'add') || typeof op.path !== 'string' ||
      !object(op.value) || !/^\/(?:stat_data\/)?(?:NPC\/[^/]+|新增NPC\/-)$/.test(op.path)) return;
  const row = op.value;
  if (Object.hasOwn(row, 'UID') || /\/char_/.test(op.path)) return;
  const name = row.姓名 ?? row.名称 ?? op.path.split('/').at(-1);
  if (typeof name !== 'string' || name === '-') return;
  const id = keyOf(name);
  for (const group of [data.在场NPC, data._离场NPC, data.宠物]) {
    if (object(group) && Object.values(group).some(entry => {
      const who = object(entry) ? entry.姓名 : entry;
      return typeof who === 'string' && keyOf(who) === id;
    })) return;
  }
  fullVitals(row, note);
  newCardState(row, note);
  if (Array.isArray(row._锁定) && !row._锁定.length) {
    delete row._锁定;
    note('新人物未指定锁定项，略过空锁定列表');
  }
  const world = (data.世界 as Row).名称;
  if (row.类别 === '土著' && typeof world === 'string' && world.trim() && !isHomeWorld(world) &&
      row._归属世界 === world) {
    delete row._归属世界;
    note('新人物复述当前世界，归属由本地建档确定');
  }
}

function normalizeFreshCard(value: Row, note: (text: string) => void) {
  fullVitals(value, note);
  if (value.性别 === '无' && !Object.hasOwn(value, '私密档案')) {
    delete value.性别;
    note('新人物性别为「无」，不填写性别');
  }
  if (object(value.新增限时状态) && !Object.keys(value.新增限时状态).length) {
    value.新增限时状态 = [];
    note('新人物空限时状态表按空列表读取');
  }
  // 与原卡「项链」一致。仅在新建人物时翻译明确的颈饰槽，仍由客户端检查占用和开关。
  function initialItem(item: unknown, i: number) {
    if (!object(item) || item.已装备 !== true || typeof item.槽位 !== 'string' ||
        typeof item.类型 !== 'string' || '装备槽' in item || '部位' in item) return item;
    const slot = item.槽位 === 'accessory:neck' && item.类型 === '饰品' ? 'accessory:#3' : item.槽位;
    if (!slotAcceptsCategory(slot, item.类型)) return item;
    const copy: Row = { ...item, 槽位: slot };
    delete copy.已装备;
    note('新人物第' + (i + 1) + '件物品按槽位校验穿戴，忽略已装备标记' + (slot === item.槽位 ? '' : '，颈饰按项链槽读取'));
    return copy;
  }
  for (const key of ['物品', '新增物品']) {
    const items = value[key];
    if (Array.isArray(items)) value[key] = items.map(initialItem);
  }
  if (object(value.物品) && !Object.hasOwn(value.物品, '名称')) {
    value.物品 = Object.fromEntries(Object.entries(value.物品).map(([key, row], i) =>
      [key, object(row) ? initialItem(withoutItemDefaults(row, true, note), i) : row]));
  }
  for (const key of ['技能', '新增技能', '天赋', '新增天赋']) {
    const rows = value[key];
    if (!Array.isArray(rows) && !object(rows)) continue;
    let changed = 0, kept = 0, basic = 0;
    const normalize = (row: unknown) => {
      if (!object(row)) return row;
      let result = row;
      if (key.endsWith('技能') && typeof row.消耗 === 'number' && Number.isSafeInteger(row.消耗) && row.消耗 >= 0) {
        changed++;
        result = { ...row, 消耗: String(row.消耗) };
      }
      if (key.endsWith('技能') && row.遗忘 === false) {
        kept++;
        result = { ...result };
        delete result.遗忘;
      }
      // 仅新人物的宽松建档接受技能栏沿用的最低品级，旧天赋不参与换档。
      if (key.endsWith('天赋') && row.品级 === '普通' && !Object.hasOwn(row, '品质')) {
        basic++;
        result = { ...result, 品级: 'D' };
      }
      if (key.endsWith('天赋') && row.移除 === false) {
        changed++;
        const copy = { ...result };
        delete copy.移除;
        return copy;
      }
      return result;
    };
    const copy = Array.isArray(rows) ? rows.map(normalize) : Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, normalize(v)]));
    if (changed || kept || basic) value[key] = copy;
    if (basic) note('新人物天赋 ' + basic + ' 项普通品级按基础 D 级建档');
    if (kept) note('新人物技能 ' + kept + ' 项略去未遗忘标记');
    if (changed) note('新人物' + key + ' ' + changed + ' 项' + (key.endsWith('技能') ? '消耗转为同值文本' : '略去未移除标记'));
  }
}

function person(item: Row, note: (text: string) => void) {
  const source = item.value;
  if (!object(source)) return item;
  const misplaced = Object.keys(item).filter(k => !baseKeys.includes(k));
  // 不合并同名子表。遇到混杂字段、冲突或非数组保留整条原样，让严格结构校验给出错误。
  if (misplaced.some(k => !childLists.includes(k) || !Array.isArray(item[k]) || Object.hasOwn(source, k))) return item;
  const value = { ...source };
  const result: Row = { ...item, value };
  for (const key of misplaced) {
    value[key] = item[key];
    delete result[key];
    note('将' + key + '移入新人物 value');
  }
  if (typeof value.外貌 === 'string') {
    // 模型常把五段外观写成“外貌”。描述性长文和常驻外貌均为不同字段，不相互覆盖。
    if (Object.hasOwn(value, '外观') && value.外观 !== value.外貌)
      throw Error('MVU 人物更新失败：新人物的外观与外貌不一致，请只保留一份外观');
    value.外观 = value.外貌;
    delete value.外貌;
    note('将人物外貌映射到外观，保留常驻外貌与外貌详情');
  }
  if (isRelaxedMvu()) normalizeFreshCard(value, note);
  const rank = value.阶位;
  if (typeof rank === 'string' && safeText(value.身份) && value.身份.length <= 48) {
    const [head, suffix, ...rest] = rank.split('|');
    // 保留原阶位与等级，仅纠正单个身份尾段，不能用替换尾段抹掉指令或额外列。
    const tier = /^([^·\s]+)(?:·Lv\.[1-9]\d{0,3})?$/.exec(head)?.[1];
    if (!rest.length && safeText(suffix) && suffix !== value.身份 && TIERS.some(name => name === tier)) {
      value.阶位 = head + '|' + value.身份;
      note('阶位后缀沿用新人物身份');
    }
  }
  return result;
}

// 只处理原生数值路径。编号、时间、档位、数量说明及自定义变量不可凭内容猜测类型。
const integerPaths = [
  /^\/杂项\/契约者人数$/,
  /^\/世界\/当地货币$/,
  /^\/主角\/(?:等级|生命值|法力值|理智值|理智上限|攻击|防御|主神奖励点|乐园币|灵魂钱币)$/,
  /^\/基础属性\/(?:力量|敏捷|体质|智力|魅力|幸运)$/,
  /^\/能量条\/[a-zA-Z0-9_]+\/当前值$/,
  /^\/(?:在场NPC|宠物)\/[CG]\d{1,12}\/(?:HP|EP|好感度|信任|尊重|情欲|沉沦|幸运增量|基础属性\/(?:力量|敏捷|体质|智力|魅力))$/,
];
function numericValue(data: Row, path: string, text: string) {
  const source = path === '/主角/世界之源';
  if (!source && !integerPaths.some(pattern => pattern.test(path))) return;
  let target: unknown = data;
  for (const key of path.slice(1).split('/')) {
    if (!object(target) || !Object.hasOwn(target, key) || key.startsWith('_')) return;
    target = target[key];
  }
  if (typeof target !== 'number' || !Number.isFinite(target)) return;
  return mvuNumericInput(text);
}

// 世界归属只由世界管理切换。开局世界名可为空，也可能是「轮回乐园·专属房间」等枢纽别名。
// 只略过复述当前名称或所属乐园的操作，任务世界之间的切换仍由只读校验拒绝。
function repeatsWorld(data: Row, name: string) {
  const current = (data.世界 as Row).名称;
  if (typeof current !== 'string' || !safeText(name)) return false;
  if (current === name) return true;
  const home = object(data.主角档案) ? data.主角档案.所属乐园 : '';
  if (name !== '轮回乐园' && !(safeText(home) && name === home)) return false;
  if (!current.trim()) return !home || home === name || (typeof home === 'string' && home + '乐园' === name);
  return (name === '轮回乐园' && isHomeWorld(current)) || current.startsWith(name + '·');
}

const clock = '/世界/时间', calendar = '/杂项/轮回历';
function calendarCorrection(patch: unknown[], world: Row) {
  if (typeof world.名称 !== 'string' || !isHomeWorld(world.名称)) return;
  const prefix = world.名称.split(/[·・]/, 1)[0] + '·';
  let time: string | undefined, date: string | undefined;
  for (const item of patch) {
    if (!object(item)) continue;
    // 多次写同一时间、移动或整组替换时，不能猜测中间状态。
    if ([item.from, item.to].some(k => k === clock || k === calendar || k === '/世界' || k === '/杂项') ||
        item.path === '/世界' || item.path === '/杂项') return;
    if (item.path !== clock && item.path !== calendar) continue;
    if (item.op !== 'replace' || !exact(item) || !safeText(item.value)) return;
    if (item.path === clock && !time) time = item.value;
    else if (item.path === calendar && !date) date = item.value;
    else return;
  }
  if (date && time && (date === prefix + time || time === prefix + date) &&
      !(date.startsWith(prefix) && time.startsWith(prefix))) return time;
}

// 只读取已声明的字段类型，不能把编号、描述或玩家自定义变量猜成数字。
const numericAdditions = new Map<string, readonly string[]>([
  ['新增势力', ['对主角态度']],
]);
function nativeField(item: Row, data: Row, note: (s: string) => void) {
  if (typeof item.path !== 'string') return item;
  const path = item.path;
  // 世界钱包的两个字段从开局起就存在。已有余额时不把 insert 猜成余额覆盖。
  if ((item.op === 'insert' || item.op === 'add') && object(data.世界) &&
      (path === '/世界/当地货币名' || (path === '/世界/当地货币' &&
        (!data.世界.当地货币名 || data.世界.当地货币 === 0 || isHomeWorld(String(data.世界.名称)))))) {
    note('将首次登记的' + path + '改为更新已有字段');
    return { ...item, op: 'replace' };
  }
  const keys = path.slice(1).split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (!path.startsWith('/') || keys.some(k => !k || k.startsWith('_') || k === 'constructor' || k === 'prototype')) return item;
  let target: unknown = data;
  for (const key of keys.slice(0, -1)) {
    if (!object(target) || !Object.hasOwn(target, key)) return item;
    target = target[key];
  }
  const key = keys.at(-1)!;
  if (Array.isArray(target) && key === '-' && (item.op === 'add' || item.op === 'insert')) {
    const raw = item.value;
    const value = object(raw) ? { ...raw } : raw;
    let fixed = false;
    let adapted = false;
    // 仅忽略新档顶层对当前快照世界的精确复述。实际归属仍由势力模块按入场状态分配。
    if (path === '/新增势力/-' && object(data.势力) && object(value) && Object.hasOwn(value, '_世界') &&
        object(data.世界) && safeText(data.世界.名称) && value._世界 === data.世界.名称) {
      delete value._世界;
      adapted = true;
      note('新增势力复述当前世界，已忽略只读字段 _世界');
    }
    // 宽松模式优先保留正式背景，不让冗余的非模板摘要阻断整份组织档案。
    if (isRelaxedMvu() && path === '/新增势力/-' && object(value) && Object.hasOwn(value, '简介') &&
        typeof value.简介 === 'string' && value.简介.trim() &&
        (!Object.hasOwn(value, '背景') || typeof value.背景 === 'string')) {
      if (typeof value.背景 === 'string' && value.背景.trim() && value.背景 !== value.简介) {
        note('势力同时返回背景和简介，已保留正式背景，忽略额外简介');
      } else {
        value.背景 = value.简介;
        note('按势力档案模板将简介写入背景');
      }
      delete value.简介;
      adapted = true;
    }
    if (object(value)) for (const k of numericAdditions.get(keys.at(-2)!) ?? []) {
      const n = integerAlias(value[k]);
      if (n !== value[k]) { value[k] = n; fixed = true; }
    }
    if (item.op === 'add' || fixed) note('按数组模板规范追加操作及数值字段');
    if (item.op === 'add' || fixed || adapted) return { ...item, op: 'insert', value };
  }
  if ((item.op !== 'replace' && item.op !== 'delta') || !object(target) || !Object.hasOwn(target, key) ||
      typeof item.value !== 'string' || !/^(任务|势力|副职业|限时状态|天赋|称号)$/.test(keys[0])) return item;
  const old = target[key];
  let value: unknown = item.value;
  if (typeof old === 'number' && Number.isSafeInteger(old)) value = integerAlias(item.value, item.op === 'delta');
  if (typeof old === 'boolean' && item.op === 'replace' && /^(true|false)$/i.test(item.value))
    value = item.value.toLowerCase() === 'true';
  if (value === item.value) return item;
  note('按已有字段类型将文本还原为' + (typeof old === 'boolean' ? '布尔值' : '整数'));
  return { ...item, value };
}

// 上一世界的剧情回顾不能补删本轮仍在包里的装备。仅处理明确的旧世界穿戴说明，
// 当场转交、出售等仍交给原有整组校验，不能拆开装备和价款。
function carriedGearEcho(raw: unknown, data: Row, story: string, patch: unknown[]) {
  if (!story || !object(raw) || raw.op !== 'remove' || typeof raw.path !== 'string' ||
      Object.keys(raw).length !== 2 || !object(data.装备)) return;
  const id = /^\/装备\/(I_B1_\d+)$/.exec(raw.path)?.[1];
  if (!id) return;
  const row = data.装备[id];
  if (!object(row) || row._编号 !== id || row.已装备 !== false || row.槽位 !== '' ||
      !safeText(row.名称) || row.数量 !== 1) return;
  const name = row.名称;
  if (!story.split('\n').some(line => /当前穿戴|当前装备/.test(line) && line.includes(name) &&
      /遗留[于在]上(?:一|个)世界[，,、 ]*未带入/.test(line))) return;
  if (patch.some(op => {
    if (op === raw || !object(op)) return false;
    if (typeof op.path === 'string' && (op.path === raw.path || op.path.startsWith(raw.path + '/'))) return true;
    if (typeof op.path !== 'string' || !/^\/(?:交易事件|转交事件|收支|新增装备|主角转交|新增物品|背包|装备)\//.test(op.path)) return false;
    const detail = JSON.stringify(op.value) ?? '';
    return detail.includes(id) || detail.includes(name) ||
      (op.path.startsWith('/交易事件/') && (!object(op.value) || op.value.类型 !== '服务支出'));
  })) return;
  return id;
}

// 上缴事件本身负责扣物和交接。完整交出的一件实物不再写“已上缴”备注，
// 只略过同一接收人、同一编号的重复描述，仍由交易模块核验整笔事件。
function handoverEcho(op: unknown, data: Row, patch: unknown[]) {
  if (!object(op) || !exact(op) || op.op !== 'replace' || typeof op.path !== 'string' ||
      !safeText(op.value) || !op.value.includes('上缴') || !object(data.背包) || !object(data.在场NPC)) return;
  const id = /^\/背包\/(I_B1_\d+)\/备注$/.exec(op.path)?.[1];
  if (!id) return;
  const item = data.背包[id];
  if (!object(item) || item._编号 !== id || item.数量 !== 1 || item.已装备 || item.已锁定 ||
      item._已收纳 || item.锁定字段 || patch.filter(row => object(row) && row.path === op.path).length !== 1) return;
  for (const trade of patch) {
    if (!object(trade) || trade.path !== '/交易事件/-' || trade.op !== 'insert' || !object(trade.value)) continue;
    const { 类型, 交出, 对方 } = trade.value;
    if (类型 !== '转移' || !Array.isArray(交出) || 交出.length !== 1 || !object(交出[0]) ||
        交出[0].编号 !== id || 交出[0].数量 !== 1 || typeof 对方 !== 'string' || !/^C\d+$/.test(对方)) continue;
    const npc = data.在场NPC[对方];
    if (object(npc) && npc.在场 === true && safeText(npc.姓名) && op.value.includes('上缴' + npc.姓名)) return id;
  }
}

/** 仅修复完整回合快照中的确定性格式差异，修复后的每个写入仍走原协议、权限与业务校验。 */
export function repairPatch(patch: unknown, data: Row, story = '', entryStory = ''): { patch: unknown; notes: string[]; indices?: number[] } {
  const notes: string[] = [];
  if (!Array.isArray(patch) || !object(data.主角) || !object(data.世界) || !object(data.杂项) ||
      !Array.isArray(data.新增NPC) || !Array.isArray(data.返场NPC)) return { patch, notes };
  const aligned = calendarCorrection(patch, data.世界);
  const fixHero = heroRepairer(patch, data, story);
  const output: unknown[] = [];
  const indices: number[] = [];
  for (const [index, raw] of patch.entries()) {
    const note = (text: string) => notes.push('第' + (index + 1) + '条：' + text);
    const given = handoverEcho(raw, data, patch);
    if (given) {
      note(given + ' 按原交易事件核对上缴，不改写实物备注');
      continue;
    }
    const carried = carriedGearEcho(raw, data, entryStory, patch);
    if (carried) {
      note(carried + ' 仍在背包，已保留。上一世界的穿戴说明不作为本次删除依据');
      continue;
    }
    const item = object(raw) && exact(raw) ? fixHero(nativeField(raw, data, note), note) : raw;
    const keep = (value: unknown) => { output.push(repairNpcItems(value, note)); indices.push(index); };
    if (object(item) && exact(item) && item.op === 'replace' && item.value === false &&
        typeof item.path === 'string' && object(data._离场NPC)) {
      const id = /^\/在场NPC\/([CG]\d+)\/在场$/.exec(item.path)?.[1];
      if (id && Object.hasOwn(data._离场NPC, id)) {
        // 本回合曾召回又离开时，最终仍在场外。不改变旧档、也不创建重复人物。
        for (let i = output.length - 1; i >= 0; i--) {
          const op = output[i];
          if (object(op) && exact(op) && op.op === 'insert' && op.path === '/返场NPC/-' && op.value === id) {
            output.splice(i, 1);
            indices.splice(i, 1);
          }
        }
        note(id + ' 已离场，按 MVU 保留场外档案');
        continue;
      }
    }
    if (object(item) && exact(item) && item.op === 'delta' &&
        (item.path === '/世界/当地货币名' || (item.path === '/世界/当地货币' &&
          (item.value == null || (typeof item.value === 'string' && /^(?:无|暂无|未定|未知|[-—]+)?$/.test(item.value.trim())))))) {
      note('跳过没有有效金额的当地货币增量，钱包不变');
      continue;
    }
    if (object(item) && item.op === 'insert' && item.path === '/新增NPC/-') {
      keep(person(item, note));
      continue;
    }
    // 此处新任务路径已统一。只认没有同名冲突的数组，目标、序号与时限仍由任务模块逐环校验。
    if (object(item) && exact(item) && item.op === 'insert' && item.path === '/新增任务/-' &&
        object(item.value) && Object.hasOwn(item.value, '环') && Array.isArray(item.value.环) && !Object.hasOwn(item.value, '分环')) {
      const { 环, ...task } = item.value;
      keep({ ...item, value: { ...task, 分环: 环 } });
      note('将新任务的「环」数组识别为「分环」');
      continue;
    }
    if (object(item) && exact(item) && typeof item.path === 'string' && typeof item.value === 'string') {
      if (item.op === 'replace' && item.path === '/世界/名称' && repeatsWorld(data, item.value)) {
        note('跳过只读的世界名称，保留当前世界');
        continue;
      }
      if (item.op === 'replace' && item.path === '/主角档案/生物强度' && object(data.主角档案) &&
          typeof data.主角档案.生物强度 === 'string' && safeText(item.value) &&
          (item.value === data.主角档案.生物强度 || /^T(?:[0-9]|1[0-6])(?:[·\s][\p{L}\p{N}]+)?$/u.test(item.value))) {
        note('跳过主角生物强度，沿用前端计算值');
        continue;
      }
      if (item.op === 'replace' && item.path === '/杂项/_世界阶位' && typeof data.杂项._世界阶位 === 'string' && safeText(item.value)) {
        note('跳过只读的世界阶位');
        continue;
      }
      if (item.op === 'replace' && item.path === calendar && aligned) {
        keep({ ...item, value: aligned });
        note('轮回历前缀与世界时间统一');
        continue;
      }
      if (item.op === 'replace' || item.op === 'delta') {
        const rawNumber = item.op === 'delta' ? item.value.replace(/^\+(?=\d)/, '') : item.value;
        // delta 按协议只能是数字。先保留有符号的增量，实际字段上限应用于加减后的结果。
        const number = item.op === 'delta' ? mvuNumericInput(rawNumber) : numericValue(data, item.path, rawNumber);
        if (number !== undefined) {
          keep({ ...item, value: number });
          note(item.path + ' 的数字文本转为数值');
          continue;
        }
      }
    }
    keep(item);
  }
  return { patch: output, notes, ...(output.length !== patch.length ? { indices } : {}) };
}
