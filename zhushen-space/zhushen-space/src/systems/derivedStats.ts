import type { PlayerAttrs } from '../store/playerStore';
import { bonusTexts, distinctTerms, stripConditionalAttrSegments, type BonusSource } from './statSources';
import { effectiveCombatStat } from './enhanceEngine';
import { gearStatFields, type GearStatField } from './gearStatFields';
import { effectiveAttrs, withAttrDelta, ATTR_KEYS } from './attrBonus';

/* 衍生属性（主角与 NPC 共用）：由六维 + 等级 + 已装备物品换算
   - 物理ATK：max(力,敏)主导 + 武器          - 物理DEF：体质 + 防具
   - 法术ATK：智力 + 装备                     - 法术DEF：智力(感知/精神) + 魅力 + 装备法抗
   公式系数可调；换装/升级/加点会让上层组件重新调用本函数 */
export interface EquipLite extends BonusSource { category: string; grade: number; enhanceLevel?: number }
export interface DerivedStats { patk: number; pdef: number; matk: number; mdef: number }
export type CombatStatDelta = DerivedStats;
type StatKey = keyof DerivedStats;
type StatModifier = { key: StatKey; value: number; percent?: boolean; name: string };
const statKeys: StatKey[] = ['patk', 'pdef', 'matk', 'mdef'];

export function parseCombatStat(text?: string): CombatStatDelta {
  const out: CombatStatDelta = { patk: 0, matk: 0, pdef: 0, mdef: 0 };
  for (const { key, lo, hi } of gearStatFields(String(text ?? ''))) out[key] += Math.round((lo + hi) / 2);
  return out;
}

function statModifiers(it: BonusSource, gear?: EquipLite): StatModifier[] {
  const { primary, fields, gems } = bonusTexts(gear ? { ...it, combatStat: undefined } : it, !!gear);
  const label = it.sourceLabel || (gear ? '装备' : '被动');
  const name = label + (it.name ? ' · ' + it.name : '');
  const parse = (s: string) => gearStatFields(s, 'bonus');
  const raw = stripConditionalAttrSegments(gear?.combatStat);
  const original = gearStatFields(raw, 'equipment');
  // 强化仅改本体的攻防平值。先用强化前的数值去重，避免词缀复述原值时又加一次。
  const enhanced = gear?.enhanceLevel ? gearStatFields(effectiveCombatStat({ ...gear, combatStat: raw }) ?? raw, 'equipment') : original;
  const all = distinctTerms([original, ...[primary, ...fields].filter(Boolean).map(parse)],
    t => [t.key, t.lo, t.hi, !!t.percent].join('/'));
  const out: StatModifier[] = [];
  function add(field: GearStatField, source: string) {
    const { key, lo, hi, percent } = field;
    out.push({ name: source, key, percent, value: percent ? lo : Math.round((lo + hi) / 2) });
  }
  all.forEach((term, i) => add(enhanced[i] ?? term, name));
  if (gear && !all.some(t => !t.percent) && !/无攻防|不提供攻防/.test([raw, ...fields].join(' '))) {
    const g = Number.isFinite(gear.grade) ? Math.max(1, gear.grade) : 1;
    const factors: Partial<DerivedStats> = gear.category === '武器' ? { patk: 8, matk: 4 }
      : gear.category === '防具' ? { pdef: 6, mdef: 4 } : { patk: 2, pdef: 2, matk: 2, mdef: 2 };
    for (const key of statKeys) if (factors[key]) out.push({ name: name + '（品级估算）', key, value: factors[key]! * g });
  }
  for (const gem of gems) for (const field of parse(gem)) add(field, '宝石 · ' + (it.name || '镶嵌'));
  return out;
}

export function derivedBase(attrs: PlayerAttrs | undefined, level: number): DerivedStats {
  const a = withAttrDelta(attrs);
  const lv = Math.max(1, level || 1);
  return {
    patk: Math.round(Math.max(a.str, a.agi) * 3 + a.str + lv * 2),
    pdef: Math.round(a.con * 3 + lv * 2),
    matk: Math.round(a.int * 3 + lv * 2),
    mdef: Math.round(a.int * 1.6 + a.cha * 1.4 + lv * 2),
  };
}

