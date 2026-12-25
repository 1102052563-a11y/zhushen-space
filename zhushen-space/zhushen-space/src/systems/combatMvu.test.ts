import { afterEach, describe, expect, it } from 'vitest';
import { useCombat, type BattleState, type CombatStatBlock } from '../store/combatStore';
import { useCharacters, type Skill } from '../store/characterStore';
import { useNpc, type NpcOwnedItem } from '../store/npcStore';
import { computeAttrBreakdown } from './attrBonus';
import { pickEnemyAction } from './enemyAI';
import { quantifySkill, quantifyTalent } from './mvu/abilityNumbers';
import {
  advanceTurn, assembleBattle, buildCombatant, hasCombatAction, previewAction, previewTargets,
  settleAction, statusForecast, tickRoundStart,
} from './combatEngine';
import { aggregatePassives, aggregateTriggers, normalizeEffects, normalizeTriggers, type CombatSpec } from './combatTags';

const attrs = { str: 20, agi: 20, int: 20, con: 20, cha: 20, luck: 0 };
const block = (id: string): CombatStatBlock => ({
  name: id, side: id.startsWith('C') ? 'player' : 'enemy', level: 15, tier: '二阶', bioStrength: 'T2',
  patk: 125, pdef: 100, matk: 250, mdef: 80, maxHp: 1200, maxEp: 900, attrs,
});
function arena(skill: Skill, duel = false, order = ['C1', 'E1']) {
  useCharacters.setState({ characters: { C1: { id: 'C1', skills: [skill], traits: [] } } });
  useCombat.getState().setConfig({ sfxOn: false });
  const state = assembleBattle(Object.fromEntries(order.map(id => [id, block(id)])),
    { rules: duel ? 'duel-v2' : undefined, training: true, reason: '测试', location: '', endConditions: [] });
  state.order = order;
  state.battleId = 'mvu';
  return state;
}
const move = (combat: CombatSpec, overrides?: Partial<Skill>): Skill => ({
  name: '裂风', id: 'S1', skillType: '主动', level: '普通', desc: '', effect: '', cooldown: '2回合', addedAt: 1,
  numeric: {
    kind: 'skill', combat: { channel: 'magic', cost: 85, ...combat }, maxTargets: 2,
    mvu: { profile: '测试', scope: 'combat', source: 'local', metrics: [], auto: [], basis: { tier: 2, affinity: 'magic' } },
  },
  ...overrides,
});
const cast = (state: BattleState, targetId = 'E1') => settleAction({
  state, actorId: 'C1', kind: 'skill', skillId: 'S1', targetIds: [targetId],
}).state;
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useCombat.setState(useCombat.getInitialState());
  localStorage.clear();
});

