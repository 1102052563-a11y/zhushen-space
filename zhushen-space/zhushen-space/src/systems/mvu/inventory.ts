import { hasVaultContents } from '../vaultVisibility';
import { loadoutDetailRules } from './loadoutDetails';
import * as z from 'zod/mini';
import { boundedNumber, mvuNumericInput } from './limits';
import { usePlayer } from '../../store/playerStore';
import { itemEffectWithBonus } from '../loadoutItemDetails';
import { useGemSets } from '../../store/gemSetStore';
import { ITEM_GRADES, ITEM_STACK_LIMIT, MAX_ITEM_GAIN, canStackItems, isResourcePseudoItem, isStackableCat,
  scoreToGradeNum, socketsOf, stackItemGain, useItems, type InventoryItem } from '../../store/itemStore';
import { panelItemReserved } from '../panelHistory';
import { isLockedKey, lkItemField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { isEquippableCategory, normalizeEquipSlot } from '../equipSlots';
import { isChest } from '../chestEngine';
import { itemCreate, itemConsume } from '../ledger/itemCore';
import { MvuValidationError } from './validation';
import { isRelaxedMvu } from './relaxed';
import { castFieldLabel, fieldIssues } from './castFields';
import { confirmConsumption, checkDose, isBrokenDurability, itemRemoval, type Removal } from './itemLifecycle';

type Data = Record<string, unknown>;
type Row = { id: string; name: string };
type NewItem = Omit<InventoryItem, 'id' | 'addedAt'>;
const roots = ['背包', '新增物品'];
const ordinaryTypes = ['消耗品', '材料', '工具', '凡物', '重要物品', '宝石', '功法', '丹药', '灵药', '阵具', '符箓'] as const;
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 物品更新失败：' + reason);
}

function slotOf(it: InventoryItem) {
  return it.equipped ? normalizeEquipSlot(it.equipSlot, it.category) : '';
}
function pins(fields: Record<string, string>, key: (field: string) => string) {
  const names = Object.keys(fields).filter(f => isLockedKey(key(f))).map(f => fields[f]);
  return names.length ? { 锁定字段: [...new Set(names)].join('、') } : {};
}
function uniqueRows<T extends Row>(rows: T[]) {
  const ids = new Set<string>(), repeated = new Set<string>();
  for (const { id } of rows) {
    if (ids.has(id)) repeated.add(id);
    ids.add(id);
  }
  return rows.filter(({ id }) => typeof id === 'string' && !!id && !/^_|[<>\\\u0000-\u001f]/u.test(id) && id !== 'prototype' &&
    !Object.hasOwn(Object.prototype, id) && !repeated.has(id));
}
function record(value: unknown, keys?: string[]): Data {
  check(value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value)), '需要普通对象');
  const names = Reflect.ownKeys(value);
  check((!keys || (keys.length === names.length && keys.every(k => Object.hasOwn(value, k)))) &&
    names.every(k => {
      const d = Object.getOwnPropertyDescriptor(value, k);
      return typeof k === 'string' && d?.enumerable && 'value' in d && d.value !== undefined;
    }), '不允许增删已有字段或写入非法字段');
  return value as Data;
}
function additions(value: unknown, limit = Infinity): Data[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= limit &&
    Reflect.ownKeys(value).length === value.length + 1, '新条目列表结构无效或初始队列非空');
  return Array.from({ length: value.length }, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(value, i);
    check(d?.enumerable && 'value' in d, '新条目列表存在空缺');
    return record(d.value);
  });
}
function changes<T extends Row>(rows: T[], view: (row: T) => Data, before: unknown, after: unknown) {
  const current = new Map(rows.map(r => [r.id, r]));
  const prev = record(before), next = record(after, Object.keys(prev));
  check(Object.keys(prev).length === rows.length, '物品或技能列表已变化');
  const edits: { source: T; patch: Data }[] = [];
  for (const id of Object.keys(prev)) {
    const source = current.get(id);
    check(source, '编号已失效');
    const original = view(source), keys = Object.keys(original);
    const a = record(prev[id], keys), b = record(next[id], keys);
    const patch: Data = {};
    for (const key of keys) {
      check(same(a[key], original[key]), '生成过程中数据已变化');
      if (!same(a[key], b[key])) patch[key] = b[key];
    }
    if (Object.keys(patch).length) edits.push({ source, patch });
  }
  return edits;
}
function itemKey(s: string) {
  return s.replace(/[\s·•・\-—_,，.。、|｜【】〔〕「」『』〈〉（）()的之]/g, '').toLowerCase();
}
function defined<T extends object>(object: T): Partial<T> {
  return Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined)) as Partial<T>;
}
function freshId(prefix: string, rows: { id: string }[]) {
  const ids = new Set(rows.map(r => r.id));
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isSafeInteger(n) && n < 1e15) max = Math.max(max, n);
  }
  for (let i = max + 1; ; i++) {
    const id = prefix + String(i).padStart(2, '0');
    if (!ids.has(id) && (prefix !== 'I_B1_' || !panelItemReserved(id) &&
      !useLocks.getState().locksWithPrefix(lkItemField(id, '')).length)) return id;
  }
}


