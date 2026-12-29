import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useItems, splitAffixEntries, type InventoryItem } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { useEquipSets } from '../store/equipSetStore';
import { useChest } from '../store/chestStore';
import { useCraft } from '../store/craftStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import * as api from './apiChat';
import { cancelBackground } from './backgroundTasks';
import { drainSceneNotices } from './allocNotice';
import { flushPersistWrites } from './compressedStorage';
import { createWorkshop } from './craftSession';
import { createChestSession } from './chestSession';
import { createEquipmentCraft } from './equipmentCraft';
import { createEquipmentUpgrade } from './equipmentUpgrade';
import { performEnhancement } from './enhanceAttempt';
import { PITY_THRESHOLD } from './enhanceEngine';
import { addProduct, consumeMaterials, parseProductSlots, productScore } from './manufacturingCommon';
import { resetManufacturingSessions } from './manufacturing';

const coins = () => useItems.getState().currency.乐园币;
const inventory = () => useItems.getState().items;
const apiConfig = { baseUrl: 'https://example.invalid', apiKey: 'test' };
const reply = (content: string) => ({ content, api: useEnhance.getState().enhanceApi });
const make = (patch: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'a', name: '铁剑', category: '武器', gradeDesc: '蓝色', effect: '', affix: '【锋锐】：锋利。',
  quantity: 1, equipped: false, tags: [], addedAt: 1, ...patch,
});
const chest = () => make({ name: '白色宝箱', gradeDesc: '白色', quantity: 3, category: '特殊物品' });
function startBatch(n = 2) {
  useItems.setState({ items: [chest()] });
  const store = useChest.getState();
  store.setSelectQty('a', n, 3);
  expect(store.startBatch(inventory()).ok).toBe(true);
}
function stage(mode = 'crystal') {
  const input = make({ category: '材料', name: '晶石', quantity: 2 });
  useItems.setState({ items: [input] });
  const C = useCraft.getState();
  C.setMode(mode);
  C.addInput({ itemId: input.id, name: input.name, maxQty: 2, qty: 1, gradeDesc: input.gradeDesc, category: input.category });
}
function answerSlots() {
  return vi.spyOn(api, 'apiChatFallback').mockImplementation(async (_, messages) => {
    const size = Number(messages.at(-1)?.content.match(/输出长度为 (\d+)/)?.[1]);
    return reply(JSON.stringify(Array.from({ length: size }, (_, i) => ({ slot: i + 1, name: '灵兽' + i, category: '材料', skills: [{ name: '疾跑' }] }))));
  });
}

beforeEach(() => {
  useItems.setState({ items: [make()], panelEvents: [], currency: { 乐园币: 1_000_000_000, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 } });
  useEnhance.getState().endSession();
  useEnhance.getState().setEnhanceUseSharedApi(false);
  useEnhance.getState().setEnhanceApi(apiConfig);
  useEquipCraft.getState().clearCraftProgress();
  useCraft.getState().endSession();
  useCraft.getState().setCraftUseSharedApi(false);
  useCraft.getState().setCraftApi(apiConfig);
  useChest.getState().endSession();
});
afterEach(() => {
  cancelBackground();
  vi.restoreAllMocks();
  drainSceneNotices();
  flushPersistWrites();
});

