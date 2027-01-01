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
import { generationLog, receivedGeneration } from './generationDiagnostics';
import { generateSkillFusion, generateSkillUpgrade } from './skillUpgrade';
import { settleSkillUpgrade } from './skillTraining';
import { attributeBonus } from './attrBonus';
import { gearMaxHpBonus, gearMaxEpPctBonus } from './derivedStats';
import { cancelBackground } from './backgroundTasks';
import { drainSceneNotices } from './allocNotice';
import { flushPersistWrites } from './compressedStorage';
import { itemCoreReset, seedItemsIfEmpty, reconcileItems } from './ledger/itemCore';
import { createWorkshop } from './craftSession';
import { bindPanelAutoSave } from './panelAutoSave';
import { TurnManager } from './turnManager';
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
const traced = (content: string) => ({ ...reply(content), traceId: receivedGeneration({ reply: content }) });
const review = (index = 0) => generationLog.snapshot()[index]?.review?.join('\n') ?? '';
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
    return traced(JSON.stringify(Array.from({ length: size }, (_, i) => ({ slot: i + 1, name: '灵兽' + i, category: '材料', skills: [{ name: '疾跑' }] }))));
  });
}

beforeEach(() => {
  generationLog.clear();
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
  generationLog.clear();
  cancelBackground();
  vi.restoreAllMocks();
  drainSceneNotices();
  flushPersistWrites();
});

