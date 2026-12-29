import { getMvuNumbers } from './mvu/abilityNumbers';
import { bonusTexts, distinctTerms, isActiveAbility, type BonusSource } from './statSources';
export { stripConditionalAttrSegments } from './statSources';
import type { PlayerAttrs } from '../store/playerStore';

/* 把技能/天赋/装备文本里的「属性加成」解析成对六维的实际数值增减，
   汇总成 有效属性(effective) + 来源拆解(breakdown)，供属性面板真实加载 + 点击查看构成。 */

export const ATTR_KEYS: (keyof PlayerAttrs)[] = ['str', 'agi', 'con', 'int', 'cha', 'luck'];
export const ATTR_LABEL: Record<keyof PlayerAttrs, string> = {
  str: '力量', agi: '敏捷', con: '体质', int: '智力', cha: '魅力', luck: '幸运',
};
/* 各属性的识别别名（用整词，避免「力」匹配进「力量」造成重复计数）*/
const ATTR_ALIASES: Record<keyof PlayerAttrs, string[]> = {
  str: ['力量', '膂力', 'strength', 'str'],
  agi: ['敏捷', '身法', 'agility', 'agi'],
  con: ['体质', '体魄', '耐力', 'constitution', 'con'],
  int: ['智力', '智慧', '感知', '精神', '灵力', 'intelligence', 'int'],
  cha: ['魅力', 'charisma', 'cha'],
  luck: ['幸运', '气运', 'luck'],
};

export type AttrDelta = Partial<Record<keyof PlayerAttrs, number>>;

/* 把一组增减叠加到六维（用于把技能树等加成折进有效属性 base，供所有判定生效）*/
export function withAttrDelta(base: PlayerAttrs | undefined, delta?: AttrDelta): PlayerAttrs {
  const b = base ?? { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };
  if (!delta) return b;
  const out = { ...b } as PlayerAttrs;
  for (const k of ATTR_KEYS) if (delta[k]) out[k] = (out[k] ?? 0) + delta[k]!;
  return out;
}

type AttrKey = keyof PlayerAttrs;
type AttrTerm = { key: AttrKey; value: number; percent: boolean };
export type AttrBonus = { flat: AttrDelta; pct: AttrDelta };
const aliases = new Map(ATTR_KEYS.flatMap(key => ATTR_ALIASES[key].map(alias => [alias, key] as const)));
const short = new Map(ATTR_KEYS.map(k => [ATTR_LABEL[k][0], k]));
const labels = [...aliases.keys(), '全属性', '全部属性', '所有属性', '所有基础属性', '六维', '五维', '四维'].join('|');
const change = '(增加|提升|提高|增强|额外|加成|降低|减少|下降|削减)?';
const amount = '([+-]?)\\s*(\\d+(?:\\.\\d+)?)(?![\\d.])\\s*(%)?';
// 两个方向在同一个扫描中匹配，避免「力量+3 敏捷+2」把 3 再给敏捷加一次。
// 单字缩写仅接受独立、带符号的数值，避免把「攻击力+10」当成「力+10」。
const attrPattern = new RegExp(
  '(?:真实[·・]?)?(' + labels + '|(?<![\\p{L}])(?:力|敏|体|智|魅|幸)(?=\\s*[:：]?\\s*[+-]))\\s*(?:各|永久)?\\s*' +
  change + '\\s*[:：]?\\s*' + amount +
  '|(?<![\\d.])' + change + '\\s*' + amount + '\\s*点?\\s*(?:真实[·・]?)?(' + labels + ')(?!\\s*[:：]?\\s*[+-]\\s*\\d)', 'giu');

function attrTerms(text?: string): AttrTerm[] {
  if (!text) return [];
  const t = String(text).normalize('NFKC').replace(/−/g, '-');
  const terms: AttrTerm[] = [];
  for (const m of t.matchAll(attrPattern)) {
    const label = (m[1] ?? m[10]).toLowerCase();
    const verb = m[2] ?? m[6];
    const sign = m[3] ?? m[7];
    const percent = !!(m[5] || m[9]);
    const before = t.slice(Math.max(0, m.index! - 14), m.index!).trimEnd();
    const after = t.slice(m.index! + m[0].length);
    if (/(?:要求|需求|需要|至少|每|消耗|耗费|达到|不增加|敌方|目标|敌人|对方)[:\s]*$/.test(before) ||
        /^\s*点?(?:伤害|检定|判定|要求|需求|以上|以下|才能|可装备|层|倍|秒|回合|上限|恢复|回复)/.test(after)) continue;
    // 无符号的百分数通常是伤害或治疗的换算系数。
    if (percent && !sign && !verb) continue;
    if (!sign && !verb && /[a-z]$/i.test(before) && /^[a-z]/i.test(label)) continue;
    const value = Number(m[4] ?? m[8]) * (sign === '-' || /降低|减少|下降|削减/.test(verb ?? '') ? -1 : 1);
    if (!Number.isFinite(value) || !value) continue;
    const key = aliases.get(label) ?? short.get(label);
    const keys = key ? [key] : label === '五维' ? ATTR_KEYS.slice(0, 5) : label === '四维' ? ATTR_KEYS.slice(0, 4) : ATTR_KEYS;
    for (const k of keys) terms.push({ key: k, value, percent });
  }
  return terms;
}

