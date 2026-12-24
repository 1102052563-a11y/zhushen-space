import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useLedger } from './ledger/ledgerStore';
import { itemSeed, itemsToSigMap } from './ledger/itemCore';
import { walletSeed } from './ledger/walletCore';
import { settleDeferredItems, settleItemReply, settlePlayerReply } from './evolutionSettlement';
import { clearTurnChanges } from './turnChanges';
import { TurnSettlement } from './turnSettlement';

const original: InventoryItem = {
  id: 'I_B1_1', name: '药品', category: '消耗品', quantity: 5,
  gradeDesc: '白色', effect: '恢复', tags: [], equipped: false, addedAt: 0,
};
const action = (key: string, params: object) => '<upstore>' + key + '(' + JSON.stringify(params) + ')</upstore>';
const useTwo = action('consumeItem', { itemId: original.id, quantity: 2 });
const money = () => useItems.getState().currency.乐园币;
const quantity = () => useItems.getState().items[0]?.quantity;
const state = (text: string) => '<state>\n' + text + '\n</state>';

beforeEach(() => {
  useLedger.getState().clear();
  useGame.getState().setPlayerField('hp', 50);
  usePlayer.getState().setProfile({ location: '旧营地' });
  useItems.setState({ items: [{ ...original }], itemTurn: 4,
    currency: { 乐园币: 100, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 } });
  walletSeed({ ...useItems.getState().currency });
  itemSeed(itemsToSigMap(useItems.getState().items));
});
afterEach(() => { vi.restoreAllMocks(); clearTurnChanges(); });

describe('演化写入与失败隔离', () => {
  it('物品合并出错撤回整次补发，保留已完成的主角更新，原回复能安全重试', () => {
    const book = new TurnSettlement(4);
    const player = settlePlayerReply(book, state('character.B1.location = "河岸"'), '渡河后到河岸', '到达河岸');
    expect(player.attributes).toBe(1);
    const profile = usePlayer.getState().profile;
    expect(profile.location).toBe('河岸');
    const before = book.brief();
    const reply = state('乐园币 += 35') + useTwo;
    vi.spyOn(useNpc.getState(), 'dedupeNpcItems').mockImplementationOnce(() => { throw Error('合并失败'); });
    expect(() => settleItemReply(book, reply, [], true)).toThrow('合并失败');
    expect(money()).toBe(100);
    expect(quantity()).toBe(5);
    expect(usePlayer.getState().profile).toBe(profile);
    expect(book.brief()).toBe(before);
    settleItemReply(book, reply, [], true);
    settleItemReply(book, reply, [], true);
    expect(quantity()).toBe(3);
    expect(money()).toBe(135);
  });

  it('补建失败不丢待处理清单，重试后清空清单', () => {
    const book = new TurnSettlement(4);
    book.apply(action('createItem', { item: { name: '短剑', category: '武器' } }), 'narrative', { deferItemCreate: true });
    const before = book.deferred;
    expect(before).toHaveLength(1);
    const stop = useItems.subscribe(() => { stop(); throw Error('补建失败'); });
    try { expect(() => settleDeferredItems(book, [])).toThrow('补建失败'); } finally { stop(); }
    expect(book.deferred).toBe(before);
    expect(settleDeferredItems(book, [])).toHaveLength(1);
    expect(settleDeferredItems(book, [])).toEqual([]);
    expect(useItems.getState().items.filter(x => x.name === '短剑')).toHaveLength(1);
  });
});
