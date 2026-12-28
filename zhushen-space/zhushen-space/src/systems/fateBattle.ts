import { createPool, type Side, type TableDraw } from './tablePool';
import type { StoryActor } from './storyTypes';
import { normalizeTier, TIERS } from './derivedStats';

// v4.3 第 42、45、47、49、53 条。表以生命层级为下标，0 号占位。
const force = [0, 2, 2.8, 4, 8, 15, 35, 80];
const life = [0, 1, 2, 4, 10, 20, 40, 100];
const energy = [0, 1, 2.5, 6, 15, 35, 80, 160];
const xpRate = [0, 10, 20, 50, 100, 250, 600, 0];
const xpCap = [0, 100, 1000, 4000, 10000, 25000, 50000, 0];
// 训练武器、护甲、技能和消耗从对应品质的区间中取值。
const gear = [0, 20, 65, 150, 350, 880, 2000, 2500];
const power = [0, 90, 180, 500, 1350, 3600, 7400, 8000];
const cost = [0, 90, 280, 900, 2700, 8000, 16000, 24500];
const accuracy = [0, 0, 0, 2, 5, 8, 10, 10];
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
type Pool = ReturnType<typeof createPool>;
type Roll = (sides: number) => number;
type Value = '力' | '敏' | '体' | '智' | '精';
type Stats = Record<Value, number>;
type DamageType = '物理' | '能量' | '精神' | '真实';

export const moraleRules = {
  切磋: { threshold: 40, automatic: true }, 竞技: { threshold: 30, automatic: true },
  压制: { threshold: 50, automatic: true }, 死斗: { threshold: 10, automatic: false },
  标准: { threshold: 30, automatic: false }, 守卫: { threshold: 35, automatic: false },
};
export const encounters = {
  渡口伏击: '两人对两人。弩手在后排，刀客守住栈桥。',
  钟楼对决: '一对一。对手与英雄同层，留意其格挡回合。',
  兽群突围: '两人迎击四头雾狼组成的集群，范围攻击可波及多头。',
  深塔守关: '两人迎战高一层的守门人，最高为第七层。',
};
export const aimRules = {
  常规: { extra: 0, factor: 1, hint: '无需意图对抗' },
  非致死: { extra: 0, factor: 1, hint: '有效及以下致命伤留 1 HP 并击昏。暴击仍致死' },
  机能: { extra: 5, factor: 1.05, hint: '瞄准关节，有机会迟缓 2 次行动' },
  核心: { extra: 10, factor: 1.2, hint: '打击核心，有机会眩晕 1 次行动' },
  抹杀: { extra: 15, factor: 1.4, hint: '撕裂源质，有机会使五维降低 2 点' },
  概念: { extra: 20, factor: 1.6, hint: '仅穿界可用，有机会使目标易伤 25%' },
  处决: { extra: 0, factor: 1, hint: '仅限请降目标，忽略闪避且至少暴击，仍需伤害归零' },
};
export const tactics = {
  格挡: '至下次行动前，物理减伤 30%', 专注: '本次攻击命中至少 +4',
  调息: '恢复 20% MP 和 SP', 饮药: '每场一次，恢复 30% HP',
  撤退: '与最快敌人比敏捷 + D20，成功则全队离场',
};
type Move = { attr: Value; type: DamageType; hits: number; area: number; scale: number; fuel: 'MP' | 'SP' | '双耗' | '无' };
export const moves = {
  普攻: { attr: '力', type: '物理', hits: 1, area: 1, scale: 0, fuel: '无' },
  重斩: { attr: '力', type: '物理', hits: 1, area: 1, scale: 1, fuel: 'SP' },
  连射: { attr: '敏', type: '物理', hits: 2, area: 1, scale: 1, fuel: 'SP' },
  霜潮: { attr: '智', type: '能量', hits: 1, area: 2, scale: 0.65, fuel: 'MP' },
  心震: { attr: '精', type: '精神', hits: 1, area: 1, scale: 1, fuel: 'MP' },
  穿界: { attr: '智', type: '真实', hits: 1, area: 1, scale: 1, fuel: '双耗' },
} as const satisfies Record<string, Move>;
export type Strike = keyof typeof moves;
export type Tactic = keyof typeof tactics;
export type Aim = keyof typeof aimRules;
export type Encounter = keyof typeof encounters;
type Kind = keyof typeof moraleRules;
export type Orders = { target: string; strike: Strike; tactic: Tactic; aim: Aim };
export type FateSetup = { scene: Encounter; kind: Kind; tier: number; actor?: StoryActor };
export type Fighter = {
  id: string; side: Side; name: string; tier: number; lv: number; attrs: Stats;
  hp: number; hpMax: number; mp: number; mpMax: number; sp: number; spMax: number;
  armor: number; weapon: number; hit: number; dodge: number; init: number; resist: number;
  group: number; state: '在场' | '落败' | '昏迷' | '请降' | '归降' | '撤离';
  slow: number; stun: number; weaken: number; fragile: number;
  guarding: boolean; potion: boolean; shatter: boolean;
};
export type BattleLine = { title: string; detail: string; side: Side };
export type FateRound = {
  n: number; draws: TableDraw[]; lines: BattleLine[];
  timeline: { id: string; total: number; formula: string }[];
  plans: Record<string, Orders>; snapshot: string[];
};
export type FateBattle = {
  scene: Encounter; kind: Kind; units: Fighter[]; rounds: FateRound[];
  outcome: '交战中' | '胜利' | '撤退成功' | '战败'; xp: number;
};