/** 输入已经换算过的有效六维。仅实体装备按品级兜底，套装、被动和状态只加明确的攻防。 */
export function resolveDerived(attrs: PlayerAttrs | undefined, level: number, equipped: EquipLite[], extras: BonusSource[] = [],
  permanent?: Pick<DerivedStats, 'patk' | 'pdef'>) {
  const base = derivedBase(attrs, level);
  const stats = { ...base };
  const changes: StatModifier[] = [];
  const mods: StatModifier[] = [...equipped.flatMap(it => statModifiers(it, it)), ...extras.flatMap(it => statModifiers(it))];
  if (permanent) for (const key of ['patk', 'pdef'] as const) {
    if (permanent[key]) mods.unshift({ key, name: '永久攻防变化', value: permanent[key] });
  }
  for (const m of mods) if (!m.percent && m.value) {
    stats[m.key] += m.value;
    changes.push(m);
  }
  const flat = { ...stats };
  const rates = { patk: 0, pdef: 0, matk: 0, mdef: 0 };
  for (const { key, name, value, percent } of mods) if (percent) {
    rates[key] += value;
    const next = Math.round(flat[key] * (100 + rates[key]) / 100);
    if (next !== stats[key]) changes.push({ key, name: name + '（' + value + '%）', value: next - stats[key] });
    stats[key] = next;
  }
  for (const key of statKeys) if (stats[key] < 0) {
    changes.push({ key, name: '最低值', value: -stats[key] });
    stats[key] = 0;
  }
  return { base, stats, changes };
}

export function computeDerived(attrs: PlayerAttrs | undefined, level: number, equipped: EquipLite[]): DerivedStats {
  return resolveDerived(attrs, level, equipped).stats;
}

/* ── 生命 HP / 蓝量 EP 上限换算（主角与 NPC 共用，纯前端计算，AI 不写）──
   **多属性混合换算**：HP / EP 各自 = 六维的一张「自定义系数表」加权和，任何属性都能按自定义系数同时供给 HP 与 EP：
   - 生命 HP 上限 = Σ 六维[k] × hpRatio[k]      （默认只有 体质×20，其余 0）
   - 蓝量 EP 上限 = Σ 六维[k] × epRatio[k]      （默认只有 智力×15，其余 0）
   例：hpRatio={con:10,int:5} → HP = 体×10 + 智×5；epRatio={con:8} → EP = 体×8（给了表就以表为准，不再叠默认）。
   六维按「本阶口径」存储（一~三阶=普通属性≤99；四阶起经觉醒=真实属性 150–8000，见 ATTR_CAP_BY_TIER），
   系数直接作用于六维，自动随阶位线性缩放。
   **系数表可自定义**：主角存 PlayerProfile、NPC 存 NpcRecord 的 hpRatio/epRatio（缺省/空表回退默认 体×20 / 智×15），
   各 computeMaxHp/EP·fullMaxHp/EP 调用方用 ratioOf(profile|npc) 传入；realMult(四阶起×5)仍在系数之上叠乘。 */
