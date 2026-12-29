import type { Skill, Talent } from '../../store/characterStore';
import type { CombatEffect, CombatSpec, CombatTrigger, PassiveMod, TargetMode } from '../combatTags';
import { INITIAL_TALENT_LEVEL, SKILL_RARITIES, TALENT_RARITIES } from '../skillLevelNorm';

export interface AbilityBasis {
  tier: number;
  affinity: 'magic' | 'physical';
}

export interface MvuNumbers {
  profile: string;
  source: 'explicit' | 'mixed' | 'local';
  scope: 'combat' | 'field' | 'attribute';
  metrics: { label: string; value: string }[];
  /** 只在本地保存。升级时丢弃上一次推算的字段，明确指定的字段原样沿用。 */
  auto: string[];
  basis: AbilityBasis;
}

export function getMvuNumbers(numeric: unknown): MvuNumbers | undefined {
  if (!numeric || typeof numeric !== 'object') return;
  const m = Reflect.get(numeric, 'mvu') as MvuNumbers | undefined;
  if (m && typeof m.profile === 'string' && Array.isArray(m.auto) && m.basis && Number.isFinite(m.basis.tier) &&
    Array.isArray(m.metrics) && m.metrics.every(v => typeof v?.label === 'string' && typeof v.value === 'string')) return m;
}

type Ability = Omit<Skill, 'id' | 'addedAt'>;
type Trait = Omit<Talent, 'addedAt'>;
type Equipment = { effect: string; affix?: string; combatStat?: string; numeric?: Record<string, unknown> };
const base: AbilityBasis = { tier: 1, affinity: 'physical' };
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const pct = (v: number) => Math.round(v * 10000) / 100 + '%';
const clean = (s = '') => s.normalize('NFKC').replace(/[\s【】]/g, '').replace(/−/g, '-');
function read(s: string, pattern: RegExp) {
  const value = pattern.exec(s)?.slice(1).find(v => v !== undefined);
  if (value !== undefined && Number.isFinite(Number(value))) return Number(value);
}
const turns = (s: string) => read(s, /(?:持续|维持|延续|存在|持续时间)[:为]?(\d+)(?:个)?(?:回合|轮)/);
const cooldown = (s: string) => read(s, /(?:内置冷却|冷却(?:时间)?|间隔|CD)[:为]?(\d+)(?:个)?(?:回合|轮)?/i);
const chance = (s: string) => read(s, /(\d+(?:\.\d+)?)%(?:的)?(?:概率|几率|机率|机会)|(?:概率|几率|机率|触发率|成功率)(?:为|:)?(\d+(?:\.\d+)?)%/);
const conditional = /命中(?!率)|攻击时|回合开始|触发|击中|受击|受到攻击|受到伤害时|被击|击杀|每回合|格挡后|防御时|低于|高于|不足|冷却|(?<!暴击)(?:概率|几率)|期间|持续\d|叠加|施放|释放后|进入战斗|激活后|战斗开始/;
const attack = /物理攻击\d|攻击力的?\d+%|斩击|突刺|挥砍|挥刀|挥剑|刺击|劈斩|横斩|劈击|猛击|穿刺|速射|射击|剑气|火球|雷击|重拳|劈砍|轰击|连斩|打击|对敌.{0,6}攻击|攻击敌|攻击目标|普通攻击|造成.{0,12}伤害|附加.{0,8}伤害/;
const heal = /治疗|治愈|回血|回春|疗伤|回复.{0,9}(?:生命|HP)|恢复.{0,9}(?:生命|HP)|再生/i;
const guard = /护盾|格挡|盾值|结界|防御姿态|护身架势|侧步卸力/;
const move = /闪现|位移|突进|冲刺|冲锋|移动|瞬移|跳跃|后撤|跃迁|疾行|疾风步|步法|步行/;
const control = /眩晕|晕眩|击晕|定身|冰冻|冻结|麻痹|沉默|封技|嘲讽/;
const stat = /(?:力量|智力|敏捷|体质|幸运|魅力)[+:：-]?\d+(?![\d.%])/g;
const attributes = [
  [/力量|力气|巨力|蛮力|臂力|怪力/, '力量'], [/耐力|耐性|体质|坚韧|体魄|强健|重心/, '体质'],
  [/心算|字形|辨方|方位|智识/, '智力'], [/距离感|速度|敏捷|平衡|迅捷|灵巧|身法|手稳|协调|节律/, '敏捷'], [/智力|精神|洞察|直觉|感知|听觉|细心|记忆|方位感|辨识|敏锐/, '智力'],
  [/识客|善记人名|魅力|口才|亲和/, '魅力'], [/幸运|气运|运气/, '幸运'],
] as const;

