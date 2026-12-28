import {
  ATTR_LABELS, DIFFICULTY_BASE, rollDie, skillMod, skillTierFromLevel,
  talentMod, talentRarityFromRaw,
} from './diceEngine';
import { normalizeTier, TIERS } from './derivedStats';
import type { StoryActor, StoryFeature, StoryIntent, StoryOptions, StoryResult } from './storyTypes';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// 五项常规属性只比较角色自身的长短板。幸运不进入均值，避免加幸运反而削弱其他行动。
function attributeBonus({ attrs }: StoryActor, { attr }: StoryIntent): number {
  const value = (n: number) => Number.isFinite(n) ? clamp(n, 0, 1e9) : 0;
  const avg = [attrs.str, attrs.agi, attrs.con, attrs.int, attrs.cha]
    .reduce((sum, n) => sum + value(n), 0) / 5;
  const score = value(attrs[attr]);
  const mod = attr === 'luck'
    ? Math.log2((score + 10) / 20) * 2
    : avg > 0 ? (score / avg - 1) * 6 : 0;
  return clamp(Math.round(mod), -4, 5) || 0;
}

// 只查与行动直接有关的专长。词组按用途分开，避免把制毒、解毒一概当成抗毒。
const skills = [
  '谈判|议价|砍价|交涉|讨价还价', '说服|劝说|游说', '欺骗|谎言|话术|伪装', '威吓|恐吓|威慑',
  '洞察|识谎|察言观色', '开锁|撬锁|解锁术', '拆陷阱|拆除陷阱|机关术|解除陷阱|拆弹',
  '潜行|隐匿|潜伏|隐身|无声步', '偷窃|扒窃|妙手', '身法|轻功|步法', '运动|攀爬|攀岩|跳跃',
  '蛮力|怪力|举重|角力|破门', '调查|侦查|搜查|搜寻|侦察|观察', '学识|博学|知识',
  '施法|咏唱|吟唱', '医疗|医术|急救', '求生|野外生存', '耐力|坚韧|耐受',
  '抗毒|耐毒|毒抗|毒素抗性|毒素抵抗', '意志|精神抵抗|精神抗性|心灵防御', '闪避|躲闪|规避',
].map(group => group.split('|'));

function featureValue(f: StoryFeature): number {
  if (f.type === 'equipment') return 1;
  if (f.type === 'talent') {
    const rank = talentRarityFromRaw(f.rarity);
    return rank ? Math.min(5, talentMod(rank, 'd20')) : 1;
  }
  const tier = skillTierFromLevel(f.level);
  if (tier) return skillMod(tier, 'd20');
  const level = Number(/(?:lv\.?\s*|^)(\d+)/i.exec(f.level ?? '')?.[1] ?? 1);
  return level >= 30 ? 5 : level >= 15 ? 4 : level >= 5 ? 3 : level >= 2 ? 2 : 1;
}

function applicableValue(f: StoryFeature, aliases: string[], intent: StoryIntent): number {
  // 同一件工具已经形成了情境优势或劣势，不再叠加一次专长修正。
  if (f.type === 'equipment' && [intent.advantage, intent.disadvantage]
    .some(fact => fact && f.name && (fact.includes(f.name) || f.name.includes(fact)))) return 0;
  const describesSkill = (text: string) => aliases.some(word => {
    const index = text.indexOf(word);
    if (index < 0) return false;
    const before = text.slice(0, index);
    // 识破潜行、降低目标意志等能力不提高自身对应检定。
    return !/敌人|对方|敌方|对手|目标|(?:反|反制|侦测|识破|看穿|无视|打断|阻止)$/.test(before);
  });
  const clause = f.effect?.split(/[。；，,;！\n]/).find(describesSkill);
  if (!describesSkill(f.name) && !clause) return 0;
  if (clause && /降低|减弱|削弱|妨碍|惩罚|劣势|下降|减少|[−-]\s*\d/.test(clause)) return -1;
  return featureValue(f);
}

function specialities(intent: StoryIntent, features: StoryFeature[]): StoryResult['breakdown'] {
  const key = intent.skill.trim();
  if (key.length < 2) return [];
  const aliases = skills.find(group => group.includes(key)) ?? [key];
  let bonus: StoryResult['breakdown'][number] | undefined;
  let penalty: StoryResult['breakdown'][number] | undefined;
  for (const f of features) {
    const value = applicableValue(f, aliases, intent);
    if (value > (bonus?.value ?? 0)) bonus = { label: f.name, value };
    if (value < (penalty?.value ?? 0)) penalty = { label: f.name, value };
  }
  return [...(bonus ? [bonus] : []), ...(penalty ? [penalty] : [])];
}

function rank(raw: string): number | undefined {
  const name = raw.split('|')[0].trim();
  const tier = normalizeTier(name);
  if (tier) return TIERS.findIndex(t => tier === t) + 1;
  if (/^(普通人|平民|凡人|常人|土著|弱者)$/.test(name)) return 0;
  const n = /^(?:T|第)?([0-9])(?:阶|$|·)/i.exec(name);
  return n ? Number(n[1]) : undefined;
}

