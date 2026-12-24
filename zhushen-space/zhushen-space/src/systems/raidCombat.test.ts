import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useCombat, type BattleState } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { useSkillTree } from '../store/skillTreeStore';
import * as api from './apiChat';
import { checkEnd, settleAction, tickRoundStart } from './combatEngine';
import { settleRaid } from './combatSettlement';
import { mpClient } from './mpClient';
import * as pending from './mpPendingRewards';
import { generateRaidBoss, type RaidBoss } from './raidBoss';
import type { RaidDungeon } from './raidBoss';
import { createRaidCombat, type RaidCombatContext } from './raidCombat';
import { generateRaidLoot, generateRaidReward } from './raidLoot';
import { runStateTransaction } from './stateTransaction';

const settings = useSettings.getState();
const items = useItems.getState();
const tree = useSkillTree.getState();
const characters = useCharacters.getState();
const battle = () => useCombat.getState().battle;
const host = { roomId: 'abc', name: '队伍', hostId: 'P1', hostName: '队长', maxSeats: 4, status: 'playing' };
const guest = { seatId: 'seat2', playerId: 'P2', name: '队友' };
function boss(extra: Partial<RaidBoss> = {}): RaidBoss {
  return { ...generateRaidBoss('normal', { name: '试炼', affixes: ['tough'] }), ...extra };
}

function runtime() {
  const ctx: RaidCombatContext = {
    combatDrivingRef: { current: true }, combatFinishingRef: { current: true },
    raidRef: { current: null }, currentEncounterRef: { current: null }, raidGenerationRef: { current: 0 },
    raidRollsRef: { current: {} }, appliedRewardRef: { current: {} },
    finishBattle: vi.fn(), setGenError: vi.fn(),
  };
  return { ctx, ...createRaidCombat(ctx) };
}

function update(change: (state: BattleState) => void) {
  const draft = structuredClone(battle());
  change(draft);
  useCombat.getState().setBattle(draft);
}

