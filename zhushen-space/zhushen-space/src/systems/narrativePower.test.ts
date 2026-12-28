import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCombat } from '../store/combatStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useVariableMode } from '../store/variableMode';
import { blankForm, emptyPower } from './powerRules';
import { buildPlayerCoreInjection } from './promptInjections';
import { findMvuPrompt, insertMvuPrompt, mvuStoryMessages, prepareMvuSettlement } from './mvu/narrative';
import { buildResources, planResources } from './mvu/resources';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';

const power = () => useResource.getState().power!;
const energy = () => useResource.getState().resources.map(r => r.cur);
const reply = (ops: object[]) => '<UpdateVariable><Analysis>One action.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const set = (id: string, value: unknown, field = '当前值') => ({ op: 'replace', path: '/能量条/' + id + '/' + field, value });

beforeEach(() => {
  useMisc.setState({ turnCount: 5 });
  usePlayer.getState().setProfile({ name: '青禾' });
  const f = { ...blankForm('fire'), id: 'f1', name: '烛影', appearance: '金色面甲', duration: 3, upkeep: 7, cooldown: 2 };
  useResource.setState({
    resources: [
      { id: 'fire', name: '烛火', cur: 40, max: 60 },
      { id: 'ice', name: '霜寒', cur: 5, max: 10, localOnly: true },
      { id: 'day', name: '月华', cur: 3, max: 10, perStory: 2 },
      { id: 'dust', name: '砂砾', cur: 7, max: 10 },
      { id: 'hidden', name: '藏锋', cur: 4, max: 5, inject: false },
    ],
    power: { ...emptyPower(), forms: [f], activeId: 'f1', log: ['藏锋不能泄露'] },
  });
});
afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useResource.setState(useResource.getInitialState());
  useGame.setState(useGame.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCombat.setState(useCombat.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useTurnChanges.getState().clear();
  localStorage.clear();
});

it('普通、合并和独立 MVU 各注入一次当前形态。隐藏条不泄露，只有开放的条显示写入指令', () => {
  const core = buildPlayerCoreInjection();
  expect(core[0].content).toContain('金色面甲');
  expect(core[0].content).toContain('res.B1.dust');
  expect(core[0].content).not.toMatch(/藏锋|res\.B1\.(?:hidden|fire|ice|day)/);
  useVariableMode.getState().setMode('mvu');
  for (const split of [true, false]) {
    const messages = insertMvuPrompt([...core, { role: 'user', content: '抬手' }], '抬手', split);
    const prompt = findMvuPrompt(messages)!;
    const story = split ? mvuStoryMessages(messages, prompt) : messages;
    for (const text of [story.map(m => m.content).join('\n'), prompt]) {
      expect(text.match(/当前形态 烛影/g)).toHaveLength(1);
      expect(text).toContain('_当前值只读');
      expect(text).not.toMatch(/藏锋|res\.B1\.|<行动前能量>|<state>/);
    }
  }
});

it('剧情和主角演化对同一条资源只记一次，活动条、每回合自动增长和玩家只读条由本地负责', () => {
  const book = new TurnSettlement(5);
  const text = '<state>\nres.B1.fire -= 7\nres.ice = 8\nres.B1.day += 2\nres.B1.dust -= 1\nres.hidden = 0\n</state>';
  book.apply(text, 'narrative', { storyAction: true });
  expect(energy()).toEqual([33, 5, 5, 6, 4]);
  expect(power()).toMatchObject({ elapsed: 1, lastStory: 5 });
  expect(useTurnChanges.getState().records.some(r => r.status === 'skipped' && r.reason?.includes('本地规则'))).toBe(true);
  book.apply(text, 'player-phase');
  book.apply(text, 'narrative', { storyAction: true });
  expect(energy()).toEqual([33, 5, 5, 6, 4]);
  expect(power().elapsed).toBe(1);
});

