import { ITEM_GRADES, equipmentGradeNumber, normalizeGradeLabel } from '../store/itemStore';
import type { ItemCategory } from '../store/itemStore';
import { gradeMidPark } from './itemPricing';

/* ════════════════════════════════════════════
   合成工坊 · 确定性引擎（纯逻辑，无 React）
   —— 前端拍板"能不能合 / 成功档 / 产出品级上限 / 词缀预算"，AI 只在护栏内填风味。
   这是"AI 不许凭空乱加数值"铁律的代码护栏：产出品级 ≤ 投入最高品级 +（成功度至多一档），
   AI 拿到的是被锁死的 category + gradeDesc + 词缀条数，越级/注水会被前端夹回。
   设计见记忆 craft-station-feature（仿 enhanceEngine 的确定性范式）。
════════════════════════════════════════════ */

/** 玩家投入工坊的一份材料（背包物品 id + 本次投入数量的快照）*/
export interface CraftInput {
  itemId: string;
  name: string;
  qty: number;
  gradeDesc?: string;
  category?: string;
  subType?: string;
  effect?: string;
}

/** 一个合成门类的静态定义（10 个门类＝一张数据表，通用管线按此驱动）*/
export interface CraftMode {
  id: string;
  icon: string;
  name: string;
  blurb: string;            // UI 一句话说明
  inputHint: string;        // 建议投入什么（软提示，不硬性拦）
  prefCats: string[];       // 选料面板默认过滤到的分类（[] = 不过滤；可切"显示全部"）
  outCategory: ItemCategory | '';  // 产出主分类（'' = 由 AI 按结果判定，见 outHint）
  outHint: string;          // 产出说明（含 category='' 时可选的类别）
  minInputs: number;        // 至少几"种"材料
  multiOut?: boolean;       // 逆向：一件拆成多件（分解）
  cotFocus: string;         // 注入合理性 COT ② 的门类侧重
  wbSeed: string;           // 世界书 matchCtx 关键词种子
}