describe('MVU 明确数值在入场、预览和结算中的一致性', () => {
  it('法攻分段、穿透比例、群体上限、费用及完整冷却均以结构化值为准', () => {
    const skill = move({ target: 'allEnemy', effects: [
      { tag: 'deal', mult: .3, flat: 5, times: 2, pierce: .5 },
      { tag: 'stun', turns: 1, chance: 0 },
    ] }, { effect: '力量+20，三连击，眩晕对方' });
    const state = arena(skill, false, ['C1', 'E1', 'E2', 'E3']);
    expect(aggregatePassives([skill])).toEqual({});
    expect(computeAttrBreakdown(attrs, [skill]).str.total).toBe(20);
    expect(previewTargets(state, 'C1', undefined, skill)).toMatchObject([
      { targetId: 'E1', total: 272, hits: 2 }, { targetId: 'E2', total: 272, hits: 2 },
    ]);
    const after = cast(state);
    expect(after.participants.C1.curEp).toBe(815);
    expect(after.participants.E1).toMatchObject({ curHp: 928, status: [] });
    expect(after.participants.E2.curHp).toBe(928);
    expect(after.participants.E3.curHp).toBe(1200);
    after.turn = 3;
    expect(advanceTurn(after).participants.C1.cooldowns.S1).toBe(2);
  });

  it.each([false, true])('治疗、再生与护盾按目标血量及施法通道计算，独立演练 %s', duel => {
    const skill = move({ target: 'ally', effects: [
      { tag: 'heal', mult: .2, rate: .1, flat: 8 },
      { tag: 'regen', mult: .1, rate: .05, flat: 5, turns: 2 },
      { tag: 'block', mult: .3, rate: .05, flat: 6 },
    ] });
    const state = arena(skill, duel, ['C1', 'C2', 'E1']);
    state.participants.C2.curHp = 200;
    expect(previewAction(state, 'C1', 'C2', skill)).toMatchObject({ kind: 'heal', total: 178 });
    const after = cast(state, 'C2');
    expect(after.participants.C2).toMatchObject({ curHp: 378, curShield: 96 });
    for (let i = 0; i < 3; i++) {
      after.round++;
      tickRoundStart(after);
    }
    expect(after.participants.C2.curHp).toBe(558);
    expect(after.participants.C2.status).toHaveLength(0);
  });

  it('概率、叠层和异侧目标不重复从文字推断，后手眩晕能跳过下一手', () => {
    const skill = move({ target: 'enemy', effects: [
      { tag: 'stun', chance: 1, turns: 1 },
      { tag: 'atkUp', rate: .12, stacks: 2, maxStacks: 3, stackMode: 'stack', turns: 2 },
    ] }, { cooldown: '0回合' });
    const state = arena(skill, false, ['E1', 'C1']);
    state.turn = 1;
    expect(statusForecast(state, 'C1', 'E1', skill)).toMatchObject([
      { targetId: 'E1', chance: 1 }, { targetId: 'C1', nextStacks: 2 },
    ]);
    const next = advanceTurn(cast(state));
    expect(next.participants.C1.status[0].combat?.atkMult).toBe(.24);
    const lost = settleAction({ state: next, actorId: 'E1', kind: 'attack', targetIds: ['C1'] });
    expect(lost.skipped).toBe(true);
    const second = cast(advanceTurn(lost.state));
    expect(second.participants.C1.status[0].combat?.atkMult).toBe(.36);
    expect(second.participants.E1.status).toHaveLength(0);
  });

  it('触发器按来源通道、生命阈值和内部冷却计算，多段命中不偷跑', () => {
    const skill = move({ target: 'enemy', effects: [{ tag: 'deal', flat: 2, times: 3 }], triggers: [{
      on: 'onHit', cond: 'selfLowHp', threshold: .5, cooldown: 2, effect: { tag: 'heal', mult: .1 },
    }] }, { cooldown: '0回合' });
    const state = arena(skill);
    state.initialState.C1.triggers = aggregateTriggers([skill]);
    state.participants.C1.curHp = 480;
    const first = cast(state);
    expect(first.participants.C1.curHp).toBe(505);
    first.round++;
    const waiting = cast(first);
    expect(waiting.participants.C1.curHp).toBe(505);
    waiting.round++;
    expect(cast(waiting).participants.C1.curHp).toBe(530);
  });

  it('装备的常驻、触发和镶嵌分别只算一次，排除未穿戴物品及条件属性', () => {
    const gear: NpcOwnedItem = {
      id: 'I1', name: '护符', category: '饰品', quantity: 1, equipped: true, gradeDesc: '蓝色', addedAt: 1,
      effect: '暴击率+12%，濒死时力量+12【镶嵌加成：敏捷+2；暴击率+3%】',
      numeric: { mvu: {}, attrBonus: '体质+3', combat: { passive: { critChance: .12 }, effects: [],
        triggers: [{ on: 'onDefend', once: true, effect: { tag: 'block', flat: 50 } }] } },
    };
    useNpc.getState().upsertNpc('C1', { name: '守卫', realm: '二阶·Lv.15', attrs, items: [
      gear, { ...gear, id: 'I2', equipped: false },
    ] });
    const built = buildCombatant('C1', 'enemy');
    expect(built.attrs).toMatchObject({ str: 20, agi: 22, con: 23 });
    expect(built.passive?.critChance).toBeCloseTo(.15);
    expect(built.triggers).toHaveLength(1);
    const state = arena(move({ effects: [] }));
    state.initialState.C1.triggers = built.triggers;
    const defend = (s: BattleState) => settleAction({ state: s, actorId: 'C1', kind: 'defend', targetIds: [] }).state;
    expect(defend(defend(state)).participants.C1.curShield).toBe(50);
  });

  it('空规则不会从叙述虚构被动或普攻，普通变量的旧技能仍可按文字生效', () => {
    const skill = move({ effects: [] }, { effect: '暴击率+10%，力量+3，攻击敌人' });
    expect(hasCombatAction(skill)).toBe(false);
    expect(aggregatePassives([skill])).toEqual({});
    expect(computeAttrBreakdown(attrs, [skill]).str.total).toBe(20);
    const timed = { ...skill, attrBonus: '生命低于 20% 时力量+8' };
    expect(computeAttrBreakdown(attrs, [], [timed]).str.total).toBe(20);
    const ordinary = { ...skill, numeric: undefined };
    expect(hasCombatAction(ordinary)).toBe(true);
    expect(computeAttrBreakdown(attrs, [ordinary]).str.total).toBe(23);
  });

  it.each([false, true])('从 MVU 量化至实战，场外技能不进自动出招，回能天赋按标明值执行，演练 %s', duel => {
    const utility = quantifySkill<Skill>({
      id: 'S1', name: '跃迁', level: '普通', skillType: '主动', desc: '', effect: '瞬移到前方 8 米处', addedAt: 1,
    });
    expect(utility.numeric?.mvu?.scope).toBe('field');
    const state = arena(utility, duel);
    expect(hasCombatAction(utility, duel)).toBe(false);
    expect(pickEnemyAction(state, 'C1').kind).not.toBe('skill');
    const trait = quantifyTalent({ name: '静谧', rarity: 'A', desc: '', effect: '每回合开始恢复 7 点能量' });
    state.initialState.C1.triggers = aggregateTriggers([trait]);
    state.participants.C1.curEp = 100;
    const result = settleAction({ state, actorId: 'C1', kind: 'attack', targetIds: ['E1'] });
    expect(result.state.participants.C1.curEp).toBe(107);
  });

  it.each([false, true])('临时减伤可和防御加成并存，按实际损伤减少且正常到期，演练 %s', duel => {
    const guard = move({ target: 'self', effects: [
      { tag: 'defUp', rate: .2, turns: 2 },
      { tag: 'defUp', rate: .1, mitigation: true, turns: 1 },
    ] });
    const after = advanceTurn(cast(arena(guard, duel), 'C1'));
    const target = after.participants.C1;
    expect(target.status.map(s => s.combat)).toMatchObject([{ defMult: .2 }, { damageReduction: .1 }]);
    const normal = structuredClone(after);
    normal.participants.C1.status.pop();
    const before = previewAction(normal, 'E1', 'C1')!.total;
    const preview = previewAction(after, 'E1', 'C1')!.total;
    expect(preview).toBe(Math.round(before * .9));
    const hit = settleAction({ state: after, actorId: 'E1', kind: 'attack', targetIds: ['C1'] }).state;
    expect(hit.participants.C1.curHp).toBe(1200 - preview);
    const expired = advanceTurn(advanceTurn(hit));
    expect(expired.participants.C1.status).toMatchObject([{ combat: { defMult: .2 } }]);
  });

  it('群体伤害击倒目标后，后续控制不会自动转向上限之外的单位', () => {
    const skill = move({ target: 'allEnemy', effects: [{ tag: 'deal', flat: 5000 }, { tag: 'stun', turns: 1 }] });
    const state = arena(skill, false, ['C1', 'E1', 'E2', 'E3']);
    const result = cast(state);
    expect(result.participants.E1.curHp).toBe(0);
    expect(result.participants.E3).toMatchObject({ status: [], curHp: 1200 });
  });

  it('越界比例、冷却及穿透在战斗入口被夹紧', () => {
    expect(normalizeEffects([{ tag: 'deal', pierce: 300 }])[0].pierce).toBe(1);
    expect(normalizeTriggers([{ on: 'onHit', threshold: -1, cooldown: 300, effect: { tag: 'heal' } }])[0])
      .toMatchObject({ threshold: 0, cooldown: 99 });
  });
});
