import { isRelaxedMvu } from './relaxed';
import { ITEM_CATEGORIES, ITEM_GRADES, scoreToGradeNum, type ItemCategory } from '../../store/itemStore';
import { castFieldLabel, dimensions, type Data } from './castFields';
import { integerAlias, itemGradeAlias, skillLevelAlias, slotAlias } from './rowAliases';

export const npcItemTypes = [...ITEM_CATEGORIES, '法宝'] as const;
export const npcItemRule = '物品类型只写' + npcItemTypes.join('/') +
  '。长刀归武器，胸铠归防具，戒指归饰品，药剂归消耗品，兽骨归材料。无法分类的奇物填凡物，原称写入细分类型，不填槽位。';

// 只匹配明确的类型词，不从名字、效果或槽位猜测用途。不要把未知类型降为可穿戴的其他物品。
const aliases = new Map<string, ItemCategory>([
  ['单手剑', '武器'], ['双手剑', '武器'], ['大剑', '武器'], ['长剑', '武器'], ['短剑', '武器'], ['细剑', '武器'],
  ['剑', '武器'], ['刀', '武器'], ['长刀', '武器'], ['短刀', '武器'], ['太刀', '武器'], ['匕首', '武器'],
  ['战矛', '武器'], ['长矛', '武器'], ['长枪', '武器'], ['战斧', '武器'], ['战锤', '武器'], ['法杖', '武器'],
  ['魔杖', '武器'], ['长弓', '武器'], ['短弓', '武器'], ['弩', '武器'], ['枪械', '武器'], ['手枪', '武器'],
  ['步枪', '武器'], ['狙击枪', '武器'], ['盾牌', '武器'], ['近战武器', '武器'], ['远程武器', '武器'],
  ['胸铠', '防具'], ['胸甲', '防具'], ['铠甲', '防具'], ['头盔', '防具'], ['护腕', '防具'], ['护肩', '防具'],
  ['护腿', '防具'], ['战靴', '防具'], ['法袍', '防具'], ['皮甲', '防具'], ['轻甲', '防具'], ['重甲', '防具'],
  ['戒指', '饰品'], ['指环', '饰品'], ['吊坠', '饰品'], ['项链', '饰品'], ['手镯', '饰品'], ['手链', '饰品'],
  ['耳环', '饰品'], ['护符', '饰品'], ['玉佩', '饰品'], ['胸针', '饰品'], ['挂坠', '饰品'],
  ['护甲', '防具'], ['护具', '防具'], ['战甲', '防具'], ['盔甲', '防具'], ['首饰', '饰品'], ['配饰', '饰品'],
  ['恢复液', '消耗品'], ['治疗药剂', '消耗品'], ['恢复药剂', '消耗品'], ['药丸', '消耗品'], ['食粮', '消耗品'],
  ['兽骨', '材料'], ['晶核', '材料'], ['锻造材料', '材料'], ['合成材料', '材料'], ['炼金材料', '材料'],
  ['未知奇物', '凡物'], ['奇物', '凡物'], ['未分类物品', '凡物'], ['未知物品', '凡物'],
  ['消耗', '消耗品'], ['消耗物品', '消耗品'], ['药剂', '消耗品'], ['药品', '消耗品'], ['药水', '消耗品'],
  ['灵药', '消耗品'], ['丹药', '消耗品'], ['符箓', '消耗品'], ['卷轴', '消耗品'], ['食物', '消耗品'],
  ['药材', '材料'], ['矿石', '材料'], ['兽皮', '材料'], ['素材', '材料'],
  ['任务道具', '重要物品'], ['任务物品', '重要物品'], ['通行凭证', '重要物品'],
  ['道具', '工具'], ['阵具', '工具'], ['功法', '重要物品'], ['杂物', '其他物品'], ['其他', '其他物品'], ['特殊', '特殊物品'],
]);

function object(v: unknown): v is Data {
  return !!v && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}

export function itemCategoryAlias(value: unknown): ItemCategory | undefined {
  return typeof value === 'string' && value.length <= 32 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value)
    ? aliases.get(value.trim()) : undefined;
}

export function normalizeNpcItem(row: Data, note?: (message: string) => void): Data {
  const category = itemCategoryAlias(row.类型);
  if (!category) return row;
  const original = String(row.类型).trim();
  const label = typeof row.名称 === 'string' ? '「' + castFieldLabel(row.名称) + '」' : '';
  note?.('物品' + label + '类型由' + original + '改为' + category);
  return { ...row, 类型: category,
    ...(!Object.hasOwn(row, '细分类型') || row.细分类型 === '' ? { 细分类型: original } : {}) };
}