export const grades = [
  { min: 30, name: '超暴击', factor: 2 }, { min: 25, name: '强暴击', factor: 1.6 },
  { min: 20, name: '暴击', factor: 1.3 }, { min: 11, name: '有效', factor: 1 },
  { min: 8, name: '勉强', factor: 0.8 }, { min: 4, name: '擦伤', factor: 0.3 },
  { min: -Infinity, name: '失手', factor: 0 },
];
export const gradeHit = (total: number) => grades.find(g => total >= g.min)!;
export const countAlive = (u: Fighter) => Math.ceil(u.hp * u.group / u.hpMax);
export const currentRound = (b: FateBattle) => b.rounds[b.rounds.length - 1];
const active = (u: Fighter) => u.state === '在场';
const opposing = (a: Fighter, b: Fighter) => (a.side === 'E') !== (b.side === 'E');
const get = (b: FateBattle, id: string) => b.units.find(u => u.id === id)!;
const stats: Value[] = ['力', '敏', '体', '智', '精'];
const rounded = (n: number) => Number(n.toFixed(2));
const showDraw = (d: TableDraw) => d.label + '=' + d.value;
function note(r: FateRound, u: Fighter, title: string, detail: string) {
  r.lines.push({ side: u.side, title, detail });
}
export function stat(u: Fighter, key: Value) {
  return Math.max(0, u.attrs[key] - (u.weaken ? 2 : 0) - (key === '敏' && u.slow ? 3 : 0));
}
export function conditions(u: Fighter) {
  return [u.state !== '在场' && u.state, u.guarding && '格挡',
    u.stun && '眩晕×' + u.stun, u.slow && '迟缓×' + u.slow, u.weaken && '衰弱×' + u.weaken,
    u.fragile && '易伤×' + u.fragile].filter(Boolean).join(' · ') || '正常';
}
export function actorTier(actor?: StoryActor): number {
  if (!actor) return 3;
  return clamp(TIERS.findIndex(t => t === normalizeTier(actor.tier)) + 1, 1, 7);
}