export const HP_PER_CON = 20;
export const EP_PER_INT = 15;
export type AttrCoef = Partial<Record<keyof PlayerAttrs, number>>;   // {属性键: 每点系数}
export const DEFAULT_HP_RATIO: AttrCoef = Object.freeze({ con: HP_PER_CON });   // 默认 HP = 体×20
export const DEFAULT_EP_RATIO: AttrCoef = Object.freeze({ int: EP_PER_INT });   // 默认 EP = 智×15
export const ATTR_SHORT: Record<keyof PlayerAttrs, string> = { str: '力', agi: '敏', con: '体', int: '智', cha: '魅', luck: '幸' };   // 单字短名（公式/紧凑UI）
/* 「六维→HP/EP」自定义系数表（多属性混合换皮）。hp/ep 各是 {属性键:每点系数}；缺省/空表→回退默认。 */
export interface VitalRatio { hp?: AttrCoef; ep?: AttrCoef }
/* 兼容入参形状：新 map 字段 + 旧扁平字段（本会话早期的 2×2 数据，自动并入 map）。 */
type RatioSource = {
  hpRatio?: AttrCoef; epRatio?: AttrCoef;
  hpPerCon?: number; epPerInt?: number; hpPerInt?: number; epPerCon?: number;   // 旧扁平字段（兼容回填）
};
/* 清洗一张系数表：只留有限且 >0 的项；全空→undefined。 */
function cleanCoef(m?: AttrCoef | null): AttrCoef | undefined {
  if (!m) return undefined;
  const out: AttrCoef = {};
  for (const k of ATTR_KEYS) { const v = m[k]; if (typeof v === 'number' && isFinite(v) && v > 0) out[k] = v; }
  return Object.keys(out).length ? out : undefined;
}
/* 从对象(主角 profile / NPC 记录)抽出系数表；兼容旧扁平字段(hpPerCon/epPerInt/hpPerInt/epPerCon→并入 map)。两表皆空→undefined(全默认)。 */
export function ratioOf(o?: RatioSource | null): VitalRatio | undefined {
  if (!o) return undefined;
  const hp: AttrCoef = { ...(o.hpRatio ?? {}) };
  const ep: AttrCoef = { ...(o.epRatio ?? {}) };
  if (o.hpPerCon != null && hp.con == null) hp.con = o.hpPerCon;   // 旧 2×2 扁平字段兜底回填（仅当 map 未显式给该键）
  if (o.hpPerInt != null && hp.int == null) hp.int = o.hpPerInt;
  if (o.epPerInt != null && ep.int == null) ep.int = o.epPerInt;
  if (o.epPerCon != null && ep.con == null) ep.con = o.epPerCon;
  const hpC = cleanCoef(hp), epC = cleanCoef(ep);
  if (!hpC && !epC) return undefined;
  return { hp: hpC, ep: epC };
}
/* 有效 HP 系数表：自定义非空→用之；否则默认 体×20。 */
export function hpCoefOf(ratio?: VitalRatio): AttrCoef {
  return cleanCoef(ratio?.hp) ?? DEFAULT_HP_RATIO;
}
/* 有效 EP 系数表：自定义非空→用之；否则默认 智×15。 */
export function epCoefOf(ratio?: VitalRatio): AttrCoef {
  return cleanCoef(ratio?.ep) ?? DEFAULT_EP_RATIO;
}
/* 把系数表渲染成中文公式串，如「体×10+智×5」；空→「—」。 */
export function vitalFormula(coef: AttrCoef): string {
  const parts: string[] = [];
  for (const k of ATTR_KEYS) { const v = coef[k]; if (typeof v === 'number' && v > 0) parts.push(`${ATTR_SHORT[k]}×${v}`); }
  return parts.length ? parts.join('+') : '—';
}
/* 六维按系数表加权求和（缺省六维补 5，与旧 computeMaxHp(undefined)=100 口径一致）。 */
function weightedAttrSum(attrs: PlayerAttrs | undefined, coef: AttrCoef): number {
  const a: any = attrs ?? { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };
  let sum = 0;
  for (const k of ATTR_KEYS) sum += Math.max(0, a[k] ?? 0) * (coef[k] ?? 0);
  return sum;
}
export function computeMaxHp(attrs?: PlayerAttrs, realMult = 1, ratio?: VitalRatio): number {
  return Math.round(weightedAttrSum(attrs, hpCoefOf(ratio)) * realMult);   // Σ 六维×HP系数；四阶 realMult=5
}
export function computeMaxEp(attrs?: PlayerAttrs, realMult = 1, ratio?: VitalRatio): number {
  return Math.round(weightedAttrSum(attrs, epCoefOf(ratio)) * realMult);   // Σ 六维×EP系数
}
/* 通用「六维×系数表」资源池上限（供自定义能量条复用 HP/EP 同一套加权和；coef 空→0）。
   如 灵力上限 = computeAttrPool(attrs, {int:30,con:5}, realMult) = (智×30 + 体×5)×倍率。 */
export function computeAttrPool(attrs: PlayerAttrs | undefined, coef: AttrCoef | undefined, realMult = 1): number {
  return Math.round(weightedAttrSum(attrs, cleanCoef(coef) ?? {}) * realMult);
}

type VitalKind = 'hp' | 'ep';
type VitalRates = { flat: number; pct: number; cross: number };
const emptyRates = (): VitalRates => ({ flat: 0, pct: 0, cross: 0 });

export interface VitalBreakItem { name: string; source: string; amount: number }
export interface VitalPctItem { name: string; source: string; pct: number }
export interface VitalBreakdown {
  enemyFinal?: boolean;
  kind: VitalKind;
  attrBase: number; realMult: number;
  flatItems: VitalBreakItem[]; flatTotal: number;
  pctItems: VitalPctItem[]; pctTotal: number; pctAdd: number;
  crossItems: VitalBreakItem[]; crossTotal: number;
  total: number;
}

// 同时识别「生命上限+100」「最大HP减少10%」「增加100点生命」「10%法力加成」。
// 数值前置、后置和跨资源分别匹配，先占用跨资源公式，避免把公式中的另一项再当成平值或百分比。
const hpNames = '生命|血量|气血|体力|HP';
const vitalNames = hpNames + '|蓝量|法力|魔力|能量|精力|内力|蓝|EP|MP';
const isHp = new RegExp('^(?:' + hpNames + ')$', 'i');
const hasVital = new RegExp(vitalNames, 'i');
const vitalLabel = '(?<max>最大|MAX)?(?<name>' + vitalNames + ')(?:值)?(?<limit>上限|最大值|加成|增益)?';
const valuePattern = '(?<verb>增加|提升|提高|增益|增幅|额外|附加|强化|赋予|获得|减少|降低|下降|削减|为)?' +
  '了?[:=]?(?<sign>[+-]?)(?<value>\\d+(?:\\.\\d+)?)(?<pct>%?)';
