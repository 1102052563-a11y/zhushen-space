import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp } from '../store/multiplayerStore';
import { useCombat } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { useSettings } from '../store/settingsStore';
import { mpClient } from './mpClient';
import { queueStatus, prepareRoomAction } from './mpActions';
import { createGuestCombat, acceptsGuestAction } from './mpCombat';
import { createRoomHistory } from './mpEvents';
import { runGuestPovRewrite, runGuestSelfEvolution } from './mpGuest';
import { TurnManager } from './turnManager';
import { genHiddenConditions } from './mpParty';
import * as api from './apiChat';
import type { ChatMessage } from './chatMessage';

const restore = [useMp, useItems, useCombat, useSettings].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const room = { roomId: 'r1', name: '一号房', hostId: 'h', hostName: '房主', maxSeats: 4, status: 'open' };
const active = () => useMp.getState();
const config = { ...useSettings.getState().api, apiKey: 'test', baseUrl: 'https://example.invalid', model: 'test' };
function session() {
  return {
    text: '试探', images: ['附件'], current: () => true, canCommit: () => true, error: vi.fn(), hold: vi.fn(),
    consume: vi.fn(), append: vi.fn(), remember: vi.fn(), invalidate: vi.fn(), stop: vi.fn(),
    saves: { beforeChange: vi.fn(async () => true), beforeTurn: vi.fn(async () => true) },
    pov: vi.fn(async () => {}),
  };
}
beforeEach(() => {
  useSettings.setState({ api: config, textUseSharedApi: true });
  useMp.setState({ status: 'connected', room, role: 'host', connectionId: 8,
    seats: [{ seatId: 'A', playerId: 'p1', name: '甲' }], turn: null });
});
afterEach(() => {
  vi.restoreAllMocks();
  restore.forEach(fn => fn());
});

it('等队友时保留原附件，首次行动自动创建第一轮仍能发，换房或跳轮不自动发', async () => {
  const ctx = session();
  const start = active();
  await prepareRoomAction(ctx);
  expect(ctx.hold).toHaveBeenCalledWith({ text: '试探', images: ['附件'], start });
  expect(ctx.saves.beforeTurn).not.toHaveBeenCalled();
  expect(queueStatus(start)).toHaveLength(1);
  useMp.setState({ turn: { turnId: 1, phase: 'collecting', inputs: { A: { name: '甲', text: '绕后', at: 1 } } } });
  expect(queueStatus(start)).toEqual([]);
  useMp.setState({ turn: { ...active().turn!, turnId: 2 } });
  expect(queueStatus(start)).toBeUndefined();
  useMp.setState({ turn: null, room: { ...room, roomId: 'r2' } });
  expect(queueStatus(start)).toBeUndefined();
});

it('最后的队友离开会解除等待，过期的同房重连不会触发旧等待', () => {
  const start = active();
  useMp.setState({ seats: [] });
  expect(queueStatus(start)).toEqual([]);
  useMp.setState({ connectionId: 9 });
  expect(queueStatus(start)).toBeUndefined();
});

it('来宾刚开始演化时也禁止后台存档，一项同步抛错仍等待另一项后报告失败', async () => {
  useMp.setState({ role: 'player' });
  const turns = new TurnManager(), turnCountRef = { current: 0 };
  const save = vi.fn(), armGuest = vi.fn(), reportSettlementFailure = vi.fn();
  const error = Error('来宾物品更新失败');
  let release!: () => void;
  const player = new Promise<void>(done => { release = done; });
  const settlement = runGuestSelfEvolution({
    turns, turnCountRef, advanceTurnCount: () => ++turnCountRef.current,
    lastUserInputRef: { current: '回到营地' }, captureTurnSnapshot: vi.fn(),
    runPlayerEvolutionPhase() { void turns.run('save', save); return player; },
    runItemManagementPhase() { throw error; },
    settleGuestStory: vi.fn(), runMemoryCompressionPhase: vi.fn(),
    reportSettlementFailure, saves: { armGuest },
  }, '重新编队', 8);
  const waiting = turns.waitForSettlement();
  expect(reportSettlementFailure).not.toHaveBeenCalled();
  release();
  await settlement;
  expect(save).not.toHaveBeenCalled();
  expect(await waiting).toBe(false);
  expect(reportSettlementFailure).toHaveBeenCalledExactlyOnceWith(error);
  expect(armGuest).not.toHaveBeenCalled();
});

it('房主存档后才合并输入，生成中换房、切轮均不得广播或开下一轮', async () => {
  const publish = vi.spyOn(mpClient, 'publishWorld').mockReturnValue(true);
  const next = vi.spyOn(mpClient, 'startTurn').mockReturnValue(true);
  useMp.setState({ turn: { turnId: 1, phase: 'collecting', inputs: { A: { name: '甲', text: '绕后', at: 1 } } } });
  const route = await prepareRoomAction(session());
  expect(route?.effectiveText).toContain('绕后');
  useMp.setState({ turn: { ...active().turn!, turnId: 2 } });
  route?.publish('迟到');
  expect(publish).not.toHaveBeenCalled();
  const second = await prepareRoomAction(session());
  useMp.setState({ room: { ...room, roomId: 'r3' } });
  second?.publish('迟到');
  expect(publish).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
});

