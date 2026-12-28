import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChest, canSelectChest } from '../store/chestStore';
import { ITEM_GRADES, useItems, splitAffixEntries, type InventoryItem } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import { chestCategoryLock, chestGradeNum, chestOdds, chestRoller, isChest, rollChestPlan } from './chestEngine';
import { createChestSession } from './chestSession';
import { cancelBackground } from './backgroundTasks';
import { drainSceneNotices } from './allocNotice';
import * as api from './apiChat';

const box = (patch: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'case', category: '特殊物品', name: '宝箱', gradeDesc: '蓝色', quantity: 4, tags: [],
  addedAt: 33, effect: '', equipped: false, ...patch,
});

describe('宝箱识别与出货范围', () => {
  it('明确档位优先，复合品级、成长上限和旧档词不能跨档', () => {
    expect(chestGradeNum(box({ gradeDesc: '暗紫色（可成长至创世）' }))).toBe(5);
    expect(chestGradeNum(box({ gradeDesc: '蓝色/史诗级' }))).toBe(3);
    expect(chestGradeNum(box({ gradeDesc: '淡金色' }))).toBe(6);
    expect(chestGradeNum(box({ gradeDesc: '', numeric: { grade: 11 } }))).toBe(11);
    expect(chestGradeNum(box({ gradeDesc: '', name: '白金宝箱' }))).toBe(6);
    expect(chestGradeNum(box({ gradeDesc: '', name: '轮回乐园补给箱' }))).toBe(3);
    expect(chestGradeNum(box({ gradeDesc: '', name: '神秘宝箱（最高可成长至永恒）' }))).toBe(3);
    expect(isChest(box({ name: '宝箱钥匙' }))).toBe(false);
    expect(isChest(box({ name: '蓝色武器箱' }))).toBe(true);
    expect(chestCategoryLock(box({ name: '武器补给箱' }))).toEqual(['武器']);
    expect(chestCategoryLock(box({ intro: '击败武器大师后取得。' }))).toBeNull();
  });

  it('兼容旧箱不能把矿石、钥匙、武器当成可开启物', () => {
    expect(canSelectChest(box({name:'密封包裹'}),true)).toBe(true);
    expect(canSelectChest(box({name:'远古罗盘',effect:'解封后可获得宝物'}),true)).toBe(true);
    expect(canSelectChest(box({name:'宝箱钥匙'}),true)).toBe(false);
    expect(canSelectChest(box({name:'白铁矿',category:'材料'}),true)).toBe(false);
    expect(canSelectChest(box({name:'旧剑匣',category:'武器'}),true)).toBe(false);
  });

  it('逐档验证主奖保底、实际数量和全部单件上限', () => {
    for (const [i, gradeDesc] of ITEM_GRADES.entries()) {
      for (const luck of [0, 20, 400, 3000]) {
        const odds = chestOdds(i + 1, luck);
        const chest = box({ gradeDesc });
        for (let j = 0; j < 24; j++) {
          const plan = rollChestPlan(chest, luck, chestRoller(chest, j));
          expect(plan.count >= odds.min && plan.count <= odds.max).toBe(true);
          expect(plan.slots[0].gradeNum).toBeGreaterThanOrEqual(odds.floor);
          expect(plan.slots.every(s => s.gradeNum >= 1 && s.gradeNum <= plan.slots[0].gradeNum && s.gradeNum <= i + 1)).toBe(true);
        }
      }
    }
    expect(chestOdds(1, 0).peak).toBe(1);
    expect(chestOdds(3, 100).peak).toBe(.65);
    expect(chestOdds(15, 3000)).toMatchObject({ min: 4, max: 7, floor: 15, peak: 1 });
  });
});

