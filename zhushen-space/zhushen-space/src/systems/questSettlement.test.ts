import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useMisc, type WorldEvent } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useLedger } from './ledger/ledgerStore';
import { drainArbitration, logArbitration } from './npcGrowthGuard';
import { prepareQuestEvolution, settleQuestEvolution } from './questSettlement';
import { runStateTransaction } from './stateTransaction';
import { StateTransactionError } from './stateTransactionCore';

const derived = (id: string): WorldEvent => ({
  id, worldName: '雪原', outcome: 'derived', settledAt: 10, desc: '道路被封', time: '春', location: '北境',
});
const command = '<upstore>\nset({"0":"T_1","1":"雪山","5":"进行中","sourceEvent":"W_1"})\nde("T_1")\n</upstore>';
const guard = { turn: 3, current: () => true };
const beforeMisc = useMisc.getState();
const beforeLedger = useLedger.getState();
const beforePlayer = usePlayer.getState();
const beforeChanges = useTurnChanges.getState();

beforeEach(() => {
  useMisc.setState({ turnCount: 3, worldName: '雪原', worldTier: '', worldEvents: [derived('W_1')] });
  usePlayer.setState({ profile: { ...beforePlayer.profile, tier: '一阶' } });
  drainArbitration();
});
afterEach(() => {
  useMisc.setState(beforeMisc, true);
  usePlayer.setState(beforePlayer, true);
  useTurnChanges.setState(beforeChanges, true);
  useLedger.setState(beforeLedger, true);
  drainArbitration();
});

describe('任务演化的同步结算', () => {
  it('结算缺少真实证据时保留任务，只有已提交的驳回记录进入仲裁', () => {
    useMisc.getState().upsertTask({
      id: 'T_1', name: '登顶', desc: '到达雪山顶峰', reward: '', penalty: '', status: '进行中',
      startTime: '', endTime: '', addedAt: 1,
    });
    const request = prepareQuestEvolution(guard, { current: '雪原' });
    const reply = 'add("T_1",{"5":"已完成","evidence":"我已经登上山巅"})';
    expect(settleQuestEvolution(request, reply, '还在山腰')).toBe(0);
    expect(drainArbitration().join('')).toContain('结算缺少本轮正文原句');
    expect(useMisc.getState().tasks[0].status).toBe('进行中');
  });

  it('等待期间不写库，按入场阶位结算且只消费发出时看过的事件，不改写已有结算边界', () => {
    const previous = { current: '轮回乐园' };
    useMisc.setState({ lastWorldSettleAt: 42, worldEvents: [derived('W_1'), derived('W_2')] });
    const request = prepareQuestEvolution(guard, previous);
    expect(request.enteredNewWorld).toBe(true);
    expect(previous.current).toBe('轮回乐园');
    expect(useMisc.getState().worldTier).toBe('');
    usePlayer.setState({ profile: { ...beforePlayer.profile, tier: '二阶' } });
    useMisc.setState({ worldEvents: [derived('W_1'), { ...derived('W_2'), settledAt: 20 }, derived('W_3')] });
    expect(settleQuestEvolution(request, command, '探索雪山')).toBe(2);
    const M = useMisc.getState();
    expect(M.worldTier).toBe('一阶');
    expect(M.lastWorldSettleAt).toBe(42);
    expect(M.archivedTasks[0]).toMatchObject({ id: 'T_1', status: '已作废' });
    expect(M.worldEvents.map(e => !!e.derivedAt)).toEqual([true, false, false]);
    expect(previous.current).toBe('雪原');
    expect(useTurnChanges.getState().records[0]).toMatchObject({ turn: 3, eventId: 'quest:3' });
    expect(useLedger.getState().eventsOfTurn(3)[0]).toMatchObject({ source: 'quest-phase', detail: '2 项' });
    expect(drainArbitration().join('')).toContain('作废');
  });

  it('正常的任务结构锁拒绝保留进度，同一响应中的世界指令忽略', () => {
    useMisc.getState().upsertTask({
      id: 'T_1', name: '原目标', desc: '', reward: '', penalty: '', status: '进行中', startTime: '', endTime: '', addedAt: 1,
    });
    const request = prepareQuestEvolution(guard, { current: '雪原' });
    settleQuestEvolution(request, 'add("T_1", {"1":"错误目标","progress":"检查过路标"})\ntimeLocation.worldName = "别处"', '检查过路标');
    expect(useMisc.getState().tasks[0]).toMatchObject({ name: '原目标', progress: '检查过路标' });
    expect(useMisc.getState().worldName).toBe('雪原');
    expect(drainArbitration().join('')).toContain('结构锁');
  });

  it('末尾记账失败时回滚归档、事件、阶位、边界、变更记录及仲裁缓冲', () => {
    logArbitration('旧记录', '保留');
    const previous = { current: '轮回乐园' };
    const request = prepareQuestEvolution(guard, previous);
    const snapshot = useMisc.getState();
    useLedger.setState({ append: entry => { beforeLedger.append(entry); throw new Error('模拟写入错误'); } });
    expect(() => settleQuestEvolution(request, command, '探索雪山')).toThrow(/模拟写入错误/);
    expect(useMisc.getState()).toBe(snapshot);
    expect(useTurnChanges.getState()).toBe(beforeChanges);
    expect(useLedger.getState().events).toEqual(beforeLedger.events);
    expect(previous.current).toBe('轮回乐园');
    expect(drainArbitration()).toEqual(['旧记录：保留']);
  });

  it('外层事务撤销时不推进玩家所在世界的基线，不留下仲裁和账本', () => {
    const previous = { current: '轮回乐园' };
    const request = prepareQuestEvolution(guard, previous);
    expect(() => runStateTransaction('外层', () => {
      settleQuestEvolution(request, command, '探索雪山');
      expect(previous.current).toBe('轮回乐园');
      throw new Error('后续阶段异常');
    })).toThrow(StateTransactionError);
    expect(previous.current).toBe('轮回乐园');
    expect(drainArbitration()).toEqual([]);
    expect(useLedger.getState()).toBe(beforeLedger);
  });

  it.each(['重算', '切换世界', '同名世界重入'])('%s 后任务结果过期时不提交', reason => {
    let valid = true;
    const request = prepareQuestEvolution({ turn: 3, current: () => valid }, { current: '轮回乐园' });
    if (reason === '重算') valid = false;
    if (reason === '切换世界') useMisc.setState({ worldName: '海岛' });
    if (reason === '同名世界重入') useMisc.setState({ lastWorldSettleAt: 16 });
    const snapshot = useMisc.getState();
    expect(settleQuestEvolution(request, command, '探索雪山')).toBeUndefined();
    expect(useMisc.getState()).toBe(snapshot);
    expect(useLedger.getState()).toBe(beforeLedger);
    expect(drainArbitration()).toEqual([]);
  });
});