function same(a: unknown, b: unknown) {
  return Object.is(a, b) || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}

// 库存、装备、技能都按原编号完整列出。长存档仅重排优先级，不删除行或截去词条尾部。
function select<T extends Row>(rows: T[], input: string, view: (row: T) => Data) {
  const score = (r: T) => input.includes(r.id) || (r.name && input.includes(r.name)) ? 1 : 0;
  const scores = new Map(rows.map(r => [r, score(r)]));
  return Object.fromEntries([...rows].sort((a, b) => scores.get(b)! - scores.get(a)!).map(r => [r.id, view(r)]));
}

function show(value: unknown): string {
  return String(value ?? '').replace(/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ');
}

// 工艺、嵌入宝石与战斗配置完整投影为只读数据。图像只发存在标记，不发送本地 dataURL。
function detail(value: unknown): unknown {
  if (value == null) return null;
  if (typeof value === 'string') return /^data:image\//i.test(value) ? '已设置图片' : show(value);
  if (Array.isArray(value)) return value.map(detail);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['constructor', 'prototype', '__proto__'].includes(key))
    .map(([key, v]) => [show(key), detail(v)]));
  return value;
}

// 每一个原生字段都必须在映射表中，包括系统负责维护的只读记录。
const itemKeys = {
  id: '_编号', name: '名称', category: '类型', gradeDesc: '品级', effect: '效果', quantity: '数量',
  equipped: '已装备', equipSlot: '槽位', tags: '标签', appearance: '外观', notes: '备注', acquisition: '获得途径',
  locked: '已锁定', archived: '_已收纳', tactical: '_战术', origin: '产地', subType: '细分类型', combatStat: '攻防', durability: '耐久',
  requirement: '需求', affix: '词缀', activeEffect: '主动效果', activeDuration: '持续时长', condBonus: '条件加成',
  score: '评分', intro: '简介', killCount: '杀敌数', enhanceLevel: '_强化等级', maxEnhanceLevel: '_历史最高强化等级',
  affixLevel: '_词缀结算等级', awakenLv: '_觉醒阶数', ascendLv: '_进阶次数', craft: '_工艺', equipSet: '_锻造套装',
  sockets: '_镶嵌孔', gems: '_嵌入宝石', gemSlot: '宝石部位', gemAttr: '宝石属性', gemSet: '宝石套装',
  image: '_有图片', numeric: '_数值', addedAt: '_加入时间', exchangeCost: '_世界兑换实付',
} satisfies Record<Exclude<keyof InventoryItem, 'effectDetail' | 'forgeName' | 'settlementChestId' | 'molianBinding' | 'alchemy' | 'smith' | 'enchant' | 'jewel' | 'mechanic' | 'mechPart' | 'mechMount' | 'seal' | 'sealHold'>, string>;

