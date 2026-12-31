import { castFieldLabel, keyOf } from './castFields';
import { entries, object, type Row } from './contextRows';
import { locks } from './fieldView';
import { isGear, labels, loadoutTarget, MINIMUM, minimumGroups, targets } from './loadoutMinimum';
import { npcTier } from './npcTier';
import { missingOpeningFields, talentKeys } from './openingProfile';
import { MvuValidationError } from './validation';

const profile = [
  '职业', '性别', '年龄', '阶位', '单位类型', '生物强度', '形态', '状态', '常驻外貌', '外观', '外貌详情',
  '性格', '背景', '对主角称呼', '当前动机', '短期目标', '长期目标', '关系', '自述', '范例台词', '原则底线', '生图标签',
];
const extra = ['位置', '种族', '所属势力'];
const attributes = ['力量', '敏捷', '体质', '智力', '魅力'];
const common = ['名称', '类型', '品级', '效果'];
const equipment = [...common, '攻防', '耐久', '评分'];
const ability = [...common, '等级'];
const active = [...ability, '目标', '消耗', '冷却'];

export const initialNpcRule = [
  '首轮 NPC 必填清单优先于日常分级、简写和省略规则。逐一处理本轮首次到场的具名人物和已在场的创角随行者，按创角设定、世界观、身份与阶位合理设计，全部在本次更新写齐。无名路人、转述、远程联络不建档，宠物按专用规则。',
  '新人用 insert /NPC/中文姓名，姓名与路径一致，同一个 value 内写姓名、身份、类别、好感度，随从另填主人。',
  '原著人物和原著随行者首轮就写主要关系，未登场者仅在「关系」里写姓名与关系，不为其创建人物。',
  '每人都要有' + profile.join('、') + '，附加信息内写' + extra.join('、') + '，基础属性写' + attributes.join('、') + '五个整数。无所属势力可写无。不得用未知、待定或空串占位。',
  '每人' + loadoutTarget + '，各不重复。新人在本人 value 内写物品、技能、天赋三个数组。装备限武器、防具、饰品、法宝，逐件写' + equipment.join('、') +
    '。技能逐项写' + ability.join('、') + '，主动技能另写目标、消耗、冷却，攻击技写伤害。天赋九项必填' +
    talentKeys.join('、') + '，仅属性加成和备注可填无，描述单独概括，不能照抄效果。效果写清触发、具体收益与限制。',
  '创角随行者沿用原编号和设定。空栏逐项 replace /NPC/C1/字段，附加信息如 /NPC/C1/附加信息/种族。已有条目计入数量，缺字段按原编号或天赋名 replace，只向 /NPC/C1/物品/-、/NPC/C1/技能/-、/NPC/C1/天赋/- 逐项 insert 差额。锁定项、已初始化空栏和已发初始装备不重发。不得写到主角表。',
].join('');

function checkLoadout(old: Row, row: Row, locked: Set<string>, missing: string[], fresh: boolean) {
  const empty = Array.isArray(old._已初始化空栏) ? old._已初始化空栏 : [];
  for (const group of minimumGroups) {
    const target = targets[group], gear = target === 'gear';
    const key = gear ? '背包' : labels[target];
    if (locked.has(key) || locked.has(group) || empty.includes(key) || gear && old._已发初始装备) continue;
    const names = new Set<string>();
    // 原生模式保留 value 中的公开数组，审核模式将同一组转入新增队列。已有条目按原键检查锁。
    const tables = gear ? [key, '物品', '装备', group, '新增装备'] : [key, group];
    for (const table of tables) {
      const source = row[table];
      const list = Array.isArray(source) ? source.map((value, i) => [String(i + 1), object(value)] as const) : entries(source);
      for (const [id, entry] of list) {
        if (entry.移除 || entry.遗忘 || gear && (!isGear(entry.类型) || Number(entry.数量 ?? 1) <= 0)) continue;
        const name = typeof entry.名称 === 'string' ? keyOf(entry.名称) : '';
        if (name) names.add(name);
        const prior = object(object(old[table])[id]);
        if (prior.已锁定) continue;
        const keys = gear ? equipment : target === 'traits' ? talentKeys : String(entry.类型).includes('主动') ? active : ability;
        const absent = missingOpeningFields(entry, keys, [...locks(prior)]);
        if (absent.length) missing.push(labels[target] + '「' + castFieldLabel(String(entry.名称 || id)) + '」' + absent.join('、'));
      }
    }
    // 新建人物装备的数量缺口在同一事务中按职业补到三件，模型给出的条目仍逐项校验。
    if (!(gear && fresh) && names.size < MINIMUM[target]) missing.push(labels[target] + ' ' + names.size + '/' + MINIMUM[target]);
  }
}

/** 仅在开局结算前检查合并后的最终数据。原生模式 before 可能还含未发送的场外人物，visible 保留原快照。 */
export function validateInitialNpcs(before: Row, after: Row, visible = before) {
  const issues: string[] = [];
  function inspect(id: string, row: Row, prior?: Row) {
    const old = prior ?? {}, locked = locks(old);
    const keys = prior ? profile : ['姓名', '身份', '类别', ...(row.类别 === '随从' ? ['主人'] : []), ...profile];
    const fields = { ...row };
    if (Number.isInteger(row.年龄)) fields.年龄 = String(row.年龄);
    // 审核和原生建档均以身份初始化职业。只对新档缺键采用该默认值，不替换显式空值或旧档。
    if (!prior && !Object.hasOwn(row, '职业')) fields.职业 = row.身份;
    const missing = missingOpeningFields(fields, keys, [...locked]);
    if (!prior && !Number.isInteger(row.好感度)) missing.push('好感度');
    if (!locked.has('附加信息')) for (const key of extra) {
      const field = '附加信息/' + key;
      const data = object(row.附加信息);
      if (key === '所属势力' && data[key] === '无') continue;
      if (!locked.has(field) && missingOpeningFields(data, [key], undefined).length) missing.push(field);
    }
    if (!locked.has('基础属性') && !old._属性锁定) for (const key of attributes) {
      if (!locked.has(key) && !Number.isInteger(object(row.基础属性)[key])) missing.push('基础属性/' + key);
    }
    checkLoadout(old, row, locked, missing, !prior);
    if (missing.length) issues.push('/NPC/' + castFieldLabel(id) + ' 缺少' + missing.join('、'));
  }

  const now = object(after.在场NPC);
  for (const [id, old] of entries(visible.在场NPC)) {
    if (old.在场 === true && npcTier(old) === 'core') inspect(id, object(now[id]), old);
  }
  for (const [id, row] of entries(now)) {
    if (!Object.hasOwn(object(before.在场NPC), id)) inspect(id, row);
  }
  if (Array.isArray(after.新增NPC)) for (const [index, value] of after.新增NPC.entries()) {
    const row = object(value);
    inspect(typeof row.姓名 === 'string' ? row.姓名 : '第' + (index + 1) + '人', row);
  }
  if (issues.length) throw new MvuValidationError('MVU 首轮人物档案不完整。' + issues.join('。'));
}