/** 所有展示项和战斗效果共用同一个有界值，不能将模型提供的 combat 对象直接传进引擎。 */
class Formula {
  metrics: MvuNumbers['metrics'] = [];
  combat: CombatSpec = { effects: [] };
  auto: string[] = [];
  private inferred = false;
  private authored = false;
  constructor(readonly basis: AbilityBasis, readonly rank: number, readonly level: number) {}
  get power() { return 1 + this.rank * .18 + (this.basis.tier - 1) * .035 + (this.level - 1) * .012; }
  get bonus() { return Math.round(3 * this.power); }
  pick(value: number | undefined, fallback: number, lo: number, hi: number) {
    if (value !== undefined) this.authored = true;
    if (value === undefined || value < lo || value > hi) this.inferred = true;
    return clamp(value ?? fallback, lo, hi);
  }
  add(label: string, value: string) {
    this.metrics.push({ label, value });
  }
  finish(profile: string, scope: MvuNumbers['scope']): MvuNumbers {
    return { profile, scope, metrics: this.metrics, auto: this.auto, basis: this.basis,
      source: this.authored ? this.inferred ? 'mixed' : 'explicit' : 'local' };
  }
}
function formula(ability: Trait | Ability, isTalent: boolean, basis: AbilityBasis) {
  const level = /EX/i.test(ability.level ?? '') ? 100 : read(ability.level ?? '', /Lv\.?\s*(\d+)/i) ?? 1;
  const rank = (isTalent ? TALENT_RARITIES : SKILL_RARITIES).indexOf(ability.rarity ?? '');
  return new Formula(basis, Math.max(0, rank), clamp(level, 1, 100));
}
function magic(s: string, basis: AbilityBasis) {
  return /法术|魔法|火球|冰锥|雷电|咒术|元素|魔力|法攻/.test(s) ||
    (!/物理|物攻|拳|箭|刀|剑|近战/.test(s) && basis.affinity === 'magic');
}

// 只有读到具体的能力语义才产生战斗效果。探索、生活、召唤等保留量化的叙事约束。
function field(f: Formula, s: string, count?: number, negative = false) {
  if (count || /召唤|唤出|分身|傀儡/.test(s)) {
    f.add('数量', f.pick(count ?? read(s, /(?:召唤|唤出|生成)(\d+)|(\d+)(?:个|只|具|名)(?:分身|傀儡|召唤物)/), 1, 1, 12) + ' 个');
    f.add('属性继承', f.pick(read(s, /继承[^%。，;]{0,8}?(\d+)%/), Math.round(25 * f.power), 1, 100) + '%');
    f.add('持续', f.pick(turns(s), 2 + Math.floor(f.rank / 2), 1, 99) + ' 回合');
    return '召唤';
  }
  if (move.test(s)) {
    f.add('距离', f.pick(read(s, /(\d+(?:\.\d+)?)米/), Math.round(4 * f.power), 1, 9999) + ' 米');
    f.add('连续使用', f.pick(read(s, /(?:连续|可用|充能|使用|上限|最多)(?:使用)?(\d+)次/), 1, 1, 12) + ' 次');
    return '位移';
  }
  const radius = read(s, /(\d+(?:\.\d+)?)米/);
  if (radius || /侦察|感知|侦查|探查|视野|听觉|索敌|侦测/.test(s)) {
    f.add('范围', f.pick(radius, Math.round(10 * f.power), 1, 99999) + ' 米');
    return '感知';
  }
  const efficiency = s.match(/(效率|成功率|耗时|产量|速度|命中率)(?:提升|提高|增加|降低|缩短|减少|[+-])?(\d+(?:\.\d+)?)%/);
  if (efficiency) {
    const sign = /降低|缩短|减少|-/.test(efficiency[0]) ? '−' : '+';
    f.add(efficiency[1], sign + f.pick(Number(efficiency[2]), f.bonus, 0, 100) + '%');
    return '场外能力';
  }
  const explicit = s.match(/([\u4e00-\u9fff]{1,6})([+-]?\d+(?:\.\d+)?)(%|次|秒|分钟|回合|轮|点|层|件|个)/);
  if (explicit) f.add(explicit[1], f.pick(Number(explicit[2]), 1, -99999, 99999) + explicit[3]);
  else f.add('相关判定', (negative ? '−' : '+') + f.pick(undefined, f.bonus, 1, 25) + '%');
  return '场外能力';
}