function fighter(id: string, name: string, layer: number, offsets: number[], group = 1, actor?: StoryActor): Fighter {
  const tier = clamp(Math.floor(layer), 1, 7);
  const ceiling = 6 + 2 * tier;
  const avg = Math.round(ceiling * 0.73);
  const base = actor?.attrs;
  const source = base && [base.str, base.agi, base.con, base.int, base.cha].map(n => Math.max(0, n || 0));
  const mean = source ? source.reduce((s, n) => s + n, 0) / 5 : 0;
  const attrs = {} as Stats;
  stats.forEach((k, i) => {
    const n = source && mean ? Math.round(avg * source[i] / mean) : avg + offsets[i];
    attrs[k] = clamp(n, 1, ceiling);
  });
  const hp = (attrs.体 * 100 * life[tier] + stats.reduce((n, k) => n + attrs[k], 0)) * group;
  const mp = (attrs.智 + attrs.精) * 50 * energy[tier] * group;
  const sp = (attrs.力 + attrs.敏) * 50 * energy[tier] * group;
  const hit = accuracy[tier];
  return {
    id, name, side: id[0] as Side, tier, lv: Math.min(25, 4 * tier - 1), attrs,
    hp, hpMax: hp, mp, mpMax: mp, sp, spMax: sp,
    armor: gear[tier], weapon: gear[tier], hit, dodge: Math.floor(hit / 2),
    init: Math.floor(hit / 2), resist: Math.floor(hit / 2), group,
    state: '在场', slow: 0, stun: 0, weaken: 0, fragile: 0,
    guarding: false, potion: true, shatter: true,
  };
}

export function newBattle(setup: Partial<FateSetup> = {}, roll?: Roll): FateBattle {
  const scene = setup.scene ?? '渡口伏击';
  const t = clamp(Math.round(setup.tier || actorTier(setup.actor)), 1, 7);
  const units = [fighter('P', setup.actor ? '契约者' : '行者', t, [1, 1, 0, 0, 0], 1, setup.actor)];
  if (scene !== '钟楼对决') units.push(fighter('A', '岚弦', t, [-1, 2, -1, 0, 0]));
  if (scene === '兽群突围') units.push(fighter('E1', '雾狼群', t - 1, [0, 1, -2, -2, -1], 4));
  else if (scene === '深塔守关') units.push(fighter('E1', '守门人', t + 1, [0, -2, -1, 1, 1]));
  else {
    units.push(fighter('E1', '灰刃', t, [1, -1, 0, -1, 0]));
    if (scene === '渡口伏击') units.push(fighter('E2', '伏弩手', t, [-2, 1, -2, -1, 0]));
  }
  const b: FateBattle = { scene, kind: setup.kind ?? '标准', units, rounds: [], outcome: '交战中', xp: 0 };
  begin(b, roll);
  return b;
}

export function spend(u: Fighter, strike: Strike) {
  const { fuel } = moves[strike];
  const n = cost[u.tier];
  return { mp: fuel === 'MP' || fuel === '双耗' ? n : 0, sp: fuel === 'SP' || fuel === '双耗' ? n : 0 };
}
export function usable(u: Fighter, strike: Strike) {
  const fee = spend(u, strike);
  return u.mp >= fee.mp && u.sp >= fee.sp && (strike !== '穿界' || u.shatter);
}
export function aimAllowed(u: Fighter, aim: Aim, strike: Strike) {
  if (u.state === '请降' || aim === '处决') return u.state === '请降' && aim === '处决' && moves[strike].area === 1;
  return (u.group === 1 || aim === '常规') && (aim !== '概念' || strike === '穿界');
}

function plan(b: FateBattle, u: Fighter, round: number): Orders {
  const targets = b.units.filter(v => opposing(u, v) && active(v));
  const target = u.id === 'E2' && targets.length > 1 ? targets[1] : targets[0];
  const pattern: Strike = u.id === 'A' || u.id === 'E2' ? '连射' : '重斩';
  const strike = round % 3 && usable(u, pattern) ? pattern : '普攻';
  return { target: target?.id ?? '', strike, aim: '常规', tactic: round % 3 === 0 ? '调息' : round % 2 ? '专注' : '格挡' };
}