describe('开箱作业', () => {
  it('同堆不足时整批拒绝；成功只消耗一次，双击不重复发奖', async () => {
    startBatch();
    answerSlots();
    const batch = createChestSession();
    await batch.runChestOpenPhase();
    const count = useChest.getState().session.jobs.reduce((sum, job) => sum + (job.loot?.length ?? 0), 0);
    expect(count).toBeGreaterThanOrEqual(2);
    useItems.getState().updateItem('a', { quantity: 1 });
    expect(batch.confirmChestOpen().ok).toBe(false);
    expect(inventory()).toHaveLength(1);
    useItems.getState().updateItem('a', { quantity: 3 });
    expect(batch.confirmChestOpen()).toEqual({ ok: true });
    expect(batch.confirmChestOpen().ok).toBe(false);
    expect(inventory().find(i => i.id === 'a')?.quantity).toBe(1);
    expect(inventory().reduce((sum, item) => sum + item.quantity, 0)).toBe(1 + count);
    const events = useItems.getState().panelEvents;
    expect(events).toMatchObject([{ source: '开箱入库' }]);
    expect(events[0].items.find(i => i.id === 'a')).toMatchObject({ delta: -2, left: 1 });
    expect(events[0].items.reduce((n, i) => n + Math.max(0, i.delta), 0)).toBe(count);
  });
  it('个别宝箱失败时只扣成功的，入库异常连同开箱记录一起撤销', async () => {
    startBatch();
    answerSlots().mockRejectedValueOnce(Error('单箱失败'));
    const batch = createChestSession();
    await batch.runChestOpenPhase();
    const preview = useChest.getState().session;
    expect(preview.jobs.map(j => j.status)).toEqual(['error', 'done']);
    const saved = useItems.getState();
    useItems.setState({ addItem: () => { throw Error('写入失败'); } });
    expect(batch.confirmChestOpen().ok).toBe(false);
    expect(inventory()).toBe(saved.items);
    expect(useChest.getState().session).toBe(preview);
    useItems.setState({ addItem: saved.addItem });
    expect(batch.confirmChestOpen().ok).toBe(true);
    expect(inventory().find(i => i.id === 'a')?.quantity).toBe(2);
  });
  it('关闭后再开，旧请求无法改新批次的阶段或预览', async () => {
    startBatch(1);
    answerSlots();
    const batch = createChestSession();
    const old = batch.runChestOpenPhase();
    useChest.getState().endSession();
    startBatch(1);
    const next = useChest.getState().session;
    await old;
    expect(useChest.getState().session).toBe(next);
    expect(batch.confirmChestOpen().ok).toBe(false);
  });
  it('跳过推演，拒绝残缺、多件重复槽和空名称', () => {
    expect(productScore('1', '蓝色')).toBe('50');
    expect(productScore('48', '蓝色')).toBe('48');
    const one = '[{"name":"成品","slot":1}]';
    expect(parseProductSlots('<开箱推演>[]</开箱推演>' + one, '开箱', 1)[0].name).toBe('成品');
    expect(() => parseProductSlots('<开箱推演>' + one, '开箱', 1)).toThrow();
    expect(() => parseProductSlots(one, '合成', 2)).toThrow();
    expect(() => parseProductSlots('[{"slot":1,"name":"甲"},{"slot":1,"name":"乙"}]', '合成', 2)).toThrow();
    expect(() => parseProductSlots('[{"name":" "}]', '开箱', 1)).toThrow();
  });
});

