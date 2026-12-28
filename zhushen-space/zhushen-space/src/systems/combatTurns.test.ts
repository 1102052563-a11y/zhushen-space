import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCombat, type BattleState, type Combatant, type Side, type CombatStatBlock } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { useResource } from '../store/resourceStore';
import { useCharacters, type Skill } from '../store/characterStore';
import { useMp } from '../store/multiplayerStore';
import { useGame } from '../store/gameStore';
import { blankForm, emptyPower, type PowerForm } from './powerRules';
import { preparedCombatHand, switchCombatForm } from './combatPower';
import { combatPower, previewAction, previewTargets, statusForecast, settleAction } from './combatEngine';
import { pickEnemyAction } from './enemyAI';
import { useNpc } from '../store/npcStore';
import { applyCombatHand } from './combatTurns';
import { restoreCombatHand, type CombatUndo } from './combatUndo';

const mkC = (id: string, side: Side, curHp: number, extra: Partial<Combatant> = {}): Combatant =>
  ({ id, side, initiative: 10, curHp, curEp: 50, curShield: 0, maxShield: 0, status: [], cooldowns: {}, ...extra });

const mkB = (name: string, side: Side, maxEp = 100): CombatStatBlock =>
  ({ side, name, attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 10 }, level: 1, tier: '一阶', bioStrength: 'T2', patk: 20, pdef: 10, matk: 15, mdef: 10, maxHp: 200, maxEp });

const mkState = (cs: Combatant[], blocks: Record<string, CombatStatBlock> = {}) => ({
  active: true, battleId: 't', stage: 'awaiting_player', round: 1, turn: 0,
  order: cs.map((c) => c.id),
  participants: Object.fromEntries(cs.map((c) => [c.id, c])),
  initialState: blocks, context: { reason: '', location: '', endConditions: [], playerTeam: ['B1'], enemyTeam: ['C1'] }, log: [], transientEntities: {},
  activeArrays: [], endReason: null, victor: null,
}) as BattleState;

const baselines = [useCombat, useItems, useResource, useCharacters, useNpc, useMp, useGame].map(store => {
  const original = store.getState();
  return () => store.setState(original as never, true);
});
let hand: CombatUndo;
beforeEach(() => {
  const battle = mkState([mkC('B1', 'player', 60), mkC('C1', 'enemy', 180)], {
    B1: mkB('旅人', 'player'), C1: mkB('哨兵', 'enemy'),
  });
  hand = { battle, reverse: [] };
  useCombat.getState().setBattle(battle);
  useResource.setState({ resources: [{ id: 'rage', name: '怒气', cur: 20, combat: { onTurn: 3 } }] });
  useItems.setState({ items: [] });
  useItems.getState().addItem({ id: 'heal', name: '治疗药水', quantity: 1, category: '消耗品', gradeDesc: '白色',
    effect: '恢复生命值 50 点', equipped: false, tags: [] });
});
afterEach(() => { vi.restoreAllMocks(); baselines.forEach(reset => reset()); });
const rage = () => useResource.getState().resources[0].cur;
const battle = () => useCombat.getState().battle;
const inventory = () => useItems.getState().items;
const drink = () => applyCombatHand(hand.battle, 'B1', { kind: 'item', itemId: 'heal', targetIds: ['B1'] }, hand);

