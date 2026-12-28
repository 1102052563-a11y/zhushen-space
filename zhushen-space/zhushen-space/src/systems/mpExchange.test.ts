import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { movePlayerItemToNpc } from './itemTransfer';
import { giveItems } from './mpGift';
import { applyLoan, currentQuote, isLoanItem, quoteItem, returnLoan } from './mpExchangeInventory';
import {
  cancelExchange, hasExchange, leaveExchange, receiveExchange, submitExchange, useExchange, type ExchangeEvent,
} from './mpExchange';
import { replayMpPendingOnBoot } from './mpPendingRewards';

const send = vi.hoisted(() => vi.fn(() => true));
vi.mock('./mpClient', () => ({ mpClient: { syncCard: vi.fn(), send } }));

const knife: InventoryItem = {
  id: 'I_B1_21', name: '港湾短刀', category: '武器', effect: '锋利', gradeDesc: '蓝', addedAt: 5,
  tags: ['试炼'], image: 'data:image/original', notes: '私人备注', quantity: 2, equipped: false,
};
const ring: InventoryItem = { ...knife, name: '月光环', category: '饰品', quantity: 3 };
const from = quoteItem(knife)!;
const to = quoteItem(ring)!;
const id = 'exchange-1';
type Trade = Extract<ExchangeEvent, { kind: 'update' }>['trade'];
function status(phase: Trade['phase'], otherItem = to) {
  const confirmed = phase === 'applying' || phase === 'active';
  receiveExchange({ kind: 'update', trade: {
    id, phase, expiresAt: Date.now() + 30_000,
    parties: [
      { playerId: 'p1', name: '甲', item: from, confirmed },
      { playerId: 'p2', name: '乙', item: otherItem, confirmed },
    ],
  } });
}
beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset().mockReturnValue(true);
  useItems.setState({ items: [knife], recentlyDeleted: [] });
  useMp.setState({ status: 'connected', role: 'player', mySeatId: 'S1',
    seats: [{ seatId: 'S1', playerId: 'p1', name: '甲' }] });
  localStorage.removeItem('drpg-mp-replay');
  localStorage.removeItem('drpg-mp-pending');
});
afterEach(() => {
  leaveExchange();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('房间双向装备互借', () => {
  it('排除消耗品、锁定、穿戴、镶嵌、异常数量、临时装备及私有字段', () => {
    expect(from).toMatchObject({ id: knife.id, name: knife.name, quantity: 2 });
    expect(from).not.toHaveProperty('image');
    expect(from).not.toHaveProperty('notes');
    for (const patch of [{ category: '消耗品' }, { archived: true }, { locked: true },
      { equipped: true }, { quantity: 0 }, { quantity: 1.5 }, { gems: [{}] },
      { id: 'I_B1_22__mp_loan_x' }, { effect: '大'.repeat(3000) }]) {
      expect(quoteItem({ ...knife, ...patch } as InventoryItem)).toBeUndefined();
    }
  });
  it('报价、单方确认、拒绝和未确认断线均不动背包', () => {
    submitExchange(from, 'p2');
    expect(send).toHaveBeenCalledWith({ type: 'exchange', op: 'offer', item: from, to: 'p2' });
    status('review');
    submitExchange();
    expect(hasExchange()).toBe(true);
    expect(useItems.getState().items).toEqual([knife]);
    cancelExchange();
    receiveExchange({ kind: 'ended', id, message: '拒绝' });
    expect(hasExchange()).toBe(false);
    status('review');
    leaveExchange();
    expect(useItems.getState().items).toEqual([knife]);
  });
  it('成交前整组数量变化，前端拒绝扣除或放入物品', () => {
    status('review');
    submitExchange();
    useItems.getState().updateItem(knife.id, { quantity: 1 });
    expect(currentQuote(from)).toBeUndefined();
    status('applying');
    expect(send).toHaveBeenLastCalledWith({ type: 'exchange', op: 'cancel', id });
    expect(useItems.getState().items).toEqual([{ ...knife, quantity: 1 }]);
  });
  it('未明确同意、成交包改价或过期重放都无效', () => {
    status('review');
    status('applying');
    status('review');
    submitExchange();
    status('applying', { ...to, quantity: 20 });
    status('active');
    expect(hasExchange()).toBe(false);
    expect(useItems.getState().items).toEqual([knife]);
  });
  it('整组替换、幂等回执、只允许穿脱、断线还原原件和图片且没有奖励流水', () => {
    status('review');
    submitExchange();
    status('applying');
    status('applying');
    expect(send).toHaveBeenLastCalledWith({ type: 'exchange', op: 'applied', id });
    status('active');
    vi.advanceTimersByTime(180_000);
    const [loan] = useItems.getState().items;
    expect(isLoanItem(loan)).toBe(true);
    expect(loan).toMatchObject({ name: ring.name, quantity: 3, locked: true });
    useItems.getState().updateItem(loan.id, { equipped: true, equipSlot: 'accessory:#1', locked: false, name: '改名' });
    expect(useItems.getState().items[0]).toMatchObject({ equipped: true, name: ring.name, locked: true });
    leaveExchange();
    leaveExchange();
    expect(useItems.getState().items).toEqual([knife]);
    expect(localStorage.getItem('drpg-mp-pending')).toBeNull();
    expect(localStorage.getItem('drpg-mp-replay')).toBeNull();
  });
  it('应用中对端丢失回执时超时归还，过期成交不再生效', () => {
    status('review');
    submitExchange();
    status('applying');
    vi.advanceTimersByTime(16_000);
    expect(hasExchange()).toBe(false);
    status('active');
    expect(useItems.getState().items).toEqual([knife]);
  });
  it('刷新重启归还，保留借用期间新增的物品及原来的 ID', () => {
    expect(applyLoan(id, from, to)).toBe(true);
    useItems.getState().addItem({ ...ring, id: 'I_B1_99', name: '战利品' });
    expect(replayMpPendingOnBoot()).toBe(0);
    expect(replayMpPendingOnBoot()).toBe(0);
    expect(useItems.getState().items.map(i => i.name)).toEqual([knife.name, '战利品']);
    expect(useItems.getState().items[0].id).toBe(knife.id);
  });
  it('来宾单机备份已复原，迟到的清理不会复制原件', () => {
    applyLoan(id, from, to);
    useItems.setState({ items: [knife] });
    returnLoan();
    expect(useItems.getState().items).toEqual([knife]);
  });
  it('双方确认后若应用回执无法发出，立即归还', () => {
    status('review');
    submitExchange();
    send.mockReturnValue(false);
    status('applying');
    expect(useItems.getState().items).toEqual([knife]);
    expect(useExchange.getState().trade).toBeNull();
  });
  it('临时装备不能二次报价、转赠玩家或转移给 NPC', () => {
    useNpc.getState().upsertNpc('C1', { id: 'C1', name: '伙伴' } as never);
    expect(applyLoan(id, from, to)).toBe(true);
    const [loan] = useItems.getState().items;
    expect(quoteItem(loan)).toBeUndefined();
    giveItems('p2', [loan]);
    expect(movePlayerItemToNpc('C1', loan.id)).toMatchObject({ ok: false, error: expect.stringContaining('借入装备') });
    expect(useItems.getState().items).toEqual([loan]);
    expect(useNpc.getState().npcs.C1.items || []).toEqual([]);
    returnLoan();
    expect(useItems.getState().items).toEqual([knife]);
  });
});