const valueAfter = new RegExp(vitalLabel + '(?:额外)?' + valuePattern, 'gi');
const valueBefore = new RegExp(valuePattern + '点?的?' + vitalLabel + '(?<gain>提升|增加|提高)?', 'gi');
const crossPattern = new RegExp(vitalLabel +
  '(?:额外)?(?:提升|提高|增加|增幅|加成|额外|提供|转化|=|为|等于|达到?|[+])(?:总?量)?[:=为]?' +
  '(?:自身|角色)?(?:最大|MAX)?(?<other>' + vitalNames + ')(?:值)?(?:上限|最大值)?' +
  '[^。;,、\\n\\d%]{0,16}?(?<value>\\d+(?:\\.\\d+)?)%', 'gi');

type VitalTerm = { kind: VitalKind; part: keyof VitalRates; value: number };
function parseVitalText(raw: string): VitalTerm[] {
  const terms: VitalTerm[] = [];
  if (!raw || !hasVital.test(raw)) return terms;
  const text = raw.normalize('NFKC').replace(/[−–]/g, '-').replace(/[ \t]/g, '');
  const occupied: [number, number][] = [];
  for (const pattern of [crossPattern, valueAfter, valueBefore]) {
    if (pattern === crossPattern && !text.includes('%')) continue;
    for (const match of text.matchAll(pattern)) {
      const g = match.groups!;
      const start = match.index!, end = start + match[0].length;
      if (occupied.some(([a, b]) => start < b && end > a)) continue;
      const before = text.slice(Math.max(0, start - 14), start);
      const after = text.slice(end);
      if (/^[a-z]/i.test(g.name) && (pattern === valueBefore ? /^[a-z]/i.test(after) : /[a-z]$/i.test(before))) continue;
      // 即时回血、消耗、伤害系数与上限变动分开，例如「恢复10%最大生命」「造成最大生命10%的伤害」。
      if (/(?:回复|恢复|治疗|消耗|耗费|损失|扣除|扣减|造成|吸取|支付|失去)(?:自身|目标|敌人|敌方|相当于|其|的)*$/.test(before) ||
          /^(?:点|的)?(?:伤害|损伤|减伤|穿透|恢复|回复|治疗|再生|消耗)/.test(after)) continue;
      const kind = isHp.test(g.name) ? 'hp' : 'ep';
      if (g.other) {
        if (isHp.test(g.other) !== isHp.test(g.name)) terms.push({ kind, part: 'cross', value: Number(g.value) });
        occupied.push([start, end]);
        continue;
      }
      if (!g.sign && !g.verb && !g.limit && !g.max && !g.gain) continue;
      // 排除「最大生命10%」「10%最大法力」一类无增减含义的比例引用。
      if (g.pct && !g.sign && !g.verb && !(pattern === valueBefore && (g.limit || g.gain))) continue;
      const negative = g.sign === '-' || /减少|降低|下降|削减/.test(g.verb);
      terms.push({ kind, part: g.pct ? 'pct' : 'flat', value: Number(g.value) * (negative ? -1 : 1) });
      occupied.push([start, end]);
    }
  }
  return terms.filter(t => t.value && Number.isFinite(t.value));
}

type VitalEntry = { name: string; source: string; rates: VitalRates };

// 一次读取每个来源，同时结算 HP 与 EP。属性加成按资源和类别优先，效果、词缀和数值行补缺。
// 同一件物品的重复描述只算一次，每件装备、每颗宝石均有独立的加成。
function collectVitals(equipped: BonusSource[], skills: BonusSource[], traits: BonusSource[], detail?: VitalKind) {
  const totals = { hp: emptyRates(), ep: emptyRates() };
  const entries: VitalEntry[] = [];
  for (const [items, label] of [[equipped, '装备'], [skills, '技能'], [traits, '天赋']] as const) {
    for (const item of items) {
      const { primary, fields, gems } = bonusTexts(item, label === '装备');
      if (!hasVital.test(primary) && !fields.some(t => hasVital.test(t)) && !gems.some(t => hasVital.test(t))) continue;
      const rates = { hp: emptyRates(), ep: emptyRates() };
      const explicit = parseVitalText(primary);
      const text = distinctTerms(fields.map(parseVitalText), t => t.kind + t.part + t.value);
      // MVU 装备的 numeric.attrBonus 可能仍是重洗前的缓存。
      const [terms, other] = label === '装备' && item.numeric?.mvu ? [text, explicit] : [explicit, text];
      const fallback = other.filter(t => !terms.some(p => p.kind === t.kind && p.part === t.part));
      for (const { kind, part, value } of [...terms, ...fallback, ...gems.flatMap(parseVitalText)]) {
        rates[kind][part] += value;
        totals[kind][part] += value;
      }
      if (detail) entries.push({ name: item.name || label, source: item.sourceLabel || label, rates: rates[detail] });
    }
  }
  return { ...totals, entries };
}