/* ── 10 门类数据表（全世界可用，全部含扩展）── */
export const CRAFT_MODES: CraftMode[] = [
  {
    id: 'forge', icon: '🔨', name: '锻造', blurb: '矿石金属 → 武器·防具·饰品',
    inputHint: '矿石 / 金属 / 魔材 / 兽骨 / 旧装备残件',
    prefCats: ['材料', '武器', '防具', '饰品'], outCategory: '', outHint: '武器 / 防具 / 饰品（按材料与倾向判定其一）',
    minInputs: 1,
    cotFocus: '这些金属/魔材的属性能否熔铸相容、料量够不够成型；淬火与配比是否合理。',
    wbSeed: '锻造 熔炉 矿石 金属 淬火 铭纹 兵器 铸造',
  },
  {
    id: 'cook', icon: '🍲', name: '烹饪', blurb: '食材 → 食物·药膳（限时增益）',
    inputHint: '肉 / 蔬果 / 香料 / 灵植 / 蛋奶',
    prefCats: ['材料', '消耗品'], outCategory: '消耗品', outHint: '食物 / 药膳（食用后获得限时增益 buff）',
    minInputs: 1,
    cotFocus: '食材搭配是否成菜、火候与调味逻辑是否通；同类增益叠加更强、一道菜一般只主打一种效果。',
    wbSeed: '烹饪 食材 火候 调味 药膳 饱腹 增益 料理',
  },
  {
    id: 'alchemy', icon: '⚗', name: '炼金', blurb: '草药·矿物·精华 → 药剂·丹药·转化物',
    inputHint: '草药 / 矿物 / 精华 / 兽血 / 灵液',
    prefCats: ['材料', '消耗品'], outCategory: '消耗品', outHint: '药剂 / 丹药 / 转化产物（恢复 / 增益 / 解毒等消耗品）',
    minInputs: 1,
    cotFocus: '药材与矿物的配比、相性能否嬗变成药，有无相冲相克；提纯火候过猛则出废渣/毒物。',
    wbSeed: '炼金 药剂 丹药 草药 矿物 精华 嬗变 提纯 相性 恢复',
  },
  {
    id: 'talisman', icon: '📜', name: '技能卷轴', blurb: '材料 → 消耗型技能卷轴',
    inputHint: '卷轴 / 符纸 / 灵墨 / 技能结晶 / 本源碎片',
    prefCats: ['材料', '消耗品'], outCategory: '消耗品', outHint: '消耗型技能卷轴（使用即施放一次卷内技能，用后消耗）',
    minInputs: 1,
    cotFocus: '要封入的技能与承载媒介能否契合、能量够不够撑起一次施放；卷成后是几次性、威力几何。',
    wbSeed: '卷轴 技能卷轴 符箓 施放 技能 一次性 消耗 本源',
  },
  {
    id: 'fuse', icon: '♾', name: '魂铸融合', blurb: '任意 2+ 物 → 质变新物',
    inputHint: '任意两件及以上物品（越契合越可能质变）',
    prefCats: [], outCategory: '', outHint: '武器 / 防具 / 饰品 / 特殊物品（按融合结果判定）',
    minInputs: 2,
    cotFocus: '两种本源能相互共鸣质变，还是相互排斥湮灭；融合是升华、嵌合还是产生全新概念。',
    wbSeed: '融合 魂铸 嵌合 质变 本源 共鸣 升华',
  },
  {
    id: 'inscribe', icon: '✦', name: '铭刻附魔', blurb: '装备 + 符文材料 → 附魔重铸',
    inputHint: '1 件装备 + 符文 / 精华 / 词条材料',
    prefCats: ['武器', '防具', '饰品', '材料'], outCategory: '', outHint: '与投入装备同类的附魔升级版（保留本体、注入新词缀/效果）',
    minInputs: 2,
    cotFocus: '符文属性与装备本体是否契合、附魔会强化还是排斥其原有词条；铭刻是否稳定。',
    wbSeed: '铭刻 附魔 符文 词缀 重铸 灌注 强化',
  },
  {
    id: 'artifice', icon: '⚙', name: '主神造物', blurb: '材料 → 乐园装置·傀儡·召唤道具',
    inputHint: '合金 / 能源核心 / 芯片 / 纳米材料 / 模块',
    prefCats: ['材料', '工具'], outCategory: '工具', outHint: '主神空间造物：装置 / 傀儡 / 无人机 / 义体组件 / 召唤道具',
    minInputs: 1,
    cotFocus: '结构与供能是否自洽、能源核心够不够驱动；造物功能由芯片/模块/零件合理推导——走主神空间科技风，别掺修仙炼器味。',
    wbSeed: '主神 乐园 造物 装置 傀儡 无人机 能源核心 芯片 纳米 模块 召唤 科技',
  },
  {
    id: 'tame', icon: '🐾', name: '宠物', blurb: '材料 + 精魂 → 宠物随从（直接收服）',
    inputHint: '精魂 / 兽核 / 血脉 / 契约媒介 / 灵材',
    prefCats: ['材料', '特殊物品'], outCategory: '特殊物品', outHint: '一只宠物生灵（收服后在场随行·入队·可成长，不是道具）',
    minInputs: 1,
    cotFocus: '精魂与媒介能否孕育出一只生灵、血脉与形态是否稳定；宠物的种族·性情·天赋由投入之物合理推导。',
    wbSeed: '御兽 契灵 精魂 随从 宠物 契约 血脉 兽',
  },
  {
    id: 'salvage', icon: '♻', name: '分解提炼', blurb: '装备/物品 → 拆回材料',
    inputHint: '1 件要拆解的装备 / 物品',
    prefCats: ['武器', '防具', '饰品', '特殊物品', '工具'], outCategory: '材料', outHint: '数份材料（品级不超过被拆物）', multiOut: true,
    minInputs: 1,
    cotFocus: '这件物品由什么构成、拆解能回收哪些材料；越精良拆出的材料越多越好，但有损耗。',
    wbSeed: '分解 提炼 拆解 回收 材料 熔毁 精炼',
  },
  {
    id: 'crystal', icon: '💎', name: '炼晶', blurb: '材料/宝石 → 凝炼宝石',
    inputHint: '晶石 / 宝石 / 精华 / 元素结晶',
    prefCats: ['材料', '宝石'], outCategory: '宝石', outHint: '一枚可镶嵌的宝石（属性由投入材料决定）',
    minInputs: 1,
    cotFocus: '元素/精华能否凝晶、纯度够不够；晶体属性由投入之物的性质推导。',
    wbSeed: '炼晶 宝石 结晶 镶嵌 纯度 元素',
  },
  {
    id: 'suit', icon: '🛡', name: '套装锻造', blurb: '材料 → 一整套主题装备（件数递进套装效果）',
    inputHint: '金属 / 魔材 / 主题材料（决定套装主题与品级）',
    prefCats: ['材料', '武器', '防具', '饰品'], outCategory: '', outHint: '2~6 件套主题装备（武器/防具/饰品搭配，集齐越多套装效果越强）', multiOut: true,
    minInputs: 1,
    cotFocus: '这批材料能否支撑一个统一主题的整套装备；件数越多单件应越克制（整套预算摊薄）。',
    wbSeed: '套装 成套 锻造 主题 共鸣 整套',
  },
];

