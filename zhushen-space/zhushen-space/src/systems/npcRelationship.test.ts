import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { lkNpcField, useLocks } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import { useTurnChanges } from '../store/turnChangesStore';
import { buildCast, planCast } from './mvu/cast';
import { parseMvuReply } from './mvu/protocol';
import { prepareMvuSettlement } from './mvu/narrative';
import { mvuGuardMode } from './mvu/guardMode';
import { completeEvolutionCommands } from './evolutionRequest';
import { settleNpcReply } from './npcSettlement';
import { createNpcShortCommands } from './npcShortCommands';
import { parseNpcScene, verifyNpcBlocks } from './npcScene';
import { clearTurnChanges } from './turnChanges';
import { runStateTransaction } from './stateTransaction';
import { TurnSettlement } from './turnSettlement';

const mvuGuardOptions = () => ({ strict: mvuGuardMode() === 'manual', lenient: mvuGuardMode() === 'lenient' });
const roster = () => useNpc.getState().npcs;
const story = '守卫陆明点头，收好你的信件。';
const op = (path: string, value: unknown, op = 'replace') => ({ op, path, value });
const code = (ops: object[]) => '<UpdateVariable><Analysis>Change.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function mv(ops: object[], narrative = story, input = '') {
  const before = buildCast(input).data;
  return planCast(before, parseMvuReply(code(ops), before), narrative);
}
const turn = () => useMisc.getState().turnCount;
const { applyNpcShortCommands } = createNpcShortCommands(turn);
function normal(state: string, narrative = story, upstore = '') {
  const reply = completeEvolutionCommands('<state>' + state + '</state><upstore>' + upstore + '</upstore>',
    '人物演化', false, () => {});
  verifyNpcBlocks(reply);
  return settleNpcReply({ turn: turn(), kind: 'focus', id: 'C1', reply, growth: { narrative }, shortCommands: applyNpcShortCommands });
}
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ worldName: '雁城', turnCount: 7 });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '陆明', onScene: true, trust: 20, corruption: 20, relations: 'B1:陌生;C2:战友' },
    C2: { ...defaultNpcRecord('C2'), name: '罗青', onScene: true, trust: 20 },
  } });
  usePlayer.getState().setProfile({ name: '林枫', repute: { official: 4, folk: 4, shadow: 4, trade: 4 } });
});