export function gearMaxHpBonus(equipped: BonusSource[] = []): number { return collectVitals(equipped, [], []).hp.flat; }
export function gearMaxEpBonus(equipped: BonusSource[] = []): number { return collectVitals(equipped, [], []).ep.flat; }
export function gearMaxHpPctBonus(equipped: BonusSource[] = []): number { return collectVitals(equipped, [], []).hp.pct; }
export function gearMaxEpPctBonus(equipped: BonusSource[] = []): number { return collectVitals(equipped, [], []).ep.pct; }
export function abilityMaxHpBonus(skills: BonusSource[] = [], traits: BonusSource[] = []): number {
  return collectVitals([], skills, traits).hp.flat;
}
export function abilityMaxEpBonus(skills: BonusSource[] = [], traits: BonusSource[] = []): number {
  return collectVitals([], skills, traits).ep.flat;
}
export function abilityMaxHpPctBonus(skills: BonusSource[] = [], traits: BonusSource[] = []): number {
  return collectVitals([], skills, traits).hp.pct;
}
export function abilityMaxEpPctBonus(skills: BonusSource[] = [], traits: BonusSource[] = []): number {
  return collectVitals([], skills, traits).ep.pct;
}

// 真实属性倍率只乘六维换算。跨资源公式取对方叠加平值和百分比后的结果，避免双向转换递归。
function resolveVitals(
  attrs: PlayerAttrs, equipped: BonusSource[], skills: BonusSource[], traits: BonusSource[],
  realMult: number, ratio?: VitalRatio, detail?: VitalKind,
) {
  const bonuses = collectVitals(equipped, skills, traits, detail);
  const base = (attrBase: number, { flat, pct }: VitalRates) =>
    Math.max(0, Math.round(Math.max(0, attrBase + flat) * (100 + pct) / 100));
  const hpAttr = computeMaxHp(attrs, realMult, ratio);
  const epAttr = computeMaxEp(attrs, realMult, ratio);
  const hp = base(hpAttr, bonuses.hp), ep = base(epAttr, bonuses.ep);
  return {
    bonuses, hpAttr, epAttr, hp, ep,
    maxHp: hp + Math.round(bonuses.hp.cross * ep / 100),
    maxEp: ep + Math.round(bonuses.ep.cross * hp / 100),
  };
}

/** attrs 已计入装备、套装、技能和阶位上限，只在此叠加上限词条。 */
export function resolvedVitalLimits(
  attrs: PlayerAttrs, equipped: BonusSource[], skills: BonusSource[], traits: BonusSource[],
  realMult: number, ratio?: VitalRatio,
) {
  const { maxHp, maxEp } = resolveVitals(attrs, equipped, skills, traits, realMult, ratio);
  return { maxHp, maxEp };
}
export function fullMaxHp(
  attrs?: PlayerAttrs, equipped: BonusSource[] = [], skills: BonusSource[] = [], traits: BonusSource[] = [],
  realMult = 1, ratio?: VitalRatio,
): number {
  return resolvedVitalLimits(effectiveAttrs(attrs, skills, traits, equipped), equipped, skills, traits, realMult, ratio).maxHp;
}
export function fullMaxEp(
  attrs?: PlayerAttrs, equipped: BonusSource[] = [], skills: BonusSource[] = [], traits: BonusSource[] = [],
  realMult = 1, ratio?: VitalRatio,
): number {
  return resolvedVitalLimits(effectiveAttrs(attrs, skills, traits, equipped), equipped, skills, traits, realMult, ratio).maxEp;
}