export function craftMode(id: string): CraftMode {
  return CRAFT_MODES.find((m) => m.id === id) ?? CRAFT_MODES[0];
}

/* 只按物品当前品级估值，不能把可成长上限或介绍中的高级材料算成当前档。 */
export function gradeToNum(gradeDesc?: string): number {
  return equipmentGradeNumber({ gradeDesc: normalizeGradeLabel(gradeDesc).grade });
}
export function gradeName(num: number): string {
  const i = Math.min(ITEM_GRADES.length, Math.max(1, Math.round(num))) - 1;
  return ITEM_GRADES[i];
}

export type CraftTier = 'perfect' | 'success' | 'flawed' | 'fail';

export interface CraftQuality {
  tier: CraftTier;
  roll: number;
  baseGrade: number;     // 以投入价值和件数结算的单件基础档
  outputCount?: number;  // 锁定本炉的件数，分解完美时已含额外材料
  ceilingGrade: number;  // 产出品级上限序号
  ceilingName: string;   // 产出品级上限名
  affixBudget: number;   // 词缀预算条数
  label: string;         // 中文档位标签
  note: string;          // 一句话说明
}

export function inputMaxGrade(inputs: CraftInput[]): number {
  return inputs.reduce((m, x) => Math.max(m, Number.isSafeInteger(x.qty) && x.qty > 0 ? gradeToNum(x.gradeDesc) : 0), 0);
}
export function inputTotalQty(inputs: CraftInput[]): number {
  return inputs.reduce((a, x) => a + (Number.isSafeInteger(x.qty) && x.qty > 0 ? x.qty : 0), 0);
}

// 同一堆拆成多行仍只算一种，门槛与契合度使用同一口径。
function inputVariety(inputs: CraftInput[]): number {
  return new Set(inputs.filter(x => Math.floor(x.qty) > 0).map(x => x.itemId)).size;
}

export const isCraftEquipment = (x: CraftInput) => ['武器', '防具', '饰品'].includes(x.category ?? '');
const unitValue = (x: CraftInput) => gradeMidPark(gradeToNum(x.gradeDesc) || 1, x.category);
const suitSize = (pieces = 3) => Math.max(2, Math.min(6, Math.round(pieces) || 3));

