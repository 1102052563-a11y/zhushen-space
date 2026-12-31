import { rollDie, type Difficulty } from './diceEngine';
import { normalizeTier, TIERS } from './derivedStats';
import type { StoryActor, StoryFeature, StoryIntent, StoryResult } from './storyTypes';

export const TABLE_ABILITIES = {
  str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力', luck: '幸运',
} as const;
export type Ability = keyof typeof TABLE_ABILITIES;
export const TABLE_SKILLS = {
  运动: 'str', 特技: 'dex', 巧手: 'dex', 隐匿: 'dex',
  奥秘: 'int', 历史: 'int', 调查: 'int', 自然: 'int', 宗教: 'int',
  驯兽: 'wis', 洞悉: 'wis', 医药: 'wis', 察觉: 'wis', 求生: 'wis',
  欺瞒: 'cha', 威吓: 'cha', 表演: 'cha', 游说: 'cha',
} as const;
type Skill = keyof typeof TABLE_SKILLS;
export const TABLE_DC: Record<Difficulty, number> = { 简单: 10, 普通: 15, 困难: 20, 极难: 25, 几乎不可能: 30 };

export interface TalkState {
  interest: number;
  patience: number;
  motive: string;
  taboo: string;
}
export interface SocialResult {
  kind: 'short' | 'long';
  grade: '大胜' | '成功' | '失败' | '严重失败' | '待定';
  before?: TalkState;
  after?: TalkState;
  ending?: string;
  hitMotive: boolean;
  hitTaboo: boolean;
}
export interface TableOptions {
  level?: number;
  dc?: number;
  ability?: Ability;
  scores?: Partial<Record<Ability, number>>;
  proficient?: boolean;
  expertise?: boolean;
  bonus?: { label: string; value: number }[];
  passive?: boolean;
  help?: boolean; // 调用方在投骰前核验协助者熟练与行动资格
  guidance?: boolean;
  luckyPair?: boolean;
  roll?: (sides: number) => number;
  social?: 'short' | 'long' | 'none';
  talk?: TalkState;
  attitude?: '友善' | '中立' | '敌对';
  motive?: string;
  taboo?: string;
  hitMotive?: boolean;
  hitTaboo?: boolean;
}
export interface TableResult extends StoryResult {
  ability: Ability;
  abilityLabel: string;
  skill: string;
  score: number;
  proficiency: number;
  proficiencyBonus: number;
  level: number;
  passive: boolean;
  guidanceRoll?: number;
  luckyPair?: boolean;
  rerolledPair?: boolean;
  social?: SocialResult;
}

const synonyms: Record<Skill, string> = {
  运动: 'Athletics|运动|蛮力|怪力|攀爬|攀岩|游泳|角力|破门',
  特技: 'Acrobatics|特技|杂技|身法|平衡|翻滚|轻功',
  巧手: 'Sleight of Hand|巧手|开锁|撬锁|偷窃|扒窃|巧取|拆陷阱|拆除陷阱',
  隐匿: 'Stealth|隐匿|潜行|潜伏|潜藏|无声步',
  奥秘: 'Arcana|奥秘|奥术|神秘学|施法',
  历史: 'History|历史|史学', 调查: 'Investigation|调查|搜查|搜寻|推理|搜证',
  自然: 'Nature|自然|自然学', 宗教: 'Religion|宗教|神学',
  驯兽: 'Animal Handling|驯兽|驯养|驯服动物', 洞悉: 'Insight|洞悉|洞察|识谎|察言观色',
  医药: 'Medicine|医药|医术|医疗|医学|急救', 察觉: 'Perception|察觉|侦查|侦察|观察|警觉',
  求生: 'Survival|求生|生存|野外求生|追踪',
  欺瞒: 'Deception|欺瞒|欺骗|诈骗|说谎|唬骗', 威吓: 'Intimidation|威吓|威胁|恐吓|威慑',
  表演: 'Performance|表演|演艺|演奏', 游说: 'Persuasion|游说|说服|劝说|劝降|谈判|议价|砍价|交涉',
};
const names = Object.entries(synonyms) as [Skill, string][];
const abilities = Object.entries(TABLE_ABILITIES) as [Ability, string][];
const lookup = new Map(names.flatMap(([skill, list]) =>
  list.split('|').map(alias => [alias.toLowerCase(), skill] as const)));