function recovery(f: Formula, s: string, tag: 'heal' | 'regen' | 'block', power: number) {
  const block = tag === 'block', tick = tag === 'regen';
  const max = read(s, /(?:最大生命值?|生命值?上限|血量上限|最大HP)(?:的|×|\+|:)?(\d+(?:\.\d+)?)%|(\d+(?:\.\d+)?)%(?:的)?(?:最大生命值?|生命值?上限)/i);
  const ratio = read(s, /(?:法术攻击|魔法攻击|物理攻击|防御|法攻|物防|攻击)力?(?:的|×|:)?(\d+(?:\.\d+)?)%/);
  const fixed = read(s, /(?:固定|恢复|治疗|回复|格挡|护盾|盾值)(?:生命值?|量)?[+:为]?(\d+)(?![\d.%])|(\d+)点?(?:生命值?|护盾|HP)/i);
  const effect: CombatEffect = { tag };
  const parts = [];
  if (max) {
    effect.rate = f.pick(max, 10, 1, 100) / 100;
    parts.push('生命上限×' + pct(effect.rate));
  }
  if (ratio || (!fixed && !max)) {
    effect.mult = f.pick(ratio, Math.round((block ? 110 : tick ? 30 : 75) * power), 1, 800) / 100;
    parts.push((block ? '物防' : f.combat.channel === 'magic' ? '法攻' : '物攻') + '×' + pct(effect.mult));
  }
  if (fixed) {
    effect.flat = f.pick(fixed, 1, 1, 100000);
    parts.push(effect.flat + ' 点');
  }
  f.add(block ? '护盾' : tick ? '每回合恢复' : '治疗', parts.join(' + '));
  if (tick) {
    effect.turns = f.pick(turns(s), 3, 1, 20);
    f.add('持续', effect.turns + ' 回合');
  }
  return effect;
}

function boost(f: Formula, s: string): CombatEffect {
  const mitigation = /减伤|伤害减免|受到(?:的)?伤害(?:降低|减少)/.test(s);
  const defensive = mitigation || /防御|护甲|物防|减伤|格挡|体质|防护/.test(s);
  const down = !mitigation && /降低|削减|减少|下降|削弱|破甲|[攻防]击?力?-/.test(s) && !/减伤|减少受到/.test(s);
  const tag = defensive ? down ? 'defDown' : 'defUp' : down ? 'atkDown' : 'atkUp';
  const max = /叠加|叠层|\d+层/.test(s) ? f.pick(read(s, /(?:最多|至多|上限|叠加至|叠加)(?:可)?(?:叠加|叠至)?[:为]?(\d+)层/), 3, 1, 10) : 1;
  const amount = read(s, /(?:攻击力?|防御力?|伤害|护甲|减伤|力量|敏捷|体质|智力|增伤)(?:提高|增加|提升|下降|降低|削减|减少|[:+-])?(\d+(?:\.\d+)?)%|(?:提升|提高|增加|降低|增强)(\d+)%/);
  const rate = f.pick(amount, 2 * f.bonus, 1, Math.floor((down || mitigation ? 90 : 100) / max)) / 100;
  const duration = f.pick(turns(s), 2, 1, 20);
  f.add((mitigation ? '减伤' : defensive ? '防御' : '攻击') + (max > 1 ? ' / 层' : ''), (down ? '−' : '+') + pct(rate));
  f.add('持续', duration + ' 回合');
  if (max > 1) f.add('上限', max + ' 层');
  return { tag, rate, ...(mitigation ? { mitigation: true } : {}), turns: duration, stacks: 1, maxStacks: max, stackMode: max > 1 ? 'stack' : 'refresh' };
}

function impairment(f: Formula, s: string, triggered = false) {
  const tag = /沉默|封技/.test(s) ? 'silence' : /嘲讽/.test(s) ? 'taunt' : 'stun';
  const duration = f.pick(turns(s) ?? read(s, /(?:眩晕|晕眩|击晕|定身|冰冻|冻结|沉默|嘲讽)(\d+)回合/), 1, 1, tag === 'stun' ? 2 : 5);
  const probability = triggered ? 1 : f.pick(chance(s), 55 + f.rank * 5, 1, 100) / 100;
  f.add(tag === 'silence' ? '沉默' : tag === 'taunt' ? '嘲讽' : '眩晕',
    (triggered ? '' : pct(probability) + ' · ') + duration + ' 回合');
  return { tag, turns: duration, chance: probability } as CombatEffect;
}

