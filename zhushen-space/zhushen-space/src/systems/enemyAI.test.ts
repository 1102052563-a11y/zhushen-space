import { afterEach, describe, expect, it } from 'vitest';
import type { CombatStatBlock, Side } from '../store/combatStore';
import { type Skill, useCharacters } from '../store/characterStore';
import { useNpc } from '../store/npcStore';
import type { CombatEffect, TargetMode } from './combatTags';
import { assembleBattle, settleAction } from './combatEngine';
import type { Rule } from './combatRuleParser';
import { pickEnemyAction, telegraphIntent } from './enemyAI';

const chars = useCharacters.getState(), npc = useNpc.getState();
afterEach(() => {
  useCharacters.setState(chars, true);
  useNpc.setState(npc, true);
});
const skill = (id: string, effect: CombatEffect, target: TargetMode = 'enemy'): Skill => ({
  id, name: id, level: '普通', effect: '', desc: '', addedAt: 1,
  numeric: { kind: 'skill', combat: { cost: 5, effects: [effect], target } },
});
const ruleSkill = (id: string, rule: Rule): Skill => ({
  id, name: id, level: '普通', effect: '', desc: '', addedAt: 1, skillType: '主动',
  numeric: { kind: 'skill', combat: { rules: [rule] } },
});
const strong = skill('重斩', { tag: 'deal', mult: 2 });
function scene(skills: Skill[], team = false) {
  useCharacters.setState({ characters: { E: { id: 'E', skills, traits: [] } } });
  const person = (side: Side, name: string, agi: number): CombatStatBlock => ({
    side, name, tier: '一阶', level: 1, attrs: { str: 20, agi, con: 20, int: 20, cha: 10, luck: 0 },
    bioStrength: 'T1', patk: 60, pdef: 50, matk: 60, mdef: 40, maxHp: 600, maxEp: 100,
  });
  const roster: Record<string, CombatStatBlock> = { E: person('enemy', '哨兵', 26), P: person('player', '旅人', 20) };
  if (team) {
    roster.E2 = person('enemy', '军士', 15);
    roster.P2 = person('player', '守卫', 10);
  }
  return assembleBattle(roster, { rules: 'duel-v2', reason: '切磋', location: '', endConditions: [] });
}
const choose = (state: ReturnType<typeof scene>) => pickEnemyAction(state, 'E');