function strengthGap(intent: StoryIntent, actor: StoryActor): number {
  if (!intent.physical || intent.attr !== 'str' || !intent.targetTier) return 0;
  const a = rank(actor.tier), b = rank(intent.targetTier);
  return a === undefined || b === undefined ? 0 : a - b;
}

/** 精确计算一次检定的概率，包含双骰择优或择劣，百分比保留至 0.01。 */
function percent(faces: number, sides: number, edge: StoryResult['edge']): number {
  const n = clamp(faces, 0, sides);
  const pairs = edge === 'adv' ? sides ** 2 - (sides - n) ** 2
    : edge === 'dis' ? n ** 2 : n * sides;
  return Math.round(10000 * pairs / (sides * sides)) / 100;
}

function costOption(intent: StoryIntent, options: StoryOptions): string {
  return options.strict ? '' : intent.cost?.trim() ?? '';
}

/** 规划与正式结算使用同一批修正、门槛和结果分支。预览不接触随机源。 */
export function previewStory(intent: StoryIntent, actor: StoryActor, options: StoryOptions = {}): StoryResult {
  const mode = options.mode ?? 'd20';
  const result: StoryResult = {
    intent, mode, outcome: 'pending', success: false, dice: [], chosen: 0, total: 0,
    modifier: 0, breakdown: [], dc: 0, chance: 0, cleanChance: 0, edge: 'norm',
    consequence: '', reason: intent.reason,
  };
  function fixed(success: boolean, reason: string): StoryResult {
    return {
      ...result, reason, success, outcome: success ? '直接成功' : '无法完成',
      chance: success ? 100 : 0, cleanChance: success ? 100 : 0,
      consequence: success ? intent.good : intent.bad,
    };
  }
  if (intent.kind === 'external') return { ...result, outcome: '交由专属系统', consequence: intent.reason };
  if (intent.kind === 'pass' || intent.kind === 'blocked') return fixed(intent.kind === 'pass', intent.reason);
  const gap = strengthGap(intent, actor);
  if (Math.abs(gap) >= 3) {
    if (gap > 0 && intent.target === '普通木门') return { ...fixed(true, '普通木门承受不了你的力量。'), consequence: '撞开木门，响声仍会传开。' };
    return fixed(gap > 0, `纯力量较量，己方${actor.tier}，目标${intent.targetTier}，相差${Math.abs(gap)}阶。`);
  }

  const adv = !!intent.advantage?.trim(), dis = !!intent.disadvantage?.trim();
  result.edge = adv === dis ? 'norm' : adv ? 'adv' : 'dis';
  const scale = mode === 'd20' ? 1 : 5;
  const bonuses = [{ label: ATTR_LABELS[intent.attr], value: attributeBonus(actor, intent) }];
  if (intent.attr !== 'luck') bonuses.push(...specialities(intent, actor.features));
  if (gap) bonuses.push({ label: '力量阶差', value: gap * 2 });
  result.breakdown = bonuses.map(({ label, value }) => ({ label, value: value * scale }));
  result.modifier = result.breakdown.reduce((sum, b) => sum + b.value, 0);

  const base = DIFFICULTY_BASE[intent.difficulty];
  const override = options.diffOverride?.[intent.difficulty];
  const dc = override && Number.isFinite(override.dc) ? Math.round(override.dc) : base.dc;
  const rate = override && Number.isFinite(override.rate) ? clamp(Math.round(override.rate), 0, 100) : base.rate;
  result.dc = mode === 'd20' ? dc : rate + result.modifier;
  const faces = mode === 'd20' ? 21 + result.modifier - result.dc : result.dc;
  const costWindow = costOption(intent, options) ? 3 * scale : 0;
  result.cleanChance = percent(faces, 20 * scale, result.edge);
  result.chance = percent(faces + costWindow, 20 * scale, result.edge);
  if (result.cleanChance === 100) return fixed(true, '所有骰点都足以完成行动。');
  if (result.chance === 0) return fixed(false, '目前无法达到要求，需要改变条件或换个方法。');
  return result;
}

/** 双骰只选取一颗，判断等级按达标差值，天然 1 和 20 不越过规则。 */
export function resolveStory(intent: StoryIntent, actor: StoryActor, options: StoryOptions = {}): StoryResult {
  const result = previewStory(intent, actor, options);
  if (result.outcome !== 'pending') return result;
  const roll = options.roll ?? rollDie;
  const d20 = result.mode === 'd20';
  const scale = d20 ? 1 : 5;
  const dice = Array.from({ length: result.edge === 'norm' ? 1 : 2 }, () => roll(20 * scale));
  const takeHigh = (result.edge === 'adv') === d20;
  const chosen = takeHigh ? Math.max(...dice) : Math.min(...dice);
  const total = d20 ? chosen + result.modifier : chosen;
  const margin = d20 ? total - result.dc : result.dc - total;
  const cost = margin < 0 && margin >= -3 * scale ? costOption(intent, options) : '';
  const outcome = margin >= 10 * scale ? '大成功' : margin >= 0 ? '成功' : cost ? '有代价的成功'
    : margin <= -10 * scale ? '大失败' : '失败';
  const consequence = cost || (margin >= 0 ? intent.good : intent.bad);
  return { ...result, dice, chosen, total, outcome, success: margin >= 0 || !!cost, consequence };
}