afterEach(() => {
  clearTurnChanges();
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

describe.each(['常规', '随正文', '独立', '默认策略'])('%s 关系结算', mode => {
  function run(raw: string, ops: object[], narrative = story) {
    if (mode === '常规') return normal(raw, narrative);
    const update = code(ops);
    const m = mode === '随正文' ? prepareMvuSettlement(narrative + update, {}) :
      prepareMvuSettlement(narrative, { update }, '', [], mode === '默认策略' ? mvuGuardOptions() : undefined);
    expect(m.plan.pending).toBeUndefined();
    new TurnSettlement(turn()).apply(narrative, 'narrative', { mvu: m });
  }
  it('N1 提议 50，实际 +8，原事件再次到达不加分', () => {
    const submit = () => run('character.C1.disp.信任 += 30', [op('/NPC/C1/信任', 50)]);
    submit();
    expect(roster().C1.trust).toBe(28);
    const receipt = useTurnChanges.getState().records.flatMap(r => r.changes).find(c => c.label.includes('信任'));
    expect(receipt).toMatchObject({ before: 20, proposal: 50, after: 28, rule: expect.stringContaining('8') });
    submit();
    expect(roster().C1.trust).toBe(28);
  });
  it.each([
    [story, 20], ['林枫救了陆明。', 20], ['陆明幡然醒悟。', 15],
    ['陆明并没有幡然醒悟。', 20], ['罗青幡然醒悟，陆明只在旁观。', 20],
  ] as const)('N4 沉沦下降单独核对本人条件 %s', (text, result) => {
    run('character.C1.disp.沉沦 -= 5', [op('/NPC/C1/沉沦', 15)], text);
    expect(roster().C1.corruption).toBe(result);
    expect(roster().C1.trust).toBe(20);
  });
  it('N5 好感度有自身上下限，四轴与关系文本不连带变化', () => {
    run('character.C1.stats.favor = 150', [op('/NPC/C1/好感度', 150)]);
    expect(roster().C1).toMatchObject({ favor: 100, trust: 20, relations: 'B1:陌生;C2:战友' });
  });
});

it('N1 正式 delta 重放后仍为 +3，预检不留记录，人物资料不含内部核对字段', () => {
  const update = code([op('/NPC/C1/信任', 3, 'delta')]);
  const initial = roster();
  for (let i = 0; i < 2; i++) {
    const m = prepareMvuSettlement(story, { update }, '', [], mvuGuardOptions());
    expect(m.plan.pending).toBeUndefined();
    if (!i) expect(roster()).toBe(initial);
    new TurnSettlement(turn()).apply(story, 'narrative', { mvu: m });
    expect(roster().C1.trust).toBe(23);
    expect(JSON.stringify(buildCast('').data)).not.toContain('relationshipTurn');
  }
});

it('N2 常规按指令顺序解释绝对值和增量，同一绝对值不会累计', () => {
  normal('character.C1.disp.信任 = 23\ncharacter.C1.disp.trust = 23\ncharacter.C1.disp.trust += 1');
  expect(roster().C1.trust).toBe(24);
});

it('N2 相同业务回调不再加分，新批次累积受限，下一轮有新基准', () => {
  const write = () => normal('character.C1.disp.信任 += 6');
  write();
  write();
  expect(roster().C1.trust).toBe(26);
  mv([op('/NPC/C1/信任', 32)])();
  expect(roster().C1.trust).toBe(28);
  useMisc.getState().setTurnCount(8);
  write();
  expect(roster().C1.trust).toBe(34);
});

it('N2 同轮独立批次各提议 +6，两个阶段的重放不能再次记入', () => {
  const reply = '<state>character.C1.disp.信任 += 6</state><upstore></upstore>';
  const run = () => settleNpcReply({ kind: 'all', turn: turn(), reply, growth: { narrative: story },
    shortCommands: applyNpcShortCommands, inScope: id => id === 'C1', refresh: () => {} });
  run();
  expect(roster().C1.trust).toBe(26);
  normal('character.C1.disp.信任 += 6');
  expect(roster().C1.trust).toBe(28);
  run();
  expect(roster().C1.trust).toBe(28);
});

it('N2 同轮不同输入楼层的 MVU 提议可继续使用剩余额度，重放其中一批不重复', () => {
  const update = code([op('/NPC/C1/信任', 6, 'delta')]);
  const submit = (actionId: number) => {
    const source = { actionId, update };
    const m = prepareMvuSettlement(story, source, '', [], mvuGuardOptions());
    expect(m.plan.pending).toBeUndefined();
    new TurnSettlement(turn()).apply(story, 'narrative', { mvu: m });
  };
  submit(41);
  submit(41);
  expect(roster().C1.trust).toBe(26);
  submit(42);
  submit(41);
  expect(roster().C1.trust).toBe(28);
});

it('N2 事务中断完整回退，检查点恢复后重走同一回合不沿用废弃分支额度', () => {
  const before = roster();
  const write = () => normal('character.C1.disp.信任 += 6');
  expect(() => runStateTransaction('撤回', () => { write(); throw Error('中断'); })).toThrow();
  expect(roster()).toBe(before);
  write();
  expect(roster().C1.trust).toBe(26);
  const after = structuredClone(roster());
  useNpc.setState({ npcs: structuredClone(before) });
  write();
  expect(roster().C1.trust).toBe(26);
  useNpc.setState({ npcs: after });
  write();
  expect(roster().C1.trust).toBe(26);
});

it.each([
  ['林枫救了陆明，罗青在旁观。', 50],
  ['林枫并没有救下陆明。', 28],
  ['罗青看着林枫救下陆明。', 50],
  ['如果林枫救下陆明。', 28],
  ['听说林枫救了陆明。', 28],
  ['罗青回忆林枫昨天救了陆明。', 28],
  ['罗青说：“林枫救下了陆明。”', 28],
] as const)('N3 强事件归属和旁观者 %s', (text, target) => {
  mv([op('/NPC/C1/信任', 80), op('/NPC/C2/信任', 80)], text)();
  expect(roster().C1.trust).toBe(target);
  expect(roster().C2.trust).toBe(28);
});

it('N5 旧式 add 与短指令均受锁保护，迟到的 MVU 预检不能写入', () => {
  const pending = mv([op('/NPC/C1/信任', 25)]);
  for (const field of ['trust', 'favor', 'relations']) useLocks.getState().lock(lkNpcField('C1', field));
  expect(pending).toThrow(/锁定/);
  normal('character.C1.disp.信任 += 30\ncharacter.C1.stats.favor = 25', story,
    'add("C1",{"信任":70,"13":"B1:信赖","15":42})');
  expect(roster().C1).toMatchObject({ trust: 20, favor: 0, relations: 'B1:陌生;C2:战友' });
});

it.each(['常规', 'MVU'])('N5 %s 关系文本保留未提及的关系，不补造数值', mode => {
  if (mode === '常规') normal('', story, 'add("C1",{"13":"B1:愿意交谈"})');
  else mv([op('/NPC/C1/关系', 'B1:愿意交谈')])();
  expect(roster().C1).toMatchObject({ trust: 20, favor: 0, relations: 'B1:愿意交谈;C2:战友' });
});

it('N5 同名无法判断人物时不自动复用首个编号，不借同名放宽上限', () => {
  useNpc.getState().upsertNpc('C1', { mvuUid: 'char_001' });
  useNpc.getState().upsertNpc('C2', { mvuUid: 'char_002', name: '陆明' });
  const old = roster();
  expect(() => parseNpcScene('<state>npc.C3 = {n:"陆明"}</state>', old, old)).toThrow(/同名|歧义/);
  expect(() => mv([op('/NPC/陆明/信任', 50)])).toThrow(/多个|同名|歧义/);
  mv([op('/NPC/C1/信任', 50)], '林枫救了陆明。')();
  expect([roster().C1.trust, roster().C2.trust]).toEqual([28, 20]);
});

it('N5 同名土著来自不同世界，人物更新不能跨世界或合并', () => {
  useNpc.getState().upsertNpc('C1', { worldName: '雁城', npcTag: '土著' });
  useNpc.getState().upsertNpc('C2', { worldName: '鹿城', npcTag: '土著', name: '陆明', onScene: false });
  expect(Object.keys(roster())).toHaveLength(2);
  applyNpcShortCommands('character.C2.disp.信任 += 5', undefined, story);
  expect(roster().C2.trust).toBe(20);
  expect(() => mv([op('/NPC/C2/信任', 26)])).toThrow();
});

it('N5 旧式 add 也受单轮上限和沉沦下降条件约束', () => {
  normal('', story, 'add("C1",{"信任":70,"沉沦":13,"15":115})');
  expect(roster().C1).toMatchObject({ trust: 28, corruption: 20, favor: 100 });
});

it('N5 玩家在等待时修订信任和关系，迟到回复只更新未改动的好感', () => {
  const prior = { observed: roster() };
  useNpc.getState().upsertNpc('C1', { trust: 16, relations: 'B1:旧友' }, { manual: true });
  const reply = '<state>character.C1.disp.信任 += 4</state><upstore>add("C1",{"13":"B1:路人","15":12})</upstore>';
  settleNpcReply({ kind: 'focus', turn: turn(), id: 'C1', reply, ...prior, shortCommands: applyNpcShortCommands,
    growth: { narrative: story } });
  expect(roster().C1).toMatchObject({ trust: 16, relations: 'B1:旧友', favor: 12 });
});

it('N5 同一角色的一批旧列与短指令提议只结算一次，不执行出现在文字里的伪指令', () => {
  normal('character.C1.disp.信任 += 3', story, 'add("C1",{"信任":23,"13":"B1:朋友"})');
  expect(roster().C1.trust).toBe(23);
  applyNpcShortCommands('<upstore>add("C1",{"13":"character.C1.disp.信任 += 4"})</upstore>', 'C1', story);
  expect(roster().C1.trust).toBe(23);
});

it('N5 同一人物手动修改后重放已成功的业务批次不覆盖玩家修改', () => {
  normal('character.C1.disp.信任 += 6');
  useNpc.getState().upsertNpc('C1', { trust: 16 }, { manual: true });
  normal('character.C1.disp.信任 += 6');
  expect(roster().C1.trust).toBe(16);
});

it('N5 不得将只对另一人说的私话写入本人记忆，明确转告后才可记录', () => {
  const text = '我只对陆明耳语，告知暗号。罗青毫不知情。';
  const entry = op('/NPC/C2/记忆/-', { 内容: '知道暗号。' }, 'insert');
  expect(() => mv([entry], text)).toThrow(/知情/);
  mv([entry], text + '陆明随后告诉罗青暗号。')();
  expect(useCharacters.getState().characters.C2.memory?.shortTerm).toHaveLength(1);
});

it('N5 私下相告不能写入不知情者的常规演化记录或推动数值', () => {
  const text = '我只对罗青耳语，说明暗号。陆明毫不知情。';
  normal('character.C1.disp.信任 += 6', text, 'addMemory("C1",{"content":"知道暗号。"})');
  expect(roster().C1.trust).toBe(20);
  expect(useCharacters.getState().characters.C1?.memory?.shortTerm ?? []).toHaveLength(0);
});

it('N6 只在回忆里提到的已离场人物不被常规 scene 召回', () => {
  useNpc.getState().setScene('C1', false);
  const reply = '<state>scene.C1 = enter</state><upstore></upstore>';
  const scene = parseNpcScene(reply, roster(), roster());
  settleNpcReply({ kind: 'focus', turn: turn(), id: 'C1', reply, scene, shortCommands: applyNpcShortCommands,
    growth: { narrative: '你回忆起了昨天的陆明。' } });
  expect(roster().C1.onScene).toBe(false);
  settleNpcReply({ kind: 'focus', turn: turn(), id: 'C1', reply, scene, shortCommands: applyNpcShortCommands,
    growth: { narrative: '陆明走进客栈。' } });
  expect(roster().C1.onScene).toBe(true);
  expect(roster().C1.trust).toBe(20);
});

it('N6 唯一别名允许按旧编号返场，有歧义即禁止按别名猜测', () => {
  useNpc.getState().upsertNpc('C1', { extra: { 别名: '小陆' }, onScene: false });
  const reply = '<state>npc.C3 = {n:"小陆|男",r:"卫兵"}</state><upstore></upstore>';
  const scene = parseNpcScene(reply, roster(), roster());
  settleNpcReply({ kind: 'focus', turn: turn(), id: 'C1', reply, scene, shortCommands: applyNpcShortCommands,
    growth: { narrative: '小陆走进客栈。' } });
  expect(roster().C1).toMatchObject({ onScene: true, trust: 20, name: '陆明' });
  expect(roster().C3).toBeUndefined();
  useNpc.getState().upsertNpc('C2', { extra: { 化名: '小陆' } });
  expect(() => parseNpcScene(reply, roster(), roster())).toThrow(/歧义/);
});

it('N6 只按本地声誉建立初印象，正式返场恢复旧关系，回忆不会让离场者返场', () => {
  mv([op('/NPC/邱远', { 身份: '卫兵' }, 'insert')], '邱远走进大厅。')();
  expect(roster().C3).toMatchObject({ trust: 14, respect: 32 });
  mv([op('/NPC/C3/在场', false)], '邱远转身离开。')();
  expect(() => mv([op('/NPC/C3/在场', true)], '林枫回忆起了邱远。', '邱远')).toThrow(/返场/);
  expect(roster().C3.onScene).toBe(false);
  mv([op('/NPC/C3/在场', true)], '邱远走进大厅。', '邱远')();
  expect(roster().C3).toMatchObject({ onScene: true, trust: 14, respect: 32 });
  expect(Object.keys(roster())).toHaveLength(3);
});