function collectAttrs(terms: AttrTerm[]): AttrBonus {
  const out: AttrBonus = { flat: {}, pct: {} };
  for (const { key, value, percent } of terms) {
    const d = percent ? out.pct : out.flat;
    d[key] = (d[key] ?? 0) + value;
  }
  return out;
}

/** 旧接口仅返回平值，百分比在所有来源的平值合计后再结算。 */
export function parseAttrBonus(text?: string): AttrDelta {
  return collectAttrs(attrTerms(text)).flat;
}

export function attributeBonus(it: BonusSource, gear = false): AttrBonus {
  if (gear && it.condBonus) return { flat: {}, pct: {} };
  // 旧档普通技能可能在主动技能的 effect 内同时记录常驻六维。保留该兼容入口。
  const source = !gear && !it.numeric && it.skillType ? { ...it, skillType: undefined } : it;
  const { primary, fields, gems } = bonusTexts(source, gear);
  const explicit = attrTerms(primary);
  const mirror = distinctTerms(fields.map(attrTerms), t => t.key + ':' + t.value + ':' + t.percent);
  const has = (list: AttrTerm[], term: AttrTerm) => list.some(t => t.key === term.key && t.percent === term.percent);
  const mvu = it.numeric?.mvu as { scope?: string } | undefined;
  // MVU 装备的 numeric.attrBonus 是本体的派生缓存。重洗与改词缀后优先取当前值。
  // 技能/天赋则优先采用结构化属性，不能从判定、伤害等描述再推另一份六维。
  let terms: AttrTerm[];
  if (gear && !it.attrBonus && getMvuNumbers(it.numeric)) terms = mirror;
  else if (gear && mvu) terms = [...mirror, ...explicit.filter(t => !has(mirror, t))];
  else if (!gear && mvu && (isActiveAbility(it) || (mvu.scope === 'field' && !explicit.length && !mirror.some(t => t.percent)))) terms = [];
  else if (!gear && primary === '无') terms = [];
  else terms = [...explicit, ...mirror.filter(t => !has(explicit, t))];
  return collectAttrs([...terms, ...gems.flatMap(attrTerms)]);
}

export interface AttrBreak { base: number; equip: number; skill: number; talent: number; total: number; }
export interface AttributePart extends AttrBonus {
  name: string;
  kind: 'base' | 'equip' | 'skill' | 'talent';
}
export type StatDetail = { enemyFinal?: boolean; base: number; items: { name: string; amount: number }[]; total: number };

/** 六维先加平值，再按合计百分比取整，最后应用阶位限制。来源明细和实际值共用这一次结算。 */
export function resolveAttributes(raw: PlayerAttrs | undefined, parts: AttributePart[], cap = Infinity) {
  const base = withAttrDelta(raw);
  const breakdown = {} as Record<AttrKey, AttrBreak>;
  const attrs = {} as PlayerAttrs;
  const details = {} as Record<AttrKey, StatDetail>;
  for (const key of ATTR_KEYS) {
    const start = base[key] ?? 0;
    const items: StatDetail['items'] = [];
    const row: AttrBreak = { base: start, equip: 0, skill: 0, talent: 0, total: start };
    let flat = start;
    for (const p of parts) {
      const delta = p.flat[key];
      if (!delta) continue;
      row[p.kind] += delta;
      flat += delta;
      items.push({ name: p.name, amount: delta });
    }
    let rate = 0, value = flat;
    for (const p of parts) {
      const pct = p.pct[key];
      if (!pct) continue;
      rate += pct;
      const next = Math.round(flat * (100 + rate) / 100);
      const diff = next - value;
      row[p.kind] += diff;
      if (diff) items.push({ name: p.name + '（' + pct + '%）', amount: diff });
      value = next;
    }
    const limit = key === 'luck' ? Infinity : cap;
    row.base = Math.min(row.base, limit);
    row.total = Math.min(value, limit);
    if (row.total !== value) items.push({ name: '阶位上限', amount: row.total - value });
    breakdown[key] = row;
    attrs[key] = row.total;
    details[key] = { base: start, items, total: row.total };
  }
  return { breakdown, attrs, details };
}