function overview(u: Fighter) {
  return u.name + ' Lv.' + u.lv + ' · 第' + u.tier + '层' + (u.group > 1 ? ' ×' + countAlive(u) : '') +
    ' · HP ' + u.hp + '/' + u.hpMax + ' · MP ' + u.mp + '/' + u.mpMax + ' · SP ' + u.sp + '/' + u.spMax +
    ' · ' + stats.map(k => k + stat(u, k)).join(' ') + ' · ' + conditions(u);
}

function begin(b: FateBattle, roll?: Roll) {
  const pool = createPool(roll);
  const r: FateRound = { n: b.rounds.length + 1, draws: [], lines: [], plans: {}, timeline: [], snapshot: b.units.map(overview) };
  b.rounds.push(r);
  // 先锁定参战名单，再按面板顺序取先攻骰。相同总值保持面板顺序。
  const list = b.units.filter(active);
  for (const u of list) {
    const die = pool.take(u.side, 20, u.name + '先攻');
    const total = stat(u, '敏') + die.value + u.init;
    r.timeline.push({ id: u.id, total, formula: '敏' + stat(u, '敏') + ' + ' + showDraw(die) + ' + 先攻' + u.init + ' = ' + total });
    if (u.side !== 'P') r.plans[u.id] = plan(b, u, r.n);
  }
  r.timeline.sort((a, c) => c.total - a.total);
  r.draws = pool.draws;
}

/** 常规伤害先过部位护甲，再按实际五维减免。真实伤害忽略这两层。 */
export function mitigate(raw: number, target: Fighter, type: DamageType) {
  const armorCut = type === '真实' ? 0 : raw * target.armor / (target.armor + 2000);
  const rate = type === '物理' ? (stat(target, '体') + stat(target, '力') + stat(target, '敏')) * 0.0025
    : type === '能量' ? (stat(target, '精') + stat(target, '智')) * 0.004
      : type === '精神' ? stat(target, '精') * 0.008 : 0;
  return { armorCut, rate, value: (raw - armorCut) * (1 - rate) };
}

function opposed(pool: Pool, a: Fighter, d: Fighter, x: number, y: number, purpose: string) {
  const l = pool.take(a.side, 20, a.name + purpose);
  const r = pool.take(d.side, 20, d.name + '抵抗' + purpose);
  const success = x + l.value >= y + r.value;
  const detail = a.name + ' ' + x + ' + ' + showDraw(l) + ' → ' + (x + l.value) + ' vs ' +
    d.name + ' ' + y + ' + ' + showDraw(r) + ' → ' + (y + r.value);
  return { success, detail };
}

function rollAim(r: FateRound, pool: Pool, a: Fighter, d: Fighter, aim: Aim) {
  const rule = aimRules[aim];
  if (!rule.extra) return true;
  if (a.tier + 1 < d.tier) {
    note(r, a, '层级压制 · ' + aim + '无效', '低于目标两层或以上，转为常规伤害。');
    return false;
  }
  if (d.stun) {
    note(r, a, aim + '自动成功', d.name + '眩晕，无法抵抗意图。');
    return true;
  }
  const check = opposed(pool, a, d, a.tier * 5, d.tier * 5 + rule.extra, '意图');
  note(r, a, aim + '意图 · ' + (check.success ? '成功' : '失败，转为常规'),
    '层级×5，守方另加难度 ' + rule.extra + '。' + check.detail);
  return check.success;
}

function applyEffect(r: FateRound, pool: Pool, a: Fighter, d: Fighter, aim: Aim, attr: Value, factor: number) {
  if (!aimRules[aim].extra || factor < 0.8 || !active(d)) return;
  let reason = '暴击直接触发。';
  if (factor < 1.3) {
    const control = aim === '核心' ? 5 : 0;
    const check = opposed(pool, a, d, stat(a, attr) + a.resist,
      stat(d, aim === '概念' ? '精' : '体') + d.resist + control, '附加状态');
    reason = check.detail + (control ? '，含守方控制抵抗 +5。' : '。');
    if (!check.success) {
      note(r, a, d.name + '抵抗附加状态', reason);
      return;
    }
  }
  if (aim === '核心') d.stun = 1;
  if (aim === '机能') d.slow = 2;
  if (aim === '抹杀') d.weaken = 2;
  if (aim === '概念') d.fragile = 2;
  note(r, a, d.name + ' · ' + conditions(d), reason + ' 以目标行动计时，同源刷新。');
}

