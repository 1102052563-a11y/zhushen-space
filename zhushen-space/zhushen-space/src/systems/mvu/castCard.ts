import { realmFromLevel, TIER_LEVEL_RANGE, TIERS } from '../derivedStats';
import { privateCard, privateColumn } from './privateCast';
import { castFieldLabel, check, dimensions, fields, line, numeric, record, type Data } from './castFields';
import { mvuNumericInput } from './limits';

// 原卡编号只用于关联，不能覆盖本机编号或通过普通档案字段写入。
export const isCardUid = (value: unknown): value is string =>
  typeof value === 'string' && /^char_[a-zA-Z0-9_-]{1,64}$/.test(value);

const aliases = [
  '名称', '人物类型', '位阶', '等级', '外观与性格', '人物介绍与能力', '外观描写', '人物介绍',
  '所属势力', '势力', '位置', '种族', '立场', '爱好', '霸主级', '模板', '数量', 'UID',
  'HP_Cur', 'HP_Max', 'EP_Cur', 'EP_Max', '是否已离场', '人物移除倒计时',
];
const balances = ['乐园币', '灵魂钱币', '技能点', '黄金技能点', '属性点', '进阶点数'];
const extraNames = ['所属势力', '势力', '位置', '种族', '立场', '爱好', '模板', '霸主级', '数量', '描述', '备注'];
const forbidden = new Set([
  '体力比例', '能量比例', '私密档案', '私密信息', '在场', '离场', '退出队伍', '已死亡', '编号', '锁定字段',
  'HP上限', 'EP上限', '生命上限', '能量上限', '奖励', '资产', '主人编号', 'partyMember', 'ownerId', 'mvuUid', '原卡编号',
]);

function checkKeys(row: Data, prefix = '') {
  for (const key of Object.keys(row)) {
    const label = prefix + castFieldLabel(key);
    if (!prefix && key === '私密档案') {
      check(row.性别 === '女' || row.性别 === '女性', '私密档案的角色性别不符');
      continue;
    }
    check(!key.startsWith('_') && !privateColumn(key) && !forbidden.has(key),
      '新人物不能指定私密、受保护或内部字段（' + label + '）');
  }
}

function put(row: Data, key: string, value: string | number) {
  check(!Object.hasOwn(row, key) || row[key] === value, '原卡与人物档案的' + key + '冲突');
  row[key] = value;
}

// 不沿用旧卡把“未知”或任意混合文本强制变成 0 的做法，避免伪造数值。
function integer(value: unknown, key: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value === 'string') {
    const text = line(value, key, 40);
    value = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replaceAll(',', '') : text;
  }
  return numeric(value, key, min, max);
}

function health(row: Data, type: 'HP' | 'EP') {
  const cur = type + '_Cur', cap = type + '_Max';
  if (!(cur in row) && !(cap in row)) return;
  check(cur in row && cap in row && !(type in row), type + '当前值与上限须成对填写，不可混用本机数值');
  const limit = integer(row[cap], cap, 1);
  row[type === 'HP' ? '体力比例' : '能量比例'] = integer(row[cur], cur, 0, limit) / limit;
  delete row[cur];
  delete row[cap];
}

function realm(row: Data) {
  if (!('位阶' in row || '等级' in row)) return;
  let level = '等级' in row ? integer(typeof row.等级 === 'string' ? line(row.等级, '等级', 40).replace(/^Lv\.?\s*/i, '') : row.等级,
    '等级', 1, 9999) : undefined;
  let tier = '';
  const identity = line(row.身份, '身份', 48);
  check(!identity.includes('|'), '身份中不能夹带档案列');
  for (const key of ['位阶', '阶位']) {
    if (!(key in row)) continue;
    const match = /^([^·|]+?)(?:[·\s]*Lv\.?\s*([+-]?\d+(?:\.\d+)?))?(?:\|([^|]+))?$/i.exec(line(row[key], key, 120));
    check(match && (!match[3] || match[3] === identity), '人物阶位或身份不一致');
    const name = match[1].trim().replace(/^(至强|绝强)巅峰$/, '巅峰$1');
    check(TIERS.some(t => t === name) && (!tier || tier === name), '人物位阶无效或冲突');
    tier = name;
    if (match[2]) {
      level ??= integer(match[2], '等级', 1, 9999);
    }
  }
  if (level !== undefined) {
    tier ||= realmFromLevel(level);
    level = numeric(level, '等级', ...TIER_LEVEL_RANGE[tier]);
  }
  row.阶位 = tier + (level === undefined ? '' : '·Lv.' + level) + '|' + identity;
  delete row.位阶;
  delete row.等级;
}