function strike(f: Formula, s: string, power: number) {
  const hits = read(s, /(\d+)(?:段|连击|连斩|次攻击|次伤害)|(?:连击|连斩|攻击|命中)(\d+)次/);
  const times = hits || /多段|连续攻击|连斩|连击|三连|双击/.test(s) ? f.pick(hits, /三连/.test(s) ? 3 : 2, 1, 12) : 1;
  const ratio = read(s, /(?:物理|法术|魔法)?(?:攻击力?|伤害|法攻|物攻|倍率)(?:的|×|x|\*|:)?(\d+(?:\.\d+)?)%|(\d+(?:\.\d+)?)%(?:的)?(?:物理|魔法|法术)?(?:攻击|伤害|法攻|物攻)|^(\d+(?:\.\d+)?)%/i);
  const fixed = read(s, /^(\d+)(?:点)?(?:。|$)|(?:固定(?:伤害)?|额外|附加|造成)[:+]?(\d+)(?![\d.%])(?:点|固定|伤害|(?=[，,。;]|$))|(\d+)点?固定|(?:%|\b攻击力)\+(\d+)(?![\d.%])|^固定(?:伤害)?[:+]?(\d+)(?![\d.%])/);
  const effect: CombatEffect = { tag: 'deal', times };
  const parts = [];
  if (ratio || !fixed) {
    // 多段缺倍率时分摊总预算，不能把一发的伤害复制到每一段。
    effect.mult = f.pick(ratio, Math.round(100 * power / times), 1, 1200 / times) / 100;
    parts.push((f.combat.channel === 'magic' ? '法术攻击' : '物理攻击') + pct(effect.mult));
  }
  if (fixed) {
    effect.flat = f.pick(fixed, 1, 1, Math.floor(100000 / times));
    parts.push(effect.flat + '固定');
  }
  const damage = parts.join('+');
  f.add(times > 1 ? '每段伤害' : '伤害', damage);
  if (times > 1) f.add('段数', times + ' 段');
  if (/穿透|无视.{0,8}(?:防御|护甲)/.test(s)) {
    effect.pierce = f.pick(read(s, /(?:穿透|无视)(?:防御|护甲|率)?[+:]?(\d+)%|(\d+)%(?:的)?(?:护甲|防御)穿透/), 2 * f.bonus, 1, 100) / 100;
    f.add('穿透', pct(effect.pierce));
  }
  return { effect, damage };
}

function trigger(f: Formula, s: string): CombatTrigger | undefined {
  const low = /(?:低于|不足|少于|低至|[<≤])/.test(s) && /生命|血量|HP/i.test(s);
  const on = low && /目标|敌方/.test(s.split(/低于|不足|少于|低至|[<≤]/)[0]) ? 'onHit' : /击杀/.test(s) ? 'onKill' : /受击|受到攻击|受到伤害|被击/.test(s) ? 'onHurt'
    : /格挡后|防御时/.test(s) ? 'onDefend' : /命中|攻击时|击中/.test(s) ? 'onHit' : low || /每回合|回合开始|战斗开始|进入战斗/.test(s) ? 'turnStart' : undefined;
  if (!on) return;
  const cond = low ? (/目标|敌方/.test(s.split(/低于|不足|少于|低至|[<≤]/)[0]) ? 'targetLowHp' : 'selfLowHp') : 'always';
  const threshold = low ? f.pick(read(s, /(?:低于|不足|少于|低至|[<≤])(?:生命值?上限的?)?(\d+)%/), 30, 1, 99) / 100 : undefined;
  const event = { onHit: '命中', onHurt: '受击', onKill: '击杀', onDefend: '防御', turnStart: '回合开始' }[on];
  const once = /每场(?:战斗)?(?:仅|至多|最多)?(?:触发)?[一1]次|仅(?:可)?触发[一1]次|进入战斗|战斗开始/.test(s);
  const probability = f.pick(chance(s), /概率|几率/.test(s) ? 20 + f.rank * 4 : 100, 1, 100) / 100;
  const cd = once ? undefined : f.pick(cooldown(s), low ? 3 : 1, 0, 99);
  f.add('触发', event + (threshold ? ' · ' + (cond === 'targetLowHp' ? '目标' : '自身') + '生命≤' + pct(threshold) : ''));
  f.add('概率', pct(probability));
  f.add('限制', once ? '每场 1 次' : cd ? '间隔 ' + cd + ' 回合' : '无间隔');
  let effect: CombatEffect;
  const benefit = s.replace(/(?:格挡|防御)(?:时|后)/g, '');
  if (heal.test(benefit) || guard.test(benefit)) effect = recovery(f, benefit, heal.test(benefit) ? 'heal' : 'block', f.power * .6);
  else if (control.test(s)) effect = impairment(f, s, true);
  else if (/回能|回复.{0,6}(?:EP|能量)|恢复.{0,6}(?:EP|能量)/i.test(s)) {
    const flat = f.pick(read(s, /(\d+)(?:点)?(?:EP|能量)/i), f.bonus, 1, 9999);
    f.add('回能', flat + ' EP');
    effect = { tag: 'restore', flat };
  } else if (/造成|附加|反击|追击/.test(s) && /伤害|反击|追击/.test(s)) effect = strike(f, s, .45 * f.power).effect;
  else if (/攻击力|防御力|增伤|减伤|增益|伤害减免|削弱|破甲|(?:攻击|防御)(?:提升|增加|降低|[+-])/.test(benefit)) effect = boost(f, benefit);
  else if (benefit.match(stat)?.length) {
    // 临时六维没有等价的固定攻击倍率。保留触发和数值供剧情使用。
    f.add('临时属性', benefit.match(stat)!.join('、'));
    f.add('持续', f.pick(turns(benefit), 1, 1, 99) + ' 回合');
    return;
  }
  else { f.metrics.length = 0; return; }
  effect.target = /^(deal|silence|stun|taunt|atkDown|defDown)$/.test(effect.tag) ? 'enemy' : 'self';
  return { on, cond, chance: probability, once, effect, ...(threshold ? { threshold } : {}), ...(cd !== undefined ? { cooldown: cd } : {}) };
}

