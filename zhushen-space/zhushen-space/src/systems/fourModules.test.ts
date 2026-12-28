import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadSlot, saveSlot, type SaveSlot } from './saveManager';
import { loadSave } from '../utils/save';
import { resumePersistWrites } from './compressedStorage';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useGame } from '../store/gameStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { useSettings } from '../store/settingsStore';
import { useLocks, lkNpcField, lkItemField } from '../store/lockStore';
import { useVariableMode } from '../store/variableMode';
import { useTurnChanges } from '../store/turnChangesStore';
import { buyShopItems, shopScope } from './shopSettlement';
import { reconcileItems, itemCoreReset, seedItemsIfEmpty } from './ledger/itemCore';
import { reconcileWallet, walletReset, seedWalletIfEmpty } from './ledger/walletCore';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { splitMvuRequest } from './mvu/request';
import { mvuGuardMode } from './mvu/guardMode';
import { createNpcShortCommands } from './npcShortCommands';
import { completeEvolutionCommands } from './evolutionRequest';
import { verifyNpcBlocks } from './npcScene';
import { settleNpcReply } from './npcSettlement';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';
import { clearTurnChanges } from './turnChanges';

const potion: InventoryItem = { id: 'I_B1_01', name: '止血药', category: '消耗品', quantity: 2,
  gradeDesc: '白色', effect: '回复30点生命值', equipped: false, tags: [], addedAt: 1 };
const old = Array.from({ length: 60 }, (_, i): InventoryItem => ({ ...potion,
  id: 'I_B1_' + (10 + i), name: '旧材料' + i, category: '材料', effect: '未使用的锻造原料。'.repeat(32), addedAt: i + 2 }));
const turn = 7;
const input = '喝一瓶止血药，休息20分钟，再与守卫陆明交谈。';
const story = '你在系统商店买下一瓶止血药。你喝下了一瓶止血药。你休息了20分钟。守卫陆明听完你的介绍，点头致意。';
const initial = [500, 2, 80, '第1天 23:50', 20];
const checkpoint = [400, 3, 80, '第1天 23:50', 20];
const result = [400, 2, 100, '第2天 00:10', 28];
const read = () => [useItems.getState().currency.乐园币, useItems.getState().items[0].quantity,
  useGame.getState().player.hp, useMisc.getState().worldTime, useNpc.getState().npcs.C1.trust];
const methods = ['常规', '随正文', '独立'] as const;
const stores = [useItems, useMisc, useNpc, usePlayer, useGame, useVariableMode, useLocks, useCharacters, useSettings];
const restore = stores.map(store => {
  const data = store.getState();
  return () => store.setState(data as never, true);
});
beforeEach(() => {
  useMisc.setState({ worldName: '北港', turnCount: turn, worldTime: '第1天 23:50', paradiseTime: '10:00' });
  useItems.setState({ items: [potion, ...old], itemTurn: turn, panelEvents: [],
    currency: { 乐园币: 500, 灵魂钱币: 10, 技能点: 0, 黄金技能点: 0 } });
  useGame.setState({ player: { ...useGame.getState().player, hp: 80, maxHp: 100 } });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '陆明', profession: '守卫', onScene: true, trust: 20,
      mvuLoadoutReady: { skills: true, traits: true, gear: true } },
    C2: { ...defaultNpcRecord('C2'), name: '李秋', onScene: false, trust: 10 },
  } });
  useLocks.getState().lock(lkNpcField('C1', 'respect'));
  useLocks.getState().lock(lkItemField(old[0].id, 'quantity'));
  seedItemsIfEmpty(useItems.getState().items);
  seedWalletIfEmpty({ ...useItems.getState().currency });
});
afterEach(() => {
  restore.forEach(reset => reset());
  clearTurnChanges(); itemCoreReset(); walletReset(); localStorage.clear();
});

