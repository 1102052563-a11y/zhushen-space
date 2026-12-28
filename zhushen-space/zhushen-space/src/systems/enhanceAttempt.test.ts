import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEnhance } from '../store/enhanceStore';
import { ITEM_GRADES, useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { drainSceneNotices } from './allocNotice';
import { flushPersistWrites } from './compressedStorage';
import { performEnhancement, quoteEnhancement, enhancementBaseScore } from './enhanceAttempt';
import { DEFAULT_BOSSES, DEFAULT_TABLES, PITY_THRESHOLD, resolveEnhance, MAX_ENHANCE } from './enhanceEngine';
import { targetScoreFor } from './equipAscend';

const gem: SocketedGem = { name: '星辉石', tier: '传说级', gemId: 'gem', slot: '通用', attr: '力量', statText: '力量+9', high: true };
const balance = () => useItems.getState().currency.乐园币;
const inventory = () => useItems.getState().items;
const initial = useEnhance.getState();
function setup(level: number, patch: Partial<InventoryItem> = {}) {
  const item: InventoryItem = { name: '银刃', category: '武器', id: 'I_B1_01', gradeDesc: '蓝色',
    quantity: 1, equipped: true, equipSlot: '武器', effect: '', enhanceLevel: level, addedAt: 1, tags: [], ...patch };
  useItems.setState({ items: [item], panelEvents: [], currency: { ...useItems.getState().currency, 乐园币: 100_000_000 } });
  initial.startSession(item.id, item.name, level, level);
  return item;
}
const price = (item: InventoryItem) => quoteEnhancement(item, useEnhance.getState().settings, useEnhance.getState().pity, true, true)!;

beforeEach(() => {
  useEnhance.setState({ ...initial, pity: 0, settings: { ...initial.settings, bosses: DEFAULT_BOSSES, selectedBossId: 'kelly', tables: DEFAULT_TABLES } });
});
afterEach(() => {
  vi.restoreAllMocks();
  drainSceneNotices();
  flushPersistWrites();
});

describe('强化报价和落库', () => {
  it('全品阶旧档按原品级补评分，实际计费与预览一致', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.4);
    for (const [i, gradeDesc] of ITEM_GRADES.entries()) {
      const item = setup(0, { gradeDesc });
      const quote = price(item), before = balance();
      expect(quote).toMatchObject({ rate: 1, useProtect: false, useAmulet: false, cost: quote.baseCost });
      expect(enhancementBaseScore(item)).toBe(String(targetScoreFor(i + 1)));
      performEnhancement(item, true, true);
      useItems.getState().normalizeGrades();
      expect(inventory()[0]).toMatchObject({ gradeDesc, score: String(targetScoreFor(i + 1) + 3) });
      expect(before - balance()).toBe(quote.cost);
    }
  });
  it('强化符只显示有效增幅，消除风险后不扣保护石，已满级无报价', () => {
    initial.setTables({ base: Array(16).fill(.96), resetFloor: 4, destroyFloor: 6 });
    const item = setup(6), quote = price(item);
    expect(quote.amuletGain).toBeCloseTo(.04);
    expect(quote).toMatchObject({ useAmulet: true, rate: 1, canProtect: false, cost: quote.baseCost + quote.amulet });
    performEnhancement(item, true, true);
    expect(useEnhance.getState().session).toMatchObject({ amuletUsed: 1, protectUsed: 0, spent: quote.cost });
    expect(price(setup(MAX_ENHANCE))).toBeNull();
  });
  it('凯莉的报价不改变真实概率，保底必升一级且不收费买符或保护', () => {
    const item = setup(12);
    const quote = price(item);
    expect(quote.quotedRate - quote.rate).toBeCloseTo(.15);
    initial.setPity(PITY_THRESHOLD);
    const safe = price(item);
    expect(safe).toMatchObject({ guaranteed: true, rate: 1, critChance: 0, cost: quote.baseCost });
    expect(performEnhancement(item, true, true)).toMatchObject({ rate: 1, toLevel: 13, pityAfter: 0, outcome: 'guaranteed' });
    expect(useEnhance.getState().session).toMatchObject({ protectUsed: 0, amuletUsed: 0, spent: safe.cost });
  });
  it('自定义零费率与简短率表生效，成长上限不改变当前计价品级', () => {
    const plain = price(setup(6));
    expect(price(setup(6, { gradeDesc: '蓝色（成长上限：永恒）' })).baseCost).toBe(plain.baseCost);
    initial.upsertBoss({ ...DEFAULT_BOSSES[0], costMul: 0 });
    initial.setTables({ base: [.4], amuletRateAdd: 0 });
    const item = setup(6);
    expect(price(item)).toMatchObject({ cost: 0, rate: .4, useAmulet: false });
  });
  it('归零只减掉当前等级的评分，不重复兑现峰值词缀', () => {
    vi.spyOn(Math, 'random').mockReturnValue(.999);
    const item = setup(8, { score: '74（蓝色）', maxEnhanceLevel: 12, affixLevel: 9 });
    expect(performEnhancement(item, false, false).outcome).toBe('reset');
    expect(inventory()[0]).toMatchObject({ score: '50（蓝色）', enhanceLevel: 0, maxEnhanceLevel: 12, affixLevel: 9 });
  });
  it('一件装备只强化一次，原件保留装备槽与镶嵌，余件无重复效果', () => {
    const item = setup(1, { quantity: 4, effect: '迅捷 【镶嵌加成：力量+9】', gems: [gem], score: '41（蓝色）' });
    vi.spyOn(Math, 'random').mockReturnValue(.001);
    expect(performEnhancement(item, false, false).outcome).toBe('crit');
    expect(inventory()).toMatchObject([
      { id: item.id, quantity: 1, equipped: true, enhanceLevel: 3, affixLevel: 1, maxEnhanceLevel: 3, score: '47（蓝色）', gems: [gem] },
      { quantity: 3, equipped: false, enhanceLevel: 1, score: '41（蓝色）', effect: '迅捷' },
    ]);
    expect(inventory()[1].gems).toBeUndefined();
    expect(() => performEnhancement(item, false, false)).toThrow();
  });
  it('只分解一件、原值退回单份宝石，真实分解才累计保底', () => {
    vi.spyOn(Math, 'random').mockReturnValue(.999);
    const item = setup(10, { quantity: 3, gems: [gem] });
    initial.setPity(9);
    const before = balance(), quote = price(item), snapshot = useEnhance.getState();
    expect(performEnhancement(item, true, true, snapshot).outcome).toBe('fail');
    expect(inventory()).toHaveLength(1);
    expect(before - balance()).toBe(quote.cost);
    expect(useEnhance.getState().pity).toBe(9);
    expect(() => performEnhancement(item, true, true, snapshot)).toThrow();
    expect(performEnhancement(item, false, false).outcome).toBe('destroy');
    expect(inventory()).toMatchObject([
      { quantity: 2, equipped: false, enhanceLevel: 10 },
      { name: gem.name, quantity: 1, effect: gem.statText, gradeDesc: gem.tier, category: '宝石' },
    ]);
    expect(useEnhance.getState().pity).toBe(10);
  });
  it('扣款后会话失效时，拆堆、返还、货币及保底全部回退', () => {
    vi.spyOn(Math, 'random').mockReturnValue(.999);
    const item = setup(10, { quantity: 2, gems: [gem] }), before = balance();
    const unsub = useItems.subscribe((state, old) => { if (state.currency !== old.currency && state.currency.乐园币 < before) initial.endSession(); });
    try { expect(() => performEnhancement(item, false, false)).toThrow('强化会话'); }
    finally { unsub(); }
    expect(inventory()).toEqual([item]);
    expect(balance()).toBe(before);
    expect(useEnhance.getState()).toMatchObject({ pity: 0, session: { spent: 0, curLevel: 10 } });
  });
  it('余额不足、借用、锁定、归档、非法数量与过期报价均不扣款', () => {
    for (const patch of [{ id: 'a__mp_loan_1' }, { locked: true }, { archived: true }, { quantity: 0 }, { quantity: 1.2 }]) {
      const item = setup(3, patch), before = balance();
      expect(() => performEnhancement(item, true, true)).toThrow();
      expect(balance()).toBe(before);
    }
    const item = setup(4), old = useEnhance.getState(), before = balance();
    initial.selectBoss('honest');
    expect(() => performEnhancement(item, false, false, old)).toThrow();
    expect(balance()).toBe(before);
    useItems.setState({ currency: { ...useItems.getState().currency, 乐园币: 1 } });
    expect(() => performEnhancement(item, false, false)).toThrow('不足');
    expect(balance()).toBe(1);
  });
  it('当前等级决定失败后果，+15 不能跳级越过上限', () => {
    const opts = { useProtect: false, useAmulet: false, pity: 2 };
    const roll = vi.spyOn(Math, 'random').mockReturnValue(.999);
    for (const level of [3, 6, 7, 9, 10, 15]) {
      const result = resolveEnhance(level, DEFAULT_BOSSES[0], opts);
      expect(result.toLevel).toBe(level < 7 ? level - 1 : level < 10 ? 0 : -1);
      expect(result.pityAfter).toBe(level < 10 ? 2 : 3);
    }
    roll.mockReturnValue(0);
    expect(resolveEnhance(15, DEFAULT_BOSSES[0], opts)).toMatchObject({ outcome: 'success', toLevel: 16 });
  });
});