describe('战斗出手和整手撤销', () => {
  it('重连中不接管战斗，来宾恢复连接也不能在本地结算房主的出手', () => {
    useMp.setState({ status: 'connecting', role: 'player' });
    drink();
    expect(battle()).toBe(hand.battle);
    useMp.setState({ status: 'connected' });
    drink();
    expect(battle()).toBe(hand.battle);
    expect(inventory()).toHaveLength(1);
    useMp.setState({ status: 'connecting', role: 'host' });
    drink();
    expect(battle()).toBe(hand.battle);
    useMp.setState({ status: 'connected' });
    drink();
    expect(inventory()).toHaveLength(0);
    expect(battle()).not.toBe(hand.battle);
  });
  it('最后一瓶药用完，撤销时原位置恢复且不移除新物品，重复点击无效', () => {
    const original = inventory()[0];
    drink();
    expect(inventory()).toEqual([]);
    expect(rage()).toBe(23);
    useItems.setState({ items: [{ ...original, id: 'other' }] });
    expect(restoreCombatHand(hand)).toBe(hand.battle);
    expect(inventory()[0]).toEqual(original);
    expect(inventory().map(x => x.id)).toEqual(['heal', 'other']);
    expect(rage()).toBe(20);
    expect(restoreCombatHand(hand)).toBeUndefined();
  });
  it('玩家出手后敌人用药，撤销时一并还原', () => {
    useNpc.getState().upsertNpc('C1', { name: '哨兵', items: [{ ...inventory()[0], id: 'npc-heal' }] });
    const before = useNpc.getState().npcs.C1.items;
    drink();
    applyCombatHand(battle(), 'C1', { kind: 'item', itemId: 'npc-heal', targetIds: ['C1'] }, hand);
    expect(useNpc.getState().npcs.C1.items).toEqual([]);
    restoreCombatHand(hand);
    expect(useNpc.getState().npcs.C1.items).toEqual(before);
    expect(inventory()).toHaveLength(1);
    expect(battle().log).toEqual([]);
  });
  it('技能扣除怒气再获得回合奖励，撤销还原出手前的值', () => {
    useCharacters.setState({ characters: { B1: { id: 'B1', skills: [{ id: 'rage-skill', name: '连斩', level: '入门',
      effect: '攻击', desc: '消耗怒气', addedAt: 1, numeric: { kind: 'skill',
      resCost: { id: 'rage', amount: 8 }, combat: { cost: 0, target: 'enemy', effects: [{ tag: 'deal', mult: 1 }] },
    } }], traits: [] } } });
    applyCombatHand(battle(), 'B1', { kind: 'skill', skillId: 'rage-skill', targetIds: ['C1'] }, hand);
    expect(rage()).toBe(15);
    restoreCombatHand(hand);
    expect(rage()).toBe(20);
  });
  it('重复的旧行动和战斗外传入的敌方行动都不能扣药', () => {
    applyCombatHand(hand.battle, 'C1', { kind: 'defend', targetIds: [] }, hand);
    expect(battle()).toBe(hand.battle);
    expect(battle().log).toEqual([]);
    drink();
    const first = battle();
    drink();
    expect(battle()).toBe(first);
    expect(battle().log).toHaveLength(1);
    expect(rage()).toBe(23);
  });
  it('扣药失败不推进，重试只记一次', () => {
    vi.spyOn(useItems.getState(), 'consumeItem').mockImplementationOnce(() => {});
    expect(drink).toThrow();
    expect(battle()).toBe(hand.battle);
    expect(useCombat.getState().undoSnapshot).toBeNull();
    expect(rage()).toBe(20);
    drink();
    expect(inventory()).toHaveLength(0);
    expect(battle().log).toHaveLength(1);
  });
  it('撤销发现物品已经在其他地方改变，保留最新物品、战况和能量', () => {
    const item = inventory()[0];
    drink();
    const after = battle();
    useItems.setState({ items: [{ ...item, quantity: 9 }] });
    expect(() => restoreCombatHand(hand)).toThrow();
    expect(battle()).toBe(after);
    expect(inventory()[0].quantity).toBe(9);
    expect(rage()).toBe(23);
  });
  it('切换战斗后无法使用上一场的撤销快照', () => {
    drink();
    useCombat.getState().setBattle({ ...hand.battle, battleId: 'new' });
    expect(restoreCombatHand(hand)).toBeUndefined();
    expect(battle().battleId).toBe('new');
    expect(inventory()).toHaveLength(0);
  });
});