// 模型有时照抄快照的只读列。仅限新增物品，略过默认值和由本地重新生成的入包时间。
// 不过滤未知键、非默认值或嵌套对象，交给原有权限和字段校验处理。
export function withoutItemDefaults(value: Data, npc: boolean, note: (message: string) => void): Data {
  const defaults: Data = { _已收纳: false, _镶嵌孔: 0, _有图片: false, 已锁定: false };
  if (!value.槽位 && !value.装备槽 && !value.部位) defaults.已装备 = false;
  // 新增普通背包物品没有装备槽。仅兼容明确的空串，保留装备路径上的空串卸装语义。
  if (!npc && (value.已装备 === false || !Object.hasOwn(value, '已装备')) &&
      !Object.hasOwn(value, '装备槽') && !Object.hasOwn(value, '部位')) defaults.槽位 = '';
  if (npc) defaults.条件加成 = false;
  if (npc && isRelaxedMvu()) defaults._强化等级 = 0;
  const skip = Object.keys(defaults).filter(k => Object.hasOwn(value, k) && value[k] === defaults[k]);
  if (!npc && isRelaxedMvu() && typeof value._加入时间 === 'number' &&
      Number.isSafeInteger(value._加入时间) && value._加入时间 >= 0) skip.push('_加入时间');
  if (!skip.length) return value;
  const result = { ...value };
  for (const field of skip) delete result[field];
  note('新增物品沿用默认值，略过重复字段 ' + skip.join('、'));
  return result;
}

// 仅为 NPC 确认持有的实物补展示占位，不推算用途。装备、能力、数值或归属字段不在白名单内。
const plainFields = new Set(['名称', '类型', '品级', '数量', '效果', '细分类型', '外观', '获得途径', '产地', '备注', '简介', '标签']);
function plainPossession(row: Data, original: Data) {
  const kind = original.类型 ?? original.分类;
  return (row.类型 === '材料' || (row.类型 === '重要物品' && typeof kind === 'string' &&
    ['重要物品', '任务物品', '任务道具', '通行凭证'].includes(kind))) &&
    typeof row.名称 === 'string' && !!row.名称.trim() && !/^(?:无|未知|暂无|不详|未命名|空|[-—？?]+)$/.test(row.名称.trim()) &&
    typeof row.数量 === 'number' && Number.isSafeInteger(row.数量) && row.数量 > 0 && row.数量 <= 999999 &&
    typeof row.品级 === 'string' && !!row.品级.trim() && (!Object.hasOwn(row, '效果') || row.效果 === '') &&
    Object.keys(row).every(key => plainFields.has(key));
}

// 只转换能无损确定的值，不把带单位的数量、模糊等级或已有条目的文字说明当成数字。
function addedRow(group: string, value: Data, note: (message: string) => void, npc: boolean) {
  let row = value;
  function rename(key: string, target: string) {
    if (!Object.hasOwn(row, key) || Object.hasOwn(row, target)) return;
    note(group + '的' + key + '按' + target + '读取');
    row = { ...row, [target]: row[key] };
    delete row[key];
  }
  rename('品质', '品级');
  function set(key: string, next: unknown) {
    if (next === row[key]) return;
    note(group + '的' + key + '已按字段格式转换');
    row = { ...row, [key]: next };
  }
  if (group === '新增物品') {
    row = withoutItemDefaults(row, true, note);
    rename('分类', '类型');
    rename('装备槽', '槽位');
    row = normalizeNpcItem(row, note);
    // 与落库时的物品分类保持一致，预览时就让玩家看到无法归类的条目。
    const kind = row.类型;
    if (typeof kind === 'string' && kind.trim() && !npcItemTypes.some(c => c === kind)) {
      const name = typeof row.名称 === 'string' ? '「' + castFieldLabel(row.名称) + '」' : '';
      note('物品' + name + '类型「' + castFieldLabel(kind) + '」按凡物收纳，不自动穿戴');
      row = { ...row, 类型: '凡物', 细分类型: row.细分类型 || kind };
    }
    set('数量', integerAlias(row.数量));
    set('槽位', slotAlias(row.槽位));
    // 宽松模式只填新增物品缺失的品级。已有物品、明确指定的品级和缺少用途的条目不推断。
    if (isRelaxedMvu() && !Object.hasOwn(row, '品级') &&
        [row.名称, row.类型, row.效果].every(v => typeof v === 'string' && v.trim())) {
      const score = typeof row.评分 === 'string' || typeof row.评分 === 'number' ? row.评分 : undefined;
      const grade = ITEM_GRADES[scoreToGradeNum(score) - 1] || '白色';
      note('新增物品「' + castFieldLabel(String(row.名称)) + '」未填品级，' +
        (grade === '白色' ? '按白色收纳' : '按评分补为' + grade));
      row = { ...row, 品级: grade };
    }
    set('品级', itemGradeAlias(row.品级));
    if (npc && isRelaxedMvu() && plainPossession(row, value)) {
      note('新增物品「' + castFieldLabel(String(row.名称)) + '」效果缺失，按「未说明」收纳，不添加功能或加成');
      row = { ...row, 效果: '未说明' };
    }
    for (const key of ['评分', '杀敌数']) {
      const val = row[key];
      if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 0) set(key, String(val));
    }
  } else if (group === '新增技能') {
    set('等级', skillLevelAlias(row.等级));
  } else if (group === '新增天赋' && typeof row.品级 === 'string' && /^(?:[abcd]|s{1,3})$/.test(row.品级)) {
    set('品级', row.品级.toUpperCase());
  }
  return row;
}