it('形态到期后本轮演化不再扣维持费，下一回合可重新接管，未注入能量不进模型凭据', () => {
  useResource.setState({
    power: { ...power(), elapsed: 2 },
    resources: useResource.getState().resources.map(r => r.id === 'hidden' ? { ...r, perStory: -1 } : r),
  });
  const book = new TurnSettlement(5);
  book.apply('解除烛影。', 'narrative', { storyAction: true });
  expect(power().activeId).toBe('');
  expect(book.brief()).not.toContain('藏锋');
  book.apply('<state>res.B1.fire -= 7</state>', 'player-phase');
  expect(energy()[0]).toBe(33);
  useMisc.setState({ turnCount: 6 });
  new TurnSettlement(6).apply('<state>res.B1.fire -= 7</state>', 'narrative', { storyAction: true });
  expect(energy()[0]).toBe(26);
});

it('MVU 跳过本地能量改值并回执，正文仍能更新其他条目，控制权中途变更不得覆盖', () => {
  const mvu = prepareMvuSettlement('施展烛影。', { update: reply([set('fire', 30), set('ice', 4), set('day', 5), set('dust', 6)]) });
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(5).apply('施展烛影。', 'narrative', { mvu, storyAction: true });
  expect(energy()).toEqual([33, 5, 5, 6, 4]);
  expect(mvu.receipt?.checks.filter(s => s.includes('本地规则'))).toHaveLength(3);
  expect(mvu.receipt?.changes.join('')).toMatch(/砂砾 -1/);
  const { data } = buildResources();
  expect(data._力量体系).toContain('烛影');
  const next = structuredClone(data);
  next.能量条.dust.当前值 = 2;
  const apply = planResources(data, next);
  useResource.setState({ power: { ...power(), forms: [{ ...power().forms[0], fuel: 'dust' }] } });
  expect(apply).toThrow('已变更');
  expect(energy()).toEqual([33, 5, 5, 6, 4]);
});

it('更改定义、改隐藏条、伪造力量体系或非法值时整批待核对，不扣维持费', () => {
  for (const bad of [set('ice', 99, '上限'), set('hidden', 0), set('fire', '错误'), set('dust', '无效'),
    { op: 'replace', path: '/_力量体系', value: '失效' }]) {
    const mvu = prepareMvuSettlement('抬手。', { update: reply([set('fire', 1), set('dust', 1), bad]) }, '', [], { strict: true });
    expect(mvu.plan.pending).toBeTruthy();
    new TurnSettlement(5).apply('抬手。', 'narrative', { mvu, storyAction: true });
    expect(energy()).toEqual([40, 5, 3, 7, 4]);
    expect(power().elapsed).toBe(0);
  }
});

it('明确的能量数值越界时限至上限，保留回执，维持费只扣一次', () => {
  const mvu = prepareMvuSettlement('抬手。', { update: reply([set('fire', 1), set('dust', 1), set('dust', 99)]) });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.repairs?.join()).toMatch(/99 → 10.*上限/);
  new TurnSettlement(5).apply('抬手。', 'narrative', { mvu, storyAction: true });
  expect(energy()).toEqual([33, 5, 5, 10, 4]);
});

it('补档和战斗不计剧情回合。外层事务失败完整回滚，正式重算按恢复后的回合记一次', () => {
  const mvu = prepareMvuSettlement('抬手。', { update: reply([]) });
  new TurnSettlement(5).apply('抬手。', 'narrative', { mvu });
  useCombat.setState({ battle: { ...useCombat.getState().battle, active: true } });
  new TurnSettlement(5).apply('抬手。', 'narrative', { storyAction: true });
  useCombat.setState(useCombat.getInitialState());
  expect(power().elapsed).toBe(0);
  const book = new TurnSettlement(5);
  expect(() => runStateTransaction('外层回滚', () => {
    book.apply('抬手。', 'narrative', { storyAction: true });
    expect(power().elapsed).toBe(1);
    throw Error('撤回');
  })).toThrow();
  expect(energy()).toEqual([40, 5, 3, 7, 4]);
  expect(power().lastStory).toBeUndefined();
  expect(book.brief()).not.toContain('力量体系已结算');
  // 重放按恢复后的快照重新规划，不能复用已提交的写入闭包。
  const roll = prepareMvuSettlement('抬手。', { update: reply([]) });
  roll.plan.reroll = true;
  book.apply('抬手。', 'narrative', { storyAction: true, mvu: roll });
  new TurnSettlement(5).apply('抬手。', 'narrative', { storyAction: true });
  expect(energy()).toEqual([33, 5, 5, 7, 4]);
  expect(power().elapsed).toBe(1);
});