function attack(r: FateRound, pool: Pool, a: Fighter, d: Fighter, strike: Strike, aim: Aim, focused: boolean) {
  const skill = moves[strike];
  const intention = rollAim(r, pool, a, d, aim) ? aim : '常规';
  const execution = intention === '处决';
  const attr = stat(a, skill.attr);
  const strength = skill.scale ? Math.round(power[a.tier] * skill.scale) : 20;
  const raw = (attr * 10 * force[a.tier] + strength + a.weapon) / skill.hits;
  const bestHit = Math.max(a.hit, focused ? 4 : 0);
  const swings = a.group === 1 ? skill.hits : a.hp >= a.hpMax * 0.8 ? 3 : a.hp >= a.hpMax * 0.5 ? 2 : 1;
  for (let i = 0; i < swings && d.hp > 0 && d.state !== '昏迷'; i++) {
    const dice = [pool.take(a.side, 20, a.name + strike)];
    const diff = a.tier - d.tier;
    if (diff) dice.push(pool.take(a.side, 20, a.name + (diff > 0 ? '优势' : '劣势')));
    const face = diff ? (diff > 0 ? Math.max : Math.min)(dice[0].value, dice[1].value) : dice[0].value;
    const dodge = diff > 1 || d.stun || execution ? 0 : d.dodge;
    const score = face + bestHit - dodge;
    const floor = execution ? 20 : d.stun ? 8 : 0;
    const grade = gradeHit(Math.max(score, floor));
    const calc = mitigate(raw, d, skill.type);
    const guard = d.guarding && skill.type === '物理' ? 0.7 : 1;
    const exposed = d.fragile ? 1.25 : 1;
    const crowd = d.group > 1 ? 1.5 * Math.min(countAlive(d), skill.area) : 1;
    const damage = Math.round(calc.value * grade.factor * aimRules[intention].factor * guard * exposed * crowd);
    const old = d.hp;
    d.hp = Math.max(0, old - damage);
    if (!d.hp) {
      if (intention === '非致死' && grade.factor <= 1) {
        d.hp = 1;
        d.state = '昏迷';
      } else d.state = '落败';
    }
    const prefix = swings > 1 ? ' ' + (i + 1) + '/' + swings : '';
    const delta = old - d.hp;
    const result = d.state === '落败' ? (intention === '非致死' ? ' · 失手致死' : ' · 击败')
      : d.state === '昏迷' ? ' · 击昏' : '';
    note(r, a, a.name + ' ' + strike + prefix + ' → ' + d.name + ' · ' + grade.name + ' −' + delta + ' HP' + result,
      (diff > 0 ? '优势 ' : diff < 0 ? '劣势 ' : '') + dice.map(showDraw).join('、') +
      '。取 ' + face + ' + 命中 ' + bestHit + ' − 闪避 ' + dodge + ' = ' + score +
      (floor > score ? '，评级保底 ' + floor : '') + '。\n' +
      skill.type + '（' + skill.attr + attr + ' × 10 × ' + force[a.tier] + ' + 威力 ' + strength + ' + 武器 ' + a.weapon + '）' +
      (skill.hits > 1 ? '÷ ' + skill.hits : '') + ' = ' + rounded(raw) + '，护甲减 ' + rounded(calc.armorCut) +
      '，属性减 ' + rounded(calc.rate * 100) + '%。\n' +
      rounded(calc.value) + ' × 评级 ' + grade.factor + ' × ' + intention + ' ' + aimRules[intention].factor +
      (guard !== 1 ? ' × 格挡 ' + guard : '') + (exposed !== 1 ? ' × 易伤 ' + exposed : '') +
      (crowd !== 1 ? ' × 集群 ' + crowd : '') + ' ≈ ' + damage + '。HP ' + old + ' → ' + d.hp +
      (d.group > 1 ? '，剩余 ' + countAlive(d) + ' 头' : ''));
    applyEffect(r, pool, a, d, intention, skill.attr, grade.factor);
  }
}