function plan(mode: typeof methods[number], book: TurnSettlement) {
  const options = { storyAction: true, playerAction: input };
  book.stagePanelHistory(input);
  if (mode === '常规') {
    const cmd = '<upstore>consumeItem({"itemId":"I_B1_01","name":"止血药","quantity":1})</upstore>';
    const { applyNpcShortCommands } = createNpcShortCommands(() => turn);
    const reply = completeEvolutionCommands('<state>character.C1.disp.信任 += 30</state><upstore></upstore>', '人物演化', false, () => {});
    verifyNpcBlocks(reply);
    return () => {
      book.apply(story + cmd, 'narrative', options);
      book.apply(cmd, 'item-phase-retry');
      settleNpcReply({ turn, kind: 'focus', id: 'C1', reply, growth: { narrative: story }, shortCommands: applyNpcShortCommands });
    };
  }
  const separate = mode === '独立';
  const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, separate);
  const split = splitMvuRequest(messages, input, separate ? [useSettings.getState().api] : undefined);
  const code = '<UpdateVariable><Analysis>OK</Analysis><JSONPatch>' + JSON.stringify([
    { op: 'delta', path: '/物品/I_B1_01/数量', value: -1 },
    { op: 'replace', path: '/世界/时间', value: '第2天 00:10' },
    { op: 'replace', path: '/NPC/C1/信任', value: 50 },
  ]) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story + (separate ? '' : code),
    { ...split.mvuOriginal, ...(separate ? { update: code } : {}) }, input, [], { strict: mvuGuardMode() === 'manual', lenient: mvuGuardMode() === 'lenient' });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues).toBeUndefined();
  return () => book.apply(story, 'narrative', { ...options, mvu });
}

for (const mode of methods) it.each(mode === '常规' ? [5] : [100, 3, 0, 5])(
  '四模块联动 ' + mode + ' · 完整期 %d，提交中断、回退与重复回调', fullTurns => {
    useVariableMode.setState({ mode: mode === '常规' ? 'standard' : 'mvu' });
    useSettings.setState({ mvuContext: { ...useSettings.getState().mvuContext, fullTurns } });
    const current = shopScope(), batch = [{ ...potion, qty: 1, price: 100 }];
    const buy = () => buyShopItems(batch, current);
    const bystander = structuredClone(useNpc.getState().npcs.C2);
    const respect = useNpc.getState().npcs.C1.respect;
    const interrupted = (write: () => void) => {
      let reached = false;
      expect(() => runStateTransaction('撤回检查点', () => { write(); reached = true; throw Error('模拟中断'); })).toThrow();
      expect(reached).toBe(true);
    };
    interrupted(buy);
    expect(useTurnChanges.getState().records).toEqual([]);
    expect(read()).toEqual(initial);
    buy();
    expect(read()).toEqual(checkpoint);
    const book = new TurnSettlement(turn);
    const write = plan(mode, book);
    expect(read()).toEqual(checkpoint);
    interrupted(write);
    expect(read()).toEqual(checkpoint);
    expect(book.narrativeCommitted).toBe(false);
    expect(useTurnChanges.getState().records.map(r => r.source)).toEqual(['panel']);
    write();
    expect(read()).toEqual(result);
    write(); buy();
    expect(read()).toEqual(result);
    expect(useMisc.getState().paradiseTime).toBe('10:00');
    expect(useItems.getState().items.slice(1)).toEqual(old);
    expect(useNpc.getState().npcs.C2).toEqual(bystander);
    expect(useNpc.getState().npcs.C1.respect).toBe(respect);
    expect(reconcileItems(useItems.getState().items)).toEqual([]);
    expect(reconcileWallet({ ...useItems.getState().currency })).toEqual([]);
    const changes = useTurnChanges.getState().records.flatMap(r => r.changes);
    expect(changes.find(c => c.label.includes('信任'))).toMatchObject({
      before: 20, proposal: 50, after: 28, rule: expect.stringContaining('8 点'),
    });
    expect(changes.find(c => c.label === '主角 HP')).toMatchObject({
      before: 80, after: 100, rule: expect.stringContaining('药效 +30，达到上限，实际 +20'),
    });
    expect(changes.find(c => c.label === '世界时间')?.rule).toContain('休息20分钟');
    const quantities = changes.filter(c => c.label.includes('止血药') && c.label.endsWith('数量'));
    expect(quantities.map(c => [c.before, c.after])).toEqual([[3, 2], [2, 3]]);
    expect(quantities.every(c => !c.target)).toBe(true);
    if (mode !== '常规') expect(quantities[0].proposal).toBe(2);
  });