function itemView(it: InventoryItem) {
  const values = Object.fromEntries(Object.entries(itemKeys).filter(([key])=>key !== 'tactical' || it.tactical).map(([key, name]) => [name, detail(it[key as keyof InventoryItem]) ?? '']));
  // 快照和变更校验共用此视图。冲突字段只在视图中缺席，改数量等其他字段时不会将空值写回。
  if (hasVaultContents(it, it.intro)) delete values.简介;
  if (hasVaultContents(it, it.appearance)) delete values.外观;
  return {
    ...values, ...(it.jewel ? {_宝石工艺:'工艺实物，仅可按事实扣减或备注，属性、工艺号与数量上限只读。'} : {}), ...(it.forgeName?.locked ? { _真名已锁定: true } : {}), ...(it.effectDetail ? { _补充说明: show(it.effectDetail) } : {}),
    数量: it.quantity, 已锁定: !!it.locked, 已装备: !!it.equipped,
    ...(it.seal || it.sealHold ? { _封具: '封印工坊专管，禁止更改、转移或开箱' } : {}),
    ...(it.mechanic || it.mechPart || it.mechMount ? { _机械实物: it.mechMount ? '已挂载，先回工坊卸件' : '机械操作由工坊及战斗结算，只读工号与机况' } : {}),
    ...(isBrokenDurability(it.durability) ? { _破损: true } : {}),
    槽位: slotOf(it), 标签: Array.isArray(it.tags) ? it.tags.map(show) : [], 条件加成: !!it.condBonus, _有图片: !!it.image, _已收纳: !!it.archived,
    _镶嵌孔: isEquippableCategory(it.category) ? socketsOf(it) : it.sockets ?? 0, _嵌入宝石: detail(it.gems ?? []),
    数值: numericView(it.numeric, 'item'), ...pins({ ...itemKeys, numeric: '数值' }, f => lkItemField(it.id, f)),
  };
}