function configureForm(overrides: Partial<PowerForm> = {}, active = false) {
  const form: PowerForm = {
    ...blankForm('rage'), id: 'ember', name: '余烬', attackPct: 50, defensePct: 100,
    cost: 5, upkeep: 4, duration: 2, cooldown: 3, skills: ['cut'], ...overrides,
  };
  const power = { ...emptyPower(), forms: [form], activeId: active ? form.id : '' };
  useResource.setState({ power });
  return power;
}
function bindSkill(name = '斩击') {
  const skill: Skill = {
    id: 'cut', name, level: '入门', effect: '攻击', desc: '消耗怒气', addedAt: 1,
    numeric: {
      kind: 'skill', resCost: { id: 'rage', amount: 8 },
      combat: { cost: 20, target: 'enemy', effects: [{ tag: 'deal', mult: 1 }] },
    },
  };
  useCharacters.setState({ characters: { B1: { id: 'B1', skills: [skill], traits: [] } } });
  return skill;
}
const cast = () => settleAction({ state: battle(), actorId: 'B1', kind: 'skill', skillId: 'cut', targetIds: ['C1'] });
const attack = (actorId: string, target: string) => settleAction({ state: battle(), actorId, kind: 'attack', targetIds: [target] });
const powerNow = () => useResource.getState().power;

describe('单机对战与形态联动', () => {
  function enableDuel() {
    battle().rules='duel-v2';
    for (const b of Object.values(battle().initialState)) b.duel=true;
  }
  it('未开启形态时无法偷用专属减益，开启后施放和整手撤销一起恢复', () => {
    enableDuel();
    const skill:Skill={id:'cut',name:'挫刃',skillType:'主动',level:'入门',desc:'',effect:'降低敌人30%攻击力，持续2回合',addedAt:1};
    useCharacters.setState({characters:{B1:{id:'B1',skills:[skill],traits:[]}}});
    const original=configureForm();
    const before=battle();
    const apply=()=>applyCombatHand(battle(),'B1',{kind:'skill',skillId:skill.id,targetIds:['C1']},preparedCombatHand(battle()));
    expect(statusForecast(before,'B1','C1',skill)).toEqual([]);
    apply();
    expect(battle()).toBe(before);
    expect(switchCombatForm(before,'ember')).toBe('');
    const prep=preparedCombatHand(battle());
    expect(statusForecast(battle(),'B1','C1',skill)).toMatchObject([{tag:'atkDown',chance:1}]);
    expect(rage()).toBe(15);
    apply();
    expect(battle().participants.C1.status[0]?.combat?.atkMult).toBe(-.3);
    expect(battle().participants.C1.curHp).toBe(180);
    expect(restoreCombatHand(prep)).toBe(before);
    expect(powerNow()).toEqual(original);
    expect(rage()).toBe(20);
  });
  it('招式及命中被动多次预览都不支付怒气，实战只扣一次',()=>{
    enableDuel();
    const skill=bindSkill();
    configureForm({},true);
    battle().initialState.B1.specials=[{name:'腐败之触',key:'rot',rule:{kind:'status',trigger:'onHit',effect:{tag:'corrosion'}}}];
    for(let i=0;i<3;i++){
      expect(statusForecast(battle(),'B1','C1',skill)).toMatchObject([{tag:'corrosion',nextStacks:1}]);
      expect(previewTargets(battle(),'B1','C1',skill)[0]?.hpLoss).toBeGreaterThan(0);
    }
    expect(rage()).toBe(20);
    expect(battle().participants.C1.status).toEqual([]);
    expect(cast().state.participants.C1.status[0]?.combat?.tag).toBe('corrosion');
    expect(rage()).toBe(12);
  });
  it('临时演练忽略主存档的形态',()=>{
    enableDuel();
    configureForm({},true);
    expect(combatPower(battle())).toBeDefined();
    battle().training=true;
    expect(combatPower(battle())).toBeUndefined();
  });
});

