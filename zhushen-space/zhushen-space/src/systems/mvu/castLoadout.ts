import { normalizeNpcItem, npcItemTypes } from './npcItemTypes';
import * as z from 'zod/mini';
import { isQuestName, normSkillTier, SKILL_TIER_ORDER } from '../../store/characterStore';
import { isResourcePseudoItem, ITEM_CATEGORIES, ITEM_GRADES, scoreToGradeNum } from '../../store/itemStore';
import { inferArmorSlot, SLOT_DEFS, slotAcceptsCategory } from '../equipSlots';
import { castFieldLabel, check, fields, keyOf, line, numeric, record, rows, type Data } from './castFields';
import { itemKey } from './inventory';
import { mvuNumericInput, withMvuBounds, withMvuScope } from './limits';
import { initialArchiveFields, profileFields } from './castProfile';
import { MvuValidationError } from './validation';

// 仅兼容新人物的原卡子表。原生“新增…”数组的类型由统一修复入口处理，不在这里推断字段。
const sheets = {
  新增物品: ['物品', '装备', '武器与装备', '新增装备', '装备栏', '物品栏', '背包', '随身物品'],
  新增技能: ['技能', '技能栏'], 新增天赋: ['天赋', '天赋栏'], 新增称号: ['称号', '称号库'],
} as const;
const aliasSheets = new Set<string>([...Object.values(sheets).flat(), '特性Buff']);
type Target = keyof typeof sheets;
const gearSheet = new Set(['装备', '武器与装备', '新增装备', '装备栏']);
// 持有者和原卡编号必须一致。不得靠拆分条目把别人的物品纳入此人档案。
class CardOwnershipError extends MvuValidationError {}
function ownership(ok: unknown, reason: string) {
  if (!ok) throw new CardOwnershipError('MVU 人物更新失败：' + reason);
}
const entry = z.union([z.string(), z.record(z.string(), z.unknown())]);
const sheet = z.union([z.array(entry), z.record(z.string(), z.union([entry, z.array(entry)]))]);
const placeholder = /^(?:无|空|空槽|空栏|空位|空置|空白|未装备|未佩戴|未穿戴|未持有|暂无|无装备|无物品|未解锁|未知|不详|待补充|未命名|null|none|empty|[-—？?]+)$/i;
const idKey = /^(?:(?:item|slot|skill|equip|title|trait|talent|物品|技能|天赋|装备|称号)[_#-]?|[IS]_[CG]\d+_)?\d+$/i;

// 对象效果保留标签和数值，拒绝把非文本指令、空对象或任意深度数据吞成字符串。
function description(value: unknown, key: string, depth = 0): string {
  check(depth <= 5, key + '嵌套过深');
  if (Array.isArray(value)) return line(value.map(v => description(v, key, depth + 1)).join('；'), key);
  if (value && typeof value === 'object') {
    const parts = Object.entries(record(value, key)).map(([label, v]) =>
      '【' + line(label, key, 80) + '】' + description(v, key, depth + 1));
    return line(parts.join('；'), key);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    check(typeof value === 'boolean' || Number.isFinite(value), key + '数值无效');
    return String(value);
  }
  return line(value, key);
}

function read(row: Data, ...keys: string[]): string {
  const values = keys.flatMap(k => {
    const value = row[k];
    if (!Object.hasOwn(row, k) || value === '') return [];
    if (typeof value === 'object' && value && ['效果', '词缀', '属性加成'].includes(k) && !Object.keys(value).length) return [];
    check(typeof value === 'string' || typeof value === 'number' ||
      (typeof value === 'object' && value && ['效果', '词缀', '属性加成', '各层效果', '特效', '攻防'].includes(k)),
    k + '格式无效');
    return [description(value, k)];
  });
  check(new Set(values).size <= 1, keys.join('与') + '内容冲突');
  return values[0] ?? '';
}

const slotNames = new Map(SLOT_DEFS.flatMap(s => [[s.key, s.key], [s.label.replace(/\s/g, ''), s.key]] as [string, string][]));
for (const [name, slot] of Object.entries({
  武器: 'weapon:main', 主手: 'weapon:main', 主手武器: 'weapon:main', 主武: 'weapon:main',
  副手: 'weapon:off1', 副手武器: 'weapon:off1', 副武器: 'weapon:off1', 副武: 'weapon:off1',
  头盔: 'armor:head', 头饰: 'armor:head', 防具: 'armor:upper', 上装: 'armor:upper', 上衣: 'armor:upper',
  胸甲: 'armor:upper', 身体: 'armor:upper', 下身: 'armor:lower', 腿部: 'armor:lower', 脚部: 'armor:feet',
  鞋: 'armor:feet', 手套: 'armor:hands', 护臂: 'armor:arms', 护肩: 'armor:shoulder', 腰部: 'armor:belt',
  戒指: 'accessory:#1', 戒指1: 'accessory:#1', 戒指2: 'accessory:#2', 项链: 'accessory:#3',
  额外饰品: 'accessory:#4', 饰品: 'accessory:#1',
})) slotNames.set(name, slot);

function slotKey(raw: string): string | undefined {
  const key = raw.normalize('NFKC').replace(/\s/g, '').replace(/^副手(\d+)$/, '副武器$1')
    .replace(/^accessory:(\d+)$/, 'accessory:#$1').replace(/^(副武器|戒指|饰品)#/, '$1');
  return slotNames.get(key);
}

const itemKeys = ['命中', '暴击', '移动', '名称', '类型', '分类', '品质', '品级', '数量', '评分', '描述', '效果', '特效', '词缀', '槽位', '部位', '装备槽',
  '攻击', '攻击力', '防御', '防御力', '攻防', '外观', '获得途径', '备注', '产地', '细分类型', '耐久', '需求', '主动效果',
  '持续时长', '简介', '杀敌数', '属性加成', '宝石属性', '宝石套装', '宝石部位', '标签', '数值'];
const abilityKeys = ['层级', '名称', '等级', '类型', '品级', '品质', '来源', '消耗', '效果', '描述', '属性加成', '持续时间', '剩余时间',
  '叠加层数', '冷却', '目标', '伤害', '层级进度', '总层数', '各层效果', '标签', '备注', '数值'];
const titleKeys = ['名称', '品级', '品质', '来源', '效果', '描述', '获得时间', '额外效果', '已佩戴'];
const ranks = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];

function tier(value: string, options: readonly string[]) {
  check(!placeholder.test(value), '品级无效');
  return mvuNumericInput(value) === undefined ? value : options[numeric(value, '品级', 1, options.length) - 1];
}

// 新建、补档与逐字段更新使用同一范围。层级前缀、EX 等非数字标记由原字段格式解析。
export function loadoutRanks(row: Data, kind: '物品' | '技能' | '天赋' | '称号'): Data {
  const result = { ...row };
  if (mvuNumericInput(row.品级) !== undefined) {
    const grades = kind === '技能' ? SKILL_TIER_ORDER : kind === '天赋' ? ranks : ITEM_GRADES;
    result.品级 = tier(String(row.品级), grades);
  }
  if (kind === '技能' || kind === '天赋') {
    const value = row.等级;
    const match = typeof value === 'string' && /^([^\d·]{1,16}·)?(?:Lv\.?)?\s*([+-]?\d+(?:\.\d+)?)级?$/i.exec(value);
    if (match || mvuNumericInput(value) !== undefined) {
      const level = numeric(match ? match[2] : value, kind + '等级', 1, 9999);
      result.等级 = (match && match[1] || '') + 'Lv.' + level;
    }
  }
  return result;
}

function skillLevel(value: string) {
  if (/^(?:Lv\.?)?(?:MAX|EX)$/i.test(value)) return 'Lv.EX';
  const parts = value.match(/^([^\d·]{1,16}·)?(?:Lv\.?)?\s*([+-]?\d+(?:\.\d+)?)级?$/i);
  check(parts, '技能等级无效');
  return (parts[1] ?? '') + 'Lv.' + numeric(parts[2], '技能等级', 1, 9999);
}

function ability(row: Data, name: string, target: Target): Data {
  const label = target + '（' + castFieldLabel(name) + '）';
  const grade = read(row, '品质', '品级');
  if (target === '新增称号') {
    fields(row, titleKeys, label, []);
    const { 品质, 效果, ...rest } = row;
    return { ...rest, 名称: name, 品级: tier(grade, ITEM_GRADES) || '普通', ...(效果 ? { 效果: description(效果, '称号效果') } : {}) };
  }
  const skill = target === '新增技能';
  fields(row, abilityKeys, label, []);
  const effect = read(row, '效果') || read(row, '描述');
  check(effect && !placeholder.test(effect), label + '缺少可用效果或描述');
  const level = read(row, '等级');
  const result: Data = { 名称: name, 效果: effect };
  const rank = tier(grade, ranks);
  const normalized = normSkillTier(rank);
  check(SKILL_TIER_ORDER.some(k => k === normalized) && (!rank || (!skill && rank === '负面') || normalized !== '普通' ||
    /^(普通|平庸|凡品|凡|白|白色|common|D)$/.test(rank)), label + '品级无效');
  const notes = [read(row, '备注')];
  if (skill) {
    check(!isQuestName(name) && !/^配方\s*[:：]/.test(name), '任务和配方不能用作技能');
    result.品级 = normalized;
    result.等级 = skillLevel(level || '1');
    result.类型 = read(row, '类型') || '技能';
  } else {
    result.品级 = rank === '负面' ? rank : ranks[SKILL_TIER_ORDER.findIndex(k => k === normalized)];
    if (level) result.等级 = level;
  }
  for (const key of ['描述', '类型', '属性加成', '数值', '层级', '来源', '消耗', '持续时间', '剩余时间', '叠加层数',
    '冷却', '目标', '伤害', '层级进度', '总层数', '各层效果', '标签']) {
    if (!Object.hasOwn(row, key) || row[key] === '') continue;
    const keep = ['描述', '类型', '属性加成', '数值'].includes(key) || (skill
      ? ['消耗', '冷却', '目标', '伤害', '层级进度', '总层数', '各层效果', '标签'].includes(key) : key === '来源');
    if (keep) result[key] = key === '数值' || key === '标签' ? row[key] : read(row, key);
    else notes.push(key + '：' + (key === '标签' ? description(row[key], key) : read(row, key)));
  }
  if (notes.some(Boolean)) result.备注 = notes.filter(Boolean).join('；');
  return result;
}

const colors: Record<string, string> = { 绿: '绿色', 蓝: '蓝色', 紫: '紫色', 金: '金色' };
const gradeNames = [...ITEM_GRADES].reverse();

// 无槽位的装备列表只接受可辨认的类别。背包物品即使是武器也不因此自动穿戴。
function gearCategory(name: string): string {
  if (/(项链|护符|吊坠|挂坠|玉佩|戒指|指环|戒|手镯|手链|耳环|胸针|徽章|饰品)$/.test(name)) return '饰品';
  if (/(刀|剑|刃|枪|矛|弓|弩|弩炮|斧|锤|戟|杖|棍|匕首|短匕|镰|鞭|盾)$/.test(name)) return '武器';
  return inferArmorSlot(name) ? '防具' : '';
}

function compatibleHint(hint: string, raw: string) {
  if (!raw || !hint || slotKey(raw) === slotKey(hint)) return true;
  if (/^(副手|副武器)$/.test(hint)) return slotKey(raw)?.startsWith('weapon:off');
  if (hint === '武器') return slotKey(raw)?.startsWith('weapon:');
  if (hint === '饰品') return slotKey(raw)?.startsWith('accessory:');
  return false;
}

function item(row: Data, name: string, gear: boolean, hint: string, taken: Set<string>, note?: (message: string) => void): Data {
  const title = castFieldLabel(name);
  fields(row, itemKeys, '装备或物品（' + title + '）', []);
  check(!isResourcePseudoItem({ name }), '货币和点数不能作为物品');
  const raw = read(row, '槽位', '部位', '装备槽');
  const declared = read(row, '类型', '分类');
  const position = !ITEM_CATEGORIES.some(c => c === declared) && slotKey(declared) ? declared : '';
  const conflict = !compatibleHint(hint, raw) || !compatibleHint(position, raw || hint);
  const label = raw || hint || (gear ? position : '');
  let slot = slotKey(label);
  const group = (slot || slotKey(position))?.split(':')[0];
  const inferred = group === 'weapon' ? '武器' : group === 'armor' ? '防具' : group === 'accessory' ? '饰品'
    : group === 'vehicle' ? '载具' : '';
  let category = position ? inferred : declared || inferred;
  if (category === '装备' || !category) category = inferred || (gear ? gearCategory(name) : '其他物品');
  const normalized = normalizeNpcItem({ 名称: name, 类型: category }, note);
  category = String(normalized.类型);
  const subtype = !ITEM_CATEGORIES.some(c => c === category) && gearCategory(category) ? category : '';
  if (subtype) category = gearCategory(subtype);
  if (!npcItemTypes.some(c => c === category)) {
    if (!normalized.细分类型 && category) normalized.细分类型 = category;
    category = '凡物';
    note?.(title + '按凡物收纳，保留原类型');
  }
  if (gear && !slot) {
    const part = category === '防具' && (inferArmorSlot(name) || 'armor:upper');
    slot = part || SLOT_DEFS.find(s => s.allowedCats[0] === category && !taken.has(s.key))?.key;
  }
  if (slot && taken.has(slot) && /^(饰品|副手|副武器|武器|戒指|额外饰品)$/.test(label)) {
    slot = SLOT_DEFS.find(s => s.group === group && !taken.has(s.key) && slotAcceptsCategory(s.key, category) &&
      (!/^副/.test(label) || s.key !== 'weapon:main'))?.key;
  }
  if (slot && !conflict && (!raw || slotKey(raw)) && slotAcceptsCategory(slot, category) && !taken.has(slot)) taken.add(slot);
  else {
    if (gear || raw) note?.(title + '无可用槽位，已放入背包');
    slot = undefined;
  }
  const score = read(row, '评分');
  const grade = tier(read(row, '品质', '品级'), ITEM_GRADES) || ITEM_GRADES[scoreToGradeNum(score) - 1] ||
    gradeNames.find(g => name.includes(g)) || colors[name.match(/[绿蓝紫金]/)?.[0] ?? ''] || '白色';
  const summary = read(row, '描述', '简介');
  const effects = [read(row, '效果'), read(row, '特效')].filter(Boolean);
  const result: Data = { 名称: name, 类型: category, 品级: grade, 效果: [...new Set(effects)].join('；') || summary || name };
  if (slot) result.槽位 = slot;
  if (summary) result.简介 = summary;
  if (score) result.评分 = score;
  if ('数量' in row) {
    const amount = read(row, '数量');
    result.数量 = numeric(amount, '数量', 1, 999999);
  }
  const stats = [read(row, '攻防')];
  for (const [key, alias] of [['攻击力', '攻击'], ['防御力', '防御']]) {
    const v = read(row, key, alias);
    if (v) stats.push(key + (/^\d/.test(v) ? '+' : '') + v);
  }
  for (const key of ['命中', '暴击', '移动']) {
    const raw = read(row, key);
    if (raw && raw !== '0') stats.push(key + (/^\d/.test(raw) ? '+' : '') + raw);
  }
  if (stats.some(Boolean)) result.攻防 = stats.filter(Boolean).join('，');
  for (const k of ['词缀', '外观', '获得途径', '备注', '产地', '细分类型', '耐久', '需求', '主动效果', '持续时长',
    '杀敌数', '属性加成', '宝石属性', '宝石套装', '宝石部位', '标签', '数值']) {
    if (Object.hasOwn(row, k) && row[k] !== '') result[k] = k === '标签' || k === '数值' ? row[k] : read(row, k);
  }
  if (!result.细分类型 && normalized.细分类型) result.细分类型 = normalized.细分类型;
  if (subtype && !result.细分类型) result.细分类型 = subtype;
  return result;
}

function tagsForCard(src: Data) {
  if (typeof src.标签 !== 'string') return src;
  const tags = line(src.标签, '标签', 1024, true).split(/[,，、;；|]/).map(s => s.trim()).filter(Boolean);
  const copy = { ...src };
  if (tags.length) copy.标签 = tags;
  else delete copy.标签;
  return copy;
}

// 原卡人物 UID 用于核对归属，本地仍按 NPC 新编号分配物品编号。
export function normalizeNpcLoadout(row: Data, originalId?: unknown, note?: (message: string) => void): Data {
  const result: Data = { ...row };
  const ids = new Set<string>();
  if (Object.hasOwn(row, '特性Buff')) {
    const statuses = Object.hasOwn(row, '新增限时状态') ? rows(row.新增限时状态, '新增限时状态') : [];
    for (const [key, value] of Object.entries(record(row.特性Buff, '特性Buff'))) {
      const buff = tagsForCard(fields(value, abilityKeys, '特性Buff', []));
      const name = line(buff.名称 || key, '特性名称', 80);
      const duration = read(buff, '剩余时间') || read(buff, '持续时间');
      const effect = read(buff, '效果') || read(buff, '描述');
      check(effect && !placeholder.test(name), '特性需要名称和效果');
      const meta = ['等级', '品级', '消耗', '目标', '冷却', '伤害', '层级', '属性加成', '叠加层数']
        .filter(k => buff[k]).map(k => k + '：' + read(buff, k));
      const desc = [read(buff, '描述'), ...meta].filter(Boolean).join('；');
      if (duration && !/^(永久|常驻|无限)$/.test(duration)) {
        statuses.push({ 名称: name, 时长: duration, 效果: effect, 类型: read(buff, '类型'), 来源: read(buff, '来源'),
          描述: desc, ...(buff.标签 ? { 标签: buff.标签 } : {}) });
      } else {
        // 没有到期时间的特性只记在档案，不能凭描述创建永久加成。
        const extra = { ...record(result.附加信息 ?? {}, '附加信息') };
        const label = '特性·' + name;
        check(!Object.hasOwn(extra, label), '特性·' + castFieldLabel(name) + '重复');
        extra[label] = [...new Set([effect, desc, read(buff, '来源')].filter(Boolean))].join('；');
        result.附加信息 = extra;
      }
    }
    if (statuses.length) result.新增限时状态 = statuses;
    delete result.特性Buff;
  }
  for (const target of Object.keys(sheets) as Target[]) {
    const sources = sheets[target].filter(key => Object.hasOwn(row, key));
    if (!sources.length) continue;
    const list = Object.hasOwn(row, target) ? rows(row[target], target) : [];
    const normalize = target === '新增物品' ? (name: string) => itemKey(name.normalize('NFKC')) : keyOf;
    const names = new Set(list.map(r => normalize(line(r.名称, target + '名称', 80))));
    const taken = new Set(list.flatMap(r => typeof r.槽位 === 'string' && r.槽位 ? [r.槽位] : []));
    for (const source of sources) {
      const gear = gearSheet.has(source);
      const value = row[source];
      const single = value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, '名称');
      const table = single || (source === '称号' && typeof value === 'string') ? [value] : value;
      if (!Array.isArray(table)) record(table, source);
      const parsed = sheet.safeParse(table);
      check(parsed.success, source + '须是按名称或部位索引的对象或列表');
      // 逐行再查原始键，防止结构解析时过滤保留字段后把非法条目当作空槽。
      const entries = Array.isArray(table) ? table.map(v => ['', v] as const) : Object.entries(record(table, source));
      for (const [key, raw] of entries) {
        const hint = gear && slotKey(key) ? key : '';
        check(!gear || !!hint || !/^(?:主武器|副武器|副手|饰品|戒指|特殊装备|特殊栏|weapon:|armor:|accessory:|treasure:)/.test(key),
          castFieldLabel(key) + '槽位无效');
        check(!Array.isArray(raw) || !!hint, source + '嵌套列表缺少装备部位');
        for (const value of Array.isArray(raw) ? raw : [raw]) {
          const fallback = hint || idKey.test(key) ? '' : key;
          const rawEntry: Data = typeof value === 'string'
            ? fallback ? { 名称: fallback, 描述: value } : { 名称: value, 描述: value }
            : record(value, source);
          const src = { ...tagsForCard(rawEntry) };
          if (target === '新增物品') {
            if ('持有者' in src) {
              const holder = line(src.持有者, '物品持有者', 80, true);
              ownership(!holder || holder === row.姓名 || holder === originalId || holder === '本人', '原卡物品持有者与人物不符');
              delete src.持有者;
            }
            if ('UID' in src) {
              const uid = line(src.UID, '物品 UID', 80, true);
              if (uid) {
                ownership(/^(?:item|equip)_[a-zA-Z0-9_-]+$/.test(uid) && !ids.has(uid), '原卡物品编号无效或重复');
                ownership(!/^item_/.test(key) || key === uid, '物品栏编号与 UID 不符');
                ids.add(uid);
              }
              delete src.UID;
            }
          }
          if (gear && (!Object.keys(src).length || (typeof src.名称 === 'string' && (!src.名称.trim() || placeholder.test(src.名称.trim()))))) {
            check(Object.keys(src).every(k => k === '名称' || (k === '描述' && src[k] === src.名称)), '空装备槽含有其他数据');
            continue;
          }
          const name = line(src.名称 ?? fallback, source + '名称', 80);
          const keyName = normalize(name);
          check(!gear || !fallback || normalize(fallback) === keyName, castFieldLabel(key) + '不是有效装备部位或名称');
          check(!placeholder.test(name) && keyName && !names.has(keyName), source + '名称无效或重名：' + castFieldLabel(name));
          names.add(keyName);
          list.push(target === '新增物品' ? item(src, name, gear, hint, taken, note) : ability(src, name, target));
        }
      }
      delete result[source];
    }
    result[target] = list;
  }
  return result;
}

// 只拆可选资料。姓名、主人、身份、归属、编号、在场标记及私密/管理字段都不走该降级路径。
const optionalFields = new Set([
  '状态', '好感度', '关系', 'HP', 'EP', '位阶', '等级', '基础属性', '衍生属性', '外观与性格',
  '人物介绍与能力', '外观描写', '人物介绍', '所属势力', '势力', '位置', '种族', '立场', '爱好', '霸主级', '模板', '数量',
]);

// 先完整规划，仅在本轮允许局部提交且预检失败时拆分。
// 每次重新规划同一个人的完整候选，编号、重名、槽位及写入复查都只针对最终留下的条目。
export function planCastTables<T>(row: Data, keys: readonly string[], fresh: boolean,
  trial: (input: Data, note: (text: string) => void) => T, label: string, repairs?: string[], skipped?: string[]): T {
  function plan(input: Data) {
    const notes: string[] = [];
    // 重试过程中产生的中间数值修正仅在选中该候选时展示。
    const run = () => trial(input, text => notes.push(label + '，' + text));
    const result = repairs ? withMvuBounds(notes, () => withMvuScope(label, run)) : run();
    return { result, notes };
  }
  function finish(value: ReturnType<typeof plan>) {
    repairs?.push(...value.notes);
    return value.result;
  }
  function reason(error: unknown) {
    if (!(error instanceof MvuValidationError) || error instanceof CardOwnershipError) throw error;
    return error.message.replace(/^MVU [^：]{1,20}更新失败：/, '');
  }
  try { return finish(plan(row)); }
  catch (e) {
    if (!skipped) throw e;
    reason(e);
    const base = { ...row }, groups: string[] = [];
    for (const key of Object.keys(row)) {
      if (!keys.includes(key) && !(fresh && aliasSheets.has(key))) continue;
      delete base[key];
      groups.push(key);
    }
    const dropped: string[] = [];
    let accepted: ReturnType<typeof plan>;
    try { accepted = plan(base); }
    catch (error) {
      reason(error);
      const optional: string[][] = [];
      for (const field of Object.keys(base)) {
        // 对其他可选字段做容错时，必须同时保留私密对象及其资格依据，不能拆掉年龄或性别再校验。
        if ((fresh || '私密档案' in base) && initialArchiveFields.has(field)) continue;
        if (field === '契约者编号' || field === '退出队伍' || (!optionalFields.has(field) && !profileFields.has(field))) continue;
        optional.push([field]);
        delete base[field];
      }
      // 原卡 HP/EP 以当前值和上限成对换算比例，不能仅保留其中一项。
      for (const type of ['HP', 'EP']) {
        const pair = [type + '_Cur', type + '_Max'].filter(k => Object.hasOwn(base, k));
        if (pair.length) optional.push(pair);
        for (const key of pair) delete base[key];
      }
      accepted = plan(base);
      for (const fields of optional) {
        const key = fields[0];
        const part = Object.fromEntries(fields.map(k => [k, row[k]]));
        try {
          accepted = plan({ ...base, ...part });
          Object.assign(base, part);
        } catch (failure) {
          const message = reason(failure);
          const raw = row[key];
          if ((key === '基础属性' || key === '附加信息') && raw && typeof raw === 'object' && !Array.isArray(raw)) {
            const entries = record(raw, key);
            const kept: Data = {};
            for (const [field, value] of Object.entries(entries)) {
              const candidate = { ...kept, [field]: value };
              try {
                accepted = plan({ ...base, [key]: candidate });
                kept[field] = value;
                base[key] = candidate;
              } catch (inner) {
                dropped.push(label + ' · 跳过' + key + '/' + castFieldLabel(field) + '，' + reason(inner));
              }
            }
          } else dropped.push(label + ' · 跳过' + fields.join('/') + '，' + message);
        }
      }
    }
    let budget = 96;
    for (const group of groups) {
      const raw = row[group];
      try {
        accepted = plan({ ...base, [group]: raw });
        base[group] = raw;
        continue;
      } catch (error) {
        const message = reason(error);
        const dictionary = aliasSheets.has(group) && raw && typeof raw === 'object' && !Array.isArray(raw) &&
          !Object.hasOwn(raw, '名称');
        if (!dictionary && !Array.isArray(raw)) {
          dropped.push(label + ' · 跳过' + group + '，' + message);
          continue;
        }
      }
      let index = 0;
      function append(value: unknown) {
        if (--budget < 0) throw e;
        index++;
        try {
          accepted = plan({ ...base, [group]: value });
          base[group] = value;
        } catch (error) {
          dropped.push(label + ' · 跳过' + group + '第' + index + '项，' + reason(error));
        }
      }
      if (Array.isArray(raw)) {
        for (const entry of raw) append([...((base[group] ?? []) as unknown[]), entry]);
      } else {
        // 原卡中的副武器、饰品等可在同一部位下存放多件装备。
        for (const [key, entry] of Object.entries(record(raw, group))) {
          if (Array.isArray(entry) && entry.length && gearSheet.has(group) && slotKey(key)) {
            for (const item of entry) {
              const table = (base[group] ?? {}) as Data;
              append({ ...table, [key]: [...((table[key] ?? []) as unknown[]), item] });
            }
          } else append({ ...base[group] as Data, [key]: entry });
        }
      }
    }
    if (!dropped.length) throw e;
    skipped.push(...dropped);
    return finish(accepted);
  }
}