const line = (max: number) => z.string().check(z.maxLength(max), z.refine(v =>
  v.trim() === v && !!v && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>{}\\="]|[A-Za-z_]\w*\s*\(/u.test(v)));
const optional = (n: number) => z.optional(line(n));
const durability = z.pipe(line(64).check(z.regex(/^[^/／]+[/／][^/／]+$/)), z.transform((value: string) => {
  const [current, upper] = value.split(/[/／]/);
  const max = boundedNumber(upper, '耐久上限', 1, 9999999);
  return boundedNumber(current, '耐久', 0, max) + '/' + max;
}));

const tags = z.array(line(64));
const numericInput = z.union([z.number(), z.string()]).check(z.refine(value => mvuNumericInput(value) !== undefined));
export function numericField(name: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = true) {
  return z.pipe(numericInput, z.transform((value: string | number) => boundedNumber(value, name, min, max, integer)));
}
const count = numericField('物品数量');
const storedCount = z.number().check(z.int(), z.minimum(0));

// 只投影原生面板可识别的数值词条。脚本、资源条绑定和其他扩展值只保留在 _数值，不能由模型改写。
const itemNumbers = {
  grade: z.optional(storedCount.check(z.minimum(1), z.maximum(ITEM_GRADES.length))),
  rarityTier: optional(64), statLines: z.optional(z.array(line(512))),
};
const skillNumbers = {
  grade: z.optional(storedCount.check(z.minimum(1), z.maximum(4))), rarityTier: optional(64), element: optional(64),
  activeProfile: optional(128), cooldownProfile: optional(128), targetMode: optional(128), targetScope: optional(128),
  maxTargets: z.optional(storedCount.check(z.minimum(1))), mpCostMultiplier: z.optional(z.number().check(z.minimum(0))),
  summonProfile: z.optional(z.strictObject({ count: storedCount.check(z.minimum(1)) })),
};
// 投影已有数据时不触发修正，只有模型写入的字段才按边界规范化。
export const itemNumeric = z.strictObject({
  ...itemNumbers, grade: z.optional(numericField('物品数值品级', 1, ITEM_GRADES.length)),
});
export const skillNumeric = z.strictObject({
  ...skillNumbers, grade: z.optional(numericField('技能数值品级', 1, 4)),
  maxTargets: z.optional(numericField('技能目标数', 1, 20)),
  mpCostMultiplier: z.optional(numericField('技能消耗倍率', 0, Number.MAX_SAFE_INTEGER, false)),
  summonProfile: z.optional(z.strictObject({ count: numericField('技能召唤数', 1, 12) })),
});

export function numericView(value: Data | undefined, kind: 'item' | 'skill'): Data {
  const view: Data = {};
  if (!value || typeof value !== 'object') return view;
  const fields = kind === 'item' ? itemNumbers : skillNumbers;
  for (const [name, schema] of Object.entries(fields)) {
    if (!Object.hasOwn(value, name)) continue;
    const raw = value[name];
    const result = schema.safeParse(name === 'summonProfile' && raw && typeof raw === 'object'
      ? { count: Reflect.get(raw, 'count') } : raw);
    if (result.success && result.data !== undefined) view[name] = result.data;
  }
  return view;
}
export function itemNumericPatch(value: unknown, previous?: Data) {
  if (value === undefined) return;
  const parsed = itemNumeric.safeParse(value);
  check(parsed.success, '物品数值只接受 grade、rarityTier 和 statLines');
  return { ...previous, ...parsed.data };
}

const itemFields = {
  效果: optional(4096), 主动效果: optional(4096), 持续时长: optional(128), 条件加成: z.optional(z.boolean()),
  耐久: z.optional(durability), 攻防: z.optional(line(256).check(z.regex(/\d/))), 词缀: optional(4096),
  需求: optional(512), 外观: optional(2048), 产地: optional(256), 细分类型: optional(128),
  简介: optional(2048), 评分: optional(128), 杀敌数: z.optional(z.pipe(numericField('杀敌数'), z.transform((value: number) => String(value)))),
  标签: z.optional(tags), 备注: optional(2048), 获得途径: optional(512), 品级: z.optional(z.enum(ITEM_GRADES)),
  数值: z.optional(itemNumeric),
};
const gemFields = {
  宝石部位: z.optional(z.enum(['武器', '防具', '饰品', '通用'])), 宝石属性: optional(128), 宝石套装: optional(128),
};
const ordinaryAdd = z.strictObject({
  ...itemFields, ...gemFields, 名称: line(64), 类型: z.enum([...ordinaryTypes, '特殊物品']), 属性加成: optional(512),
  数量: numericField('物品初始数量', 1).check(z.maximum(MAX_ITEM_GAIN)), 效果: z.union([z.literal(''), line(4096)]),
});

// 只在宽松模式处理本轮新增的主角物品。没有评分时，重要物品这个分类本身不能证明它是普通物品。
const plainFields = new Set(['名称', '类型', '细分类型', '效果', '数量', '标签', '备注', '外观', '简介', '产地', '获得途径', '条件加成', '数值']);
function plainItem(item: z.infer<typeof ordinaryAdd>) {
  const labels = [item.名称, item.细分类型 ?? '', ...(item.标签 ?? [])].join(' ');
  const permit = item.类型 === '重要物品' && /凭证|通行证|回执|工作证|出入证|登记证|(?:检疫|通行)[铜木铁]?牌/.test(labels) &&
    /通行|登记|核验|查验|验牌|证明|凭证|核发|领取|抵扣/.test(item.效果);
  const supply = item.类型 === '消耗品' && /^(?:普通|日常|常规|医用)?(?:纱布|绷带|药棉|止血棉|饮用水|干粮)$/.test(item.名称);
  if (!permit && !supply) return false;
  if (item.条件加成 || Object.keys(item.数值 ?? {}).length) return false;
  if (Object.keys(item).some(key => !plainFields.has(key))) return false;
  const details = [labels, item.效果, item.备注, item.简介].join(' ');
  return !/未知|不明|不详|未鉴定|未说明|神秘|稀有|特殊|传说|史诗|超凡|附魔|封印|强化|加成|激活|免疫|[+＋]\d/.test(details);
}

function completeGrade(item: z.infer<typeof ordinaryAdd>, repairs?: string[]) {
  if (item.品级 || !item.效果 || item.数值?.grade || item.数值?.rarityTier) return;
  const score = item.评分;
  if (score && !/^(?:评分[：: ]*)?\d+(?:\.\d+)?分?(?:[（(].*[）)])?$/.test(score)) return;
  const grade = ITEM_GRADES[scoreToGradeNum(score) - 1];
  if (!grade && !plainItem(item)) return;
  item.品级 = grade || '白色';
  repairs?.push('主角新增物品「' + castFieldLabel(item.名称) + '」未填品级，' +
    (grade ? '按评分补为' + grade : '按普通物品补为白色'));
}

const ordinaryEdit = z.strictObject({
  ...itemFields, ...gemFields, 名称: optional(64), 类型: z.optional(z.enum(ordinaryTypes)), 数量: z.optional(count),
});
type ItemFields = Omit<z.infer<typeof ordinaryEdit>, '类型'> & { 类型?: InventoryItem['category']; 属性加成?: string };

function itemPatch(p: ItemFields, source?: InventoryItem, removal?: Removal): Partial<InventoryItem> {
  if (source) {
    check(!source.locked, '已锁定物品只读');
    if (source.forgeName?.locked && p.名称 !== undefined) check(p.名称 === source.name, '真名已锁定，保留原装备名');
    if (source.seal || source.sealHold) check(!Object.keys(p).length,'封具及保管记录只允许封印工坊修改');
    if (source.mechanic || source.mechPart || source.mechMount)
      check(Object.keys(p).every(k => k === '备注' || (k === '耐久' && !!source.mechMount) ||
        (k === '数量' && removal === 'transferred' && p.数量 === 0 && !source.mechMount && !source.mechanic?.mount && !source.mechanic?.stationed)),
        '机械实物不可改写、消耗或复制，移交前请先卸挂、撤回驻站');
    if(source.jewel)check(Object.keys(p).every(k=>k==='数量'||k==='备注')&&(p.数量??0)<=source.quantity,
      '工艺实物只能按事实消耗或备注，改造请使用宝石工坊');
    if (p.耐久 && source.durability) {
      const original = /^\d{1,7}\s*[/／]\s*(\d{1,7})$/.exec(source.durability.trim());
      if (original && Number(original[1]) > 0) {
        const [current, upper] = p.耐久.split('/');
        const limit = Number(original[1]);
        const max = boundedNumber(upper, '既有物品耐久上限', limit, limit);
        p.耐久 = boundedNumber(current, '耐久', 0, max) + '/' + max;
      }
    }
    if (p.数量 != null) {
      // 同一行程的宝箱与单次实付的兑换物各有独立凭证，不能沿用普通材料的数量增量。
      if (source.settlementChestId || source.exchangeCost || !isStackableCat(source.category))
        p.数量 = boundedNumber(p.数量, '不可堆叠物品数量', 0, source.quantity);
      if (removal === 'transferred') check(Object.keys(p).length === 1, '成交不能同时改写物品详情');
      if (p.数量 === 0) check(Object.keys(p).every(k => k === '数量' ||
        (k === '耐久' && isBrokenDurability(p.耐久))), '用尽的物品不能同时改写详情');
    }
  }
  if (p.宝石属性 || p.宝石部位 || p.宝石套装) check((p.类型 ?? source?.category) === '宝石', '只有宝石能填写宝石信息');
  if (p.宝石套装) check(useGemSets.getState().sets.some(s => s.key === p.宝石套装), '宝石套装不存在');
  const effect = p.属性加成 ? itemEffectWithBonus(p.效果 ?? '', p.属性加成, p.词缀, p.攻防) : p.效果;
  return defined({
    name: p.名称, category: p.类型, gradeDesc: p.品级, quantity: p.数量, effect, tags: p.标签, appearance: p.外观,
    notes: p.备注, acquisition: p.获得途径, origin: p.产地, subType: p.细分类型, combatStat: p.攻防, durability: p.耐久,
    requirement: p.需求, affix: p.词缀, activeEffect: p.主动效果, activeDuration: p.持续时长, condBonus: p.条件加成,
    score: p.评分, intro: p.简介, killCount: p.杀敌数, gemSlot: p.宝石部位, gemAttr: p.宝石属性, gemSet: p.宝石套装,
    numeric: itemNumericPatch(p.数值, source?.numeric),
  });
}

function reserveName(name: string, names: Set<string>) {
  const key = itemKey(name);
  check(key && !names.has(key) && !isResourcePseudoItem({ name: key }) && key !== '当地货币' &&
    key !== itemKey(useMisc.getState().localCurrencyName), '物品同名或属于货币、点数');
  names.add(key);
}

// 整件移除也会移除所有已锁字段。规划时和提交前均核验，避免生成期间新增锁。
export function checkItemRemovalLock(source: InventoryItem, patch: Partial<InventoryItem>) {
  if (patch.quantity === 0) check(!useLocks.getState().locksWithPrefix(lkItemField(source.id, '')).length,
    '物品有锁定字段，不能整件移除');
}

// 交付走正式转出，不从回收站重复领回。消耗或报废归零时保留最近删除与原词条。
function writeItem(source: InventoryItem, patch: Partial<InventoryItem>, removal?: Removal) {
  const bag = useItems.getState();
  const qty = patch.quantity ?? source.quantity;
  if (qty === 0) {
    if (removal === 'transferred') {
      bag.removeItem(source.id); // removeItem 已同步影子账本
      return;
    }
    itemConsume(source.name, source.gradeDesc, source.quantity);
    bag.binItem(patch.durability ? { ...source, durability: patch.durability } : source, removal === 'broken'
      ? { kind: 'broken', reason: 'MVU 损毁或报废' } : { kind: 'used', reason: 'MVU 消耗用尽' });
    return;
  }
  if (patch.name || patch.gradeDesc) {
    itemConsume(source.name, source.gradeDesc, source.quantity);
    itemCreate(patch.name ?? source.name, patch.gradeDesc ?? source.gradeDesc, qty);
  } else if (qty > source.quantity) itemCreate(source.name, source.gradeDesc, qty - source.quantity);
  else if (qty < source.quantity) itemConsume(source.name, source.gradeDesc, source.quantity - qty);
  bag.updateItem(source.id, patch);
}

function ordinaryRows() {
  return uniqueRows(useItems.getState().items).filter(it => !isEquippableCategory(it.category) &&
    !isResourcePseudoItem(it) && Number.isSafeInteger(it.quantity) && it.quantity > 0);
}

const itemLabels = Object.keys(itemFields).join('、');
export function buildInventory(input = ''): { data: Data; rules: string } {
  const data = { 背包: select(ordinaryRows(), input, itemView), 新增物品: [] };
  const rules = [
    '  物品:',
    '    type: object',
    '    check:',
    '      - 按编号扣减实际服用的药剂、用掉的材料等。还有剩余对 /物品/编号/数量 用 delta（如 -1）。最后一件或整堆用尽只写 remove /物品/原编号，不带 value。数量是非负整数，不超库存。只有可堆叠物品能增量。',
    '      - 同名物品分组保留原编号。只扣实际使用的组，分组扣减的合计等于本轮实用量，不把总用量重复写给每组。药效不同须明确使用哪一组。出售、赠送或转移的数量单独走交易事件。',
    '      - 仅计划、报价、展示、试用未消耗时不扣。面板已结算只叙述后果，随后真实消耗另扣。定量回复药只报用量，程序按最终上限结算。成交按交易事件记一次，勿重复改余额和库存。整件移除不得改写详情或绕过锁定字段。',
    '      - 物品和装备共用详情字段 ' + itemLabels + '。按实际变化更新名称、品级、评分、分类和需求，分类变更不能跨背包与装备。',
    '      - 标签是字符串数组，条件加成是布尔值（true 表示发动才生效），其余详情用单行字符串。耐久写当前/上限，沿用原上限，当前值为 0 至上限的整数。攻防含数字，杀敌数写累计数字串。已锁定、已装备、锁定字段和所有下划线字段只读，锁定物品不可改。',
    '      - 数值为对象，可更新 grade（1 到 15 的整数）和 rarityTier（品阶字符串），可更新 statLines（属性词条字符串数组）。未出现的键用 insert，已有键用 replace，保留其他键。只改本轮发生变化的数值。',
    '      - 强化、觉醒、进阶、工艺、套装、镶嵌和底层配置由游戏系统维护。宝石可填宝石部位（武器、防具、饰品、通用）、宝石属性、宝石套装（已存在的套装键）。',
    '      - ' + loadoutDetailRules('item').replaceAll('\n', '\n      - '),
    '      - 实际收到时 insert /物品/-。必填名称、类型、数量（正整数）、效果。类型限' + ordinaryTypes.join('、') + '、特殊物品（仅宝箱）。药剂归消耗品、兽骨归材料、未分类奇物归凡物，原称写细分类型。按正文补全已知详情。已知品级写品级，获得途径写实际来源。明确普通的通行凭证和日用耗材可填白色，特殊品级不明时不要猜。新增物品不照抄旧物的编号、已装备、已锁定、下划线字段或空数值对象。借用品注明出借人和归还条件，交还时按原编号扣减。装备另走 /装备/-，这里不写货币、点数。',
    '      - 购买、拾取、开箱和任务奖励得到的同名物品，品级、类型或效果不同必须分别新增，不改旧组属性。普通堆叠物品填写实得总数，每组上限9999，程序补满兼容组后自动分组。同一份收入不要再写旧组增量。购买按原新增队列下标引用一次，不为拆组重复写交易。',
  ].join('\n');
  return { data, rules };
}

export function planInventory(before: Data, after: Data, narrative = '', soldIds: ReadonlySet<string> = new Set(),
  input = '', repairs?: string[], onDose?: (item: InventoryItem, qty: number) => void, purchases?: ReadonlySet<object>): () => void {
  record(before, roots);
  record(after, roots);
  additions(before.新增物品, 0);
  const relaxed = isRelaxedMvu();
  const items = useItems.getState().items;
  const names = new Set(items.map(it => itemKey(it.name)));
  const edits = changes(ordinaryRows(), itemView, before.背包, after.背包).map(({ source, patch }) => {
    check(!source.equipped, '已装备物品只读');
    if (onDose && patch.数量 != null) {
      const amount = mvuNumericInput(patch.数量);
      check(amount !== undefined && Number.isSafeInteger(amount) && amount >= 0, '扣除数量越界或超出库存');
    }
    const parsed = ordinaryEdit.safeParse(patch);
    if (!parsed.success) check(false, '背包「' + castFieldLabel(source.name) + '」' + fieldIssues(patch, parsed.error.issues, '物品'));
    if (parsed.data.名称) reserveName(parsed.data.名称, names);
    const quantity = parsed.data.数量;
    if (quantity != null && quantity > source.quantity && isStackableCat(source.category)) {
      check(!source.archived, '已收纳物品不能直接增加库存');
      check(quantity - source.quantity <= MAX_ITEM_GAIN, '物品入库数量超过单次分组上限');
      check(!['名称', '品级', '类型', '细分类型', '效果', '主动效果', '持续时长', '词缀', '数值', '条件加成'].some(k => k in patch),
        '增加数量不能改写原组品级或效果，请将新物品按实际属性另行入库');
    }
    const removal = quantity != null && quantity < source.quantity
      ? itemRemoval(source, items, quantity, narrative, soldIds.has(source.id), false, parsed.data.耐久)
      : undefined;
    if (removal) check(!source.archived, '已收纳物品不可直接消耗或交出');
    // 归零时回收站保留原条目。只允许忽略附带的说明，不能在移除时改写属性或绕过成交校验。
    if (quantity === 0 && removal === 'used' && parsed.data.备注 !== undefined &&
        Object.keys(parsed.data).length === 2 && (relaxed || repairs && narrative.includes(source.name))) {
      delete parsed.data.备注;
      repairs?.push('「' + castFieldLabel(source.name) + '」数量归零，附带备注仅保留在原始代码中');
    }
    return { source, patch: itemPatch(parsed.data, source, removal), removal };
  });
  // 同名分组的消耗共用一份正文证据。仅合计本轮自用，交付、未改动和新获的物品均不参与。
  if (onDose || !relaxed && narrative.trim()) {
    const used = edits.flatMap(({ source, patch, removal }) => removal === 'used' && patch.quantity != null
      ? [{ source, qty: source.quantity - patch.quantity }] : []);
    const playerName = usePlayer.getState().profile.name;
    const doses = used.filter(({ source, qty }) => {
      checkDose(source, items, narrative, input, soldIds);
      return confirmConsumption(source, items, narrative, input, qty, playerName, { used, soldIds });
    });
    for (const { source, qty } of doses) onDose?.(source, qty);
  }
  const distinctDrops = new Set<string>();
  const grants = new Map<string, boolean>();
  const added: NewItem[] = additions(after.新增物品).map((row, index) => {
    const purchased = purchases?.has(row) ?? false;
    if (relaxed && typeof row.来源 === 'string' && (!Object.hasOwn(row, '获得途径') || row.获得途径 === row.来源)) {
      const { 来源, ...fields } = row;
      row = { ...fields, 获得途径: 来源 };
      repairs?.push('新增物品的来源已按获得途径登记');
    }
    const result = ordinaryAdd.safeParse(row);
    if (!result.success) check(false, '物品第' + (index + 1) + '件，' + fieldIssues(row, result.error.issues, '物品'));
    const p = result.data;
    if (relaxed) completeGrade(p, repairs);
    const item: NewItem = { name: p.名称, category: p.类型, gradeDesc: p.品级 ?? '', effect: p.效果, quantity: p.数量,
      equipped: false, tags: [], ...itemPatch(p) };
    if (item.category === '特殊物品') {
      check(isChest(item), '物品第' + (index + 1) + '件，仅宝箱可按特殊物品入库，其他特殊物品请用 /装备/-');
      // 同品级宝箱常同名。只放行与旧箱来源明确不同的一次新掉落，按独立编号入库。
      const key = itemKey(item.name), source = itemKey(item.acquisition ?? '');
      const owned = items.filter(old => itemKey(old.name) === key);
      if (owned.length && source && owned.every(old => {
        const prior = itemKey(old.acquisition ?? '');
        return old.category === '特殊物品' && isChest(old) && prior && prior !== source;
      })) {
        reserveName(item.name, distinctDrops);
        return item;
      }
    }
    if (isStackableCat(item.category)) {
      const key = itemKey(item.name);
      check(!items.some(old => itemKey(old.name) === key && !isStackableCat(old.category)), '已有同名不可堆叠物品');
      // 相同物品的不同品级、效果、来源或数量可以同轮入库。完全相同的重复行须有各自的成交明细。
      const signature = JSON.stringify(item);
      check(!grants.has(signature) || (grants.get(signature) && purchased), '重复新增同一物品，请合计数量或分别引用成交明细');
      grants.set(signature, purchased);
      reserveName(item.name, new Set());
      names.add(key);
    } else {
      check(item.quantity <= ITEM_STACK_LIMIT, '非堆叠物品初始数量越界');
      reserveName(item.name, names);
    }
    return item;
  });
  // 队列下标是交易引用，拆组只在写入前规划，不改新增队列，也不挪动已指定的扣减组。
  const initial = useItems.getState();
  const nextId = (rows: InventoryItem[]) => freshId('I_B1_', [...rows, ...initial.recentlyDeleted, ...initial.personalVault]);
  const touched = new Set(edits.map(e => e.source.id));
  const gained = new Set(added.map(it => itemKey(it.name)));
  let projected = items;
  for (const { source, patch } of edits) {
    const qty = patch.quantity;
    if (qty == null || qty <= source.quantity || !isStackableCat(source.category)) continue;
    check(qty === ITEM_STACK_LIMIT || !added.some(it => canStackItems(source, it)),
      '同一组物品同时新增和直接增加数量，请核对是否重复入库');
    const limit = Math.max(ITEM_STACK_LIMIT, source.quantity);
    if (qty <= limit) continue;
    check(canStackItems(source, source), '该物品不能自动拆分，请核对原编号');
    gained.add(itemKey(source.name));
    patch.quantity = limit;
    projected = stackItemGain(projected, { ...source, quantity: qty - limit }, nextId, () => false);
    repairs?.push('「' + castFieldLabel(source.name) + '」超过单组上限，剩余 ' + (qty - limit) + ' 份另行分组');
  }
  for (const item of added) {
    projected = stackItemGain(projected, item, nextId, old => !touched.has(old.id));
  }
  const fills = projected.slice(0, items.length).flatMap((row, i) =>
    row === items[i] ? [] : [{ source: items[i], quantity: row.quantity }]);
  const created = projected.slice(items.length);
  const validate = () => {
    const current = useItems.getState();
    if (gained.size) {
      const before = items.filter(it => gained.has(itemKey(it.name)));
      const now = current.items.filter(it => gained.has(itemKey(it.name)));
      check(before.length === now.length && before.every((row, i) => row === now[i]), '同名库存已变化或已发放，请重新核对');
      const reserved = new Set([...current.items, ...current.recentlyDeleted, ...current.personalVault].map(it => it.id));
      for (const it of created) check(!reserved.has(it.id) && !panelItemReserved(it.id) &&
        !useLocks.getState().locksWithPrefix(lkItemField(it.id, '')).length, '新增物品编号已被占用或锁定');
      for (const { source } of fills) check(canStackItems(source, source), '合并目标已锁定或不可堆叠');
    }
    for (const { source, patch } of edits) {
      check(useItems.getState().items.includes(source), '背包物品在结算前已变化');
      checkItemRemovalLock(source, patch);
      check(Object.keys(patch).every(key => !isLockedKey(lkItemField(source.id, key))), '物品字段已锁定');
    }
  };
  validate();
  return () => {
    validate();
    const bag = useItems.getState();
    for (const { source, patch, removal } of edits) writeItem(source, patch, removal);
    for (const { source, quantity } of fills) writeItem(source, { quantity });
    for (const it of created) bag.addItem(it, 'mvu');
    if (gained.size) {
      const actual = new Map(useItems.getState().items.map(it => [it.id, it]));
      for (const row of [...created, ...fills.map(f => ({ ...f.source, quantity: f.quantity }))]) {
        const saved = actual.get(row.id);
        check(saved && saved.quantity === row.quantity && saved.name === row.name && saved.category === row.category &&
          saved.effect === row.effect, '物品分组入库结果与计划不符');
      }
    }
  };
}

export { additions, changes, count, defined, detail, freshId, itemFields, itemKey, itemLabels, itemPatch, itemView, ordinaryAdd,
  line, optional, pins, record, reserveName, select, show, slotOf, tags, uniqueRows, writeItem };