export function computeVitalBreakdown(
  kind: VitalKind, attrs?: PlayerAttrs, equipped: BonusSource[] = [], skills: BonusSource[] = [], traits: BonusSource[] = [],
  realMult = 1, ratio?: VitalRatio, resolvedAttrs?: PlayerAttrs,
): VitalBreakdown {
  const eff = resolvedAttrs ?? effectiveAttrs(attrs, skills, traits, equipped);
  const result = resolveVitals(eff, equipped, skills, traits, realMult, ratio, kind);
  const { flat, pct: pctTotal } = result.bonuses[kind];
  const attrBase = kind === 'hp' ? result.hpAttr : result.epAttr;
  const otherBase = kind === 'hp' ? result.ep : result.hp;
  const total = kind === 'hp' ? result.maxHp : result.maxEp;
  const flatItems: VitalBreakItem[] = [], pctItems: VitalPctItem[] = [], crossItems: VitalBreakItem[] = [];
  for (const { name, source, rates } of result.bonuses.entries) {
    if (rates.flat) flatItems.push({ name, source, amount: rates.flat });
    if (rates.pct) pctItems.push({ name, source, pct: rates.pct });
    if (rates.cross) crossItems.push({ name, source, amount: Math.round(rates.cross * otherBase / 100) });
  }
  const flatTotal = Math.max(-attrBase, flat);
  if (flatTotal > flat) flatItems.push({ name: '上限最低为零', source: '汇总', amount: flatTotal - flat });
  const pctAdd = result[kind] - (attrBase + flatTotal);
  const crossTotal = total - result[kind];
  const rounding = crossTotal - crossItems.reduce((s, x) => s + x.amount, 0);
  if (rounding) crossItems.push({ name: '合计取整差额', source: '汇总', amount: rounding });
  return { kind, attrBase, realMult, flatItems, flatTotal, pctItems, pctTotal, pctAdd, crossItems, crossTotal, total };
}

/* 「当前值」显示：
   - 从未设过(undefined) → 视为满（= 当前上限），仅用于角色刚建档、还没发生任何增减时
   - 已有具体当前值 → **原样保留**，只夹到 [0, 上限] 内
   注意：**上限变大时绝不自动把当前值顶上去**（否则体质/智力一变，HP/EP 会"自己回血"）——
   当前值只应由正文驱动的 hp.<id>/mp.<id> 增减来改变。storedMax 参数已不再参与判断，保留仅为兼容调用签名。 */
export function effectiveResource(cur: number | undefined, _storedMax: number | undefined, derivedMax: number): number {
  if (cur == null) return derivedMax;
  return Math.min(Math.max(0, cur), derivedMax);
}

/* 从 realm 字符串（如 "一阶·Lv.8|身份"）提取 Lv 数字；取不到默认 1。
   ⚠ 阶位·等级一致性守卫：同一串里阶位与等级矛盾时（AI 幻觉写出 "二阶·Lv.86"）以**阶位**为准，
   把等级夹进该阶合法区间（二阶 → Lv.20）。理由：NPC 的阶位与等级来自同一个字符串、同时写入，
   不存在 attrCapForTier/nominalTierNum 里 max(阶位串, 按等级推) 想防的「阶位字段滞后于等级」——
   矛盾只可能是 AI 写错。不夹的话 Lv.86 会经该 max() 把「二阶」顶成九阶，连锁三处爆炸：
   ① bioInnate 拿九阶区间[301,500]量她 ~65 的峰值 → 占用率负 → 掉到九阶窗口**地板 T8·真神**
   ② tierVitalMult(8) → NPC maxHp ×32  ③ 六维上限由 80 放开到 500，且 T8 还会注回提示词
   让 NPC 演化真按真神养她 → 每回合自我强化。（主角走 profile.tier/level 两个独立字段、确实可能滞后，
   不经本函数，max() 对主角仍然成立。）
   阶位段取 '|' 前的头部——身份后缀里的阶位词（如 "一阶·Lv.5|三阶佣兵团学徒"）不作数。
   认不出阶位（纯 "Lv.25" / "结丹中期·Lv.25" 等脏数据）→ 不夹，仍交给 realmFromLevel 推导。 */
export function lvFromRealm(realm?: string): number {
  const m = /Lv\.?\s*(\d+)/i.exec(realm ?? '');
  if (!m) return 1;
  return clampLevelToTier(Number(m[1]), (realm ?? '').split('|')[0]);
}

/* 等级 → 阶位名（轮回乐园阶位表，与角色阶位体系一致）
   一阶 Lv.1-10 … 九阶 Lv.81-90 / 绝强 91-100 / 巅峰绝强 101-110 / 至强 111-130 / 巅峰至强 131-150 / 无上之境 151+ */
export function realmFromLevel(level: number): string {
  const lv = Math.max(1, Math.round(level || 1));
  if (lv <= 10) return '一阶';
  if (lv <= 20) return '二阶';
  if (lv <= 30) return '三阶';
  if (lv <= 40) return '四阶';
  if (lv <= 50) return '五阶';
  if (lv <= 60) return '六阶';
  if (lv <= 70) return '七阶';
  if (lv <= 80) return '八阶';
  if (lv <= 90) return '九阶';
  if (lv <= 100) return '绝强';
  if (lv <= 110) return '巅峰绝强';
  if (lv <= 130) return '至强';
  if (lv <= 150) return '巅峰至强';
  return '无上之境';
}