it('房主普通正文发送失败不清空当前回合队友输入，系统结算绕过分头路径', async () => {
  const publish = vi.spyOn(mpClient, 'publishWorld').mockReturnValue(false);
  const next = vi.spyOn(mpClient, 'startTurn').mockReturnValue(true);
  const ctx = session();
  useMp.setState({ povMode: true });
  const result = await prepareRoomAction({ ...ctx, force: true, text: '【结算任务】' });
  result?.publish('结算完成');
  expect(publish).toHaveBeenCalledTimes(1);
  expect(next).not.toHaveBeenCalled();
  expect(ctx.error).toHaveBeenCalled();
  expect(ctx.pov).not.toHaveBeenCalled();
});

it('旁观和重连中不作为单机发送，来宾提交失败不吞输入也不回显', async () => {
  const send = vi.spyOn(mpClient, 'submitInput').mockReturnValue(false);
  const ctx = session();
  useMp.setState({ role: 'spectator' });
  expect(await prepareRoomAction(ctx)).toBeUndefined();
  useMp.setState({ role: 'player', status: 'connecting' });
  expect(await prepareRoomAction(ctx)).toBeUndefined();
  useMp.setState({ status: 'connected' });
  expect(await prepareRoomAction(ctx)).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
  expect(ctx.append).not.toHaveBeenCalled();
  expect(ctx.consume).not.toHaveBeenCalled();
});

it('来宾等待结算时切换座位，不会将旧输入发到另一座位', async () => {
  const send = vi.spyOn(mpClient, 'submitInput').mockReturnValue(true);
  const ctx = session();
  useMp.setState({ role: 'player', mySeatId: 'A' });
  ctx.saves.beforeChange.mockImplementationOnce(async () => { useMp.setState({ mySeatId: 'B' }); return true; });
  await prepareRoomAction(ctx);
  expect(send).not.toHaveBeenCalled();
  await prepareRoomAction(ctx);
  expect(send).toHaveBeenCalledTimes(1);
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith('试探');
  expect(ctx.consume).toHaveBeenCalledTimes(1);
});

it('来宾战斗失败退回原道具，重试成功同一轮只交一次，房主核验座位和出手轮次', () => {
  const send = vi.spyOn(mpClient, 'submitCombatAction').mockReturnValueOnce(false).mockReturnValue(true);
  const show = vi.fn();
  const act = createGuestCombat(show);
  useMp.setState({ role: 'player', mySeatId: 'A' });
  useCombat.setState({ battle: { ...useCombat.getState().battle, active: true, battleId: 'b', order: ['MP_A'], stage: 'awaiting_player', turn: 0, round: 3 } });
  useItems.setState({ items: [{ id: 'P1', name: '回复剂', quantity: 2, gradeDesc: '白色', effect: '', tags: [], category: '消耗品', addedAt: 1, equipped: false }] });
  act('item', [], undefined, 'P1');
  expect(useItems.getState().items[0].quantity).toBe(2);
  expect(show).toHaveBeenCalledTimes(1);
  act('item', [], undefined, 'P1');
  act('item', [], undefined, 'P1');
  expect(send).toHaveBeenCalledTimes(2);
  expect(useItems.getState().items[0].quantity).toBe(1);
  useMp.setState({ role: 'host' });
  expect(acceptsGuestAction('A', 'b:3:0:A')).toBe(true);
  expect(acceptsGuestAction('B', undefined)).toBe(false);
  expect(acceptsGuestAction('A', 'b:2:0:A')).toBe(false);
});

it('重连保留上次已显示的正文，只补缺少的日志，同回合重复世界广播不会结算两次', () => {
  const history = createRoomHistory();
  const pair = [{ role: 'user', content: '北上' }, { role: 'assistant', content: '雪原' }];
  expect(history.log(pair)).toEqual(pair);
  expect(history.receive(2, '冰窟', '向下')).toBe(true);
  expect(history.receive(2, '冰窟', '向下')).toBe(false);
  expect(history.log([...pair, { role: 'user', content: '向下' }, { role: 'assistant', content: '冰窟' }])).toEqual([]);
  expect(history.log([{ role: 'assistant', content: '冰窟' }, ...pair])).toEqual(pair);
});

it('视角改写只更新本房原始楼层，不替换手改楼或重连后的同号楼', async () => {
  useMp.setState({ role: 'player', guestPovOn: true });
  const reply = '你来到海边，看到了来往船只。';
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: config, content: reply });
  let rows: ChatMessage[] = [{ role: 'assistant', id: 3, content: '手改' }];
  const set = (f: (r: ChatMessage[]) => ChatMessage[]) => { rows = f(rows); };
  await runGuestPovRewrite('原文', 3, set);
  expect(rows[0].content).toBe('手改');
  rows = [{ ...rows[0], content: '原文' }];
  const late = runGuestPovRewrite('原文', 3, set);
  useMp.setState({ connectionId: 9 });
  await late;
  expect(rows[0].content).toBe('原文');
  await runGuestPovRewrite('原文', 3, set);
  expect(rows[0].content).toBe(reply);
});

it('隐藏结局晚到，不写入新房间，不覆盖之后已经发布的条件', async () => {
  const relay = vi.spyOn(mpClient, 'relay').mockReturnValue(true);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: config, content: '{"conditions":[{"title":"门","requiredItems":["锁匙"]}]}' });
  const late = genHiddenConditions(vi.fn());
  useMp.setState({ room: { ...room, roomId: '第二房间' } });
  await late;
  expect(active().hiddenConditions).toEqual([]);
  expect(relay).not.toHaveBeenCalled();
  await genHiddenConditions(vi.fn());
  expect(active().hiddenConditions[0]?.title).toBe('门');
  expect(relay).toHaveBeenCalledTimes(1);
});