const limit = (v: number, low: number, high: number) => Math.min(high, Math.max(low, Math.floor(v)));
function attributeName(text: string) {
  return abilities.find(([attr, label]) => text === label || text.toLowerCase() === attr)?.[0];
}
function resolveSkill(intent: StoryIntent): Skill | undefined {
  const raw = intent.skill.trim().replace(/^被动/, '').replace(/检定$/, '');
  const name = raw.match(/[（(]([^()（）]+)[）)]/)?.[1] ?? raw;
  if (name === '学识') {
    if (/信仰|宗教|神祇|祭祀/.test(intent.action)) return '宗教';
    if (/植物|动物|自然|矿物/.test(intent.action)) return '自然';
    if (/史|朝代|古代|传说/.test(intent.action)) return '历史';
    if (/魔|法阵|符文|术式|施法|咒/.test(intent.action)) return '奥秘';
    return '调查';
  }
  if (name === '调查' && !intent.skill.startsWith('被动') && /被动察觉|听见|倾听|听声|观察四周|察觉|发现埋伏/.test(intent.action)) return '察觉';
  return lookup.get(name.toLowerCase());
}

/** 主卡 agi 对应 DEX。感知由感知技能或明确指定的豁免识别，不能让幸运替代感知。 */
export function tableSkill(intent: StoryIntent): { ability: Ability; skill: string } {
  const attr = intent.attr === 'agi' ? 'dex' : intent.attr;
  if (intent.kind === 'save') {
    const name = intent.skill.replace(/(?:豁免|检定|saving throw|\s)+$/gi, '').trim();
    const ability = attributeName(name) ?? (name === '意志' ? 'wis' : attr);
    return { ability, skill: TABLE_ABILITIES[ability] + '豁免' };
  }
  const skill = resolveSkill(intent);
  if (skill) return { skill, ability: TABLE_SKILLS[skill] };
  const ability = attributeName(intent.skill.replace(/检定$/, '').trim()) ?? attr;
  return { ability, skill: TABLE_ABILITIES[ability] + '检定' };
}

function abilityScore(actor: StoryActor, ability: Ability, options: TableOptions) {
  const score = options.scores?.[ability];
  if (score != null && Number.isFinite(score)) return limit(score, 1, 30);
  if (ability === 'wis') {
    for (const f of actor.features) {
      if (f.type === 'equipment') continue;
      const tag=(f.effect??'').match(/(?:^|[，；;,\n、])\s*感知值\s*[:：]\s*(\d{1,2})(?=\s*(?:[，；;,\n、]|$))/);
      if(tag && +tag[1]>0) return limit(+tag[1],1,30);
    }
  }
  const raw = actor.attrs[ability === 'dex' ? 'agi' : ability === 'wis' ? 'int' : ability];
  if (!Number.isFinite(raw)) return 10;
  // 保留普通角色分值。乐园后期数千点的面板按翻倍增加一点，避免直接淹没 D20。
  return raw <= 20 ? limit(raw, 1, 20) : limit(20 + Math.log2(raw / 20), 20, 30);
}
function effectiveLevel(actor: StoryActor, options: TableOptions) {
  const level = options.level ?? actor.level;
  if (level != null && Number.isFinite(level)) return limit(level, 1, 20);
  const tier = TIERS.findIndex(t => t === normalizeTier(actor.tier));
  return limit(1 + 2 * tier, 1, 20);
}
function isSkill(label: string): label is Skill {
  return Object.hasOwn(TABLE_SKILLS, label);
}
function training(skill: string, feature: StoryFeature): number {
  const name = feature.name.trim();
  const extra = feature.effect ?? '';
  const text = [name, extra, feature.level].join(' ');
  const qualified = (kind: string) => new RegExp(skill + '(?:检定)?(?:获得|具有|[:：· ]?)(?:' + kind + ')|(?:' + kind + ')[:：· ]?' + skill).test(text);
  const explicit = qualified('熟练|熟练项|精通');
  if (!isSkill(skill)) return explicit || (feature.type === 'skill' && name === skill) ? 1 : 0;
  if (qualified('专精|双倍熟练')) return 2;
  // 装备或天赋仅提到技能名，不因此授予熟练。另一个技能的效果同样不能算作训练。
  if (feature.type !== 'skill') return explicit ? 1 : 0;
  const alias = name.replace(/^(初级|中级|高级|大师级|基础|精通|专精|熟练)[·：:]?/, '')
    .replace(/(?:术|技能|技巧|训练)?(?:[·：: ]?(?:专精|精通|熟练|Lv\.?\s*\d+))?$/i, '');
  if (lookup.get(name.toLowerCase()) !== skill && lookup.get(alias.toLowerCase()) !== skill) return explicit ? 1 : 0;
  return /专精|双倍熟练/.test(name + (feature.level ?? '')) ? 2 : 1;
}