function personFields(row: Data, note: (message: string) => void) {
  const fixed: Data = {};
  function normalize(source: Data, patch: Data, keys: string[]) {
    for (const key of keys) {
      const val = integerAlias(source[key]);
      if (val !== source[key]) {
        note('将' + key + '的整数字符串转为数值');
        patch[key] = val;
      }
    }
  }
  normalize(row, fixed, ['好感度', 'HP', 'EP', '信任', '尊重', '情欲', '沉沦', '幸运增量']);
  if (object(row.基础属性)) {
    const attrs = {};
    normalize(row.基础属性, attrs, Object.values(dimensions));
    if (Object.keys(attrs).length) fixed.基础属性 = { ...row.基础属性, ...attrs };
  }
  if (row.性别 === '男性' || row.性别 === '女性') {
    note('性别已按单字读取');
    fixed.性别 = row.性别[0];
  }
  return Object.keys(fixed).length ? { ...row, ...fixed } : row;
}

// 只触及人物新增条目，不重写主角物品、技能的类型或自定义数据。编辑旧物品不能顺带写入其他字段。
export function repairNpcItems(op: unknown, note: (message: string) => void): unknown {
  if (!object(op) || typeof op.path !== 'string' || !Object.hasOwn(op, 'value')) return op;
  const { path, value } = op;
  if (op.op === 'replace' && /^\/(?:在场NPC\/C\d+|宠物\/[CG]\d+)\/背包\/[^/]+\/类型$/.test(path)) {
    const category = itemCategoryAlias(value);
    if (!category) return op;
    note('背包物品类型由' + String(value).trim() + '改为' + category);
    return { ...op, value: category };
  }
  if (op.op !== 'insert' || !object(value)) return op;
  // 新增短期记忆的公开路径有时混入快照里的英文层级。限定一次追加，不接受覆盖或其他记忆层。
  const memory = /^(\/(?:在场NPC\/C\d+|宠物\/[CG]\d+))\/记忆\/shortTerm\/-$/.exec(path);
  // 记忆写入时间由客户端生成。忽略旧快照里抄来的毫秒时间戳或零占位，不允许指定实际写入时间。
  if (memory && Object.hasOwn(value, 'content') && Object.keys(value).every(k =>
    ['time', 'location', 'content'].includes(k) || (k === 'addedAt' && (value[k] === 0 ||
      (typeof value[k] === 'number' && Number.isSafeInteger(value[k]) && value[k] >= 1e12 && value[k] < 1e13))))) {
    const entry: Data = { 内容: value.content };
    if (Object.hasOwn(value, 'time')) entry.时间 = value.time;
    if (Object.hasOwn(value, 'location')) entry.地点 = value.location;
    note('将 shortTerm 追加记录映射为新增记忆' + (Object.hasOwn(value, 'addedAt') ? '，忽略 addedAt，使用本机写入时间' : ''));
    return { ...op, path: memory[1] + '/新增记忆/-', value: entry };
  }
  const child = /^\/(?:在场NPC\/C\d+|宠物\/[CG]\d+)\/(新增物品|新增技能|新增天赋)\/-$/.exec(path);
  if (child) {
    const item = addedRow(child[1], value, note, path.startsWith('/在场NPC/'));
    return item === value ? op : { ...op, value: item };
  }
  if (path === '/新增NPC/-' || path === '/新增宠物/-') {
    let result = personFields(value, note);
    for (const group of ['新增物品', '新增技能', '新增天赋']) {
      const items = value[group];
      if (!Array.isArray(items)) continue;
      const fixed = items.map((item, i) => object(item)
        ? addedRow(group, item, text => note('第' + (i + 1) + '项' + text), path === '/新增NPC/-') : item);
      if (fixed.some((row, i) => row !== items[i])) result = { ...result, [group]: fixed };
    }
    if (result !== value) return { ...op, value: result };
  }
  return op;
}