describe('战斗形态、技能门槛与能量结算', () => {
  it.each(['斩击', '蓄力斩击', '火焰领域'])('%s 蓝量不足时不扣能量，预估与实际均回退到无爆发普攻', name => {
    const skill = bindSkill(name);
    battle().participants.B1.curEp = 1;
    const basic = previewAction(battle(), 'B1', 'C1');
    expect(previewAction(battle(), 'B1', 'C1', skill)).toEqual(basic);
    const out = cast();
    expect(out.state.participants.C1.curHp).toBe(180 - basic!.total);
    expect(out.state.participants.B1.curEp).toBe(1);
    expect(out.logLines.join('')).toContain('法力不足');
    expect(out.logLines.join('')).not.toContain('爆发态');
    expect(rage()).toBe(20);
    expect(pickEnemyAction(battle(), 'B1').kind).toBe('attack');
  });
  it('形态改变主角物理攻防，敌人不获加成，伤害与预估一致', () => {
    const beforeAttack = previewAction(battle(), 'B1', 'C1')!.total;
    const beforeHit = previewAction(battle(), 'C1', 'B1')!.total;
    configureForm({}, true);
    const dealt = previewAction(battle(), 'B1', 'C1')!.total;
    const taken = previewAction(battle(), 'C1', 'B1')!.total;
    expect(dealt).toBeGreaterThan(beforeAttack);
    expect(taken).toBeLessThan(beforeHit);
    expect(attack('B1', 'C1').state.participants.C1.curHp).toBe(180 - dealt);
    expect(attack('C1', 'B1').state.participants.B1.curHp).toBe(60 - taken);
    useMp.setState({ status: 'connected', role: 'host' });
    expect(previewAction(battle(), 'B1', 'C1')!.total).toBe(beforeAttack);
    expect(previewAction(battle(), 'C1', 'B1')!.total).toBe(beforeHit);
    applyCombatHand(battle(), 'B1', { kind: 'attack', targetIds: ['C1'] }, hand);
    expect(powerNow()?.elapsed).toBe(0);
    expect(rage()).toBe(23);
  });
  it('形态专属技自动和手动都校验，开启后才扣费并享受形态与爆发', () => {
    configureForm();
    const skill = bindSkill('魔法斩');
    expect(pickEnemyAction(battle(), 'B1').kind).toBe('attack');
    expect(cast().logLines.join('')).toContain('未开启专属形态');
    expect(previewAction(battle(), 'B1', 'C1', skill)).toEqual(previewAction(battle(), 'B1', 'C1'));
    expect(rage()).toBe(20);
    expect(switchCombatForm(battle(), 'ember')).toBe('');
    expect(pickEnemyAction(battle(), 'B1').skillId).toBe('cut');
    const preview = previewAction(battle(), 'B1', 'C1', skill)!;
    expect(rage()).toBe(15);
    const outcome = cast();
    expect(rage()).toBe(7);
    expect(outcome.state.participants.C1.curHp).toBe(180 - preview.total);
    expect(outcome.state.participants.B1.curEp).toBe(30);
  });
  it('蓄力期间形态消失时技能失效，释放时不重复收取能量', () => {
    configureForm({}, true);
    const skill = bindSkill('蓄力斩');
    const preview = previewAction(battle(), 'B1', 'C1', skill)!;
    const start = cast().state;
    const release = () => settleAction({ state: start, actorId: 'B1', kind: 'charge', targetIds: ['C1'] });
    expect(rage()).toBe(12);
    expect(release().state.participants.C1.curHp).toBe(180 - preview.total);
    expect(rage()).toBe(12);
    configureForm();
    const stopped = release();
    expect(stopped.state.participants.C1.curHp).toBe(180);
    expect(stopped.state.participants.B1.charging).toBeUndefined();
    expect(stopped.state.participants.B1.curEp).toBe(start.participants.B1.curEp);
    useCharacters.setState({ characters: {} });
    const missing = release();
    expect(missing.skipped).toBe(true);
    expect(missing.state.participants.B1.curEp).toBe(start.participants.B1.curEp);
  });
  it('先获得本次怒气再支付维持费，持续结束与冷却、开启动作纳入整手撤销', () => {
    const original = configureForm({ duration: 1, cost: 19 });
    expect(switchCombatForm(battle(), 'ember')).toBe('');
    expect(rage()).toBe(1);
    const prep = preparedCombatHand(battle())!;
    expect(prep.battle).toBe(hand.battle);
    applyCombatHand(battle(), 'B1', { kind: 'attack', targetIds: ['C1'] }, prep);
    expect(rage()).toBe(0);
    expect(powerNow()).toMatchObject({ activeId: '', cooldowns: { ember: 3 } });
    expect(battle().log.at(-1)?.text).toContain('持续结束');
    applyCombatHand(battle(), 'C1', { kind: 'attack', targetIds: ['B1'] }, prep);
    expect(powerNow()?.cooldowns.ember).toBe(3);
    expect(restoreCombatHand(prep)).toBe(hand.battle);
    expect(powerNow()).toEqual(original);
    expect(rage()).toBe(20);
  });
  it('挨打以战斗实时生命自动开启，未出手不计时，撤销恢复能量和形态', () => {
    const original = configureForm({ trigger: 'injury', hpBelow: 20 });
    applyCombatHand(battle(), 'B1', { kind: 'attack', targetIds: ['C1'] }, hand);
    expect(powerNow()?.activeId).toBe('');
    applyCombatHand(battle(), 'C1', { kind: 'attack', targetIds: ['B1'] }, hand);
    expect(powerNow()).toMatchObject({ activeId: 'ember', elapsed: 0 });
    expect(rage()).toBe(18);
    expect(restoreCombatHand(hand)).toBe(hand.battle);
    expect(powerNow()).toEqual(original);
    expect(rage()).toBe(20);
  });
  it('出手前可解除并整组撤销，旧战况、代打、其他角色和联机不能触发切换', () => {
    const original = configureForm();
    const initial = battle();
    useCombat.getState().setConfig({ autoBattle: true });
    expect(switchCombatForm(initial, 'ember')).toBeTruthy();
    useCombat.getState().setConfig({ autoBattle: false });
    useMp.setState({ status: 'connected', role: 'host' });
    expect(switchCombatForm(initial, 'ember')).toBeTruthy();
    useMp.setState({ status: 'idle', role: null });
    useCombat.getState().setBattle({ ...initial, turn: 1 });
    expect(switchCombatForm(battle(), 'ember')).toBeTruthy();
    useCombat.getState().setBattle(initial);
    expect(switchCombatForm(initial, 'ember')).toBe('');
    expect(switchCombatForm(initial, '')).toBeTruthy();
    expect(switchCombatForm(battle(), '')).toBe('');
    expect(powerNow()?.cooldowns.ember).toBe(3);
    expect(restoreCombatHand(preparedCombatHand(battle()))).toBe(initial);
    expect(powerNow()).toEqual(original);
    expect(rage()).toBe(20);
  });
  it('撤销拒绝覆盖战斗外调整过的形态', () => {
    configureForm();
    expect(switchCombatForm(battle(), 'ember')).toBe('');
    const prep = preparedCombatHand(battle());
    const newer = configureForm({ attackPct: 80 });
    expect(() => restoreCombatHand(prep)).toThrow('力量体系已在其他地方改变');
    expect(powerNow()).toBe(newer);
    expect(rage()).toBe(15);
  });
});