/** 仅接受完整、点名的效果标签。已折入六维的属性加值不再重复计算。 */
function tags(features: StoryFeature[], skill: string, save: boolean) {
  const keys = new Set([skill]);
  if (save) keys.add('全豁免');
  else if (isSkill(skill)) keys.add('全技能');
  const bonus: TableResult['breakdown'] = [];
  let adv = '', dis = '';
  for (const feature of features) {
    for (const tag of (feature.effect ?? '').split(/[，；;,\n、]/)) {
      const key = tag.trim().replace(/^【|】$/g, '');
      const value = key.match(/^(.+?)\s*([+-]\d{1,2})$/);
      if (value && keys.has(value[1])) bonus.push({ label: feature.name, value: Number(value[2]) });
      const edge = key.match(/^(优势|劣势)[:：]\s*(.+)$/);
      if (!edge || !keys.has(edge[2])) continue;
      if (edge[1] === '优势') adv = feature.name;
      else dis = feature.name;
    }
  }
  return { bonus, adv, dis };
}

const endings = ['彻底翻脸，转为敌对', '明确拒绝', '明确拒绝', '标准交易达成', '爽快相助', '倾力相助并赠额外厚礼'];
function roleDefaults(intent: StoryIntent) {
  const situation = (intent.target ?? '') + ' ' + intent.action;
  if (/领主|城主|贵族|国王|女王/.test(situation)) return ['保护领民', '威胁领地'];
  if (/商|交易|利润/.test(situation)) return ['稳定货源', '泄露商机'];
  if (/审讯|俘虏|囚犯/.test(situation)) return ['保障安全', '伤害家人'];
  return ['共同利益', '当众羞辱'];
}
function touches(action: string, subject: string) {
  const at = action.indexOf(subject);
  return !!subject && at >= 0 && !/(?:不|没|无|拒绝|避免|绝不|并非|不会|切勿|未曾).{0,3}$/.test(action.slice(0, at));
}
function negotiation(intent: StoryIntent, skill: string, options: TableOptions): SocialResult | undefined {
  if (intent.kind !== 'check' || options.social === 'none') return;
  if (!options.talk && !options.social && !['游说', '威吓', '欺瞒'].includes(skill)) return;
  const major = /领主|城主|国王|女王|重要拉拢|关键谈判|关键交涉|重要交涉|重要谈判|长期交涉|长交涉|结盟|联盟|审讯|拷问|停战|和谈|出兵/.test(intent.action + (intent.target ?? ''));
  const kind = options.social ?? (options.talk || major ? 'long' : 'short');
  const social: SocialResult = { kind, grade: '待定', hitMotive: false, hitTaboo: false };
  if (kind === 'short') return social;
  const [goal, limitLine] = roleDefaults(intent);
  const previous = options.talk;
  const start = options.attitude === '友善' ? 3 : options.attitude === '敌对' ? 1 : 2;
  const before = {
    interest: previous && Number.isFinite(previous.interest) ? limit(previous.interest, 0, 5) : start,
    patience: previous && Number.isFinite(previous.patience) ? limit(previous.patience, 0, 3) : 3,
    motive: previous?.motive?.trim() || options.motive?.trim() || goal,
    taboo: previous?.taboo?.trim() || options.taboo?.trim() || limitLine,
  };
  const hitTaboo = options.hitTaboo ?? touches(intent.action, before.taboo);
  const hitMotive = !hitTaboo && (options.hitMotive ?? touches(intent.action, before.motive));
  return { ...social, before, hitMotive, hitTaboo };
}

