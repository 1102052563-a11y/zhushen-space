import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { useNpc, type NpcOwnedItem } from '../store/npcStore';
import { assembleBattle, buildCombatant, effectiveSkillCost, previewTargets, settleAction } from './combatEngine';
import type { BattleState, CombatStatBlock } from '../store/combatStore';
import { realmFromLevel } from './derivedStats';

// 固定九组同阶基准，避免改动引擎参考表后测试同步漂移。零幸运排除随机暴击。
const cases = [30, 60, 90, 120, 160, 190, 225, 275, 400].map((n, i) => ({
  level: 5 + 10 * i, n, scaled: n * (i < 3 ? 1 : 5),
}));
const actorId = 'C8321', targetId = 'C8322';
function technique(name: string, mult: number, times: number): Skill {
  return {
    id: name, name, level: '稀有', effect: '', desc: '', addedAt: 0,
    numeric: { kind: 'skill', combat: { cost: 1, target: 'enemy', effects: [{ tag: 'deal', mult, times }] } },
  };
}
const single = technique('直斩', 1.5, 1);
const triple = technique('三连斩', .5, 3);

beforeEach(() => {
  for (const skill of [single, triple]) useCharacters.getState().addSkill(actorId, skill);
});
afterEach(() => {
  useCharacters.setState(useCharacters.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  localStorage.clear();
});

function fighter(id: string, level: number, n: number, items: NpcOwnedItem[] = []) {
  useNpc.getState().upsertNpc(id, {
    name: id === actorId ? '试剑者' : '守门人', realm: realmFromLevel(level) + '·Lv.' + level,
    attrs: { str: n, agi: n, con: n, int: n, cha: n, luck: 0 }, items,
  });
  return buildCombatant(id, id === actorId ? 'player' : 'enemy');
}
function duel(a: CombatStatBlock, b: CombatStatBlock) {
  const state = assembleBattle({ [actorId]: a, [targetId]: b }, {
    rules: 'duel-v2', location: '', reason: '同阶对照', endConditions: [],
  });
  state.battleId = 'duel-balance-' + a.level + '-' + b.level;
  state.order = [actorId, targetId];
  return state;
}

// 预告走试算，正式出手由引擎按技能 ID 从人物档案取招，不能用试算代替真实结算。
function strike(state: BattleState, skill?: Skill) {
  const before = structuredClone(state);
  const [shown] = previewTargets(state, actorId, targetId, skill);
  expect(state).toEqual(before);
  const after = settleAction({
    state, actorId, kind: skill ? 'skill' : 'attack', skillId: skill?.id, targetIds: [targetId],
  }).state;
  const t = before.participants[targetId], end = after.participants[targetId];
  const hpLoss = t.curHp - end.curHp, shieldLoss = t.curShield - end.curShield;
  const total = hpLoss + shieldLoss;
  expect(shown).toMatchObject({
    targetId, kind: 'damage', hpLoss, shieldLoss, total,
    poiseLoss: (t.poise ?? 0) - (end.poise ?? 0),
  });
  return { damage: total, cost: before.participants[actorId].curEp - after.participants[actorId].curEp, hits: shown.hits };
}

describe.each(cases)('独立战斗同阶基准 Lv.$level', ({ level, n, scaled }) => {
  it('四阶开始属性倍率生效，普攻占满血约一成四，等倍率单击和三连同伤', () => {
    const state = duel(fighter(actorId, level, n), fighter(targetId, level, n));
    const a = state.initialState[actorId];
    expect(a).toMatchObject({ maxHp: scaled * 20, maxEp: scaled * 15, patk: scaled * 4 + level * 2, pdef: scaled * 3 + level * 2 });
    const basic = strike(state), one = strike(state, single), three = strike(state, triple);
    // 已有主动规格的「三连斩」不得向普攻泄漏额外段数或增伤。
    expect(basic.hits).toBe(1);
    expect(basic.cost).toBe(0);
    expect(basic.damage / a.maxHp).toBeGreaterThan(.13);
    expect(basic.damage / a.maxHp).toBeLessThan(.155);
    expect(one.hits).toBe(1);
    expect(three.hits).toBe(3);
    expect(Math.abs(one.damage - 1.5 * basic.damage)).toBeLessThanOrEqual(2);
    expect(Math.abs(three.damage - one.damage)).toBeLessThanOrEqual(2);
    expect(one.cost).toBe(Math.round(scaled * 15 * .09));
    expect(three.cost).toBe(one.cost);
  });

  it('额外蓝量提升续航，护盾与生命的预告分别符合结算', () => {
    const state = duel(fighter(actorId, level, n), fighter(targetId, level, n));
    const a = state.initialState[actorId], t = state.participants[targetId];
    const cost = effectiveSkillCost(single, a.maxEp, a);
    a.maxEp *= 2;
    state.participants[actorId].curEp = a.maxEp;
    t.curShield = t.maxShield = scaled;
    expect(effectiveSkillCost(single, a.maxEp, a)).toBe(cost);
    expect(strike(state, single).cost).toBe(cost);
  });

  it('实装武器与穿透均能提高净伤，穿透收益小于完全无视护甲', () => {
    const b = fighter(targetId, level, n);
    const a = fighter(actorId, level, n);
    const weapon: NpcOwnedItem = {
      id: 'blade', name: '训练刀', equipped: true, category: '武器', quantity: 1, gradeDesc: '蓝色',
      combatStat: '物理攻击+' + Math.round(a.patk * .15), effect: '', addedAt: 0,
    };
    const armed = fighter(actorId, level, n, [weapon]);
    const piercing = fighter(actorId, level, n, [{ ...weapon, effect: '穿透30%' }]);
    const basic = strike(duel(a, b)).damage, improved = strike(duel(armed, b)).damage;
    const penetrated = strike(duel(piercing, b)).damage;
    expect(improved / basic).toBeCloseTo(1.15, 1);
    expect(penetrated).toBeGreaterThan(improved);
    expect(penetrated).toBeLessThan(piercing.patk);
  });
});

it('三阶与四阶交手时，四阶打出的相对伤害更高，三阶仍能造成有效伤害', () => {
  const low = fighter(actorId, 25, 90), high = fighter(targetId, 35, 120);
  const up = strike(duel(low, high)).damage / high.maxHp;
  const down = strike(duel(fighter(actorId, 35, 120), fighter(targetId, 25, 90))).damage / low.maxHp;
  expect(up).toBeGreaterThan(0);
  expect(up).toBeLessThan(.05);
  expect(down).toBeGreaterThan(.5);
});