function attributes(row: Data) {
  if ('基础属性' in row) {
    const attrs = { ...record(row.基础属性, '基础属性') };
    checkKeys(attrs, '基础属性/');
    for (const key of Object.values(dimensions)) {
      const real = '真实' + key;
      if (key !== '幸运' && real in attrs) {
        const value = integer(attrs[real], real);
        if (value) {
          // 原卡可能同时有普通属性与觉醒后的真实属性，后者仍按当前阶位和强度封顶。
          attrs[key] = value;
        }
        delete attrs[real];
      }
      if (key in attrs) attrs[key] = integer(attrs[key], key);
    }
    row.基础属性 = attrs;
  }
  if ('衍生属性' in row) {
    const stats = fields(row.衍生属性, ['物理ATK', '物理DEF', '法术ATK', '法术DEF'], '原卡衍生属性', []);
    for (const [key, value] of Object.entries(stats)) integer(value, key);
    delete row.衍生属性;
  }
}

export function normalizeNpcCard(value: Data): Data {
  const raw = privateCard(record(value, '新人物'));
  checkKeys(raw);
  const extra = '附加信息' in raw ? { ...record(raw.附加信息, '附加信息') } : {};
  checkKeys(extra, '附加信息/');
  check(![...balances, 'UID', '是否已离场', '人物移除倒计时'].some(key => key in extra), '附加信息不能夹带资产或管理字段');
  if (!aliases.some(k => Object.hasOwn(raw, k)) && !('私密档案' in raw)) {
    check(!balances.some(key => key in raw), '新人物不能指定货币或点数');
    return raw;
  }
  const row = { ...raw };
  if ('UID' in row) {
    check(isCardUid(row.UID), '原卡人物编号无效，UID 须为 char_ 后接 1 到 64 位字母、数字、下划线或短横线');
    delete row.UID;
  }
  if ('是否已离场' in row) {
    check(row.是否已离场 === '否' || row.是否已离场 === false, '不为已离场的人物建档');
    delete row.是否已离场;
  }
  // 只读占位不是可写的数值。不能把越权写入先夹成占位再当作合法原卡。
  for (const key of [...balances, '人物移除倒计时']) if (key in row) {
    const raw = row[key];
    const literal = typeof raw === 'string' ? line(raw, key, 40) : raw;
    check(mvuNumericInput(literal) === (key === '人物移除倒计时' ? 10 : 0), key + '只接受原卡默认占位');
    delete row[key];
  }
  if ('名称' in row) {
    put(row, '姓名', line(row.名称, '名称', 24));
    delete row.名称;
  }
  if ('人物类型' in row) {
    const type = line(row.人物类型, '人物类型', 32);
    const special = ['精英单位', '头目/BOSS', '头目', 'BOSS', '霸主级生物'].includes(type);
    check(special || ['NPC', '土著', '随从', '契约者'].includes(type), '原卡人物类型无效');
    put(row, '类别', type === 'NPC' || special ? '土著' : type);
    if (special) put(row, '单位类型', type);
    delete row.人物类型;
  }
  if (row.性别 === '男性' || row.性别 === '女性') row.性别 = row.性别[0];
  if (row.性别 === '无性别' || row.性别 === '未知' || row.性别 === '') delete row.性别;
  if ('好感度' in row) row.好感度 = integer(row.好感度, '好感度', -100, 100);
  if (typeof row.生物强度 === 'string') row.生物强度 = row.生物强度.replace(/^(T\d+)_/i, '$1·');

  for (const [source, target] of [['外观描写', '外貌详情'], ['人物介绍', '背景'], ['人物介绍与能力', '背景']]) {
    if (!(source in row)) continue;
    put(row, target, line(row[source], source));
    delete row[source];
  }
  if ('外观与性格' in row) {
    const text = line(row.外观与性格, '外观与性格');
    const split = /^(?:外观|外貌)?[：:]?\s*(.+?)[，,。；;、|]\s*性格[：:]?\s*(.+)$/.exec(text);
    put(row, '外貌详情', split ? split[1].trim() : text);
    if (split) put(row, '性格', split[2].trim());
    delete row.外观与性格;
  }
  for (const key of extraNames) {
    if (!(key in row)) continue;
    const text = key === '数量' ? String(integer(row[key], key, 0, 99999) || '') : line(row[key], key, 2048, true);
    if (text) put(extra, key === '势力' ? '所属势力' : key, text);
    delete row[key];
  }
  if (Object.keys(extra).length) row.附加信息 = extra;
  realm(row);
  attributes(row);
  health(row, 'HP');
  health(row, 'EP');
  return row;
}