describe('独立战斗的本地决策与预告', () => {
  it('命中被动优先瞄准四层腐败，预告使用实际抗性概率，不读取本手掷骰', () => {
    const state = scene([], true);
    state.initialState.E.specials = [{ key: 'rust', name: '腐败之触', rule: {
      kind: 'status', trigger: 'onHit', effect: { tag: 'corrosion', target: 'enemy', chance: .6 },
    } }];
    state.initialState.P2.attrs.agi = state.initialState.E.attrs.agi;
    state.participants.P2.status = [{ id: 'stack', name: '腐败', tone: 'debuff', startTurn: 1, addedAt: 0,
      combat: { tag: 'corrosion', stacks: 4, healingReduction: .5, stackMode: 'stack' } }];
    const copy = structuredClone(state);
    const intent = telegraphIntent(state, 'E');
    expect(choose(state)).toMatchObject({ kind: 'attack', targetIds: ['P2'] });
    expect(intent.label).toMatch(/守卫.*腐败.*60%/);
    expect(intent.detail).toMatch(/4→5 层.*引爆/);
    expect(state).toEqual(copy);
    for (const id of ['test1', 'test2', 'test3', 'test4']) {
      state.battleId = id;
      expect(telegraphIntent(state, 'E')).toEqual(intent);
    }
  });

  it('主动状态看抗性选目标，施加后换人，同一减益已存在时不空放', () => {
    const cast = ruleSkill('蚀骨', { kind: 'status', effect: { tag: 'defDown', rate: .2, turns: 2, target: 'enemy', chance: .65 } });
    const state = scene([cast], true);
    state.initialState.E.attrs.int = 60;
    state.initialState.P.attrs.con = 100;
    state.initialState.P2.attrs.con = 10;
    expect(choose(state)).toMatchObject({ skillId: '蚀骨', targetIds: ['P2'] });
    const intent = telegraphIntent(state, 'E');
    expect(intent.detail).toMatch(/守卫.*破甲.*物理.*基础 65%/);
    const covered = { id: 'x', name: '破甲', tone: 'debuff' as const, startTurn: 1, addedAt: 0,
      combat: { tag: 'defDown' as const, stacks: 1, defMult: -.2 } };
    state.participants.P2.status = [covered];
    expect(choose(state)).toMatchObject({ skillId: '蚀骨', targetIds: ['P'] });
    state.participants.P.status = [covered];
    expect(choose(state).kind).toBe('attack');
  });

  it('低概率控制不会当作必定能打断蓄力，控制免疫时不白交技能', () => {
    const state = scene([skill('撞击', { tag: 'stun', turns: 1, chance: .01, resistType: 'none' })]);
    state.participants.P.charging = { name: '蓄力', skillId: 'burst', turnsLeft: 1, turnsTotal: 1, epPerTurn: 5, targetIds: ['E'] };
    state.participants.P.poise = 999;
    expect(choose(state).skillId).not.toBe('撞击');
    state.participants.P.controlWard = true;
    expect(choose(state).skillId).not.toBe('撞击');
  });

  it('优先净化濒危队友的高层减疗，无法净化时不选净化', () => {
    const state = scene([skill('清瘴', { tag: 'cleanse' }, 'ally'), skill('急救', { tag: 'heal', mult: 1 }, 'ally')], true);
    state.participants.E2.curHp = 60;
    state.participants.E2.status = [{ id: 'stack', name: '腐败', tone: 'debuff', startTurn: 1, addedAt: 0,
      combat: { tag: 'corrosion', stacks: 4, healingReduction: .5 } }];
    expect(choose(state)).toMatchObject({ skillId: '清瘴', targetIds: ['E2'] });
    expect(telegraphIntent(state, 'E').detail).toMatch(/净化军士的腐败/);
    state.participants.E2.status[0].combat!.removable = false;
    expect(choose(state)).toMatchObject({ skillId: '急救', targetIds: ['E2'] });
    expect(telegraphIntent(state, 'E').detail).toContain('减疗 50%');
  });

  it('对方闪避时预告条件结果，无论战斗种子如何都不提前公布成功失败', () => {
    const state = scene([strong]);
    state.participants.P.stance = 'dodge';
    const intent = telegraphIntent(state, 'E');
    expect(intent.detail).toMatch(/若命中.*闪避率/);
    for (const id of ['seed-a', 'seed-b', 'seed-c']) {
      state.battleId = id;
      expect(telegraphIntent(state, 'E')).toEqual(intent);
    }
    expect(state.participants.P.stance).toBe('dodge');
  });

  it('概率伤害的预告只列触发假设，战斗种子不会改变选择或覆盖技能概率', () => {
    const unstable = skill('落石', { tag: 'deal', mult: 2.4, chance: .7 });
    const state = scene([unstable]);
    // 普攻能稳定造成 48，目标还剩 51 时有概率直接收掉，值得用高倍率技。
    state.participants.P.curHp = 51;
    const original = structuredClone(unstable);
    const intent = telegraphIntent(state, 'E');
    expect(intent.detail).toContain('伤害触发率 70%');
    for (let seed = 0; seed < 8; seed++) {
      state.battleId = String(seed);
      expect(telegraphIntent(state, 'E')).toEqual(intent);
    }
    expect(unstable).toEqual(original);
  });

  it('同等目标中会避开受击反施腐败的敌人', () => {
    const state = scene([], true);
    state.initialState.P.specials = [{ name: '腐蚀反噬', key: 'thorn', rule: {
      kind: 'status', trigger: 'onHurt', effect: { tag: 'corrosion', chance: 1, target: 'enemy' },
    } }];
    expect(choose(state)).toMatchObject({ kind: 'attack', targetIds: ['P2'] });
  });

  it('群体标记会考虑第二个敌人的复活，不会漏掉非首位目标', () => {
    const state = scene([ruleSkill('群封', { kind: 'antiRevive', target: 'allEnemy', turns: 2 })], true);
    state.participants.P2.curHp = 80;
    state.initialState.P2.specials = [{ name: '还魂', key: 'revive', rule: { kind: 'revive', hpRate: .3, uses: 1 } }];
    expect(choose(state).skillId).toBe('群封');
    expect(telegraphIntent(state, 'E').label).toContain('全体');
    state.participants.P2.ruleUses = { revive: 1 };
    expect(choose(state).kind).toBe('attack');
  });

  it('安全且缺法力时献血，说明真实交换量，残血、满蓝和高代价时禁用', () => {
    const blood = ruleSkill('赤契', { kind: 'exchange', hpRate: .1, epRate: .2, cooldown: 3 });
    const s = scene([blood, strong]);
    const me = s.participants.E;
    me.curEp = 5;
    expect(choose(s)).toMatchObject({ skillId: '赤契', targetIds: ['E'] });
    expect(telegraphIntent(s, 'E').label).toMatch(/赤契.*60 HP.*20 EP/);
    const out = settleAction({ state: s, actorId: 'E', ...choose(s) });
    expect(out.state.participants.E).toMatchObject({ curHp: 540, curEp: 25 });
    me.curHp = 240;
    expect(choose(s).skillId).not.toBe('赤契');
    me.curHp = 600;
    me.curEp = 100;
    expect(choose(s).skillId).not.toBe('赤契');
    const highCost = scene([ruleSkill('血契', { kind: 'exchange', hpRate: .4, epRate: .3 })]);
    highCost.participants.E.curEp = 0;
    expect(choose(highCost).kind).toBe('attack');
  });

  it('只在目标仍有保命次数时使用压制，自己已有对应穿透时直攻', () => {
    const seal = ruleSkill('封魂', { kind: 'antiRevive', turns: 2 });
    const pierce = ruleSkill('破命', { kind: 'ignoreWard', turns: 2 });
    const s = scene([seal, pierce]);
    s.participants.P.curHp = 8;
    s.initialState.P.specials = [{ name: '回春', key: 'r', rule: { kind: 'revive', uses: 1, hpRate: .3 } }];
    expect(choose(s)).toMatchObject({ skillId: '封魂', targetIds: ['P'] });
    expect(telegraphIntent(s, 'E').label).toMatch(/封魂.*旅人/);
    s.participants.P.ruleUses = { r: 1 };
    expect(choose(s).kind).toBe('attack');
    s.initialState.P.specials = [{ name: '逆命', key: 'd', rule: { kind: 'deathWard', uses: 1, turns: 1 } }];
    expect(choose(s).skillId).toBe('破命');
    s.initialState.E.specials = [{ name: '洞穿', key: 'k', rule: { kind: 'bypassWard' } }];
    expect(choose(s).kind).toBe('attack');
    expect(telegraphIntent(s, 'E').label).toContain('越过免死');
  });

  it('锁血时改打其他人，对复活和免死不报虚假斩杀，试算不消耗次数', () => {
    const s = scene([], true);
    s.participants.P.curHp = 8;
    s.participants.P.ruleMarks = [{ name: '无相', kind: 'lock', source: 'P', left: 1 }];
    expect(choose(s).targetIds).toEqual(['P2']);
    s.participants.P.ruleMarks = [];
    s.participants.P2.curHp = 0;
    s.initialState.P.specials = [{ name: '回春', key: 'r', rule: { kind: 'revive', uses: 1, hpRate: .3 } }];
    expect(telegraphIntent(s, 'E').label).toMatch(/复活至 180 HP/);
    s.initialState.P.specials = [{ name: '逆命', key: 'd', rule: { kind: 'deathWard', uses: 1, turns: 1 } }];
    expect(telegraphIntent(s, 'E').label).toContain('触发免死');
    expect(s.participants.P.ruleUses ?? {}).toEqual({});
  });

  it('禁疗期间不选治疗，濒死使用锁血，未适配的特殊技不当作伤害技', () => {
    const lock = ruleSkill('凝心', { kind: 'lock', turns: 1 });
    const s = scene([lock, skill('疗伤', { tag: 'heal', mult: 1 }, 'self')]);
    s.participants.E.curHp = 48;
    s.participants.E.ruleMarks = [{ name: '绝脉', kind: 'healBlock', source: 'P', left: 1 }];
    expect(choose(s).skillId).toBe('凝心');
    const broken = scene([ruleSkill('血契', { kind: 'exchange', hpRate: .1 })]);
    broken.participants.E.curEp = 1;
    expect(choose(broken).kind).toBe('attack');
  });

  it('被沉默、冷却、实际能量不足时不选攻击技', () => {
    const state = scene([strong]);
    expect(choose(state).skillId).toBe('重斩');
    const me = state.participants.E;
    me.status = [{ id: 's', name: '沉默', startTurn: 1, tone: 'debuff', addedAt: 0, combat: { silenced: true } }];
    expect(choose(state).kind).toBe('attack');
    expect(telegraphIntent(state, 'E').label).toContain('普攻');
    me.status = [];
    me.cooldowns['重斩'] = 1;
    expect(choose(state).kind).toBe('attack');
    me.cooldowns = {};
    me.curEp = 8;
    expect(choose(state).kind).toBe('attack');
  });

  it('满血不吃药、不空放净化，残血才用药', () => {
    const state = scene([skill('清心', { tag: 'cleanse' }, 'self')]);
    useNpc.getState().upsertNpc('E', { name: '哨兵', items: [{ id: 'h', addedAt: 1, name: '回春药剂', effect: '恢复生命', category: '消耗品', quantity: 1, equipped: false, gradeDesc: '白色', tags: [] }] });
    expect(choose(state).kind).toBe('attack');
    state.participants.E.curHp = 45;
    expect(choose(state)).toMatchObject({ kind: 'item', itemId: 'h', targetIds: ['E'] });
  });

  it('同一套技能，法师先削弱，强袭倾向直接出手', () => {
    const state = scene([skill('蚀甲', { tag: 'sunder' }), strong]);
    const actor = state.initialState.E;
    actor.attrs.int = 50;
    expect(choose(state).skillId).toBe('蚀甲');
    actor.attrs.int = 10;
    expect(choose(state).skillId).toBe('重斩');
  });

  it('自疗不指向濒危队友，可救援的治疗指向正确队友', () => {
    const state = scene([skill('内息', { tag: 'heal', mult: 1 }, 'self'), skill('急救', { tag: 'heal', mult: 1 }, 'ally')], true);
    state.participants.E2.curHp = 20;
    expect(choose(state)).toMatchObject({ skillId: '急救', targetIds: ['E2'] });
    expect(telegraphIntent(state, 'E').label).toContain('军士');
  });

  it.each(['burn', 'poison'] as const)('先施加 %s 再引爆，净化后重新铺垫', tag => {
    const state = scene([skill('引爆', { tag: 'detonate' }), skill('标记', { tag, flat: 20, stacks: 5, turns: 3 })]);
    const act = choose(state);
    expect(act.skillId).toBe('标记');
    const next = settleAction({ state, actorId: 'E', ...act }).state;
    expect(choose(next).skillId).toBe('引爆');
    next.participants.P.status = [];
    expect(choose(next).skillId).toBe('标记');
  });

  it('先打断蓄力，再利用破绽，控制免疫时改用能破韧的重斩', () => {
    const state = scene([skill('击晕', { tag: 'stun', turns: 1 }), strong], true);
    const foe = state.participants.P2;
    foe.charging = { name: '蓄力', skillId: 'burst', turnsLeft: 1, turnsTotal: 1, epPerTurn: 5, targetIds: ['E'] };
    expect(choose(state)).toMatchObject({ skillId: '击晕', targetIds: ['P2'] });
    foe.controlWard = true;
    foe.poise = 30;
    expect(choose(state)).toMatchObject({ skillId: '重斩', targetIds: ['P2'] });
    delete foe.charging;
    foe.exposed = true;
    expect(choose(state)).toMatchObject({ skillId: '重斩', targetIds: ['P2'] });
  });

  it('预告目标显示保护者，普通预演不改快照', () => {
    const state = scene([strong], true);
    state.participants.P.guardedBy = 'P2';
    state.participants.P2.defending = true;
    state.participants.E.status = [{ id: 't', name: '嘲讽', startTurn: 1, tone: 'debuff', addedAt: 0, combat: { taunt: true }, source: 'P' }];
    const copy = structuredClone(state);
    const intent = telegraphIntent(state, 'E');
    expect(intent.label).toContain('守卫');
    expect(intent.detail).toContain('旅人');
    const result = settleAction({ state, actorId: 'E', ...choose(state) }).state;
    expect(result.participants.P.curHp).toEqual(600);
    expect(result.participants.P2.curHp).toBeLessThan(600);
    expect(state).toEqual(copy);
  });
});