const passiveStats: [keyof PassiveMod, string, RegExp, number][] = [
  ['critChance', '暴击率', /暴击(?:率|几率|概率)?(?!伤害)(?:提升|增加|提高|[:+])?(\d+(?:\.\d+)?)%/, 1],
  ['critMult', '暴击伤害', /(?:暴击伤害|暴伤)(?:提升|提高|增加|[:+])?(\d+(?:\.\d+)?)%/, 1],
  ['pierce', '穿透', /(?:无视|穿透)(?:防御|护甲|率)?[:+]?(\d+(?:\.\d+)?)%/, 1],
  ['dmgDealtPct', '造成伤害', /(?:增伤|造成(?:的)?伤害|(?<!暴击|受到)伤害)(?:提升|增加|提高|[:+])(\d+(?:\.\d+)?)%/, 1],
  ['dmgTakenPct', '受到伤害', /(?:减伤|受到(?:的)?伤害(?:减少|降低|-)|伤害减免)(?:提升|提高|增加|[:+])?(\d+(?:\.\d+)?)%/, -1],
  ['dmgTakenPct', '受到伤害', /(?:受到(?:的)?伤害)(?:提升|增加|提高|[:+])(\d+(?:\.\d+)?)%/, 1],
  ['dmgDealtPct', '造成伤害', /造成(?:的)?伤害(?:降低|减少|-)(\d+(?:\.\d+)?)%/, -1],
];

function passive(f: Formula, s: string, name: string, negative: boolean, equipment = false) {
  const segments = s.split(/[。;！!]/);
  const permanent = segments.filter(p => !conditional.test(p)).join('。');
  const timed = segments.filter(p => conditional.test(p)).join('。');
  const condition = timed && trigger(f, timed);
  if (condition) f.combat.triggers = [condition];
  const mods: PassiveMod = {};
  const normal = !condition && !timed && !negative && !equipment;
  for (const [key, label, pattern, sign] of passiveStats) {
    const actual = read(permanent, pattern);
    const infer = normal && (key === 'critChance' && /暴击(?!伤害)/.test(s + name) ||
      key === 'critMult' && /暴击伤害|暴伤/.test(s + name) ||
      key === 'pierce' && /穿透/.test(s + name) ||
      key === 'dmgTakenPct' && sign < 0 && /减伤|伤害减免/.test(s + name) ||
      key === 'dmgDealtPct' && sign > 0 && /增伤|伤害提升|提升伤害/.test(s + name));
    if ((!actual && !infer) || mods[key] !== undefined) continue;
    const v = sign * f.pick(actual, f.bonus, 1, sign < 0 ? 90 : 100) / 100;
    mods[key] = v;
    f.add(label, (sign < 0 ? '−' : '+') + pct(Math.abs(v)));
  }
  if (Object.keys(mods).length) f.combat.passive = mods;
  const values = new Map<string, number>();
  for (const part of permanent.match(stat) ?? []) {
    const key = part.slice(0, 2);
    if (!values.has(key)) {
      const v = Number(part.slice(2).replace(':', ''));
      if (v) values.set(key, f.pick(v, 1, -999, 999));
    }
  }
  if (normal && !values.size && !f.metrics.length && !/不增加|无属性|限定|仅在|只有|%/.test(s)) {
    const key = attributes.find(([pattern]) => pattern.test(name))?.[1];
    if (key) values.set(key, f.pick(undefined, Math.min(1 + Math.floor((f.rank + 1) / 2) + Math.floor(f.level / 10),
      f.basis.tier + Math.floor(f.level / 10)), 1, 12));
  }
  const lines = [];
  for (const [key, v] of values) {
    const value = (v > 0 ? '+' : '') + v;
    f.add(key, value);
    lines.push(key + value);
  }
  return lines.join('、');
}

