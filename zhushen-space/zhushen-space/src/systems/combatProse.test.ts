import { describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { assembleBattle, makeActionLog, settleAction } from './combatEngine';
import { applyDuelStatus, extraTemplate, reduceHealing, removeStatuses } from './combatStatus';
import { describeCombatAction } from './combatProse';
import { battleExcerpt, buildBattleRecord, statusOf } from './battleRecord';
import { buildCombatResultFallback, cleanCombatSummary, runBattleSummaryPhase } from './combatHelpers';
import { BATTLEFIELD_AFFIXES } from './battlefield';
import type { CombatStatBlock, Side } from '../store/combatStore';

function scene() {
  const person = (side: Side, name: string, agi: number): CombatStatBlock => ({
    name, side, tier: '一阶', level: 1, attrs: { str: 10, agi, con: 10, int: 10, cha: 10, luck: 0 },
    bioStrength: 'T1', patk: 20, pdef: 10, matk: 20, mdef: 10, maxHp: 200, maxEp: 100,
  });
  const state = assembleBattle({ B1: person('player', '旅人', 20), C1: person('enemy', '守卫', 5) },
    { reason: '切磋', location: '石桥', endConditions: [], battlefieldAffixes: [BATTLEFIELD_AFFIXES.rain] });
  state.battleId = 'prose';
  return state;
}
const attack = { kind: 'attack' as const, weapon: '折月刀', targetIds: ['C1'] };

describe('独立战斗本地叙事', () => {
  it('护盾挡下整击时没有伤势，重放用字一致，两份快照保持不变', () => {
    const before = scene();
    before.participants.C1.curShield = 70;
    const out = settleAction({ state: before, actorId: 'B1', ...attack });
    const copy = structuredClone(out.state);
    const line = describeCombatAction(before, out.state, 'B1', attack, out.logLines);
    expect(line).toContain('雨');
    expect(line).toContain('折月刀');
    expect(line).toContain('屏障');
    expect(line).not.toMatch(/倒地|受伤|碎裂|身亡/);
    expect(describeCombatAction(before, out.state, 'B1', attack, out.logLines)).toBe(line);
    expect(out.state).toEqual(copy);
    expect(before.participants.C1.curShield).toBe(70);
  });

  it('打掉部分韧性不报破绽，打空才说守卫的蓄力被打断', () => {
    const before = scene();
    before.rules = 'duel-v2';
    const enemy = before.participants.C1;
    enemy.maxPoise = enemy.poise = 100;
    enemy.charging = { name: '崩山', skillId: 'slam', turnsTotal: 1, turnsLeft: 1, epPerTurn: 9, targetIds: ['B1'] };
    const strike = () => {
      const out = settleAction({ state: before, actorId: 'B1', ...attack });
      return describeCombatAction(before, out.state, 'B1', attack, out.logLines);
    };
    expect(strike()).not.toMatch(/打断|破绽/);
    enemy.poise = 1;
    expect(strike()).toMatch(/旅人.*守卫.*崩山.*打断/);
  });

  it('还击和破韧必须有实际后果，倒地不写成死亡', () => {
    const before = scene(), after = structuredClone(before);
    after.participants.C1.curHp = 50;
    after.participants.B1.curHp = 179;
    const line = describeCombatAction(before, after, 'B1', attack, ['韧性崩溃，露出破绽！', '守卫反击命中旅人']);
    expect(line).toContain('还击');
    expect(line).toContain('破绽');
    after.participants.C1.curHp = 0;
    const ko = describeCombatAction(before, after, 'B1', attack, ['击倒']);
    expect(ko).toMatch(/倒地|倒了下去/);
    expect(ko).not.toMatch(/死亡|战利品|掉落|还击/);
    expect(statusOf(199, 200)).toBe('轻伤');
  });

  it('截脉命中和真的封住动作分开描写，流光三叠只写一次连击', () => {
    const before = scene(), after = structuredClone(before);
    const strike = (skillName: string) => describeCombatAction(before, after, 'B1', { kind: 'skill', skillName, targetIds: ['C1'] }, ['命中 守卫', '连击 3 段']);
    after.participants.C1.curHp -= 28;
    const free = strike('截脉');
    expect(free).not.toMatch(/僵住|不听使唤/);
    after.participants.C1.status.push({ name: '眩晕', id: 'stun', tone: 'debuff', combat: { cannotAct: true }, startTurn: 1, addedAt: 0 });
    expect(strike('截脉')).toMatch(/僵住|不听使唤/);
    expect(strike('流光三叠')).not.toContain('后招已接踵');
    const version = strike('流光三叠');
    before.log.push(makeActionLog(1, 'B1', '命中', version));
    expect(strike('流光三叠').split('。')[1]).not.toEqual(version.split('。')[1]);
  });

  it('点灯落火，静息清掉火种，焚烬空放时没有爆炸和伤势', () => {
    const before = scene(), after = structuredClone(before);
    const act = { kind: 'skill', targetIds: ['C1'], skillName: '点灯' };
    after.participants.C1.status.push({ name: '燃烧', id: 'burn', tone: 'debuff', combat: { dotPerRound: 8 }, startTurn: 1, addedAt: 0 });
    const fire = describeCombatAction(before, after, 'B1', act, ['守卫陷入【燃烧】']);
    expect(fire).toMatch(/点灯.*守卫.*火/);
    const cleanse = { ...act, skillName: '静息' };
    const removed = describeCombatAction(after, before, 'C1', cleanse, ['净化了 1 个减益']);
    expect(removed).toMatch(/静息.*(熄了|灭了)/);
    expect(describeCombatAction(before, before, 'C1', cleanse, ['净化了 0 个减益'])).toMatch(/并无/);
    expect(describeCombatAction(before, before, 'B1', { ...act, skillName: '焚烬' }, ['没有找到可引爆的持续伤害'])).not.toMatch(/引爆|炸开|受伤/);
  });

  it('碎岩写出碎甲，落钟重锤起手与落锤分别叙述，保留完整的转阶段原文', () => {
    const before = scene(), after = structuredClone(before);
    const action = { kind: 'skill', skillName: '落钟重锤', targetIds: ['B1'] };
    after.participants.C1.charging = { skillId: 'slam', name: '落钟重锤', turnsLeft: 1, turnsTotal: 1, targetIds: ['B1'], epPerTurn: 4 };
    expect(describeCombatAction(before, after, 'C1', action, ['开始蓄力'])).toMatch(/蓄势未落|还没落下/);
    const release = structuredClone(before);
    release.participants.B1.curHp = 100;
    expect(describeCombatAction(after, release, 'C1', { ...action, kind: 'charge' }, ['轰然释放'])).toMatch(/落钟重锤.*旅人/);
    release.participants.B1.status = [{ name: '碎甲', id: 'sunder', tone: 'debuff', startTurn: 1, addedAt: 0 }];
    const text = describeCombatAction(before, release, 'C1', { ...action, skillName: '碎岩' }, ['命中 旅人', '旅人陷入【碎甲】']);
    expect(text).toMatch(/碎岩.*(护甲|甲片|防护裂开)/);
    const announce = '最后一截钟绳断了。铜屑逆着气流飞起，在执刑官身前结成一面金属屏障。';
    const story = describeCombatAction(before, release, 'C1', action, ['命中 旅人', '⚔️【阶段】' + announce]);
    expect(story).toContain(announce);
    expect(story).not.toContain('【阶段】');
  });

  it('腐败未中不叠层，第三层影响疗伤，第五层引爆后归零，战报不提前写爆发', () => {
    const state = scene();
    state.rules = 'duel-v2';
    const cast = (roll: number) => {
      const before = structuredClone(state);
      state.statusEvents = [];
      const lines: string[] = [];
      const enemy = state.participants.C1;
      applyDuelStatus(state, 'B1', 'C1', { tag: 'corrosion', chance: .6 }, '腐败之触',
        e => extraTemplate(e, 20), () => roll, false, lines, hit => {
          const lost = Math.min(enemy.curHp, hit);
          enemy.curHp -= lost;
          return lost;
        });
      const story = describeCombatAction(before, state, 'B1', attack, ['命中 守卫', ...lines]);
      state.log.push(makeActionLog(state.log.length + 1, 'B1', lines.join(' '), story));
      return story;
    };
    expect(cast(0)).toMatch(/腐败之触.*第一/);
    expect(cast(.99)).toContain('没能让腐败再深一层');
    expect(cast(0)).toContain('第二');
    expect(cast(0)).toMatch(/第三层.*折了一半/);
    expect(buildBattleRecord(state, null)).not.toMatch(/引爆|炸开|爆开/);
    expect(cast(0)).toContain('第四');
    expect(cast(0)).toMatch(/第五.*(炸开|爆开)/);
    expect(state.participants.C1.status).toHaveLength(0);
    expect(buildBattleRecord(state, null)).toMatch(/引爆并清空.*24 点真实伤害/);
    expect(buildCombatResultFallback(state, null)).toContain('第五');
  });

  it('部分减疗只写实际削弱，净化点出腐败消退且不误写为回满', () => {
    const initial = scene();
    initial.rules = 'duel-v2';
    initial.participants.C1.curHp = 80;
    applyDuelStatus(initial, 'B1', 'C1', { tag: 'corrosion', stacks: 3 }, '腐败之触',
      e => extraTemplate(e, 20), () => 0, false, [], () => 0);
    const after = structuredClone(initial);
    after.statusEvents = [];
    const c = after.participants.C1;
    c.curHp += reduceHealing(after, c, 50, 200);
    const action = { kind: 'skill', skillName: '风息', targetIds: ['C1'] };
    const heal = describeCombatAction(initial, after, 'C1', action, []);
    expect(heal).toMatch(/腐败/);
    expect(heal).toMatch(/收拢了一截|缓了一缓/);
    expect(heal).not.toMatch(/治愈如初|没能好转|伤势痊愈/);
    const next = structuredClone(after);
    next.statusEvents = [];
    removeStatuses(next, next.participants.C1, 'C1', true);
    const clean = describeCombatAction(after, next, 'C1', { ...action, skillName: '静息' }, ['净化了 1 个减益']);
    expect(clean).toMatch(/锈痕.*阻碍随之消失/);
    expect(clean).not.toMatch(/没有可清除|没有受伤|未能|叠至/);
  });

  it('同一次攻击可命中但被抵抗，免疫时不凭空写出眩晕或打断', () => {
    const state = scene();
    state.rules = 'duel-v2';
    const next = structuredClone(state);
    next.participants.C1.curHp -= 30;
    const action = { kind: 'skill', skillName: '截脉', targetIds: ['C1'] };
    next.statusEvents = [{ actorId: 'B1', targetId: 'C1', tag: 'stun', name: '眩晕', kind: 'immune', stacks: 1, before: 0 }];
    const resisted = describeCombatAction(state, next, 'B1', action, ['命中 守卫', '抵抗了连续眩晕']);
    expect(resisted).toMatch(/截脉.*没再被制住/);
    expect(resisted.match(/没再被制住/g)).toHaveLength(1);
    expect(resisted).not.toMatch(/僵住|打断|动弹不得/);
  });

  it('雾缚逐人区分抵抗与中招，群体枯潮只写一次，点明实际受影响的人', () => {
    const before = scene();
    before.rules = 'duel-v2';
    before.participants.C2 = { ...before.participants.C1, id: 'C2' };
    before.initialState.C2 = { ...before.initialState.C1, name: '术士' };
    before.order.push('C2');
    const after = structuredClone(before);
    const action = { kind: 'skill', targetIds: ['C1', 'C2'], skillName: '雾缚' };
    after.statusEvents = [
      { actorId: 'B1', targetId: 'C1', kind: 'applied', tag: 'weak', name: '虚弱', stacks: 1, before: 0 },
      { actorId: 'B1', targetId: 'C2', kind: 'resisted', tag: 'weak', name: '虚弱', stacks: 1, before: 0 },
    ];
    const story = describeCombatAction(before, after, 'B1', action, []);
    expect(story).toMatch(/雾缚.*守卫.*(脚下|手上).*术士.*挣/);
    after.statusEvents = [];
    after.specialEvents = ['C1', 'C2'].map(targetId => ({ actorId: 'B1', targetId, kind: 'healBlock', name: '枯潮' }));
    const denied = describeCombatAction(before, after, 'B1', { ...action, skillName: '枯潮' }, []);
    expect(denied.match(/枯潮/g)).toHaveLength(1);
    expect(denied).toMatch(/守卫、术士.*疗伤.*封住/);
  });

  it('献血的代价与回蓝分开写，不会被当成受击，未发动时不写假结果', () => {
    const before = scene();
    before.rules = 'duel-v2';
    before.participants.B1.curEp = 5;
    const after = structuredClone(before);
    const action = { kind: 'skill', skillName: '赤契', targetIds: ['B1'] };
    after.participants.B1.curHp -= 20;
    after.participants.B1.curEp += 20;
    after.specialEvents = [{ kind: 'exchange', actorId: 'B1', targetId: 'B1', name: '赤契', hp: 20, ep: 20 }];
    const text = describeCombatAction(before, after, 'B1', action, []);
    expect(text).toMatch(/赤契.*(术光|法力)/);
    expect(text).not.toMatch(/反震|倒地|受伤|挨了一记|守卫/);
    after.specialEvents = [{ kind: 'blocked', actorId: 'B1', targetId: 'B1', name: '赤契' }];
    expect(describeCombatAction(before, after, 'B1', action, [])).toMatch(/赤契.*未能发动/);
  });

  it('结算顺序写出法力盾与受伤回蓝，锁血不误写受伤，驱散显示消失的印记', () => {
    const before = scene();
    before.rules = 'duel-v2';
    before.participants.C1.curEp = 28;
    before.initialState.C1.specials = [
      { name: '纱幕', key: 'm', rule: { kind: 'manaShield', rate: .5 } },
      { name: '归流', key: 'c', rule: { kind: 'convert', rate: .5 } },
    ];
    const out = settleAction({ state: before, actorId: 'B1', ...attack });
    expect(describeCombatAction(before, out.state, 'B1', attack, out.logLines)).toMatch(/纱幕.*法力.*归流/);
    before.participants.C1.ruleMarks = [{ kind: 'lock', source: 'C1', left: 1, name: '凝心' }];
    const lock = settleAction({ state: before, actorId: 'B1', ...attack });
    const line = describeCombatAction(before, lock.state, 'B1', attack, lock.logLines);
    expect(line).toMatch(/气血|劲力/);
    expect(line).not.toMatch(/擦伤|受伤|纱幕|归流|倒地/);
    const dispel = structuredClone(before);
    dispel.participants.C1.ruleMarks = [];
    expect(describeCombatAction(before, dispel, 'B1', { ...attack, kind: 'skill', skillName: '驱散' }, ['驱散了 1 个增益']))
      .toMatch(/凝心.*印记散了/);
  });

  it('免死、复活和压制按实际结果描述，复起后再受致命一击才写最终倒下', () => {
    const before = scene();
    before.rules = 'duel-v2';
    before.participants.C1.curHp = 1;
    before.initialState.C1.specials = [
      { name: '逆命', key: 'd', rule: { kind: 'deathWard', uses: 1, turns: 0 } },
      { name: '还魂', key: 'r', rule: { kind: 'revive', uses: 1, hpRate: .3 } },
    ];
    const hit = () => {
      const out = settleAction({ state: before, actorId: 'B1', ...attack });
      return describeCombatAction(before, out.state, 'B1', attack, out.logLines);
    };
    expect(hit()).toContain('逆命');
    expect(hit()).not.toMatch(/还魂|倒地|倒了下去|没有受伤/);
    before.participants.C1.ruleUses = { d: 1 };
    expect(hit()).toContain('还魂');
    expect(hit()).not.toMatch(/逆命|倒地|倒了下去|没有受伤/);
    before.initialState.B1.specials = [{ name: '封魂', key: 'x', rule: { kind: 'suppressRevive' } }];
    expect(hit()).toMatch(/封魂.*压灭/);
    expect(hit()).not.toContain('还魂');
    const after = structuredClone(before);
    after.participants.C1.curHp = 0;
    after.specialEvents = [{ actorId: 'C1', targetId: 'C1', kind: 'revive', name: '还魂', hp: 60 }];
    const line = describeCombatAction(before, after, 'B1', attack, []);
    expect(line).toMatch(/还魂.*后招.*没能再站起来/);
  });

  it('战报保留中段复活和压制的先后，长篇动作不会截掉最终结果', () => {
    const state = scene();
    state.log = Array.from({ length: 16 }, (_, i) => makeActionLog(i + 1, 'B1', '暴击', `动作${i + 1}。`));
    state.log[2] = makeActionLog(3, 'B1', '守卫「还魂」复活，恢复至 60 HP。', '守卫借「还魂」撑起身来。');
    state.log[10] = makeActionLog(11, 'B1', '旅人「封魂」阻止了守卫复活。', '追击。'.repeat(70) + '守卫的回生之光被「封魂」压灭。');
    state.participants.C1.curHp = 0;
    expect(buildCombatResultFallback(state, 'player')).toMatch(/还魂[\s\S]*封魂.*压灭/);
    expect(buildBattleRecord(state, 'player')).toMatch(/关键=.*还魂.*封魂.*交锋=.*还魂.*压灭/);
  });

  it('保留首尾和中段反击，离线故事和润色战报使用同一时间线', () => {
    const state = scene();
    state.log = Array.from({ length: 12 }, (_, i) => makeActionLog(i + 1, 'B1', i === 3 ? '反击' : '普通攻击', `动作${i + 1}。`));
    state.participants.C1.curHp = 0;
    const rounds = battleExcerpt(state).map(e => e.round);
    expect(rounds).toHaveLength(6);
    expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
    expect(rounds).toEqual(expect.arrayContaining([1, 4, 12]));
    expect(buildCombatResultFallback(state, 'player')).toMatch(/动作1。[\s\S]*动作4。[\s\S]*动作12。/);
    expect(buildBattleRecord(state, 'player')).toMatch(/地点=\[石桥\].*交锋=.*动作1。.*动作4。.*动作12。/);
  });

  it('排名战战报走强化主备接口，普通战报仍使用战斗接口', async () => {
    const { apiLibrary, apiRoutes, api: base } = useSettings.getState();
    const chat = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '风停了。', api: base });
    try {
      useSettings.setState({
        apiLibrary: ['forge', 'backup', 'battle', 'story'].map(id => ({
          ...base, id, name: id, modelId: id, enabled: true, baseUrl: 'https://example.test/v1', apiKey: 'mock',
        })),
        apiRoutes: { enhance: ['forge', 'backup'], combat: ['battle'], text: ['story'] },
      });
      const ranked = scene();
      ranked.context.arena = true;
      expect(await runBattleSummaryPhase(ranked, 'player')).toBe('风停了。');
      expect(await runBattleSummaryPhase(scene(), 'player')).toBe('风停了。');
      expect(chat.mock.calls.map(([chain, , opts]) => [opts?.promptTask, chain.map(a => a.modelId)])).toEqual([
        ['combatSummary', ['forge', 'backup']],
        ['combatSummary', ['battle']],
      ]);
    } finally {
      chat.mockRestore();
      useSettings.setState({ apiLibrary, apiRoutes });
    }
  });

  it('撤退方即使已从先攻队列移除仍保留在战报，试炼不发润色请求', async () => {
    const state = scene();
    state.order = ['C1'];
    state.participants.B1.left = true;
    state.retreat = true;
    state.training = true;
    const report = buildBattleRecord(state, null);
    expect(report).toMatch(/结果=撤退.*旅人:撤退/);
    expect(buildCombatResultFallback(state, null)).toMatch(/试炼战报.*撤出.*未分胜负/);
    expect(await runBattleSummaryPhase(state, null)).toBe('');
  });

  it('AI 输出含状态写入或截断的推演时保留离线正文', () => {
    expect(cleanCombatSummary('<think_battle>中间内容</think_battle>风停了。')).toBe('风停了。');
    expect(cleanCombatSummary('风停了。<state>HP=0</state>')).toBe('');
    expect(cleanCombatSummary('<think>中间内容')).toBe('');
  });
});