describe('合成与御兽', () => {
  it('同名同档入库只叠到可用的同类物品，借用物品不能作耗材', () => {
    const item = make({ name: '晶粉', category: '材料' });
    const loan = { ...item, id: 'a__mp_loan_1' };
    useItems.setState({ items: [{ ...item, locked: true }, { ...item, category:'消耗品', id:'b' },
      { ...item, id:'c', archived:true }, loan] });
    const reward = { ...item, id:undefined };
    addProduct(reward);
    addProduct(reward);
    expect(inventory().map(i=>i.quantity)).toEqual([1,1,1,1,2]);
    expect(()=>consumeMaterials([{ itemId:loan.id, name:loan.name, gradeDesc:loan.gradeDesc, qty:1 }],false)).toThrow('借入');
  });
  it('同档铭刻保留强化后评分与原攻防，预览后更改原装备则需要重生成', async () => {
    const sword = make({score:'59', combatStat:'攻击力 +23', enhanceLevel:3, gems:[], numeric:{grade:3}});
    const rune = make({id:'b', name:'火纹', category:'材料'});
    useItems.setState({items:[sword, rune]});
    const C = useCraft.getState();
    C.setMode('inscribe');
    for (const it of [sword,rune]) C.addInput({itemId:it.id, name:it.name, category:it.category, gradeDesc:it.gradeDesc, maxQty:1, qty:1});
    vi.spyOn(Math,'random').mockReturnValue(.55);
    vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply('[{"name":"烙印剑","category":"武器","affix":"【引火】：破甲时点燃目标。","combatStat":"攻击力 +999999"}]'));
    const actions=createWorkshop();
    expect(await actions.runCraftPhase()).toEqual({ok:true});
    const balance=coins();
    useItems.getState().updateItem(sword.id,{affix:'【破阵】：破甲。'});
    expect(actions.confirmCraft().ok).toBe(false);
    expect(inventory()).toHaveLength(2);
    expect(await actions.runCraftPhase(true)).toEqual({ok:true});
    expect(actions.confirmCraft()).toEqual({ok:true});
    expect(coins()).toBe(balance);
    expect(inventory()).toHaveLength(1);
    expect(inventory()[0]).toMatchObject({id:sword.id,score:'59',combatStat:'攻击力 +23',enhanceLevel:3});
    expect(splitAffixEntries(inventory()[0].affix)).toEqual(['【破阵】：破甲。','【引火】：破甲时点燃目标。']);
  });
  it('分解耗尽带孔装备后，嵌入的宝石只返还一颗', async () => {
    const sword=make({gems:[{name:'星辉石',tier:'传说级',gemId:'gem',slot:'通用',attr:'力量',statText:'力量+9',high:true}]});
    useItems.setState({items:[sword]});
    const C=useCraft.getState();
    C.setMode('salvage');
    C.addInput({itemId:'a', name:sword.name, category:sword.category, gradeDesc:sword.gradeDesc, maxQty:1, qty:1});
    answerSlots();
    const actions=createWorkshop();
    expect(await actions.runCraftPhase()).toEqual({ok:true});
    expect(actions.confirmCraft()).toEqual({ok:true});
    expect(actions.confirmCraft().ok).toBe(false);
    expect(inventory().filter(i=>i.category==='宝石')).toMatchObject([{name:'星辉石',quantity:1}]);
  });
  it('接口缺失时不扣费、不掷品质，重新生成也保留可确认的原预览', async () => {
    stage('forge');
    const request = answerSlots();
    const workshop = createWorkshop();
    const before = coins();
    const idle = useCraft.getState().session;
    // 旧强化和工坊接口已合并，此场景只保留工坊一份配置，再模拟密钥或地址缺失。
    useEnhance.getState().setEnhanceUseSharedApi(true);
    useCraft.getState().setCraftApi({ apiKey: '  ' });
    expect(await workshop.runCraftPhase()).toMatchObject({ ok: false, error: expect.stringContaining('接口未配置') });
    expect(request).not.toHaveBeenCalled();
    expect(useCraft.getState().session).toBe(idle);
    expect(coins()).toBe(before);
    expect(useItems.getState().panelEvents).toEqual([]);

    useCraft.getState().setCraftApi(apiConfig);
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const preview = useCraft.getState().session;
    useCraft.getState().setCraftApi({ baseUrl: '' });
    expect((await workshop.runCraftPhase(true)).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(useCraft.getState().session).toBe(preview);
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(coins()).toBe(before - preview.cost);
    expect(inventory()[0].quantity).toBe(1);
  });
  it('炼晶离线可用，关闭门类只拦截新开炉', async () => {
    stage();
    const request = answerSlots();
    const workshop = createWorkshop();
    const before = coins();
    const C = useCraft.getState();
    useEnhance.getState().setEnhanceUseSharedApi(true);
    C.setCraftApi({ apiKey: '' });
    C.toggleMode('crystal');
    try {
      expect((await workshop.runCraftPhase()).ok).toBe(false);
      expect(coins()).toBe(before);
      C.toggleMode('crystal');
      expect(await workshop.runCraftPhase()).toEqual({ ok: true });
      const { cost } = useCraft.getState().session;
      C.toggleMode('crystal');
      expect(await workshop.runCraftPhase(true)).toEqual({ ok: true });
      expect(workshop.confirmCraft()).toEqual({ ok: true });
      expect(coins()).toBe(before - cost);
      expect(inventory().some(item => item.category === '宝石')).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally { C.setConfig(C.config); }
  });
  it('已穿戴装备不能开炉、重生成或结算，卸下后仍可确认原预览', async () => {
    const weapon = inventory()[0];
    const C = useCraft.getState();
    C.setMode('forge');
    C.addInput({ itemId: weapon.id, name: weapon.name, category: weapon.category, gradeDesc: weapon.gradeDesc, maxQty: 1 });
    const request = answerSlots();
    const workshop = createWorkshop();
    const before = coins();
    useItems.getState().updateItem(weapon.id, { equipped: true });
    expect((await workshop.runCraftPhase()).ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(coins()).toBe(before);

    useItems.getState().unequipItem(weapon.id);
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const preview = useCraft.getState().session;
    useItems.getState().updateItem(weapon.id, { equipped: true });
    expect((await workshop.runCraftPhase(true)).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(inventory()).toMatchObject([{ id: weapon.id, equipped: true, quantity: 1 }]);
    expect(useCraft.getState().session).toBe(preview);
    useItems.getState().unequipItem(weapon.id);
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(inventory().some(item => item.id === weapon.id)).toBe(false);
    expect(coins()).toBe(before - preview.cost);
  });
  it('请求发出后失败只付一次手工费，沿用原品质免费重试', async () => {
    stage('forge');
    const request = answerSlots().mockRejectedValueOnce(Error('接口超时'));
    const workshop = createWorkshop();
    const before = coins();
    expect((await workshop.runCraftPhase()).ok).toBe(false);
    const failed = useCraft.getState().session;
    expect(failed.phase).toBe('error');
    expect(failed.cost).toBeGreaterThan(0);
    expect(coins()).toBe(before - failed.cost);
    expect(inventory()[0].quantity).toBe(2);
    expect(await workshop.runCraftPhase(true)).toEqual({ ok: true });
    expect(request).toHaveBeenCalledTimes(2);
    expect(useCraft.getState().session.quality).toBe(failed.quality);
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(coins()).toBe(before - failed.cost);
    expect(inventory()[0].quantity).toBe(1);
  });
  it('套装最后一件写入失败，撤回整套、套装定义和消耗，重试沿用相同预览', async () => {
    stage('suit');
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply(JSON.stringify({
      set: { name: '静谧', tiers: [{ need: 5, bonus: '敏捷+1' }, { need: 6, bonus: '敏捷+2' }] },
      pieces: [{ name: '护盾', slot: 2 }, { name: '长剑', slot: 1 }, { name: '吊坠', slot: 3 }]
        .map(p => ({ ...p, affix: '【坚固】耐久+1\n【精准】命中+1\n【轻灵】敏捷+1' })),
    })));
    const workshop = createWorkshop();
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const preview = useCraft.getState().session;
    const budget = preview.quality!.affixBudget;
    expect(preview.pending!.flatMap(p => splitAffixEntries(p.affix))).toHaveLength(budget);
    expect(preview.pending!.filter(p => p.affix)).toHaveLength(Math.min(3, budget));
    const before = useEquipSets.getState().sets;
    const saved = useItems.getState().addItem;
    useItems.setState({ addItem: item => {
      if (item.name === '吊坠') throw Error('写入中断');
      return saved(item);
    } });
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(useEquipSets.getState().sets).toBe(before);
    expect(useCraft.getState().session).toBe(preview);
    expect(inventory().map(i => i.quantity)).toEqual([2]);
    useItems.setState({ addItem: saved });
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    const suit = useEquipSets.getState().sets.find(s => s.name === '静谧');
    expect(suit?.tiers.map(t => t.need)).toEqual([2, 3]);
    expect(inventory().filter(i => i.equipSet === suit?.key).map(i => i.name)).toEqual(['长剑', '护盾', '吊坠']);
    expect(inventory().filter(i => i.equipSet === suit?.key).flatMap(i => splitAffixEntries(i.affix))).toHaveLength(budget);
  });
  it('停止后重生成免手工费，新局清除预览、选箱和进行中的强化', async () => {
    const workshop = createWorkshop();
    stage();
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const paid = coins();
    cancelBackground();
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(await workshop.runCraftPhase(true)).toEqual({ ok: true });
    expect(coins()).toBe(paid);
    useEnhance.getState().startSession('a', '铁剑', 0, 0);
    useChest.getState().setSelectQty('b', 1, 1);
    resetManufacturingSessions();
    expect(useEnhance.getState().session).toBeNull();
    expect(useChest.getState().session.selection).toEqual({});
    expect(useCraft.getState().session.inputs).toEqual([]);
    expect(workshop.confirmCraft().ok).toBe(false);
  });
  it('开炉支付一次，重生成沿用品质；材料被锁不消耗，确认后不可再次领取', async () => {
    stage();
    const workshop = createWorkshop();
    const before = coins();
    expect((await workshop.runCraftPhase()).ok).toBe(true);
    const { cost, quality } = useCraft.getState().session;
    expect((await workshop.runCraftPhase()).ok).toBe(false);
    expect((await workshop.runCraftPhase(true)).ok).toBe(true);
    expect(useCraft.getState().session.quality).toBe(quality);
    expect(coins()).toBe(before - cost);
    useItems.getState().updateItem('a', { locked: true });
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(inventory()[0].quantity).toBe(2);
    useItems.getState().updateItem('a', { locked: false });
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(inventory().map(item => [item.category, item.quantity])).toEqual([['材料', 1], ['宝石', 1]]);
  });
  it('宠物技能写入失败回滚 NPC 和材料；重试后只收服一只', async () => {
    stage('tame');
    answerSlots();
    const workshop = createWorkshop();
    const before = useNpc.getState().npcs;
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const saved = useCharacters.getState().addSkill;
    useCharacters.setState({ addSkill: () => { throw Error('技能写入失败'); } });
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(useNpc.getState().npcs).toBe(before);
    expect(inventory()[0].quantity).toBe(2);
    useCharacters.setState({ addSkill: saved });
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(Object.keys(useNpc.getState().npcs)).toHaveLength(Object.keys(before).length + 1);
    expect(inventory()[0].quantity).toBe(1);
  });
  it('载入中止待生成请求，同名材料也不被旧预览扣掉', async () => {
    stage('tame');
    const mock = answerSlots();
    const workshop = createWorkshop();
    const old = workshop.runCraftPhase();
    cancelBackground();
    stage();
    const session = useCraft.getState().session;
    expect((await old).ok).toBe(false);
    expect(mock.mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(useCraft.getState().session).toBe(session);
    expect(workshop.confirmCraft().ok).toBe(false);
    expect(inventory()[0].quantity).toBe(2);
  });
});

describe('强化与工艺', () => {
  it('虚空腐蚀立即结算，重复点击结果不可重复扣款', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.02);
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply('{"affix":"【折射】：远程攻击偏转。"}'));
    const actions = createEquipmentCraft();
    const before = coins();
    const result = await actions.runEquipCraftPhase({ itemId: 'a', processId: 'corrupt' });
    if (!result.ok) throw Error(result.error);
    expect(result.preview.instant).toBe(true);
    expect(result.preview.res.outcome).toBe('gradeUp');
    expect(inventory()[0].craft?.corrupted).toBe(true);
    expect((await actions.runEquipCraftPhase({ itemId: 'a', processId: 'forge' })).ok).toBe(false);
    expect(actions.confirmEquipCraft(result.preview).ok).toBe(false);
    expect(coins()).toBe(before - result.preview.res.cost);
  });
  it('模型生成的工艺即使带同名 ID，也不能覆盖现有工艺', async () => {
    const before = useEquipCraft.getState().settings.processes;
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply('{"name":"炉火","id":"forge","builtin":true}'));
    const actions = createEquipmentCraft();
    const result = await actions.runCraftProcessGenPhase('炉火');
    if (!result.ok) throw Error(result.error);
    expect(result.def.id).not.toBe('forge');
    expect(result.def.builtin).toBe(false);
    expect(useEquipCraft.getState().settings.processes).toEqual([...before, result.def]);
    useEquipCraft.getState().removeProcess(result.def.id);
  });
  it('强化结算报错时退回货币和装备，保底仍可用', () => {
    const E = useEnhance.getState();
    E.startSession('a', '铁剑', 0, 0);
    const it = inventory()[0];
    const before = coins();
    useEnhance.setState({ pity: PITY_THRESHOLD, applyAttempt: () => { throw Error('履历不可用'); } });
    expect(() => performEnhancement(it, false, false)).toThrow('履历不可用');
    expect(coins()).toBe(before);
    expect(inventory()[0]).toBe(it);
    useEnhance.setState({ applyAttempt: E.applyAttempt });
    expect(useItems.getState().panelEvents).toEqual([]);
    expect(performEnhancement(it, false, false).outcome).toBe('guaranteed');
    expect(useItems.getState().panelEvents).toMatchObject([{ source: '装备强化',
      items: [{ id: 'a', from: 0, to: 1 }], coins: [{ delta: coins() - before }], facts: [{ text: expect.stringContaining('现为 +1') }] }]);
    expect(inventory()[0].enhanceLevel).toBe(1);
    expect(() => performEnhancement(it, false, false)).toThrow();
  });
  it('强化收尾仅接受目标装备应得的词缀与效果，不采纳等级、改名、额外货币等指令', async () => {
    useItems.setState({ items: [make({ enhanceLevel: 2, maxEnhanceLevel: 3, affixLevel: 0 }), make({ id: 'b', name: '铜剑' })] });
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply(`<upstore>
updateItem({"itemId":"a","patch":{"affix":"【消音】：挥击时压低声响。【消音】：重复。【越额】：不应出现。","effect":"静音","enhanceLevel":8,"name":"改名"}})
updateItem({"itemId":"b","patch":{"effect":"失效"}})
adjustCurrency({"type":"乐园币","amount":800})
</upstore>`));
    const before = coins();
    const upgrade = createEquipmentUpgrade(vi.fn());
    const args = { itemId: 'a', startLevel: 0, newLevel: 3 };
    expect(await upgrade.runEnhanceFinalizePhase(args)).toMatchObject({ ok: true, changed: true });
    expect(inventory()[0]).toMatchObject({ name: '铁剑', enhanceLevel: 2, affixLevel: 3, effect: '静音' });
    expect(splitAffixEntries(inventory()[0].affix)).toEqual(['【锋锐】：锋利。', '【消音】：挥击时压低声响。']);
    expect(inventory()[1].effect).toBe('');
    expect(coins()).toBe(before);
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(false);
  });
  it('收尾只返回描述、重复词缀或空壳时不吞档，补齐后一次领取跨过的两档', async () => {
    const equipment = make({ enhanceLevel: 5, maxEnhanceLevel: 6, affixLevel: 0, effect: '原效果' });
    useItems.setState({ items: [equipment] });
    const actions = createEquipmentUpgrade(vi.fn());
    const args = { itemId: 'a', startLevel: 0, newLevel: 6 };
    const answer = vi.spyOn(api, 'apiChatFallback');
    for (const affix of ['', '【锋锐】：强化。【回风】：【回风】：', '【回风】：卸力。【回风】：重复。']) {
      answer.mockResolvedValueOnce(reply('<upstore>updateItem(' + JSON.stringify({ itemId: 'a', patch: { affix, effect: '仅改了描述' } }) + ')</upstore>'));
      expect((await actions.runEnhanceFinalizePhase(args)).ok).toBe(false);
      expect(inventory()[0]).toBe(equipment);
    }
    answer.mockResolvedValueOnce(reply('<upstore>updateItem({"itemId":"a","patch":{"affix":"【锋锐】：更锋利。【回风】：卸力。【反震】：反击。"}})</upstore>'));
    expect((await actions.runEnhanceFinalizePhase(args)).ok).toBe(true);
    expect(inventory()[0]).toMatchObject({ affixLevel: 6, enhanceLevel: 5, effect: '原效果' });
    expect(splitAffixEntries(inventory()[0].affix)).toEqual(['【锋锐】：更锋利。','【回风】：卸力。','【反震】：反击。']);
  });
  it('借入或锁定的物品不允许进阶、工艺或拆解', async () => {
    const request = vi.spyOn(api, 'apiChatFallback');
    const actions = createEquipmentCraft();
    for (const target of [make({id:'a__mp_loan_1'}), make({locked:true}), make({quantity:2})]) {
      useItems.setState({items:[target]});
      const itemId = target.id;
      expect((await actions.runEquipAscendPhase({itemId})).ok).toBe(false);
      expect((await actions.runEquipCraftPhase({itemId,processId:useEquipCraft.getState().settings.processes[0].id})).ok).toBe(false);
      expect(actions.extractEssence(itemId,0).ok).toBe(false);
      expect(inventory()[0]).toBe(target);
    }
    expect(request).not.toHaveBeenCalled();
  });
  it('进阶预览只可确认一次，旧物件作废，落库失败退费', async () => {
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply('{"name":"乱改","effect":"静音","gradeDesc":"创世"}'));
    const actions = createEquipmentCraft();
    const first = await actions.runEquipAscendPhase({ itemId: 'a' });
    if (!first.ok) throw Error(first.error);
    const before = coins();
    useItems.getState().updateItem('a', { score: '42' });
    expect(actions.confirmEquipAscend(first.preview).ok).toBe(false);
    const second = await actions.runEquipAscendPhase({ itemId: 'a' });
    if (!second.ok) throw Error(second.error);
    const saved = useItems.getState().updateItem;
    useItems.setState({ updateItem: () => {} });
    expect(actions.confirmEquipAscend(second.preview).ok).toBe(false);
    expect(coins()).toBe(before);
    useItems.setState({ updateItem: saved });
    expect(actions.confirmEquipAscend(second.preview)).toEqual({ ok: true });
    expect(actions.confirmEquipAscend(second.preview).ok).toBe(false);
    expect(inventory()[0]).toMatchObject({ gradeDesc: second.preview.to, name: '铁剑', ascendLv: 1 });
    expect(coins()).toBe(before - second.preview.cost);
  });
  it('锻打不重复扣潜力，切档后拒绝旧工艺和自创工艺回复', async () => {
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply('{"name":"新工艺","affix":"【静音】：静默。"}'));
    const actions = createEquipmentCraft();
    const args = { itemId: 'a', processId: 'forge' };
    const first = await actions.runEquipCraftPhase(args);
    if (!first.ok) throw Error(first.error);
    expect(actions.confirmEquipCraft(first.preview)).toEqual({ ok: true });
    const before = coins();
    expect(actions.confirmEquipCraft(first.preview).ok).toBe(false);
    const pending = actions.runEquipCraftPhase(args);
    const newProcess = actions.runCraftProcessGenPhase('新工艺');
    cancelBackground();
    expect((await pending).ok).toBe(false);
    expect((await newProcess).ok).toBe(false);
    expect(useEquipCraft.getState().settings.processes.some(p => p.name === '新工艺')).toBe(false);
    expect(coins()).toBe(before);
  });
  it('重复精髓不再拆第二件，物品未删除时撤销图鉴录入', () => {
    const actions = createEquipmentCraft();
    const saved = useItems.getState().binItem;
    useItems.setState({ binItem: () => {} });
    expect(actions.extractEssence('a', 0).ok).toBe(false);
    expect(useEquipCraft.getState().essences).toHaveLength(0);
    useItems.setState({ binItem: saved });
    expect(actions.extractEssence('a', 0).ok).toBe(true);
    useItems.setState({ items: [make({ id: 'b' })] });
    expect(actions.extractEssence('b', 0).ok).toBe(false);
    expect(inventory()).toHaveLength(1);
    expect(useEquipCraft.getState().essences).toHaveLength(1);
  });
});