function passiveAbility(f: Formula, ability: Ability | Trait, s: string) {
  const negative = ability.rarity === '负面';
  // 明示无常驻属性时，不能再依据“敏锐”等名称推定额外六维。
  const attr = passive(f, s, ability.attrBonus?.trim() === '无' ? '' : ability.name, negative);
  if (attr && !ability.attrBonus) f.auto.push('attrBonus');
  const numbers = f.combat.triggers ? f.finish('条件触发', 'combat')
    : f.combat.passive ? f.finish('战斗被动', 'combat')
    : attr ? f.finish('常驻加成', 'attribute')
    : f.finish(f.metrics.length ? '条件效果' : field(f, s + '。' + ability.name, undefined, negative), 'field');
  // 已写明的属性栏还可能含上限、百分比、攻防，不能只保留其中提取出的六维。
  return { numbers, attrBonus: ability.attrBonus?.trim() || attr || undefined };
}

export function quantifyTalent<T extends Trait>(t: T, basis = base): T {
  const f = formula(t, true, basis);
  const s = [t.attrBonus, t.effect, t.desc].map(clean).join('。');
  f.combat.channel = magic(s, basis) ? 'magic' : 'physical';
  const { numbers, attrBonus } = passiveAbility(f, t, s);
  const category = t.category || (/能量|魔力|法力/.test(t.name) ? '能量类' : '技巧类');
  return { ...t, category, level: t.level || INITIAL_TALENT_LEVEL, attrBonus,
    numeric: { ...t.numeric, kind: 'talent', rarity: t.rarity.toLowerCase(), profile: t.numeric?.profile || category,
      intensity: (!t.numeric?.mvu && t.numeric?.intensity) || numbers.metrics.map(m => m.label + m.value).join('、'), combat: f.combat, mvu: numbers } };
}

export function quantifyEquipment<T extends Equipment>(item: T): T {
  const f = new Formula(base, 0, 1);
  const lines = item.numeric?.statLines;
  const s = [item.effect, item.affix, item.combatStat, ...(Array.isArray(lines) ? lines.filter(v => typeof v === 'string') : [])]
    .map(v => clean(v?.replace(/【镶嵌加成：[^】]*】/gu, ''))).join('。');
  f.combat.channel = magic(s, base) ? 'magic' : 'physical';
  const attrBonus = passive(f, s, '', false, true);
  // 普通装备已有本体攻防和六维。仅在有附加战斗机制时才扩展。
  if (!f.combat.passive && !f.combat.triggers && !getMvuNumbers(item.numeric)) return item;
  return { ...item, numeric: { ...item.numeric, attrBonus, combat: f.combat, mvu: f.finish(f.combat.triggers ? '条件触发' : '装备被动', 'combat') } };
}

const modes: Record<TargetMode, string> = {
  enemy: '敌方单体', allEnemy: '敌方群体', ally: '友方单体', allAlly: '友方群体', self: '自身', all: '全体',
};