describe('开箱作业', () => {
  it('并发开箱只给实际领取的那次回复追加入库事实，预览不携带请求号', async () => {
    startBatch(2);
    answerSlots().mockResolvedValueOnce(traced('[]'));
    const batch = createChestSession();
    await batch.runChestOpenPhase();
    expect(generationLog.snapshot()).toHaveLength(2);
    const failed = generationLog.snapshot().find(e => e.reply === '[]')!;
    const accepted = generationLog.snapshot().find(e => e.reply !== '[]')!;
    expect(failed.problem).toBeTruthy();
    expect(accepted.review?.join('')).toContain('按槽定档');
    expect(accepted.review?.join('')).not.toContain('已入库');
    expect(JSON.stringify(useChest.getState().session)).not.toContain('traceId');
    expect(batch.confirmChestOpen()).toEqual({ ok: true });
    const notes = (id: number) => generationLog.snapshot().find(e => e.id === id)?.review?.join('');
    expect(notes(failed.id)).toContain('未消耗本箱');
    expect(notes(failed.id)).not.toContain('已入库');
    expect(notes(accepted.id)).toContain('已入库');
  });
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
  it.each([true, false])('铭刻进阶锁定现名，已锁时忽略生成的改名且不重复开炉 (已锁=%s)', async locked => {
    const sword=make({gradeDesc:locked ? '传说级' : '暗金', enhanceLevel:3, craft:{potUsed:4},
      forgeName:locked ? {original:'旧剑',aliases:['旧剑'],locked:true} : undefined});
    const rune=make({id:'b',name:'火纹',category:'材料',gradeDesc:'暗金'});
    useItems.setState({items:[sword,rune]});
    itemCoreReset();
    seedItemsIfEmpty(inventory());
    const C=useCraft.getState();
    C.setMode('inscribe');
    for (const it of [sword,rune]) C.addInput({itemId:it.id,name:it.name,category:it.category,gradeDesc:it.gradeDesc,maxQty:1,qty:1});
    // 同毫秒的两条消耗事件各有独立随机编号。让品级掷骰稳定且保留编号差异。
    let nonce = 0;
    vi.spyOn(Math,'random').mockImplementation(() => (locked ? .5 : 0) + ++nonce * 1e-8);
    vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply('[{"name":"火印剑","category":"武器","affix":"【引火】：刺穿目标时产生火花。"}]'));
    const actions=createWorkshop();
    expect(await actions.runCraftPhase()).toEqual({ok:true});
    const balance=coins();
    expect(inventory()[0]).toBe(sword);
    expect(useCraft.getState().session.pending?.[0].name).toBe('铁剑');
    expect(actions.confirmCraft()).toEqual({ok:true});
    expect(actions.confirmCraft().ok).toBe(false);
    expect(coins()).toBe(balance);
    expect(inventory()).toHaveLength(1);
    expect(inventory()[0]).toMatchObject({id:'a',name:'铁剑',gradeDesc:'传说级',craft:sword.craft,enhanceLevel:3,
      forgeName:{original:locked ? '旧剑':'铁剑',locked:true}});
    expect(reconcileItems(inventory())).toEqual([]);
    itemCoreReset();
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
  it.each(['替换原件', '改动宝石', '部分分解'])('旧档叠装分解预览之后%s，核对原件和宝石实收数', async action => {
    const gem: import('../store/itemStore').SocketedGem = { name: '星辉石', tier: '蓝色', gemId: 'gem', slot: '通用', attr: '力量', statText: '力量+3', high: false };
    const sword = make({ quantity: 2, gems: [gem, gem] });
    const other = make({ id: 'b' });
    useItems.setState({ items: [other, sword] });
    const C = useCraft.getState();
    C.setMode('salvage');
    C.addInput({ itemId: sword.id, name: sword.name, category: sword.category, gradeDesc: sword.gradeDesc, maxQty: 2, qty: 1 });
    answerSlots();
    const actions = createWorkshop();
    expect(await actions.runCraftPhase()).toEqual({ ok: true });
    if (action === '替换原件') useItems.setState({ items: [other, { ...sword, addedAt: 2 }] });
    if (action === '改动宝石') sword.gems!.pop();
    const before = coins();
    expect(actions.confirmCraft().ok).toBe(action === '部分分解');
    expect(inventory().find(it => it.id === sword.id)?.quantity).toBe(action === '部分分解' ? 1 : 2);
    expect(inventory().find(it => it.id === other.id)).toEqual(other);
    expect(inventory().filter(it => it.category === '宝石')).toEqual([]);
    if (action !== '部分分解') expect(coins()).toBe(before);
    else expect(inventory().find(it => it.id === sword.id)?.gems).toEqual([gem, gem]);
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
  it('只开炉或刷新预览不保存，明确撤销时保存一次已付手工费与剩余材料', async () => {
    stage();
    const before=coins(), stock=inventory();
    const save=vi.fn(async()=>{});
    const stop=bindPanelAutoSave(new TurnManager(),()=>true,save);
    try {
      const workshop=createWorkshop();
      expect((await workshop.runCraftPhase()).ok).toBe(true);
      expect((await workshop.runCraftPhase(true)).ok).toBe(true);
      const cost=useCraft.getState().session.cost;
      expect(cost).toBeGreaterThan(0);
      expect(save).not.toHaveBeenCalled();
      useCraft.getState().backToStaging();
      await Promise.resolve();
      expect(save).toHaveBeenCalledOnce();
      expect(workshop.confirmCraft().ok).toBe(false);
      expect(coins()).toBe(before-cost);
      expect(inventory()).toBe(stock);
    } finally { stop(); }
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
  it('同一炉重新生成，最新回复无效时仍将入库归到恢复的预览', async () => {
    stage('forge');
    const request = answerSlots();
    const workshop = createWorkshop();
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    expect(await workshop.runCraftPhase(true)).toEqual({ ok: true });
    expect(review()).toContain('未重复收取手工费');
    expect(JSON.stringify(useCraft.getState().session)).not.toContain('traceId');
    request.mockResolvedValueOnce(traced('[]'));
    expect((await workshop.runCraftPhase(true)).ok).toBe(false);
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(review()).toContain('未通过校验');
    expect(review()).not.toContain('已入库');
    expect(review(1)).toContain('已入库');
    expect(review(2)).not.toContain('已入库');
  });
  it('套装最后一件写入失败，撤回整套、套装定义和消耗，重试沿用相同预览', async () => {
    stage('suit');
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced(JSON.stringify({
      set: { name: '静谧', tiers: [{ need: 5, bonus: '敏捷+1' }, { need: 6, bonus: '敏捷+2' }] },
      pieces: [{ name: '护盾', slot: 2 }, { name: '长剑', slot: 1 }, { name: '吊坠', slot: 3 }]
        .map(p => ({ ...p, affix: '【坚固】耐久+1\n【精准】命中+1\n【轻灵】敏捷+1' })),
    })));
    const workshop = createWorkshop();
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    const preview = useCraft.getState().session;
    const budget = preview.quality!.affixBudget;
    expect(review()).toContain(`预算 ${budget} 条`);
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
    expect(review()).not.toContain('已入库');
    expect(useCraft.getState().session).toBe(preview);
    expect(inventory().map(i => i.quantity)).toEqual([2]);
    useItems.setState({ addItem: saved });
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    const suit = useEquipSets.getState().sets.find(s => s.name === '静谧');
    expect(review()).toContain('3 件套装部件已入库');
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
    expect(review()).toContain('宠物强度');
    expect(review()).not.toContain('并收服');
    expect(inventory()[0].quantity).toBe(2);
    useCharacters.setState({ addSkill: saved });
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    expect(Object.keys(useNpc.getState().npcs)).toHaveLength(Object.keys(before).length + 1);
    expect(review()).toContain('并收服 1 只宠物');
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

describe('技能与天赋的生成核对', () => {
  it('目标等级与品级取本地值，支付失败与成功只更新对应回复', async () => {
    const saved = useCharacters.getState().characters;
    useCharacters.setState({ characters: {} });
    try {
      useCharacters.getState().addSkill('B1', { id: 'S_B1_01', name: '守势', level: 'Lv.9', desc: '', effect: '格挡+2', rarity: '稀有' });
      const entry = useCharacters.getState().characters.B1.skills[0];
      const input = { entry, isTalent: false, mode: 'normal' as const, points: 1, newLevelNum: 10, crossed: true, newRarity: '', customInput: '私人要求' };
      const payment = { ...input, ownerId: 'B1', pay: 'points' as const };
      vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => traced('{"name":"冒名","level":"Lv.90","rarity":"传说","effect":"格挡+5"}'));
      const first = await generateSkillUpgrade(input);
      expect(first.apply).toMatchObject({ name: '守势', level: 'Lv.10', rarity: '稀有' });
      expect(review()).toContain('Lv.9 → Lv.10');
      expect(review()).not.toMatch(/冒名|私人要求|Lv.90|已扣除/);
      expect(() => settleSkillUpgrade(payment, first.apply)).toThrow(/不足/);
      expect(review()).toContain('结算未完成');
      useItems.setState({ currency: { ...useItems.getState().currency, 技能点: 1 } });
      const next = await generateSkillUpgrade(input);
      settleSkillUpgrade(payment, next.apply);
      expect(review()).toContain('技能点已扣除');
      expect(review(1)).not.toContain('已扣除');
      expect(useItems.getState().currency.技能点).toBe(0);
      expect(JSON.stringify(useCharacters.getState().characters.B1)).not.toContain('traceId');
    } finally { useCharacters.setState({ characters: saved }); }
  });
  it('熔铸按来源类型和本地目标核对，生成阶段不宣称已写入', async () => {
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced('{"name":"回声","id":"bad","cost":"法力20"}'));
    const result = await generateSkillFusion({ outKind: 'talent', customInput: '不公开', sources: [
      { kind: 'skill', entry: { id: 'S_B1_01', name: '听风', level: 'Lv.1', desc: '', effect: '', addedAt: 1 } },
      { kind: 'talent', entry: { name: '回响', desc: '', effect: '', rarity: 'D', addedAt: 1 } },
    ] });
    expect(result.apply).not.toHaveProperty('cost');
    expect(result.apply).not.toHaveProperty('id');
    expect(review()).toContain('来源为 1 个技能和 1 个天赋，产物为 1 个天赋');
    expect(review()).not.toMatch(/不公开|已登记|已写入/);
  });
  it('黄金质变按指定档位生成天赋，专属字段在预览前排除', async () => {
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced('{"rarity":"SSS","effect":"感知+2","cost":"耗蓝"}'));
    const result = await generateSkillUpgrade({
      entry: { name: '洞察', desc: '', effect: '感知+1', rarity: 'D', addedAt: 1 },
      isTalent: true, mode: 'golden', points: 1, newLevelNum: 1, crossed: false, newRarity: 'C', customInput: '',
    });
    expect(result.apply).toMatchObject({ name: '洞察', rarity: 'C' });
    expect(result.apply).not.toHaveProperty('cost');
    expect(review()).toContain('天赋·黄金质变');
    expect(review()).toContain('目标为 C');
    expect(review()).not.toMatch(/已写入|SSS/);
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
  it('特殊物品通过腐蚀工艺直升传说级时，锁定现名并保留早期器名', async () => {
    const charm=make({category:'特殊物品',gradeDesc:'暗金',forgeName:{original:'青铜剑',aliases:['青铜剑'],locked:false}});
    useItems.setState({items:[charm]});
    vi.spyOn(Math, 'random').mockReturnValue(0.02);
    const actions = createEquipmentCraft();
    const result = await actions.runEquipCraftPhase({itemId:charm.id, processId:'corrupt'});
    if (!result.ok) throw Error(result.error);
    expect(result.preview.res.outcome).toBe('gradeUp');
    expect(inventory()[0]).toMatchObject({gradeDesc:'传说级',name:'铁剑',craft:{corrupted:true},
      forgeName:{original:'青铜剑',aliases:['青铜剑'],locked:true}});
  });
  it('模型生成的工艺即使带同名 ID，也不能覆盖现有工艺', async () => {
    const before = useEquipCraft.getState().settings.processes;
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced('{"name":"炉火","id":"forge","builtin":true}'));
    const actions = createEquipmentCraft();
    const result = await actions.runCraftProcessGenPhase('炉火');
    if (!result.ok) throw Error(result.error);
    expect(result.def.id).not.toBe('forge');
    expect(result.def.builtin).toBe(false);
    expect(review()).toContain('仅新增工艺，未加工装备');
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
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced(`<upstore>
updateItem({"itemId":"a","patch":{"affix":"【消音】：挥击时压低声响。【消音】：重复。【越额】：不应出现。","effect":"静音","enhanceLevel":8,"name":"改名"}})
updateItem({"itemId":"b","patch":{"effect":"失效"}})
adjustCurrency({"type":"乐园币","amount":800})
</upstore>`));
    const before = coins();
    const upgrade = createEquipmentUpgrade(vi.fn());
    const args = { itemId: 'a', startLevel: 0, newLevel: 3 };
    expect(await upgrade.runEnhanceFinalizePhase(args)).toMatchObject({ ok: true, changed: true });
    expect(inventory()[0]).toMatchObject({ name: '铁剑', enhanceLevel: 2, affixLevel: 3, effect: '静音' });
    expect(review()).toMatch(/峰值 \+0 → \+3.*保留 \+2/);
    expect(review()).toContain('新增 1 条词缀，共 2 条');
    expect(review()).not.toMatch(/越额|改名|800/);
    expect(splitAffixEntries(inventory()[0].affix)).toEqual(['【锋锐】：锋利。', '【消音】：挥击时压低声响。']);
    expect(inventory()[1].effect).toBe('');
    expect(coins()).toBe(before);
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(false);
  });
  it.each([
    '镜片可辨雾中轮廓。',
    '触发时呈现微光；智力+6、敏捷+3、生命上限+40；智力+6',
    '折光更柔和；智力＋９９９、敏捷-70、生命上限+800、法力上限+90%、魅力+5',
  ])('强化收尾保留旧档无标记的本体加成，重复或篡改数值不生效，回复为 %s', async effect => {
    const stats = '智力+6、敏捷+3、生命上限+40';
    const gear = make({ name: '护目镜', category: '防具', effect: '旧的描述；' + stats, enhanceLevel: 3, maxEnhanceLevel: 3, affixLevel: 0 });
    useItems.setState({ items: [gear] });
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced('<upstore>updateItem(' + JSON.stringify({
      itemId: gear.id, patch: { affix: '【折光】：减弱反光。', effect },
    }) + ')</upstore>'));
    const upgrade = createEquipmentUpgrade(vi.fn());
    expect((await upgrade.runEnhanceFinalizePhase({ itemId: gear.id, startLevel: 0, newLevel: 3 })).ok).toBe(true);
    const after = inventory()[0];
    expect(after.effect).toContain(effect.split('；')[0]);
    expect(after.effect.split(stats)).toHaveLength(2);
    expect(after.effect).not.toMatch(/旧的描述|９９９|800|90%|魅力/);
    expect(attributeBonus(after, true).flat).toEqual({ int: 6, agi: 3 });
    expect(gearMaxHpBonus([after])).toBe(40);
    expect(gearMaxEpPctBonus([after])).toBe(0);
    expect(review()).toContain('已保留原有效果中的数值');
    if (effect.includes('智力')) expect(review()).toContain('未采用回复中的数值片段');
  });
  it('连续强化按实际镶嵌重算一次，旧有条件效果不转成常驻，本体百分比不丢失', async () => {
    const gear = make({ enhanceLevel: 3, maxEnhanceLevel: 3, affixLevel: 0,
      effect: '轻盈；法力上限+5%\n暴击后触发；敏捷+7【镶嵌加成：力量+88】',
      gems: [{ name:'星辉石', tier:'传说级', gemId:'gem', slot:'通用', attr:'力量', statText:'力量+9', high:true }] });
    useItems.setState({ items: [gear] });
    const changed = (name: string) => traced('<upstore>updateItem(' + JSON.stringify({
      itemId: 'a', patch: { affix: '【' + name + '】：看清轮廓。', effect: '触发时透光；力量+99【镶嵌加成：力量+99】' },
    }) + ')</upstore>');
    vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce(changed('柔光')).mockResolvedValueOnce(changed('镜面'));
    const upgrade = createEquipmentUpgrade(vi.fn());
    for (const newLevel of [3, 6]) {
      if (newLevel === 6) useItems.getState().updateItem('a', { enhanceLevel: 6, maxEnhanceLevel: 6 });
      expect((await upgrade.runEnhanceFinalizePhase({ itemId: 'a', startLevel: newLevel - 3, newLevel })).ok).toBe(true);
      const after = inventory()[0];
      expect(after.effect.match(/镶嵌加成/g)).toHaveLength(1);
      expect(after.effect).not.toMatch(/88|99/);
      expect(after.effect).toContain('暴击后触发；敏捷+7');
      expect(attributeBonus(after, true).flat).toEqual({ str: 9 });
      expect(gearMaxEpPctBonus([after])).toBe(5);
    }
  });
  it('旧档只有镶嵌标记时沿用旧值，纯数值回复不覆盖原描述', async () => {
    useItems.setState({ items: [make({ enhanceLevel: 3, maxEnhanceLevel: 3, affixLevel: 0,
      effect: '镜面不留指纹。【镶嵌加成:智力+4】' })] });
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue(traced('<upstore>updateItem({"itemId":"a","patch":{"affix":"【清晰】：辨清远景。","effect":"全属性+88【镶嵌加成：智力+100】"}})</upstore>'));
    const upgrade = createEquipmentUpgrade(vi.fn());
    expect((await upgrade.runEnhanceFinalizePhase({ itemId: 'a', startLevel: 0, newLevel: 3 })).ok).toBe(true);
    expect(inventory()[0].effect).toContain('镜面不留指纹。');
    expect(attributeBonus(inventory()[0], true).flat).toEqual({ int: 4 });
    expect(review()).toContain('保留旧档镶嵌加成');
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
    vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => traced('{"name":"乱改","effect":"静音","gradeDesc":"创世"}'));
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
    expect(review()).toContain('本次进阶未结算');
    expect(coins()).toBe(before);
    useItems.setState({ updateItem: saved });
    expect(actions.confirmEquipAscend(second.preview)).toEqual({ ok: true });
    expect(actions.confirmEquipAscend(second.preview).ok).toBe(false);
    expect(inventory()[0]).toMatchObject({ gradeDesc: second.preview.to, name: '铁剑', ascendLv: 1 });
    expect(review()).toContain('复核品级为' + second.preview.to);
    expect(review()).not.toMatch(/乱改|创世/);
    expect(review(1)).not.toContain('已扣费');
    expect(coins()).toBe(before - second.preview.cost);
  });
  it('收尾 JSON 先核对编号和原名，只接收词缀和效果，新旧格式公用防重', async () => {
    const gear=make({enhanceLevel:3,maxEnhanceLevel:3,affixLevel:0});
    useItems.setState({items:[gear]});
    const patch={itemId:'a',name:'铁剑',affix:'【归鞘】：收刀入鞘时减轻金属摩擦声。',effect:'金属色泽更柔和。',enhanceLevel:20};
    const before=coins();
    const req=vi.spyOn(api,'apiChatFallback')
      .mockResolvedValueOnce(traced(JSON.stringify({...patch,itemId:'wrong'})))
      .mockResolvedValueOnce(traced(JSON.stringify({...patch,name:'别名'})))
      .mockResolvedValueOnce(traced(JSON.stringify(patch)));
    const upgrade=createEquipmentUpgrade(vi.fn()), args={itemId:'a',startLevel:0,newLevel:3};
    for(const ok of [false,false,true,false]){
      expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(ok);
    }
    expect(req).toHaveBeenCalledTimes(3);
    expect(inventory()[0]).toMatchObject({name:'铁剑',affixLevel:3,enhanceLevel:3});
    expect(inventory()[0].affix).toContain('归鞘');
    expect(coins()).toBe(before);
  });
  it('仅收到推理时不写入装备或重扣游戏币，原参数可安全重试',async()=>{
    const gear = make({enhanceLevel:3,maxEnhanceLevel:3,affixLevel:0});
    useItems.setState({items:[gear]});
    const before=coins();
    const req=vi.spyOn(api,'apiChatFallback').mockRejectedValueOnce(Error('模型仅返回推理，未收到正式内容'))
      .mockResolvedValueOnce(traced('<upstore>updateItem({"itemId":"a","patch":{"affix":"【回风】：迎风斩击时减轻腕部反震。"}})</upstore>'));
    const upgrade=createEquipmentUpgrade(vi.fn()), args={itemId:'a',startLevel:0,newLevel:3};
    expect((await upgrade.runEnhanceFinalizePhase(args)).error).toContain('输出上限');
    expect(inventory()[0]).toBe(gear);
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(true);
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(false);
    expect(req).toHaveBeenCalledTimes(2);
    expect(inventory()[0]).toMatchObject({enhanceLevel:3,maxEnhanceLevel:3,affixLevel:3});
    expect(coins()).toBe(before);
  });
  it.each([
    {gradeDesc:'暗金',category:'武器',choice:'candidate',selected:'折潮',locked:true},
    {gradeDesc:'暗金',category:'防具',choice:'original',selected:'旧剑',locked:true},
    {gradeDesc:'传说级',category:'特殊物品',choice:'current',selected:'铁剑',locked:true},
    {gradeDesc:'蓝色',category:'武器',choice:'candidate',selected:'折潮',locked:false},
  ] as const)('进阶确认后按目标档自动锁名，预览不锁 ($category · $gradeDesc · $choice)',async x=>{
    const source=make({gradeDesc:x.gradeDesc,category:x.category,forgeName:{original:'旧剑',aliases:['旧剑'],locked:false}});
    useItems.setState({items:[source]});
    itemCoreReset();
    seedItemsIfEmpty(inventory());
    vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply('{"name":"折潮","effect":"剑锋生出一道暗纹。"}'));
    const actions=createEquipmentCraft();
    const preview=await actions.runEquipAscendPhase({itemId:source.id});
    if(!preview.ok)throw Error(preview.error);
    expect(inventory()[0]).toBe(source);
    expect(source.forgeName?.locked).toBe(false);
    const result=x.choice==='current'?actions.confirmEquipAscend(preview.preview,x.choice,false)
      :actions.confirmEquipAscend(preview.preview,x.choice);
    expect(result).toEqual({ok:true});
    expect(inventory()[0]).toMatchObject({id:'a',name:x.selected,forgeName:{original:'旧剑',locked:x.locked}});
    const balance=coins();
    expect(actions.confirmEquipAscend(preview.preview,'candidate').ok).toBe(false);
    expect(coins()).toBe(balance);
    expect(reconcileItems(inventory())).toEqual([]);
    itemCoreReset();
  });
  it('进阶沿用同一件装备，候选名可确认锁定，原有潜力和套装记录随编号保留',async()=>{
    const base=make({gradeDesc:'暗金',combatStat:'攻击力 100',enhanceLevel:3,maxEnhanceLevel:6,affixLevel:6,craft:{potUsed:4},equipSet:'S1',gems:[]});
    useItems.setState({items:[base]});
    const request=vi.spyOn(api,'apiChatFallback').mockImplementation(async()=>traced('{"name":"折潮","combatStat":"攻击力 999999","effect":"剑锋生出一道暗纹。"}'));
    const actions=createEquipmentCraft();
    const res=await actions.runEquipAscendPhase({itemId:'a'});
    if(!res.ok)throw Error(res.error);
    expect(res.preview).toMatchObject({currentName:'铁剑',candidate:'折潮',original:'铁剑',canLock:true,combatStat:'攻击力 113'});
    expect(actions.confirmEquipAscend(res.preview,'candidate',true)).toEqual({ok:true});
    expect(actions.confirmEquipAscend(res.preview,'candidate',true).ok).toBe(false);
    expect(inventory()[0]).toMatchObject({id:'a',name:'折潮',gradeDesc:'传说级',forgeName:{locked:true,original:'铁剑',aliases:['铁剑']},craft:base.craft,equipSet:'S1',affix:base.affix,enhanceLevel:3,maxEnhanceLevel:6,affixLevel:6});
    useItems.getState().updateItem('a',{name:'试图篡改',forgeName:undefined});
    expect(inventory()[0].name).toBe('折潮');
    request.mockImplementation(async()=>traced('{"name":"玄钧","effect":"潮线浮现。","affix":"【斜挑】：仅在敌人架盾后挑动盾沿，无法越过完好的重盾。"}'));
    const second=await actions.runEquipAscendPhase({itemId:'a',tendency:'更名'});
    if(!second.ok)throw Error(second.error);
    expect(second.preview).toMatchObject({name:'折潮',locked:true,candidate:undefined});
    expect(actions.confirmEquipAscend(second.preview,'original').ok).toBe(true);
    expect(inventory()[0]).toMatchObject({name:'折潮',gradeDesc:'史诗级',forgeName:{locked:true}});
    expect(inventory()[0].affix).toContain('锋锐');
  });
  it('史诗级词缀拒绝叠层刷冷却，失败不扣费也不重置峰值',async()=>{
    const base=make({gradeDesc:'史诗级',maxEnhanceLevel:3,enhanceLevel:3,affixLevel:0});
    useItems.setState({items:[base]});
    const before=coins();
    const request=vi.spyOn(api,'apiChatFallback').mockImplementation(async()=>traced('{"affix":"【白昼】：命中叠加三层，刷新技能冷却。"}'));
    expect((await createEquipmentCraft().runEquipAscendPhase({itemId:'a'})).ok).toBe(false);
    request.mockImplementation(async()=>traced('<upstore>updateItem({"itemId":"a","patch":{"affix":"【白昼】：命中叠加三层，刷新CD。"}})</upstore>'));
    const upgrade=createEquipmentUpgrade(vi.fn()), args={itemId:'a',startLevel:0,newLevel:3};
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(false);
    expect(inventory()[0]).toBe(base);
    request.mockImplementation(async()=>traced('<upstore>updateItem({"itemId":"a","patch":{"affix":"【回首】：仅在对方背身时消去一声破风音，正面无效。"}})</upstore>'));
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(true);
    expect(inventory()[0].affixLevel).toBe(3);
    expect((await upgrade.runEnhanceFinalizePhase(args)).ok).toBe(false);
    expect(coins()).toBe(before);
  });
  it('锻打不重复扣潜力，切档后拒绝旧工艺和自创工艺回复', async () => {
    vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => traced('{"name":"新工艺","affix":"【静音】：静默。"}'));
    const actions = createEquipmentCraft();
    const args = { itemId: 'a', processId: 'forge' };
    const first = await actions.runEquipCraftPhase(args);
    if (!first.ok) throw Error(first.error);
    expect(review()).toContain('确认预览后扣费');
    expect(actions.confirmEquipCraft(first.preview)).toEqual({ ok: true });
    expect(review()).toContain('费用已结算');
    const before = coins();
    expect(actions.confirmEquipCraft(first.preview).ok).toBe(false);
    const pending = actions.runEquipCraftPhase(args);
    const newProcess = actions.runCraftProcessGenPhase('新工艺');
    cancelBackground();
    expect((await pending).ok).toBe(false);
    expect((await newProcess).ok).toBe(false);
    expect(review()).toContain('未保存');
    expect(review(1)).toContain('未采用结果');
    expect(useEquipCraft.getState().settings.processes.some(p => p.name === '新工艺')).toBe(false);
    expect(coins()).toBe(before);
  });
  it('重复精髓不再拆第二件，物品未删除时撤销图鉴录入', () => {
    const actions = createEquipmentCraft();
    const saved = useItems.getState().removeItem;
    useItems.setState({ removeItem: () => {} });
    expect(actions.extractEssence('a', 0).ok).toBe(false);
    expect(useEquipCraft.getState().essences).toHaveLength(0);
    useItems.setState({ removeItem: saved });
    expect(actions.extractEssence('a', 0).ok).toBe(true);
    useItems.setState({ items: [make({ id: 'b' })] });
    expect(actions.extractEssence('b', 0).ok).toBe(false);
    expect(inventory()).toHaveLength(1);
    expect(useEquipCraft.getState().essences).toHaveLength(1);
  });
});