describe('血蓝驱动的战斗形态', () => {
  it.each(['@hp', '@ep'])('%s 开启、维持使用战局数值，旧战况和故事血蓝保持原值，整手可撤销', fuel => {
    const original = configureForm({ fuel });
    const story = { ...useGame.getState().player, hp: 2, mp: 1 };
    useGame.setState({ player: story });
    const initial = battle();
    const key = fuel === '@hp' ? 'curHp' : 'curEp';
    const from = initial.participants.B1[key];
    expect(combatPower(initial)?.forms[0].reason).toBe('');
    expect(switchCombatForm(initial, 'ember')).toBe('');
    const ready = battle();
    const prep = preparedCombatHand(ready);
    expect(ready.participants.B1[key]).toBe(from - 5);
    expect(initial.participants.B1[key]).toBe(from);
    expect(ready.log.at(-1)?.text).toContain(fuel === '@hp' ? 'HP 60→55' : 'EP 50→45');
    applyCombatHand(ready, 'B1', { kind: 'attack', targetIds: ['C1'] }, prep);
    expect(battle().participants.B1[key]).toBe(from - 9);
    expect(ready.participants.B1[key]).toBe(from - 5);
    expect(useGame.getState().player).toEqual(story);
    expect(restoreCombatHand(prep)).toBe(initial);
    expect(powerNow()).toEqual(original);
    expect(battle().participants.B1).toMatchObject({ curHp: 60, curEp: 50 });
  });
  it.each(['@hp', '@ep'])('%s 战斗资源不足时即使故事血蓝充足也拒绝开启', fuel => {
    const initial = battle();
    const original = configureForm({ fuel, cost: 70, upkeep: 0 });
    useGame.setState({ player: { ...useGame.getState().player, hp: 100, mp: 100, maxHp: 100, maxMp: 100 } });
    const reason = combatPower(initial)?.forms[0].reason;
    expect(reason).toBeTruthy();
    expect(switchCombatForm(initial, 'ember')).toBe(reason);
    expect(battle()).toBe(initial);
    expect(powerNow()).toBe(original);
  });
  it('生命维持费超过可用值时至少保留一点生命，撤销后生命和冷却同时恢复', () => {
    const original = configureForm({ fuel: '@hp', upkeep: 80 }, true);
    applyCombatHand(battle(), 'B1', { kind: 'attack', targetIds: ['C1'] }, hand);
    expect(battle().participants.B1.curHp).toBe(1);
    expect(powerNow()?.activeId).toBe('');
    expect(restoreCombatHand(hand)).toBe(hand.battle);
    expect(battle().participants.B1.curHp).toBe(60);
    expect(powerNow()).toEqual(original);
  });
  it('敌方攻击触发受伤变身，按受击后的生命扣除启动费，当前不收维持费', () => {
    const original = configureForm({ fuel: '@hp', trigger: 'injury', hpBelow: 20 });
    applyCombatHand(battle(), 'B1', { kind: 'attack', targetIds: ['C1'] }, hand);
    const damage = previewAction(battle(), 'C1', 'B1')!.total;
    applyCombatHand(battle(), 'C1', { kind: 'attack', targetIds: ['B1'] }, hand);
    expect(battle().participants.B1.curHp).toBe(60 - damage - 5);
    expect(powerNow()).toMatchObject({ activeId: 'ember', elapsed: 0 });
    expect(restoreCombatHand(hand)).toBe(hand.battle);
    expect(powerNow()).toEqual(original);
  });
  it('法力驱动形态与技能共用当前蓝量，先付技能再结算维持费', () => {
    configureForm({ fuel: '@ep' });
    bindSkill();
    expect(switchCombatForm(battle(), 'ember')).toBe('');
    const prep = preparedCombatHand(battle());
    applyCombatHand(battle(), 'B1', { kind: 'skill', skillId: 'cut', targetIds: ['C1'] }, prep);
    expect(battle().participants.B1.curEp).toBe(50 - 5 - 20 - 4);
    expect(rage()).toBe(20 - 8 + 3);
    expect(restoreCombatHand(prep)).toBe(hand.battle);
    expect(rage()).toBe(20);
  });
});