/* 五阶前·「深渊」封印判定：主角有效阶位（阶位串优先，回退按等级推导）< 五阶（TIERS idx4）→ 封印生效。
   「深渊」系是五阶后才揭开的最高阶黑幕，五阶前禁止在正文出现该词（提示词 ABYSS_LOCK_RULE + scrubAbyss 兜底）。 */
export function isAbyssLocked(prof?: { tier?: string; level?: number } | null): boolean {
  const t = normalizeTier(prof?.tier || '') || realmFromLevel(prof?.level ?? 1);
  return TIERS.indexOf(t as typeof TIERS[number]) < 4;
}

/* 阶位 → 合法等级区间 [下限,上限]（无上之境 无上限）。realmFromLevel 的**反向表**——两张表必须一致，
   derivedStats.test.ts 有双向一致性测试兜底（改一处漏改另一处会直接测挂）。 */
export const TIER_LEVEL_RANGE: Record<string, [number, number]> = {
  一阶: [1, 10], 二阶: [11, 20], 三阶: [21, 30], 四阶: [31, 40], 五阶: [41, 50],
  六阶: [51, 60], 七阶: [61, 70], 八阶: [71, 80], 九阶: [81, 90],
  绝强: [91, 100], 巅峰绝强: [101, 110], 至强: [111, 130], 巅峰至强: [131, 150],
  无上之境: [151, Infinity],
};

/* 把等级夹进某阶位的合法等级区间；阶位认不出（''/脏数据）→ 原样返回、不夹。 */
export function clampLevelToTier(level: number, tier?: string): number {
  const lv = Math.max(1, Math.round(level || 1));
  const r = TIER_LEVEL_RANGE[normalizeTier(tier)];
  return r ? Math.max(r[0], Math.min(r[1], lv)) : lv;
}

/* 真实属性·÷80 折算（旧口径·保留为内部因子）：floor(值/80)。
   注：2026-06-24 重置后，四阶起「六维数值本身即真实属性」(见 ATTR_CAP_BY_TIER)，÷80 不再是主显示口径；
   本函数仅供 ① 战斗高阶碾压因子(combatEngine trueScore) ② 旧真实属性分配面板/觉醒里程碑 内部使用。 */
export function trueAttr(value: number): number {
  return Math.floor(Math.max(0, value || 0) / 80);
}

/* 合法阶位枚举（轮回乐园），由低到高。阶位字段只允许这些值。 */
export const TIERS = ['一阶', '二阶', '三阶', '四阶', '五阶', '六阶', '七阶', '八阶', '九阶', '绝强', '巅峰绝强', '至强', '巅峰至强', '无上之境'] as const;

/* 把 AI 写的任意阶位字符串规范化成合法阶位名（如 "三阶中期"→"三阶"、"结丹"→""）。
   取不到合法阶位时返回 ''（调用方可回退到按等级推导 realmFromLevel）。多字阶位优先匹配。 */
export function normalizeTier(raw?: string): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  for (const t of ['巅峰至强', '巅峰绝强', '无上之境', '至强', '绝强', '九阶', '八阶', '七阶', '六阶', '五阶', '四阶', '三阶', '二阶', '一阶']) {
    if (s.includes(t)) return t;
  }
  return '';
}

/* 阶位 → 特效 class v2「十四阶全谱」（一档一效·主角/NPC 通用；对应 index.css 的 .tier-fx-t1..t14）。
   色谱沿用 holoFoils.TIER_FOILS：象牙→月银→翠玉→碧翠→潮青→冰蓝→天青→苍蓝→渊蓝→金辉→玄金→紫电→烈焰→无上金芒。
   性能：t1~t5 静态（悬停才流光），t6 起常驻缓流，光环 t10 起——列表大量低阶 NPC 零常驻动画。 */
export function tierFxClass(tier?: string): string {
  const i = TIERS.indexOf(normalizeTier(tier) as typeof TIERS[number]);
  if (i < 0) return 'text-god';            // 认不出阶位 → 普通青光
  return `tier-fx tier-fx-t${i + 1}`;      // 一阶=t1 … 无上之境=t14
}

/* ── 各阶位「单个基础属性」单属性极值（有效属性同样封顶，幸运例外）──
   重置版·百级真实属性口径（2026-06-24）：一~三阶为「普通属性」(50/80/99，99=普通绝对极限)；
   四阶起经「属性觉醒」转「真实属性」，六维数值本身即真实属性，连续爬升不再 ÷80：
   四阶150 / 五阶175 / 六阶200 / 七阶250 / 八阶300 / 九阶500 / 绝强1000 / 巅峰绝强2500 / 至强4000 / 巅峰至强8000。
   无上之境=EX(无数值上限)，代码给巨大有限哨兵避免生成/钳制时产生 Infinity。
   HP=体质×20、EP=智力×15 直接作用于六维，故各阶 HP/EP 随单属性极值线性缩放（如巅峰至强 体8000→HP16万）。 */