describe('开箱会话', () => {
  const C = useChest.getState();
  const jobs = () => useChest.getState().session.jobs;
  const items = () => useItems.getState().items;
  function begin(qty = 1) {
    C.setSelectQty('case', qty, 4);
    expect(C.startBatch(items()).ok).toBe(true);
    return createChestSession();
  }
  function replies(name = '铁剑') {
    return vi.spyOn(api, 'apiChatFallback').mockImplementation(async (_, messages) => {
      const size = Number(messages.at(-1)?.content.match(/输出长度为 (\d+)/)?.[1]);
      const content = JSON.stringify(Array.from({ length: size }, (_, i) => ({
        slot: i + 1, name, category: '武器', score: '999999', combatStat: '攻击力 +999999',
        affix: '【一】加速【二】减速【三】风【四】火【五】雪【六】沙【七】雨',
      })));
      return { content, api: useEnhance.getState().enhanceApi };
    });
  }
  beforeEach(() => {
    C.endSession();
    useItems.setState({ items: [box()] });
    useEnhance.getState().setEnhanceUseSharedApi(false);
    useEnhance.getState().setEnhanceApi({ baseUrl: 'https://example.invalid', apiKey: 'test' });
  });
  afterEach(() => { vi.restoreAllMocks(); C.endSession(); cancelBackground(); drainSceneNotices(); });

  it('存量未变时，放弃重选和改数量不能刷新同箱奖励槽', () => {
    begin();
    const first = jobs()[0].plan;
    C.backToSelect();
    begin(3);
    expect(jobs()[0].plan).toEqual(first);
    expect(C.startBatch(items()).ok).toBe(false);
  });
  it('仅重试失败箱，成功槽保留，双入口不重复请求，重入不多扣', async () => {
    const call = replies().mockRejectedValueOnce(Error('超时'));
    const batch = begin(2);
    await Promise.all([batch.runChestOpenPhase(), createChestSession().runChestOpenPhase()]);
    const saved = jobs()[1].loot;
    expect(call).toHaveBeenCalledTimes(2);
    expect(splitAffixEntries(saved?.[0].affix ?? '').length).toBeLessThanOrEqual(3);
    expect(saved?.[0].combatStat).not.toContain('999999');
    C.resetResults(true);
    await batch.runChestOpenPhase();
    expect(call).toHaveBeenCalledTimes(3);
    expect(jobs()[1].loot).toBe(saved);
    const nested: boolean[] = [];
    const stop = useItems.subscribe(() => { if (!nested.length) nested.push(batch.confirmChestOpen().ok); });
    try { expect(batch.confirmChestOpen().ok).toBe(true); } finally { stop(); }
    expect(nested).toEqual([false]);
    expect(items()[0].quantity).toBe(2);
  });
  it('同名换箱、跨档重试都不得沿用已有奖励', async () => {
    replies();
    const batch = begin();
    await batch.runChestOpenPhase();
    useItems.setState({ items: [box({ addedAt: 999 })] });
    expect(batch.confirmChestOpen().ok).toBe(false);
    cancelBackground();
    C.resetResults();
    await batch.runChestOpenPhase();
    expect(useChest.getState().session.phase).toBe('select');
    expect(items()).toHaveLength(1);
  });
  it.each(['宝箱', '永恒宝箱'])('不产生循环宝箱 %s，失败原箱不扣', async (name) => {
    replies(name);
    const batch = begin();
    await batch.runChestOpenPhase();
    expect(jobs()[0].status).toBe('error');
    expect(batch.confirmChestOpen().ok).toBe(false);
    expect(items()[0].quantity).toBe(4);
  });
  it('宝箱钥匙可以领取，接口缺失保留原预览，开箱奖励无法手动循环开启', async () => {
    replies('宝箱钥匙');
    const batch = begin();
    await batch.runChestOpenPhase();
    expect(jobs()[0].status).toBe('done');
    C.resetResults();
    useEnhance.getState().setEnhanceApi({ baseUrl: '', apiKey: '' });
    await batch.runChestOpenPhase();
    expect(batch.confirmChestOpen().ok).toBe(true);
    const key = items().find(it => it.name === '宝箱钥匙')!;
    C.setSelectQty(key.id, 1, 1);
    expect(C.startBatch(items(), 0, true).ok).toBe(false);
  });
  it('手动模式也不能选择借入宝箱', () => {
    const loan = box({ id: 'case__mp_loan_1' });
    C.setSelectQty(loan.id, 1, 1);
    expect(C.startBatch([loan], 0, true).ok).toBe(false);
  });
});