/** 价表按每件计算。套装共享总材料，分解预留完美时的额外一份，不得复制原物价值。 */
function craftPlan(inputs: CraftInput[], mode: CraftMode, pieces?: number) {
  const peak = inputMaxGrade(inputs) || 1;
  const value = inputs.reduce((sum, x) => sum + unitValue(x) * x.qty, 0);
  const salvage = mode.id === 'salvage';
  const suit = mode.id === 'suit';
  const maxParts = Math.floor(value / gradeMidPark(1, '材料'));
  const count = suit ? suitSize(pieces) : salvage ? Math.max(1, Math.min(maxParts, peak >= 8 ? 4 : peak >= 4 ? 3 : 2)) : 1;
  const extra = salvage && maxParts > count && peak < 9;
  const baseItem = mode.id === 'inscribe' ? inputs.find(isCraftEquipment) : undefined;
  let baseGrade = baseItem ? gradeToNum(baseItem.gradeDesc) || 1 : peak;
  const category = baseItem?.category ?? mode.outCategory;
  const share = value / (count + Number(extra));
  // 主料决定上限，低档辅料可以补足每件预算，不能靠堆量突破最高档。
  while (baseGrade > 1 && gradeMidPark(baseGrade, category) > share) baseGrade--;
  return { peak, baseGrade, count, extra, value };
}

export function validateInputs(mode: CraftMode, inputs: CraftInput[], pieces = 3): { ok: boolean; why?: string } {
  if (inputs.some(x => !x.itemId || !Number.isSafeInteger(x.qty) || x.qty < 1) || !Number.isSafeInteger(inputTotalQty(inputs))) {
    return { ok: false, why: '材料数量须为有效正整数' };
  }
  if (inputVariety(inputs) < mode.minInputs) return { ok: false, why: `至少放入 ${mode.minInputs} 种材料` };
  if (mode.id === 'salvage' && inputTotalQty(inputs) !== 1) return { ok: false, why: '每次只分解 1 件物品' };
  if (mode.id === 'inscribe' && inputTotalQty(inputs.filter(isCraftEquipment)) !== 1) {
    return { ok: false, why: '请选择 1 件装备作为本体，再放入附魔材料' };
  }
  const { value, count } = craftPlan(inputs, mode, pieces);
  if (!Number.isSafeInteger(value)) return { ok: false, why: '本炉材料总值过高，请分批投入' };
  if (mode.id === 'suit') {
    if (count !== pieces) return { ok: false, why: '套装件数须为 2 至 6 的整数' };
    if (value < count * gradeMidPark(1)) return { ok: false, why: `材料不足以铸成 ${count} 件白色装备，请补料或减少件数` };
  }
  return { ok: true };
}

const TIER_LABEL: Record<CraftTier, string> = {
  perfect: '✦ 完美（品级 +1）',
  success: '✓ 成功',
  flawed: '△ 瑕疵（降一档）',
  fail: '✗ 失败 · 黑暗产物',
};
const TIER_NOTE: Record<CraftTier, string> = {
  perfect: '手法与材料完美契合，产物升华了一档。',
  success: '合成顺利，产物如预期。',
  flawed: '火候/配比稍有偏差，产物带了点瑕疵、降了一档。',
  fail: '这组材料八字不合——炸了炉，成了一件古怪的黑暗产物。',
};

/* ── 完美(+1档)概率：按投入最高档递减 ──
   平衡阀（治"叠叠乐"：产物回炉再合、逐档白嫖爬到传说级——群里实测新人几十次点击即出传说）：
   低档（白/绿/蓝）随便玩；紫起收紧；暗金→传说级是稀罕事；**传说级及以上封死（+1 档概率=0）**——
   合成工坊不产神，传说级+ 的升档只能走强化所「品级进阶」（按公允价表付真金白银）或正文里挣。
   配套：手工费开炉即收、撤销不退（CraftPanel），重骰一次 = 再付一次开炉费，白嫖重骰不再成立。 */