/** 大胜是交涉幅度，并非裸骰大成功。长谈以整场剩余耐心和最终兴趣收尾。 */
function advanceTalk(result: TableResult) {
  const social = result.social;
  if (!social) return result;
  const margin = result.total - result.dc;
  social.grade = social.hitTaboo || result.chosen === 1 ? '严重失败'
    : result.chosen === 20 || margin >= 5 ? '大胜' : margin >= 0 ? '成功' : margin <= -5 ? '严重失败' : '失败';
  if (social.kind === 'short') {
    if (social.grade === '大胜') result.consequence += '。对方愿在权限和底线内额外让利或提供情报。';
    if (social.grade === '严重失败') result.consequence = '对方明确拒绝，态度恶化，本次交涉窗口关闭。';
    return result;
  }
  const prev = social.before!;
  const [interest, patience] = {
    大胜: [1, 0], 成功: [1, -1], 失败: [0, -1], 严重失败: [-1, -2],
  }[social.grade];
  const after = { ...prev, interest: limit(prev.interest + interest, 0, 5), patience: limit(prev.patience + patience, 0, 3) };
  social.after = after;
  const effect = social.hitTaboo ? '触及对方底线，本条论点被否决'
    : result.success ? '本条论点得到认可' : '对方拒绝本条论点';
  if (after.patience === 0) social.ending = endings[after.interest];
  result.consequence = effect + (social.ending
    ? '。耐心耗尽，按累积兴趣结束交涉，最终结果为' + social.ending + '。'
    : '。谈判尚未结束，不能提前兑现最终请求。');
  return result;
}

function succeeds(chosen: number, total: number, dc: number) {
  return chosen === 20 || (chosen !== 1 && total >= dc);
}

/** 每个选中点数对应的有序双骰组合数分别为 2n−1 与 41−2n。神导术再乘四种等可能结果。 */
function probability(result: TableResult, guidance: boolean) {
  let wins = 0;
  const faces = guidance ? 4 : 1;
  for (let n = 1; n <= 20; n++) {
    const weight = result.edge === 'adv' ? 2 * n - 1 : result.edge === 'dis' ? 41 - 2 * n : 1;
    for (let k = 1; k <= faces; k++) {
      if (succeeds(n, n + result.modifier + (guidance ? k : 0), result.dc)) wins += weight;
    }
  }
  return (wins * 100) / ((result.edge === 'norm' ? 20 : 400) * faces);
}
const canGuide = (r: TableResult, options: TableOptions) =>
  !!options.guidance && !r.passive && r.intent.kind === 'check' && r.ability !== 'luck';