// 浏览器的磁盘与导航用内存替身。保留 saveSlot/loadSlot 的实际快照、压缩、清理和恢复逻辑。
const slots = vi.hoisted(() => new Map<string, SaveSlot>());
vi.mock('./saveDb', () => ({ saveDb: {
  get: async (id: string) => structuredClone(slots.get(id)), keys: async () => [...slots.keys()],
  put: async (slot: SaveSlot) => slots.set(slot.id, structuredClone(slot)), del: async (id: string) => slots.delete(id),
} }));
vi.mock('./chatDb', async original => {
  const chat = await original<typeof import('./chatDb')>();
  // jsdom 外的内存测试不刷新进程。与 autoSaveSlots.test.ts 相同，只省略等待页面销毁的锁。
  return { ...chat, commitChatRestore: (rows: Parameters<typeof chat.commitChatRestore>[0], commit: () => Promise<void>) =>
    chat.commitChatRestore(rows, commit) };
});
vi.mock('./webChatStorage', async original => ({
  ...await original<typeof import('./webChatStorage')>(),
  pendingRestore: vi.fn(), beginRestore: vi.fn(), cancelRestore: vi.fn(), finishRestore: vi.fn(),
}));

it.each(methods)('联动存档 %s · 购买前后和行动后分别读回，旧订单失效，回退后可重新行动', async mode => {
  vi.stubGlobal('location', { reload: vi.fn() });
  const messages = [{ id: 1, role: 'assistant', content: '到达北港。' }];
  const restoreSlot = async (id: string) => {
    const stale = shopScope();
    expect(await loadSlot(id)).toBe(true);
    expect(stale()).toBe(false);
    // 同一测试内模拟完整重载。重新读盘，而非直接把 fixture 写回 store。
    resumePersistWrites();
    clearTurnChanges();
    await Promise.all([useItems.persist.rehydrate(), useMisc.persist.rehydrate(), useNpc.persist.rehydrate(),
      useVariableMode.persist.rehydrate(), useLocks.persist.rehydrate()]);
    const game = loadSave()!;
    useGame.setState({ player: game.player, enhanceLevels: game.enhanceLevels });
    itemCoreReset(); walletReset();
    seedItemsIfEmpty(useItems.getState().items);
    seedWalletIfEmpty({ ...useItems.getState().currency });
    expect(useTurnChanges.getState().records).toEqual([]);
    expect(useItems.getState().items.slice(1).map(i => [i.id, i.quantity, i.effect]))
      .toEqual(old.map(i => [i.id, i.quantity, i.effect]));
    expect(useNpc.getState().npcs.C2.trust).toBe(10);
    expect(useVariableMode.getState().mode).toBe(mode === '常规' ? 'standard' : 'mvu');
  };
  try {
    useVariableMode.getState().setMode(mode === '常规' ? 'standard' : 'mvu');
    const buy = (id: string) => buyShopItems([{ ...potion, qty: 1, price: 100 }], shopScope(), id);
    const before = await saveSlot(null, '购买前', messages, false);
    buy('order-1');
    const paid = await saveSlot(null, '购买后', messages, false);
    plan(mode, new TurnSettlement(turn))();
    expect(read()).toEqual(result);
    const done = await saveSlot(null, '结算后', messages, false);
    await restoreSlot(paid);
    buy('order-1');
    expect(read()).toEqual(checkpoint);
    plan(mode, new TurnSettlement(turn))();
    expect(read()).toEqual(result);
    await restoreSlot(before);
    expect(read()).toEqual(initial);
    buy('order-2');
    expect(read()).toEqual(checkpoint);
    await restoreSlot(done);
    buy('order-1');
    expect(read()).toEqual(result);
  } finally {
    resumePersistWrites();
    vi.unstubAllGlobals();
    slots.clear();
  }
});

it.each(methods)('纯对话不会自动增减数值 %s', mode => {
  useVariableMode.setState({ mode: mode === '常规' ? 'standard' : 'mvu' });
  const text = '守卫说：“明天再来。”';
  const code = '<UpdateVariable><Analysis>OK</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  const mvu = mode === '常规' ? undefined : prepareMvuSettlement(text + (mode === '随正文' ? code : ''),
    mode === '独立' ? { update: code } : {}, '问路', [], { strict: mvuGuardMode() === 'manual', lenient: mvuGuardMode() === 'lenient' });
  expect(mvu?.plan.pending).toBeUndefined();
  new TurnSettlement(turn).apply(text, 'narrative', { mvu, storyAction: true, playerAction: '问路' });
  expect(read()).toEqual(initial);
});
