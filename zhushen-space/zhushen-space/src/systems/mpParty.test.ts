import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems } from '../store/itemStore';
import { useMp, type HiddenCondition } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import { mpHostExcludeRule, prepareHiddenConditions } from './mpParty';
import { buildPartyProfiles, buildPartyTurnText } from './mpSnapshot';

const initialMp = useMp.getState();
const initialItems = useItems.getState();
const room = { roomId: 'r1', name: '城门', hostId: 'h', hostName: '房主', maxSeats: 3, status: 'open' };
const seat = { seatId: 'A', playerId: 'p1', name: '道友', hasCard: true };
const card = { seatId: seat.seatId, name: seat.name, snapshot: { name: '白夜', equipment: [{ name: '王城钥匙' }] } };
const condition: HiddenCondition = {
  id: 'key', title: '王城来客', requiredItems: ['王城钥匙', '通行证A'], reward: '进入内城', met: false,
};
const split = { name: '道友', text: '【分头行动·脱离主队独自行动】前往城郊调查', at: 1 };

beforeEach(() => {
  vi.spyOn(mpClient, 'relay').mockReturnValue(true);
  useItems.setState({ items: [{ name: '【通行证Ａ】', id: 'pass', quantity: 1, category: '重要物品',
    gradeDesc: '白色', effect: '', tags: [], addedAt: 0, equipped: false }] });
  useMp.setState({ room, role: 'host', status: 'connected', connectionId: 1,
    seats: [seat], cards: [card], hiddenConditions: [condition] });
});

afterEach(() => {
  vi.restoreAllMocks();
  useMp.setState(initialMp, true);
  useItems.setState(initialItems, true);
});

it('生成失败未提交时仍可重试，发布确认仅一次解锁同一条件', () => {
  const lost = prepareHiddenConditions();
  expect(lost.inject).toContain('王城来客');
  expect(useMp.getState().hiddenConditions[0].met).toBe(false);
  expect(mpClient.relay).not.toHaveBeenCalled();

  const retry = prepareHiddenConditions();
  expect(retry.inject).toBe(lost.inject);
  useMp.setState({ turn: { turnId: 2, phase: 'collecting', inputs: {} } });
  retry.commit();
  retry.commit();
  lost.commit();
  expect(prepareHiddenConditions().inject).toBe('');
  expect(useMp.getState().hiddenConditions).toEqual([{ ...condition, met: true }]);
  expect(mpClient.relay).toHaveBeenCalledExactlyOnceWith('hidden_sync', { conditions: [{ ...condition, met: true }] });
});

it('旧房间、旧连接或已换条件库的确认不写入当前状态', () => {
  const oldRoom = prepareHiddenConditions();
  useMp.setState({ room: { ...room, roomId: 'r2' } });
  oldRoom.commit();
  const oldConnection = prepareHiddenConditions();
  useMp.setState({ connectionId: 2 });
  oldConnection.commit();
  const oldConditions = prepareHiddenConditions();
  useMp.setState({ hiddenConditions: [{ ...condition, title: '新来客' }] });
  oldConditions.commit();
  expect(useMp.getState().hiddenConditions[0].met).toBe(false);
  expect(mpClient.relay).not.toHaveBeenCalled();
});

it('发布后立即断线，通过同房同一锁的服务端补确认可解锁一次', () => {
  useMp.setState({ turn: { turnId: 7, phase: 'generating', requestId: 'lock7', inputs: {} } });
  const pending = prepareHiddenConditions();
  useMp.setState({ connectionId: 2, room: { ...room, lastRequestId: 'lock6' } });
  pending.commit('lock7');
  pending.commit('lock6');
  useMp.setState({ room: { ...room, roomId: 'another', lastRequestId: 'lock7' } });
  pending.commit('lock7');
  useMp.setState({ room: { ...room, lastRequestId: 'lock7' }, role: 'player' });
  pending.commit('lock7');
  useMp.setState({ role: 'host', turn: { turnId: 8, phase: 'collecting', inputs: {} } });
  pending.commit();
  expect(mpClient.relay).not.toHaveBeenCalled();
  expect(useMp.getState().hiddenConditions[0].met).toBe(false);
  pending.commit('lock7');
  pending.commit('lock7');
  expect(useMp.getState().hiddenConditions[0].met).toBe(true);
  expect(mpClient.relay).toHaveBeenCalledTimes(1);
});

it('已达成的条件和重复编号不重复注入，未达到的条件保持锁定', () => {
  const other = { ...condition, id: 'other', requiredItems: ['王城钥匙碎片'] };
  const done = { ...condition, id: 'done', met: true };
  useMp.setState({ hiddenConditions: [condition, { ...condition }, done, other] });
  const pending = prepareHiddenConditions();
  expect(pending.inject.match(/王城来客/g)).toHaveLength(1);
  pending.commit();
  expect(useMp.getState().hiddenConditions.map(c => c.met)).toEqual([true, true, true, false]);
});

it('同名残片、简称、已耗尽物品不能解锁隐藏结局', () => {
  useMp.setState({ cards: [{ ...card, snapshot: { items: [
    { name: '王城钥匙碎片' }, { name: '钥匙' }, { name: '王城钥匙', quantity: 0 },
  ] } }] });
  expect(prepareHiddenConditions().inject).toBe('');
});

it('有效保留期内可用已提交的卡，过期或离房后不再引用这名玩家的物品、资料及行动', () => {
  useMp.setState({ seats: [{ ...seat, offlineUntil: Date.now() + 90_000 }] });
  expect(prepareHiddenConditions().inject).toContain('王城来客');
  useMp.setState({ seats: [{ ...seat, offlineUntil: Date.now() - 1 }] });
  expect(prepareHiddenConditions().inject).toBe('');
  expect(buildPartyProfiles()).toBe('');
  expect(buildPartyTurnText('留守', { A: split }, '林远')).toBe('留守');
  useMp.setState({ seats: [{ ...seat, hasCard: false }] });
  expect(prepareHiddenConditions().inject).toBe('');
  useMp.setState({ seats: [] });
  expect(prepareHiddenConditions().inject).toBe('');
  expect(mpHostExcludeRule()).toBe('');
});

it('分头时按各自地点推进，和演化规则统一采用卡上真名', () => {
  const text = buildPartyTurnText('留守', { A: split }, '林远');
  expect(text).toContain('白夜');
  expect(text).toContain('各自所在地点');
  expect(text).not.toContain('同处一地');
  expect(mpHostExcludeRule()).toContain('白夜');
  expect([text, mpHostExcludeRule(), buildPartyProfiles()].join('')).not.toContain('道友');
  expect(buildPartyTurnText('留守', { A: { ...split, text: '守卫城门' } }, '林远')).toContain('同处一地');
});