beforeEach(() => {
  vi.spyOn(mpClient, 'relay').mockReturnValue(true);
  vi.spyOn(pending, 'recordMpReward').mockImplementation(() => {});
  useSettings.setState({ apiRoutes: {}, textUseSharedApi: true, api: { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock' } });
  useMp.getState().reset();
  useMp.setState({ room: host, role: 'host', status: 'connected' });
  useCombat.getState().exitCombat();
  useItems.getState().clearAll();
  useCharacters.setState({ characters: {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useSettings.setState(settings);
  useItems.setState(items);
  useSkillTree.setState(tree);
  useCharacters.setState(characters);
  useCombat.getState().exitCombat();
  useMp.getState().reset();
});

describe('开战和回合归属', () => {
  it('普通联机战也先注入来宾技能，开战清理上一局的撤销和副本标记', () => {
    useMp.setState({ seats: [guest], cards: [{ ...guest, snapshot: {
      skills: [{ name: '穿甲', combat: { passive: { pierce: 0.35 } } }],
    } }] });
    const raid = runtime();
    raid.ctx.raidRef.current = { boss: boss(), phase: 1 };
    raid.ctx.currentEncounterRef.current = { encId: 'ice', kind: 'dragon' };
    useCombat.setState({ undoSnapshot: battle(), apiBusy: true, selectedTargetIds: ['BOSS'] });
    raid.startCombatWithSelection({ enemyIds: ['C1'], allyIds: [] });
    expect(battle().initialState.MP_seat2.passive?.pierce).toBeCloseTo(0.35);
    expect(raid.ctx.raidRef.current).toBeNull();
    expect(raid.ctx.currentEncounterRef.current).toBeNull();
    expect(raid.ctx.combatDrivingRef.current || raid.ctx.combatFinishingRef.current).toBe(false);
    expect(useCombat.getState()).toMatchObject({ undoSnapshot: null, apiBusy: false, selectedTargetIds: [] });
    const active = battle();
    raid.startRaidCombat(boss());
    expect(battle()).toBe(active);
  });

  it('副本主目标锁血，副本失败后不重新开战', () => {
    const r = runtime();
    r.startRaidDungeon('normal');
    r.startDungeonEncounter('bakal');
    expect(battle().active).toBe(false);
    useMp.setState({ raidDungeon: { ...useMp.getState().raidDungeon, dread: 99 } });
    r.startDungeonEncounter('ice');
    expect(r.raidRoundTick()).toBe(true);
    expect(r.ctx.finishBattle).toHaveBeenCalledWith('enemy');
    expect(useMp.getState().raidDungeon.stage).toBe('failed');
    useCombat.getState().exitCombat();
    r.startDungeonEncounter('poison');
    expect(battle().active).toBe(false);
  });

  it('多阶段换招、召唤仅执行一次，回退快照不被污染', () => {
    const r = runtime();
    r.startRaidCombat(generateRaidBoss('nightmare', { affixes: ['enrage', 'shield', 'tough'] }));
    update(b => { b.participants.BOSS.curHp = 1; });
    const previous = battle();
    expect(r.checkRaidPhase()).toBe(true);
    expect(r.checkRaidPhase()).toBe(true);
    expect(r.checkRaidPhase()).toBe(false);
    expect(battle().order.filter(id => id.startsWith('ADD_'))).toHaveLength(1);
    expect(battle().raid?.progress.phase).toBe(2);
    expect(previous.raid?.progress.phase).toBe(0);
    expect(previous.order).toHaveLength(2);
  });

  it('撤销后一并恢复本场技能组和同一副本的恐惧值', () => {
    const r = runtime();
    r.startRaidDungeon('normal');
    r.startDungeonEncounter('ice');
    r.raidRoundTick();
    const first = battle();
    const skills = useCharacters.getState().characters.BOSS.skills;
    const dread = useMp.getState().raidDungeon.dread;
    update(b => { b.round++; b.participants.BOSS.curHp = 1; });
    expect(r.checkRaidPhase()).toBe(true);
    r.raidRoundTick();
    expect(useMp.getState().raidDungeon.dread).toBeGreaterThan(dread);
    expect(useCharacters.getState().characters.BOSS.skills).not.toEqual(skills);
    useCombat.getState().setBattle(first);
    expect(r.checkRaidPhase()).toBe(false);
    expect(r.raidRoundTick()).toBe(false);
    expect(useCharacters.getState().characters.BOSS.skills).toEqual(skills);
    expect(useMp.getState().raidDungeon.dread).toBe(dread);
  });

  it('回合首位被燃域击倒时跳过，同时存储回合进度以防重复扣血', () => {
    useMp.setState({ seats: [guest], cards: [{ ...guest, snapshot: { maxHp: 400 } }] });
    const r = runtime();
    r.startRaidCombat(boss({ affixes: ['burn'] }));
    update(b => { b.participants.B1.curHp = 1; b.order = ['B1', 'BOSS', 'MP_seat2']; });
    expect(r.raidRoundTick()).toBe(true);
    expect(battle().participants.B1.curHp).toBe(0);
    expect(battle().order[battle().turn]).toBe('BOSS');
    const snapshot = JSON.parse(JSON.stringify(battle()));
    useCombat.getState().setBattle(snapshot);
    const restored = runtime();
    expect(restored.raidRoundTick()).toBe(false);
    expect(restored.ctx.raidRef.current?.marked).toEqual({ id: 'MP_seat2', round: 1 });
    expect(battle()).toEqual(snapshot);
  });

  it('已离开的点名对象不再受伤', () => {
    const r = runtime();
    r.startRaidCombat(boss());
    r.raidRoundTick();
    const hp = battle().participants.B1.curHp;
    update(b => { b.round++; b.participants.B1.left = true; });
    r.raidRoundTick();
    expect(battle().participants.B1.curHp).toBe(hp);
    expect(battle().raid?.progress.marked).toBeUndefined();
  });
});

describe('护甲和破防', () => {
  it('核心未破时致命一击不能提前胜利，破防最后一轮的伤害不会被新护甲抵消', () => {
    const r = runtime();
    r.startRaidCombat(boss({ breakArmor: 1, maxHp: 100 }));
    r.raidRoundTick();
    update(b => { b.initialState.B1.patk = 9999; });
    const action = settleAction({ state: battle(), actorId: 'B1', kind: 'attack', targetIds: ['BOSS'] });
    expect(action.state.participants.BOSS.raidArmorDamage).toBeGreaterThanOrEqual(100);
    expect(action.defeated).not.toContain('BOSS');
    expect(checkEnd(action.state)).toBeNull();
    useCombat.getState().setBattle(action.state);
    update(b => { b.round++; });
    r.raidRoundTick();
    expect(battle().participants.BOSS.breaking).toBe(true);
    expect(battle().participants.BOSS.raidArmorDamage).toBeUndefined();
    update(b => { b.participants.BOSS.curHp = 57; b.round += 2; });
    r.raidRoundTick();
    expect(battle().participants.BOSS.curHp).toBe(57);
    expect(battle().participants.BOSS.coreArmor).toBe(1);
    expect(battle().participants.BOSS.raidArmorDamage).toBe(0);
  });

  it('持续伤害按顺序破部位，一击只破一个部位，最后一个破坏后转为扣血', () => {
    const r = runtime();
    r.startRaidCombat(boss({ parts: [{ name: '翼', armor: 5, atkCut: 0.25 }, { name: '心脏', armor: 6 }] }));
    r.raidRoundTick();
    const hp = battle().participants.BOSS.curHp;
    const atk = battle().initialState.BOSS.patk;
    function tick() {
      update(b => {
        b.round++;
        b.participants.BOSS.status.push({ id: 'poison', name: '毒', startTurn: b.round, addedAt: 0, durationTurns: 1, combat: { dotPerRound: 20 } });
        tickRoundStart(b);
      });
      r.raidRoundTick();
    }
    tick();
    expect(battle().participants.BOSS.curHp).toBe(hp);
    expect(battle().initialState.BOSS.patk).toBe(Math.round(atk * 0.75));
    expect(battle().participants.BOSS.coreArmor).toBe(6);
    tick();
    expect(battle().participants.BOSS.curHp).toBe(hp);
    expect(battle().participants.BOSS.breaking).toBe(true);
    tick();
    expect(battle().participants.BOSS.curHp).toBeLessThan(hp);
  });
});

describe('讨伐奖励和迟到的回复', () => {
  function bossBattle() {
    const r = runtime();
    r.startRaidDungeon('normal');
    const dj: RaidDungeon = useMp.getState().raidDungeon;
    const dungeon: RaidDungeon = { ...dj, encounters: dj.encounters.map(e => e.kind === 'boss' ? e : { ...e, status: 'cleared' }) };
    useMp.setState({ raidDungeon: dungeon });
    r.startDungeonEncounter(dj.bossId);
    expect(battle().raid?.encounter?.dungeonId).toBe(dungeon.id);
    return {
      dungeon, ctx: { ...r.ctx, applyRaidReward: vi.fn(), postBattleReportToChannel: vi.fn() },
    };
  }

  it.each(['解散', '切房', '换副本', '失败'])('副本%s后旧战斗不发奖、不推进、不发战报', reason => {
    const { dungeon, ctx } = bossBattle();
    if (reason === '解散') useMp.setState({ raidDungeon: null });
    if (reason === '切房') useMp.setState({ room: { ...host, roomId: 'def' } });
    if (reason === '换副本') useMp.setState({ raidDungeon: { ...dungeon, id: 'other' } });
    if (reason === '失败') useMp.setState({ raidDungeon: { ...dungeon, stage: 'failed' } });
    const current = useMp.getState().raidDungeon;
    vi.mocked(mpClient.relay).mockClear();
    settleRaid(battle(), 'player', ctx);
    expect(useMp.getState().raidDungeon).toBe(current);
    expect(mpClient.relay).not.toHaveBeenCalled();
    expect(ctx.applyRaidReward).not.toHaveBeenCalled();
    expect(ctx.postBattleReportToChannel).not.toHaveBeenCalled();
    expect(ctx.raidRef.current).toBeNull();
  });

  it('同一副本本体结算只发一套奖励和一份战报', () => {
    const { ctx } = bossBattle();
    settleRaid(battle(), 'player', ctx);
    settleRaid(battle(), 'player', ctx);
    expect(useMp.getState().raidDungeon.stage).toBe('cleared');
    expect(ctx.applyRaidReward).toHaveBeenCalledOnce();
    expect(ctx.postBattleReportToChannel).toHaveBeenCalledOnce();
  });

  it('奖励部分入账失败可按原编号重试，收到回显不重复发放', () => {
    vi.useFakeTimers();
    const r = runtime();
    const reward = generateRaidReward('bakal', 'normal', 0.5);
    const spy = vi.spyOn(useItems.getState(), 'addItem').mockImplementationOnce(() => { throw Error('写入失败'); });
    r.applyRaidReward(reward);
    expect(r.ctx.setGenError).toHaveBeenCalledWith(expect.stringContaining('写入失败'));
    expect(useItems.getState().currency.乐园币).toBe(0);
    expect(useItems.getState().items).toHaveLength(0);
    expect(useMp.getState().raidReward).toBeNull();
    expect(pending.recordMpReward).not.toHaveBeenCalled();
    spy.mockRestore();
    r.applyRaidReward(reward);
    r.handleRaidRelay({ event: 'raid_reward', from: {}, payload: reward }, () => 'P1');
    expect(useItems.getState().currency.乐园币).toBe(reward.currency.乐园币);
    expect(useItems.getState().items).toHaveLength(reward.items.length);
    expect(useCharacters.getState().characters.B1.titles?.[0].rarity).toBe(reward.title.level);
    expect(pending.recordMpReward).toHaveBeenCalledOnce();
  });

  it('外层结算撤销也要释放去重编号，不发弹窗和补发流水', () => {
    const r = runtime();
    const reward = generateRaidReward('anton', 'normal', 1);
    expect(() => runStateTransaction('回合', () => {
      r.applyRaidReward(reward);
      throw Error('撤销');
    })).toThrow('撤销');
    expect(useMp.getState().raidReward).toBeNull();
    expect(pending.recordMpReward).not.toHaveBeenCalled();
    expect(useItems.getState().currency.乐园币).toBe(0);
    r.applyRaidReward(reward);
    expect(useMp.getState().raidReward).toBe(reward);
  });

  it('战利币和物品都只发一次，需求优先，忽略过期投点', () => {
    const r = runtime();
    const loot = generateRaidLoot('C', '首领');
    const key = loot.items[0].id;
    const receive = () => r.handleRaidRelay({ event: 'raid_loot', from: {}, payload: loot }, () => 'P1');
    receive();
    receive();
    expect(useItems.getState().currency.乐园币).toBe(loot.currency);
    const vote = (id: string, type: string, roll: number, lootId = loot.lootId) => r.handleRaidRelay({
      event: 'raid_roll', from: { playerId: id, name: id }, payload: { lootId, picks: { [key]: { type, roll } } },
    }, () => 'P1');
    vote('P2', 'greed', 100);
    vote('P3', 'need', 1);
    vote('P1', 'need', 2);
    vote('P4', 'need', 90, 'old');
    vote('P5', 'need', 101);
    r.tallyRaidLoot();
    const payload = { lootId: loot.lootId, results: { [key]: { winnerId: 'P1', winnerName: 'P1', type: 'need', roll: 2 } } };
    expect(mpClient.relay).toHaveBeenCalledWith('raid_loot_result', payload);
    const receiveResult = () => r.handleRaidRelay({ event: 'raid_loot_result', from: {}, payload }, () => 'P1');
    receiveResult();
    receive();
    receiveResult();
    expect(useItems.getState().items).toHaveLength(1);
    expect(useItems.getState().items[0].quantity).toBe(loot.items[0].quantity);
    expect(useMp.getState().raidLoot.results).toEqual(payload.results);
    expect(pending.recordMpReward).toHaveBeenCalledTimes(2);
  });

  it('新请求覆盖旧请求，切换房间后旧请求不再修改预览', async () => {
    const r = runtime();
    const reply = (name: string) => ({ content: JSON.stringify({ name }), api: settings.api });
    let release!: (v: ReturnType<typeof reply>) => void;
    const call = vi.spyOn(api, 'apiChatFallback').mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const first = r.genRaidBossAI('旧', 'normal');
    call.mockResolvedValueOnce(reply('新目标'));
    await createRaidCombat(r.ctx).genRaidBossAI('新', 'normal');
    release(reply('旧目标'));
    await first;
    expect(useMp.getState().raidBoss.name).toBe('新目标');
    const last = r.genRaidBossAI('中断', 'normal');
    useMp.setState({ room: { ...host, roomId: 'def' }, raidBoss: null });
    release(reply('上一房间'));
    await last;
    expect(useMp.getState().raidBoss).toBeNull();
    expect(mpClient.relay).toHaveBeenCalledOnce();
  });
});