const PERFECT_BY_BASE = [0.10, 0.10, 0.10, 0.08, 0.08, 0.05, 0.05, 0.02] as const;   // 下标 = base-1；base≥9 → 0
/** 材料契合加成对完美档的效力：低档全额、中档打折、暗金起无效（防「垃圾堆数量」把上档概率堆到三成）。 */
function perfectBonusScale(base: number): number {
  return base <= 3 ? 1 : base <= 5 ? 0.5 : base <= 7 ? 0.25 : 0;
}
/** 本次合成出「完美(+1档)」的概率（供掷骰与测试共用）。 */
export function perfectChance(base: number, bonus: number): number {
  if (base >= 9) return 0;   // 传说级+ 封墙：合成绝不把传说级以上的东西再抬档
  return (PERFECT_BY_BASE[base - 1] ?? 0.02) + bonus * perfectBonusScale(base);
}

// 预览和掷骰共用原始分界，避免由四档概率反算分界时产生浮点偏差。
function craftThresholds(inputs: CraftInput[], mode: CraftMode, pieces?: number) {
  const plan = craftPlan(inputs, mode, pieces);
  const weights = new Map<string, number>();
  let quantityBonus = 0;
  for (const x of inputs) {
    const weight = Math.min(1, unitValue(x) / gradeMidPark(plan.peak, x.category));
    const first = !weights.has(x.itemId);
    if (first) weights.set(x.itemId, weight);
    quantityBonus += Math.max(0, x.qty - Number(first)) * weight * 0.015;
  }
  // 最重要的主料先满足门槛。白料占暗金价值的千分之一不到，不能按同档数量加成。
  const varietyBonus = [...weights.values()].sort((a, b) => b - a).slice(mode.minInputs)
    .reduce((sum, weight) => sum + weight * 0.05, 0);
  const bonus = Math.min(0.22, varietyBonus + quantityBonus);
  const successEnd = 0.72 + bonus;
  const perfect = mode.id === 'salvage' && !plan.extra ? 0 : perfectChance(plan.peak, bonus);
  return { ...plan, perfect, successEnd, flawedEnd: Math.max(0.92, successEnd) };
}

/** 开炉前各档独立占比（0～1），不消耗随机数。 */
export function craftOdds(inputs: CraftInput[], mode: CraftMode, pieces?: number) {
  const { baseGrade, count, value, perfect, successEnd, flawedEnd } = craftThresholds(inputs, mode, pieces);
  return { baseGrade, count, value, perfect, success: successEnd - perfect, flawed: flawedEnd - successEnd, fail: 1 - flawedEnd };
}

/**
 * 掷合成品质（开合时掷一次、锁进 session）。
 * 产出品级上限 = 单件预算档 ±（成功度带来的至多一档），失败降为白色。
 * 完美(+1档)概率随投入档递减、传说级+ 为 0（见 perfectChance）；
 * 材料越多、种类越丰富 → 仍降低瑕疵/失败概率，但高档不再助长上档。
 * 重新生成沿用此结果、只重掷 AI 风味。rng 可注入（测试用），默认 Math.random。
 */