export function previewTable(intent: StoryIntent, actor: StoryActor, options: TableOptions = {}): TableResult {
  const mapped = tableSkill(intent);
  const ability = options.ability ?? mapped.ability;
  const abilityLabel = TABLE_ABILITIES[ability];
  const save = intent.kind === 'save';
  const skill = save ? abilityLabel + '豁免' : isSkill(mapped.skill) ? mapped.skill : abilityLabel + '检定';
  const level = effectiveLevel(actor, options);
  const score = abilityScore(actor, ability, options);
  const proficiencyBonus = 2 + Math.floor((level - 1) / 4);
  const learned = actor.features.reduce((best, f) => Math.max(best, training(skill, f)), 0);
  const expertise = !save && isSkill(skill) && (options.expertise ?? learned === 2);
  const trained = options.proficient ?? (expertise || learned > 0);
  const proficiency = !trained ? 0 : proficiencyBonus * (expertise ? 2 : 1);
  const passive = !save && (options.passive ?? /^被动/.test(intent.skill));
  const override = options.dc ?? intent.dcOverride;
  const dc = override !== undefined && Number.isFinite(override) ? limit(override, 1, 40) : TABLE_DC[intent.difficulty];
  const result: TableResult = {
    intent, ability, abilityLabel, skill, level, score, proficiency, proficiencyBonus, passive,
    mode: 'd20', outcome: 'pending', success: false, dice: [], chosen: 0, total: 0, dc,
    chance: 0, cleanChance: 0, modifier: 0, breakdown: [], edge: 'norm', consequence: '', reason: intent.reason,
  };
  if (intent.kind === 'external') return { ...result, outcome: '交由专属系统', consequence: intent.reason };
  if (intent.kind === 'pass') return { ...result, outcome: '直接成功', success: true, chance: 100, cleanChance: 100, consequence: intent.good };
  if (intent.kind === 'blocked') return { ...result, outcome: '无法完成', consequence: intent.bad };
  const extra = tags(actor.features, skill, save);
  const social = !passive ? negotiation(intent, skill, options) : undefined;
  result.social = social;
  if (social?.before?.patience === 0) {
    social.ending = endings[social.before.interest];
    return { ...result, outcome: '无法完成', reason: '谈判已结束', consequence: '原交涉已结束，结果为' + social.ending + '。' };
  }
  const adv = intent.advantage?.trim() ?? '';
  const dis = intent.disadvantage?.trim() ?? '';
  const usableAdv = adv && !/^(?:无|普通|否)$|协助|帮忙|援助|准备充分/.test(adv) ? adv : '';
  const usableDis = dis && !/^(?:无|普通|否)$/.test(dis) ? dis : '';
  const sources = [usableAdv, extra.adv, options.help && !save && ability !== 'luck' && '熟练协助',
    social?.hitMotive && '切中动机'].filter(Boolean);
  const penalties = [usableDis, extra.dis].filter(Boolean);
  result.edge = !!sources.length === !!penalties.length ? 'norm' : sources.length ? 'adv' : 'dis';
  result.reason = [intent.reason, sources.length && '优势来自' + sources.join('、'),
    penalties.length && '劣势来自' + penalties.join('、'), sources.length && penalties.length && '优劣抵消'].filter(Boolean).join('。');
  result.breakdown.push({ label: abilityLabel + ' ' + score, value: Math.floor((score - 10) / 2) });
  if (proficiency) result.breakdown.push({ label: skill + (expertise ? '专精' : '熟练'), value: proficiency });
  for (const part of [...extra.bonus, ...(options.bonus ?? [])]) {
    if (part.label.trim() && Number.isSafeInteger(part.value) && part.value) result.breakdown.push({ ...part });
  }
  if (passive && result.edge !== 'norm') {
    result.breakdown.push(result.edge === 'adv' ? { label: '被动优势', value: 5 } : { label: '被动劣势', value: -5 });
  }
  result.modifier = result.breakdown.reduce((sum, entry) => sum + entry.value, 0);
  if (passive) {
    const total = 10 + result.modifier;
    const success = total >= dc;
    const chance = success ? 100 : 0;
    return { ...result, total, success, chance, cleanChance: chance, outcome: success ? '成功' : '失败',
      consequence: success ? intent.good : intent.bad };
  }
  // 踩中雷区的后果是确定的，不消耗随机池，也不会把一次天然 20 改写成失败。
  if (social?.hitTaboo) return advanceTalk({ ...result, outcome: '无法完成', reason: '触及对方底线' });
  // 双一必败。重掷一次多出的通过率等于原通过率乘以 1/400。
  if (options.luckyPair && result.edge !== 'norm' && intent.pool === 'P' && actor.attrs.luck >= 15) result.luckyPair = true;
  result.chance = result.cleanChance = probability(result, canGuide(result, options)) * (result.luckyPair ? 401 / 400 : 1);
  return result;
}

export function resolveTable(intent: StoryIntent, actor: StoryActor, options: TableOptions = {}): TableResult {
  const r = previewTable(intent, actor, options);
  if (r.outcome !== 'pending') return r;
  const next = options.roll ?? rollDie;
  function draw(sides: number) {
    const n = next(sides);
    if (!Number.isInteger(n) || n < 1 || n > sides) throw Error('骰池未提供有效的 D' + sides + ' 点数。');
    return n;
  }
  r.dice = r.edge === 'norm' ? [draw(20)] : [draw(20), draw(20)];
  if (r.luckyPair && r.dice[0] === 1 && r.dice[1] === 1) {
    r.rerolledPair = true;
    r.dice = [draw(20), draw(20)];
  }
  r.chosen = r.edge === 'dis' ? Math.min(...r.dice) : Math.max(...r.dice);
  if (canGuide(r, options)) {
    r.guidanceRoll = draw(4);
    r.breakdown.push({ label: '神导术 D4', value: r.guidanceRoll });
    r.modifier += r.guidanceRoll;
  }
  r.total = r.chosen + r.modifier;
  r.success = succeeds(r.chosen, r.total, r.dc);
  r.outcome = r.chosen === 20 ? '大成功' : r.chosen === 1 ? '大失败' : r.success ? '成功' : '失败';
  r.consequence = r.success ? intent.good : intent.bad;
  return advanceTalk(r);
}