export const ATTR_CAP_BY_TIER: Record<string, number> = {
  一阶: 50, 二阶: 80, 三阶: 99,
  四阶: 150, 五阶: 175, 六阶: 200, 七阶: 250, 八阶: 300,
  九阶: 500, 绝强: 1000, 巅峰绝强: 2500, 至强: 4000, 巅峰至强: 8000,
  无上之境: 999999999,  // 无上=EX：给巨大有限哨兵(≈10亿)，避免 Infinity 进生成/钳制逻辑
};
/* 取某阶位「单个基础属性」上限。阶位名与等级**取较高的一个上限**（避免阶位字段滞后于等级时把人误夹低）；
   两者都取不到返回 Infinity(不夹)。装备、技能等加成后的有效属性也遵守该上限。 */
export function attrCapForTier(tier?: string, level?: number): number {
  const tName = normalizeTier(tier);
  const tCap = tName ? (ATTR_CAP_BY_TIER[tName] ?? Infinity) : -Infinity;
  const lCap = level != null ? (ATTR_CAP_BY_TIER[realmFromLevel(level)] ?? Infinity) : -Infinity;
  const cap = Math.max(tCap, lCap);
  return cap === -Infinity ? Infinity : cap;
}

/* 真实属性·每项上限（新口径 2026-06-24）：四阶起「六维即真实属性」，故真实属性(基础六维 + 真实属性点直加 realAttrs)
   的合计上限 = 本阶「单属性极值」(attrCapForTier)。一~三阶为普通属性阶段、不发放真实属性点 → 返回 Infinity 不设限。 */
export function realAttrCapForTier(tier?: string, level?: number): number {
  const idx = Math.max(TIERS.indexOf(normalizeTier(tier) as typeof TIERS[number]),
    level == null ? -1 : TIERS.indexOf(realmFromLevel(level) as typeof TIERS[number]));
  if (idx >= 0 && idx < 3) return Infinity;   // 一~三阶（idx0-2）：普通属性阶段，真实属性不设限
  return attrCapForTier(tier, level);         // 四阶起：真实属性(基础+直加) ≤ 本阶单属性极值
}

/* 真实属性·战斗/HP 倍率（2026-06-24·5:1强制）：四阶起「六维即真实属性」、1真实=5普通之效，
   故 HP/EP 池(体×20/智×15)与战斗攻防/伤害(computeDerived/strengthBonus)按此倍率放大；一~三阶普通属性=1。
   传入 computeMaxHp/EP、fullMaxHp/EP 的 realMult 参数，或在战斗块里缩放参战六维。 */
/* 离线模拟所需的 NPC 基础值。实际面板与战斗上限统一由 npcCombatStats 结算。 */
export function npcBaseAttrs(npc?: { attrs?: PlayerAttrs; realAttrs?: Partial<PlayerAttrs> }): PlayerAttrs {
  return withAttrDelta(npc?.attrs, npc?.realAttrs);
}

export const REAL_ATTR_MULT = 5;
export function realAttrMult(tier?: string, level?: number): number {
  const idx = Math.max(TIERS.indexOf(normalizeTier(tier) as typeof TIERS[number]),
    level == null ? -1 : TIERS.indexOf(realmFromLevel(level) as typeof TIERS[number]));
  return idx >= 3 ? REAL_ATTR_MULT : 1;   // 四阶(idx3)起 ×5；认不出阶位/一~三阶 = 1
}

/* 把基础六维整体夹进本阶上限（六维封顶护栏）。六维=力/敏/体/智/魅/幸的【基础值】；
   写入基础值时不叠加装备、技能和天赋。取不到阶位上限(Infinity)时原样返回不夹。
   用于"照抄正文人物卡六维"等绕过短指令的入口，与短指令路径(statusCommands)同护栏。 */
export function clampBaseAttrs<T extends Record<string, number | undefined>>(attrs: T, tier?: string, level?: number): T {
  const cap = attrCapForTier(tier, level);
  if (!isFinite(cap)) return attrs;
  const out: Record<string, number | undefined> = { ...attrs };
  for (const k of ['str', 'agi', 'con', 'int', 'cha', 'luck'] as const) {
    if (typeof out[k] === 'number') out[k] = Math.min(cap, Math.max(0, out[k] as number));
  }
  return out as T;
}