export function rollCraftQuality(inputs: CraftInput[], mode: CraftMode, rng: () => number = Math.random, pieces?: number): CraftQuality {
  const { baseGrade: base, count, perfect, successEnd, flawedEnd } = craftThresholds(inputs, mode, pieces);
  const roll = rng();
  let tier: CraftTier;
  if (roll < perfect) tier = 'perfect';
  else if (roll < successEnd) tier = 'success';
  else if (roll < flawedEnd) tier = 'flawed';
  else tier = 'fail';

  const extraRecovery = mode.id === 'salvage' && tier === 'perfect';
  let ceil: number;
  if (tier === 'success' || extraRecovery) ceil = base;
  else if (tier === 'perfect') ceil = Math.min(ITEM_GRADES.length, base + 1);
  else if (tier === 'flawed') ceil = Math.max(1, base - 1);
  else ceil = 1;   // 失败 → 白色废料 / 黑暗产物

  const affixBudget = tier === 'fail' ? 0 : Math.max(0, Math.min(4, Math.floor(ceil / 3) + (tier === 'perfect' ? 1 : 0)));

  return {
    tier, roll, baseGrade: base, ceilingGrade: ceil, ceilingName: gradeName(ceil),
    outputCount: mode.id === 'salvage' && tier === 'fail' ? 1 : count + Number(extraRecovery),
    affixBudget,
    label: extraRecovery ? '✦ 完美（多回收一份）' : tier === 'flawed' && base === 1 ? '△ 瑕疵（白色保底）' : TIER_LABEL[tier],
    note: extraRecovery ? '回收材料的品级保持不变，额外获得一份材料。'
      : tier === 'flawed' && base === 1 ? '工艺有瑕疵，已是最低品级。' : TIER_NOTE[tier],
  };
}

/** 手工费占「投入最高档公允价中位」的比例（高档档位生效）。
 *  取 1.5% 的依据：暗金投料完美率 2%，期望重骰到完美的总开销 ≈ 中位价×1.5%÷2% ≈ 150 万乐园币，
 *  与强化所「品级进阶」同一步（暗金→传说 ≈ 360 万）落在同一量级——两条升档路不再有量级套利。 */
const CRAFT_FEE_RATIO = 0.015;

/** 手工费（乐园币）：低档走轻曲线（200×1.7^档），淡金起锚定公允价表 gradeMidPark 的 1.5%。
 *  与 equipAscend.ascendCost 共用同一张价表（itemPricing 是全局唯一权威价表）——
 *  堵「合成把暗金抬进传说只要 8 千、强化所进阶同一步要 360 万」的套利黑洞。
 *  手工费**开炉即收、撤销不退**（CraftPanel 扣款）；config.costMul 可调，设 0 则免费。 */
export function craftCost(inputs: CraftInput[], mul = 1, quick = false): number {
  if (!Number.isFinite(mul) || mul < 0) mul = 1;
  if (mul === 0) return 0;
  const base = inputMaxGrade(inputs) || 1;
  const curve = 200 * Math.pow(1.7, base - 1);
  const anchored = gradeMidPark(base) * CRAFT_FEE_RATIO;
  return Math.round(Math.max(curve, anchored) * mul * (quick ? 0.8 : 1));
}

/** 产出槽（喂给 AI 的"你要生成几件、各是什么类别、品级上限多少"）。分解＝多件材料，套装＝玩家自选件数，其余＝一件。*/
export interface CraftSlot { category: string; gradeDesc: string; note: string }
export function craftOutputSlots(mode: CraftMode, q: CraftQuality, pieces?: number): CraftSlot[] {
  if (mode.id === 'suit') {
    // 套装锻造：件数由玩家自选（2~6），全套锁同一品级档（ceilingName）；category 留空由 AI 在武器/防具/饰品里搭配
    const n = q.outputCount ?? suitSize(pieces);
    return Array.from({ length: n }, (_, i) => ({ category: '', gradeDesc: q.ceilingName, note: `套装部件 ${i + 1}/${n}` }));
  }
  if (mode.multiOut) {
    // 分解绝不越级（守 outHint「品级不超过被拆物」）：完美档不再拆出更高档材料，改为多回收一份
    const n = q.outputCount ?? 1;
    const g = gradeName(Math.max(1, Math.min(q.ceilingGrade, q.baseGrade)));
    return Array.from({ length: n }, () => ({ category: mode.outCategory || '材料', gradeDesc: g, note: '分解回收的材料' }));
  }
  return [{ category: mode.outCategory, gradeDesc: q.ceilingName, note: mode.outHint }];
}