export function computeAttrBreakdown(
  base: PlayerAttrs | undefined, skills: BonusSource[] = [], talents: BonusSource[] = [],
  equipped: BonusSource[] = [], cap?: number,
): Record<AttrKey, AttrBreak> {
  return resolveAttributes(base, [
    ...skills.map(s => ({ name: '技能', kind: 'skill' as const, ...attributeBonus(s) })),
    ...talents.map(s => ({ name: '天赋', kind: 'talent' as const, ...attributeBonus(s) })),
    ...equipped.map(s => ({ name: '装备', kind: 'equip' as const, ...attributeBonus(s, true) })),
  ], cap).breakdown;
}

/* 被本阶【单属性极值】上限「夹掉」的加成量 = 显示合计(基础+装备+技能+天赋) − 实际有效合计(total)。
   >0 ⇒ 装备/技能/天赋加成有一部分因顶到上限而不生效（四阶起六维即真实属性，故真实属性顶格后
   装备/天赋加不上去——忠于原著；唯升阶提高上限）。供属性面板诚实标注"显示了却没加上"的差额。 */
export function clampedBonus(bk: AttrBreak): number {
  return Math.max(0, (bk.base + bk.equip + bk.skill + bk.talent) - bk.total);
}

/* 从「装备需求(requirement)」文本解析出各六维的**门槛值**（不是加成，故取每项最大值、不累加），
   并按尺度分两桶：
   - real（真实尺度）：需求名前带「真实」标记，如「真实力量300」「真实·魅力150」——所有玩家都按真实属性逐值比较。
   - normal（普通尺度）：不带「真实」的普通写法，如「力量50」「魅力300」——只卡一~三阶普通属性玩家；
     四阶起（真实属性阶段）主角视为已超越普通维度，自动满足（见 unmetRequirements 的 isRealTier）。
   识别 "力量 5点" / "智力50" / "50点力量" / "力量10可发挥威力" / "力量20、敏捷15" 等；"无"/空 → 两桶皆空。 */
export function parseAttrRequirement(text?: string): { normal: AttrDelta; real: AttrDelta } {
  const normal: AttrDelta = {}, real: AttrDelta = {};
  if (!text) return { normal, real };
  const t = String(text);
  for (const key of ATTR_KEYS) {
    for (const a of ATTR_ALIASES[key]) {
      const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let m: RegExpExecArray | null;
      const re1 = new RegExp(`(真实)?\\s*[·・]?\\s*${esc}\\s*[:：]?\\s*(\\d+)(?![\\d.]|\\s*[%％])`, 'gi');  // 名在前：(真实)力量 50
      while ((m = re1.exec(t)) !== null) { const b = m[1] ? real : normal; b[key] = Math.max(b[key] ?? 0, Number(m[2])); }
      const re2 = new RegExp(`(\\d+)\\s*点?\\s*(真实)?\\s*${esc}`, 'gi');                            // 数在前：50点(真实)力量
      while ((m = re2.exec(t)) !== null) { const b = m[2] ? real : normal; b[key] = Math.max(b[key] ?? 0, Number(m[1])); }
    }
  }
  return { normal, real };
}

/* 对照持有者六维，返回**未达标**的装备需求项（空数组＝满足全部需求，可穿戴）。attrs 传有效六维(含真实属性点直加)。
   isRealTier=四阶起真实属性阶段：真实尺度需求(real)对所有人逐值比较；普通尺度需求(normal)只卡普通阶段玩家，
   真实属性玩家(isRealTier=true)自动满足普通需求（真实属性已超越普通维度）。 */
export function unmetRequirements(
  reqText: string | undefined,
  attrs: PlayerAttrs | undefined,
  isRealTier = false,
): { key: keyof PlayerAttrs; label: string; need: number; have: number; real: boolean }[] {
  const { normal, real } = parseAttrRequirement(reqText);
  const a = attrs ?? { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };
  const out: { key: keyof PlayerAttrs; label: string; need: number; have: number; real: boolean }[] = [];
  for (const key of ATTR_KEYS) {
    const rn = real[key];   // 真实尺度：人人逐值比
    if (rn && (a[key] ?? 0) < rn) out.push({ key, label: ATTR_LABEL[key], need: rn, have: a[key] ?? 0, real: true });
    const nn = normal[key]; // 普通尺度：真实属性玩家自动满足；普通玩家逐值比
    if (nn && !isRealTier && (a[key] ?? 0) < nn) out.push({ key, label: ATTR_LABEL[key], need: nn, have: a[key] ?? 0, real: false });
  }
  return out;
}

/* 有效六维（含全部加成）——喂给衍生属性/HP/EP 计算与展示。cap 给定时合计夹到本阶单属性极值（遵守阶位限制）。 */
export function effectiveAttrs(
  base: PlayerAttrs | undefined,
  skills: BonusSource[] = [], talents: BonusSource[] = [], equipped: BonusSource[] = [], cap?: number,
): PlayerAttrs {
  const bd = computeAttrBreakdown(base, skills, talents, equipped, cap);
  return { str: bd.str.total, agi: bd.agi.total, con: bd.con.total, int: bd.int.total, cha: bd.cha.total, luck: bd.luck.total };
}