function flee(b: FateBattle, pool: Pool, u: Fighter) {
  const enemy = b.units.filter(v => opposing(u, v) && active(v)).sort((a, d) => stat(d, '敏') - stat(a, '敏'))[0];
  if (!enemy) return;
  const result = opposed(pool, u, enemy, stat(u, '敏'), stat(enemy, '敏'), '撤退');
  note(currentRound(b), u, u.name + (result.success ? '撤退成功' : '未能脱离'), '敏捷对抗。' + result.detail);
  if (!result.success) return;
  u.state = '撤离';
  if (u.side === 'P') {
    for (const v of b.units) if (v.side === 'A' && active(v)) v.state = '撤离';
    b.outcome = '撤退成功';
  }
}

function move(b: FateBattle, pool: Pool, u: Fighter, order: Orders) {
  const r = currentRound(b);
  u.guarding = false;
  if (u.stun) {
    note(r, u, u.name + '眩晕', '本次攻击与动作均跳过。');
    return;
  }
  const act = order.tactic;
  if (act === '撤退') {
    flee(b, pool, u);
    if (!active(u)) return;
  } else {
    let info = tactics[act] as string;
    if (act === '格挡') u.guarding = true;
    if (act === '饮药') {
      u.potion = false;
      const old = u.hp;
      u.hp = Math.min(u.hpMax, old + Math.round(u.hpMax * 0.3));
      info = 'HP ' + old + ' → ' + u.hp;
    }
    if (act === '调息') {
      const { mp, sp } = u;
      u.mp = Math.min(u.mpMax, mp + Math.round(u.mpMax * 0.2));
      u.sp = Math.min(u.spMax, sp + Math.round(u.spMax * 0.2));
      info = 'MP +' + (u.mp - mp) + '，SP +' + (u.sp - sp);
    }
    note(r, u, u.name + ' · ' + act, info);
  }
  const enemies = b.units.filter(v => opposing(u, v) && active(v));
  const chosen = get(b, order.target);
  const target = chosen && (active(chosen) || (chosen.state === '请降' && order.aim === '处决')) ? chosen : enemies[0];
  if (!target) return;
  const skill = moves[order.strike];
  const targets = [target, ...enemies.filter(x => x !== target)].slice(0, skill.area);
  const fee = spend(u, order.strike);
  u.mp -= fee.mp;
  u.sp -= fee.sp;
  if (order.strike === '穿界') u.shatter = false;
  if (fee.mp || fee.sp) note(r, u, u.name + ' · ' + order.strike + '消耗',
    'MP −' + fee.mp + '，SP −' + fee.sp + '。' + (targets.length > 1 ? '范围内各目标分别检定。' : ''));
  for (const d of targets) {
    // 锁定的对象已退出时只补常规攻击，不把部位意图转给别人。
    attack(r, pool, u, d, order.strike, d === chosen ? order.aim : '常规', act === '专注');
  }
}

function morale(b: FateBattle, pool: Pool) {
  const rule = moraleRules[b.kind];
  for (const u of b.units) {
    if (u.side === 'P' || !active(u) || u.hp * 100 >= u.hpMax * rule.threshold) continue;
    const die = rule.automatic ? undefined : pool.take(u.side, 20, u.name + '战意');
    const broken = !die || die.value < 12;
    note(currentRound(b), u, u.name + (broken ? u.side === 'E' ? '请求投降' : '战意崩溃，尝试撤离' : '坚守'),
      'HP ' + u.hp + '/' + u.hpMax + ' 低于 ' + rule.threshold + '%。' + (die ? showDraw(die) + '，低于 12 崩溃。' : '自动动摇。'));
    if (!broken) continue;
    if (u.side === 'E') u.state = '请降';
    else flee(b, pool, u);
  }
}