export function quantifySkill<T extends Ability>(skill: T, basis = base): T {
  const f = formula(skill, false, basis);
  const n = skill.numeric;
  const s = [skill.effect, skill.attrBonus, skill.desc].map(clean).join('。');
  const info = [skill.name, skill.skillType, s, ...(skill.tags ?? [])].join('。');
  const isPassive = /被动|常驻/.test(skill.skillType ?? '') || n?.activeProfile === 'passive';
  const noDamage = /无伤害|不造成伤害|无法造成伤害|不造成直接伤害/.test(s) || /^(无|0|无伤害)$/.test(skill.damage ?? '');
  const summon = /召唤|唤出|分身/.test(info) || !!n?.summonProfile;
  const healing = heal.test(info) || n?.activeProfile === 'heal';
  const shield = guard.test(info) || n?.activeProfile === 'guard';
  const cc = control.test(info);
  const hit = !noDamage && !isPassive && !summon && (!!skill.damage || n?.activeProfile === 'attack' ||
    /造成.{0,16}伤害/.test(s) || !healing && !shield && attack.test(info));
  const cleanse = /净化|解除负面|清除诅咒/.test(info);
  const dispel = /驱散/.test(info);
  const buff = !isPassive && /攻击力?[+-]\d+%|防御力?[+-]\d+%|提升.{0,4}(?:攻击|防御)|(?:攻击|防御)力?(?:提升|提高|降低|增加|下降)|增益|削弱|破甲|强攻姿态|防御强化|减伤|伤害减免|受到(?:的)?伤害(?:降低|减少)/.test(info);
  const hostile = hit || cc || dispel || buff && /降低|削弱|破甲|下降/.test(s) && !/减伤|受到(?:的)?伤害/.test(s);
  const target = clean(skill.target) || s;
  const count = n?.maxTargets ?? read(target, /(\d+)(?:名|个)(?:敌人|目标|单位|友军|队友|敌方|友方)|(?:上限|群体|至多|最多|全体)[:(]?(\d+)(?:名|个|人)/);
  const area = /群体|范围|全体|所有敌|所有友/.test(target) || (count ?? 0) > 1;
  const ally = /友方|友军|队友|伤者|伤员/.test(target) || healing && !hit;
  const mode: TargetMode = isPassive ? 'self' : n?.targetMode && Object.hasOwn(modes, n.targetMode) ? n.targetMode as TargetMode
    : /^(自身|自己)$/.test(target) ? 'self' : hostile || /敌人|敌方/.test(target) ? area ? 'allEnemy' : 'enemy'
    : ally ? area ? 'allAlly' : 'ally' : 'self';
  const group = mode === 'allEnemy' || mode === 'allAlly' || mode === 'all';
  const targets = clamp(n?.maxTargets ?? (group ? count ?? 3 : 1), 1, 20);
  const profile = isPassive ? 'passive' : hit ? 'attack' : healing ? 'heal' : shield ? 'guard'
    : cc || buff || cleanse || dispel ? 'support' : 'utility';
  const baseCost = profile === 'utility' ? 1 : [5, 8, 10, 14, 18, 24, 30][f.rank];
  const ep = isPassive || /无消耗|不消耗|^无$/.test(skill.cost || s) ? 0 : f.pick(
    read(clean(skill.cost), /(\d+)(?:点)?(?:EP|MP|法力|魔力|蓝量|能量)|^(?:EP|MP|法力|魔力|蓝量|能量)?[:×]?(\d+)点?$/i) ??
    read(s, /(?:消耗|耗费|花费)[:为]?(\d+)点?(?:EP|MP|蓝量|法力|魔力|能量)|(?:EP|MP|蓝量|法力|魔力|能量)(?:消耗|耗费)[:为]?(\d+)/i), baseCost, 0, 9999);
  const cd = isPassive || /无冷却|^无$/.test(skill.cooldown || s) ? 0 : f.pick(read(skill.cooldown ?? '', /(\d+)/) ?? cooldown(s), 1 + Math.floor(f.rank / 2), 0, 9);
  const cost = !isPassive && skill.cost && /\d/.test(clean(skill.cost)) ? skill.cost : ep + ' EP';
  const config = { ...n, kind: 'skill' as const, activeProfile: profile,
    grade: n?.grade ?? 1 + Math.floor(f.rank / 2), targetMode: mode, targetScope: n?.targetScope || (targets > 1 ? 'area' : 'single'),
    maxTargets: targets };
  for (const key of ['cost', 'cooldown', 'target'] as const) if (!skill[key]) f.auto.push(key);
  for (const key of ['grade', 'activeProfile', 'targetMode', 'targetScope', 'maxTargets'] as const) if (!n?.[key]) f.auto.push(key);
  const value = { ...skill, target: skill.target || modes[mode], cost, cooldown: cd + '回合' };
  f.combat = { effects: [], cost: ep, target: mode, channel: magic((skill.damage ?? '') + info, basis) ? 'magic' : 'physical' };
  if (isPassive) {
    const { numbers, attrBonus } = passiveAbility(f, skill, s);
    return { ...value, attrBonus, numeric: { ...config, mvu: numbers, combat: f.combat } };
  }
  const weight = [hit, healing, shield, cc, buff, cleanse, dispel].filter(Boolean).length;
  const power = f.power * clamp(1 + .04 * (cd - 1) + .09 * (ep / baseCost - 1), .8, 1.45) /
    (1 + .12 * (targets - 1) + .18 * Math.max(0, weight - 1));
  const effects = f.combat.effects;
  const clause = (pattern: RegExp) => s.split(/[，,;。]/).find(p => pattern.test(p)) ?? s;
  if (hit) {
    const { effect, damage } = strike(f, [clean(skill.damage), clause(/伤害|攻击力?\d/), info].join('。').replace(/^。/, ''), power);
    effects.push(effect);
    if (!skill.damage || !/\d/.test(clean(skill.damage))) {
      f.auto.push('damage');
      value.damage = damage;
    }
  }
  if (!summon && (healing || shield)) {
    for (const tag of ['heal', 'block'] as const) {
      if (tag === 'heal' ? !healing : !shield) continue;
      const tick = tag === 'heal' && /每回合|每轮|持续恢复|持续回复/.test(s);
      const source = hit || healing && shield ? clause(tag === 'heal' ? heal : guard) : s;
      const effect = recovery(f, source, tick ? 'regen' : tag, power);
      if (hostile) effect.target = 'self';
      effects.push(effect);
    }
  }
  if (!summon && cc) effects.push(impairment(f, s));
  if (!summon && buff) {
    const effect = boost(f, s);
    if (effect.tag.endsWith('Up')) effect.target = hostile ? 'self' : mode;
    effects.push(effect);
  }
  if (cleanse) { effects.push({ tag: 'cleanse', target: hostile ? 'self' : mode }); f.add('净化', '1 次'); }
  if (dispel) { effects.push({ tag: 'dispel' }); f.add('驱散', '1 次'); }
  if (targets > 1) f.add('目标上限', targets + ' 名');
  const kind = effects.length ? hit ? '伤害' : healing ? '治疗' : shield ? '护盾' : cc ? '控制' : '辅助'
    : field(f, info, (n?.summonProfile as { count?: number } | undefined)?.count);
  if (move.test(info) && effects.length && !summon) field(f, info);
  return { ...value, numeric: { ...config, mvu: f.finish(kind, effects.length ? 'combat' : 'field'), combat: f.combat } };
}

// 仅重算本轮真正改动的、曾由 MVU 量化过的条目。读档、补充说明、资源绑定不触发重算。
const skillKeys = ['name', 'level', 'rarity', 'effect', 'skillType', 'attrBonus', 'cost', 'cooldown', 'damage', 'target', 'tags', 'desc'];
function changed<T extends object>(before: T, patch: Partial<T>, keys: string[]) {
  return keys.some(key => Object.hasOwn(patch, key) && Reflect.get(before, key) !== Reflect.get(patch, key));
}
function difference<T extends object>(before: T, after: T, patch: Partial<T>): Partial<T> {
  const out = { ...patch };
  for (const key of Object.keys(after) as (keyof T)[]) if (after[key] !== before[key]) out[key] = after[key];
  return out;
}

export function refreshSkill(old: Skill, patch: Partial<Skill>, basis?: AbilityBasis): Partial<Skill> {
  const previous = getMvuNumbers(old.numeric);
  if (!previous || patch.numeric?.mvu && patch.numeric.mvu !== previous ||
    !changed(old, patch, skillKeys) && !['grade', 'maxTargets', 'targetMode', 'activeProfile', 'summonProfile']
      .some(key => patch.numeric && patch.numeric[key] !== old.numeric?.[key])) return patch;
  const next = { ...old, ...patch, numeric: { ...old.numeric, ...patch.numeric, kind: 'skill' as const } };
  for (const key of previous.auto) {
    if (['damage', 'target', 'cost', 'cooldown', 'attrBonus'].includes(key)) {
      if (Reflect.get(next, key) === Reflect.get(old, key)) Reflect.set(next, key, undefined);
    } else if (['grade', 'maxTargets', 'targetMode', 'targetScope', 'activeProfile'].includes(key) &&
      Reflect.get(next.numeric, key) === old.numeric?.[key]) Reflect.deleteProperty(next.numeric, key);
  }
  return difference(old, quantifySkill(next, basis ?? previous.basis), patch);
}

export function refreshTalent(old: Talent, patch: Partial<Talent>, basis?: AbilityBasis): Partial<Talent> {
  const previous = getMvuNumbers(old.numeric);
  if (!previous || patch.numeric?.mvu && patch.numeric.mvu !== previous || !changed(old, patch, skillKeys)) return patch;
  const next = { ...old, ...patch };
  if (previous.auto.includes('attrBonus') && old.attrBonus === next.attrBonus) next.attrBonus = undefined;
  return difference(old, quantifyTalent(next, basis ?? previous.basis), patch);
}

export function refreshEquipment<T extends Equipment>(old: T, patch: Partial<T>) {
  if (!changed(old, patch, ['effect', 'affix', 'combatStat', 'numeric'])) return patch;
  const next = quantifyEquipment({ ...old, ...patch });
  if (next.numeric !== old.numeric) patch.numeric = next.numeric;
  return patch;
}