function finish(b: FateBattle) {
  if (b.outcome !== '交战中') return true;
  if (!b.units.some(u => u.side !== 'E' && active(u))) b.outcome = '战败';
  else if (!b.units.some(u => u.side === 'E' && (active(u) || u.state === '请降'))) {
    b.outcome = '胜利';
    const tier = b.units[0].tier;
    const earned = b.units.reduce((sum, u) => {
      if (u.side !== 'E' || u.state !== '落败' || tier > u.tier + 1) return sum;
      return sum + Math.round(u.lv * xpRate[u.tier] * (1 + (u.group - 1) * 0.2));
    }, 0);
    b.xp = Math.min(earned, xpCap[tier]);
  }
  return b.outcome !== '交战中';
}

export function validateOrder(b: FateBattle, order: Orders): string {
  if (b.outcome !== '交战中') return '本场已结束';
  const p = b.units[0], target = get(b, order.target);
  if (!active(p) || p.stun) return '';
  if (!target || target.side !== 'E' || (!active(target) && target.state !== '请降')) return '请选择在场目标';
  if (!usable(p, order.strike)) return '招式不可用，请改用普攻或调息';
  if (!aimAllowed(target, order.aim, order.strike)) return '该目标或招式不适用此意图';
  if (order.tactic === '饮药' && !p.potion) return '本场药剂已用完';
  return '';
}

/** 纯状态推进。已锁定的过去回合只读，追加时复制当回合和单位，不复制整份战报。 */
function fork(b: FateBattle): FateBattle {
  const r = currentRound(b);
  return { ...b, units: b.units.map(u => ({ ...u })), rounds: [
    ...b.rounds.slice(0, -1), { ...r, plans: { ...r.plans }, lines: [...r.lines] },
  ] };
}
export function acceptSurrender(prev: FateBattle, id: string) {
  if (prev.outcome !== '交战中' || get(prev, id)?.state !== '请降') return prev;
  const b = fork(prev);
  const u = get(b, id);
  u.state = '归降';
  note(currentRound(b), b.units[0], '接受' + u.name + '投降', '目标退出战斗，未击杀，无经验收益。');
  finish(b);
  return b;
}
export function playRound(prev: FateBattle, order: Orders, roll?: Roll): FateBattle {
  const error = validateOrder(prev, order);
  if (error) throw new Error(error);
  const b = fork(prev);
  const r = currentRound(b), pool = createPool(roll, r.draws);
  r.plans.P = { ...order };
  for (const step of r.timeline) {
    const u = get(b, step.id);
    if (!active(u)) continue;
    move(b, pool, u, r.plans[u.id]);
    for (const key of ['slow', 'stun', 'weaken', 'fragile'] as const) if (u[key]) u[key]--;
    if (finish(b)) break;
  }
  if (b.outcome === '交战中') morale(b, pool);
  r.draws = pool.draws;
  if (!finish(b)) begin(b, roll);
  return b;
}

export function battleReport(b: FateBattle) {
  function panel(heading: string, lines: string[]) {
    return ['<action_info>', '{' + heading + '}', ...lines.map(line => '| ' + line.replace(/\n/g, ' ') + ' |'), '</action_info>'].join('\n');
  }
  return ['【战斗结果】独立演练 · ' + b.scene + ' · ' + b.kind + ' · ' + b.outcome + '。仅复盘，不变更存档，不重复结算。',
    ...b.rounds.flatMap(r => [
      panel('战况总览', ['第 ' + r.n + ' 回合', ...r.snapshot]),
      panel('行动顺序', r.timeline.map(x => get(b, x.id).name + ' · ' + x.formula)),
      ...r.lines.map(line => panel(line.title, [line.detail])),
    ]),
    panel('战斗结算', [...b.units.map(overview), '结果 ' + b.outcome + ' · 模拟 EXP ' + b.xp]),
  ].join('\n');
}
