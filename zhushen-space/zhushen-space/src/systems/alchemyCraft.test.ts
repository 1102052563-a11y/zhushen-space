import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters, type Recipe } from '../store/characterStore';
import { useCraft } from '../store/craftStore';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useCombat } from '../store/combatStore';
import { alchemyState, alchemyDraft, saveAlchemy, BASE, PHARM } from './alchemy';
import { ALCHEMY_FORMULAS, alchemyFormula } from './alchemyCatalog';
import { alchemyEnergy, quoteAlchemy } from './alchemyCraft';
import { createWorkshop } from './craftSession';
import { inspectLearnedRecipe, ownedRecipe, recipeParts } from './craftLearned';
import { chooseSpecialty } from './recipeSpecialty';
import { playerMaxEp } from './playerVitals';
import * as api from './apiChat';

const craft = useCraft.getState;
const bag = useItems.getState;
const ch = useCharacters.getState;
const player = () => useGame.getState().player;
const bomb = '低级精神力炸弹';
const medicine = '低级炼金秘药';
const raven = '炼金渡鸦';
const reset = [useCraft, useCharacters, useItems, useGame, useSubProfTree, useCombat].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});

function prepare(id: string, role = BASE, overrides: Partial<Recipe> = {}, optIn = true) {
  const formula = alchemyFormula(id)!;
  const recipe = { id: 'orig-' + id, alchemyId: id, name: id, materials: formula.materials,
    output: id + '：' + formula.effect, progress: 30, ...overrides };
  ch().addRecipe('B1', role, recipe);
  const actual = ownedRecipe(role, recipe.id)!;
  if (optIn) {
    const a = alchemyDraft();
    Object.assign(a, { original: true, pharmacy: role === PHARM });
    a.known[id] = actual.id;
    saveAlchemy(a, '试验课');
  }
  const ingredients: InventoryItem[] = recipeParts(actual).map(({ name }) => ({
    id: 'raw-' + name, name, category: '材料', quantity: 9, equipped: false, tags: [],
    addedAt: 1, gradeDesc: '白色', effect: '',
  }));
  useItems.setState({ items: ingredients });
  expect(craft().prepareLearned(role, recipe.id)).toBeUndefined();
  return actual;
}

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useSubProfTree.setState({ progress: {} });
  useItems.setState({ items: [], currency: { ...bag().currency, 乐园币: 10_000 }, panelEvents: [] });
  craft().clearCraft();
  const max = playerMaxEp();
  useGame.getState().refillPlayer(100, max);
  vi.spyOn(Math, 'random').mockReturnValue(.45);
  vi.spyOn(api, 'apiChatFallback').mockRejectedValue(Error('不应调用外部接口'));
});
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()); });

it.each([{gradeDesc:'蓝色'}, {effect:'试制'}])('原典图纸未选品级时不能自动拿唯一够数的异品组开炉 %j', async patch => {
  const r = prepare(bomb);
  const source = bag().items.find(i => i.name === '念辉')!;
  useItems.setState({ items: [...bag().items, { ...source, id: 'other', quantity: 1, ...patch }] });
  expect(inspectLearnedRecipe(BASE,r,bag().items).ok).toBe(false);
  craft().prepareLearned(BASE,r.id);
  expect((await createWorkshop().runCraftPhase()).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(10_000);
  expect(bag().items.map(i => i.quantity)).toEqual([9,9,1]);
});

function splitBatch() {
  const r = prepare(bomb);
  const shell = bag().items.find(i => i.name === '灵印壳')!;
  const powder = bag().items.find(i => i.name === '念辉')!;
  const split = (id:string) => ({ ...powder, id, quantity:1 });
  useItems.setState({ items:[shell, { ...powder, locked:true }, split('a'), split('b')] });
  expect(craft().prepareLearned(BASE,r.id)).toBeUndefined();
  expect(craft().session.inputs.map(i=>[i.name,i.qty])).toEqual([['灵印壳',1],['念辉',2]]);
  return createWorkshop();
}

it('原典配方两组凑足一炉只算一种材料，绕过锁定组并独立登记批次', async () => {
  const ws = splitBatch();
  expect(await ws.runCraftPhase()).toEqual({ok:true});
  expect(ws.confirmCraft()).toEqual({ok:true});
  expect(bag().items.map(i=>[i.name,i.quantity])).toEqual([['灵印壳',8],['念辉',9],[bomb,1]]);
  const product = bag().items.at(-1)!.alchemy!;
  expect(alchemyState()?.batches[product.batch]).toBe(bomb);
});

it('原典预览后第二组效果改变，即使新增同品库存也不换扣或消耗法力', async () => {
  const ws = splitBatch();
  expect(await ws.runCraftPhase()).toEqual({ok:true});
  bag().updateItem('b',{effect:'质变'});
  useItems.setState(s=>({items:[...s.items,{...s.items[2],id:'fresh'}]}));
  const current = bag().items, mp = player().mp;
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(current);
  expect(player().mp).toBe(mp);
  expect(alchemyState()?.made[bomb]).toBeUndefined();
});

it('成品同名同品级但批次用途被改写，原料、法力和实作记录一起撤销', async () => {
  const ws = splitBatch();
  expect(await ws.runCraftPhase()).toEqual({ok:true});
  const current = bag().items, mp = player().mp, add = bag().addItem;
  useItems.setState({addItem:(it,...args)=>add({...it,alchemy:it.alchemy&&{...it.alchemy,uses:42}},...args)});
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(current);
  expect(player().mp).toBe(mp);
  expect(alchemyState()?.made[bomb]).toBeUndefined();
});

it('所有图纸都有明确投料。关闭原典、改材料、未实学和战斗内开炉不扣费', async () => {
  for (const f of ALCHEMY_FORMULAS) expect(recipeParts({ id: f.id, name: f.name, materials: f.materials, addedAt: 1 }).length, f.id).toBeGreaterThan(0);
  const ws = createWorkshop();
  prepare(medicine, BASE, {}, false);
  expect((await ws.runCraftPhase()).ok).toBe(false);
  expect(alchemyState()).toBeUndefined();
  prepare(bomb, BASE, { materials: '念辉 ×1' });
  expect((await ws.runCraftPhase()).ok).toBe(false);
  const r = prepare(raven);
  const a = alchemyDraft();
  a.known[raven] = '旧图纸';
  saveAlchemy(a, '旧图纸失效');
  expect((await ws.runCraftPhase()).ok).toBe(false);
  a.known[raven] = r.id;
  saveAlchemy(a, '重修');
  useCombat.setState(s => ({ battle: { ...s.battle, active: true } }));
  expect((await ws.runCraftPhase()).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(10_000);
});

it('本地预览、重试、撤销和入库阶段分别结算，普通炸弹首次八折，独立编号不合堆', async () => {
  const ws = createWorkshop();
  const r = prepare(bomb);
  const a = alchemyDraft();
  a.bomb = '快速制造';
  saveAlchemy(a, '专长');
  const start = player().mp;
  const ep = Math.ceil(playerMaxEp() * .05);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(await ws.runCraftPhase(true)).toEqual({ ok: true });
  expect(player().mp).toBe(start);
  expect(bag().currency.乐园币).toBe(9840);
  expect(bag().items[0].quantity).toBe(9);
  craft().backToStaging();
  expect(ws.confirmCraft().ok).toBe(false);
  expect(alchemyState()?.made[bomb]).toBeUndefined();
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(player().mp).toBe(start - ep);
  expect(bag().items[0].quantity).toBe(8);
  expect(ownedRecipe(BASE, r.id)?.progress).toBe(35);
  expect(craft().stageRecipe(Object.keys(craft().discovered)[0])).toBeUndefined();
  expect(craft().session.learned?.recipe.id).toBe(r.id);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(craft().session.cost).toBe(200);
  expect(ws.confirmCraft()).toEqual({ ok: true });
  const entries = bag().items.filter(i => i.alchemy?.id === bomb);
  expect(entries).toHaveLength(2);
  expect(entries[0].alchemy?.batch).not.toBe(entries[1].alchemy?.batch);
  expect(alchemyState()?.made[bomb]).toBe(2);
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it.each([.89, .995])('瑕疵和失败仅得废料，仍扣投料和 EP，不增加实作或练习 %s', async roll => {
  const ws = createWorkshop();
  const r = prepare(bomb);
  vi.mocked(Math.random).mockReturnValue(roll);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const ep = player().mp;
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(player().mp).toBeLessThan(ep);
  expect(bag().items[0].quantity).toBe(8);
  expect(bag().items.at(-1)).toMatchObject({ subType: '废料', category: '材料' });
  expect(bag().items.some(i => i.alchemy)).toBe(false);
  expect(alchemyState()?.made[bomb]).toBeUndefined();
  expect(ownedRecipe(BASE, r.id)?.progress).toBe(30);
});

it('材料、法力或版本变化会阻止确认。造物只交付休眠个体，特殊图纸不允许增效', async () => {
  const ws = createWorkshop();
  const r = prepare(raven, BASE, { progress: 100 });
  expect(chooseSpecialty(BASE, r, 'potency')).toBe(false);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  useGame.getState().setPlayerField('mp', 0);
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items[0].quantity).toBe(9);
  useGame.getState().setPlayerField('mp', playerMaxEp());
  const a = alchemyDraft();
  a.variant[raven] = '改良';
  saveAlchemy(a, '修改版本');
  expect(ws.confirmCraft().ok).toBe(false);
  delete a.variant[raven];
  saveAlchemy(a, '还原版本');
  bag().updateItem(bag().items[0].id, { locked: true });
  expect(ws.confirmCraft().ok).toBe(false);
  bag().updateItem(bag().items[0].id, { locked: false });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(bag().items.at(-1)).toMatchObject({ quantity: 1, subType: '休眠造物', alchemy: { id: raven, uses: 3 } });
  expect(alchemyState()?.companion).toBeUndefined();
});

it('独立药学使用单方专精及本门倍率，每次只写一份熟练记录', async () => {
  const ws = createWorkshop();
  const r = prepare(medicine, PHARM, { specialty: 'potency', progress: 100 });
  useSubProfTree.getState().addSubProfMastery('B1', PHARM, 60);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(ownedRecipe(BASE, r.id)).toBeUndefined();
  expect(bag().items.at(-1)?.alchemy).toMatchObject({ id: medicine, review: '合格', potency: true });
  const f = prepare('灵魂甘露', PHARM);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(ownedRecipe(PHARM, f.id)?.progress).toBe(37);
  expect(ownedRecipe(BASE, f.id)).toBeUndefined();
});

it('资格限额在入库后开始，稳定复现不重掷，节材只少第一份', async () => {
  const ws = createWorkshop();
  prepare('林荫药剂', BASE, { specialty: 'economy', progress: 100 });
  expect(craft().session.inputs.find(i => i.name === '林间微光')?.qty).toBe(1);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(bag().items.at(-1)?.alchemy?.uses).toBe(3);
  const r = prepare('林荫药剂');
  expect(quoteAlchemy({ profession: BASE, recipe: r })?.issue).toContain('游戏日');
  expect((await ws.runCraftPhase()).ok).toBe(false);
  const first = prepare('活力原液', BASE, { specialty: 'stability', progress: 100 });
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const full = alchemyEnergy(craft().session);
  expect(full).toBe(Math.ceil(playerMaxEp() / 4));
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(craft().prepareLearned(BASE, first.id)).toBeUndefined();
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(alchemyEnergy(craft().session)).toBe(Math.ceil(full * .8));
});

it('改写预览无法获得不同成品，批次登记拒绝时材料、法力和熟练度均回滚', async () => {
  const ws = createWorkshop();
  const r = prepare(medicine);
  const playerMp = player().mp;
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const pending = craft().session.pending![0];
  const original = pending.effect;
  pending.effect = '改写效果';
  expect(ws.confirmCraft().ok).toBe(false);
  pending.effect = original;
  const duplicate = '12345678-1234-1234-1234-123456789123';
  const a = alchemyDraft();
  a.batches[duplicate] = medicine;
  saveAlchemy(a, '练习用重复批次');
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(duplicate);
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items.every(i => i.quantity === 9)).toBe(true);
  expect(ownedRecipe(BASE, r.id)?.progress).toBe(30);
  expect(player().mp).toBe(playerMp);
  expect(alchemyState()?.made[medicine]).toBeUndefined();
  expect(craft().session.phase).toBe('preview');
});

it('永恒级受托药剂不会被工坊再升阶或自动评为巅峰', async () => {
  const ws = createWorkshop();
  const r = prepare('鲜红秘药', PHARM);
  useItems.setState(s => ({ items: s.items.map(i => ({ ...i, gradeDesc: '永恒' })),
    currency: { ...s.currency, 乐园币: 1_000_000_000_000 } }));
  expect(craft().prepareLearned(PHARM, r.id)).toBeUndefined();
  vi.mocked(Math.random).mockReturnValue(0);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(craft().session.quality?.tier).toBe('success');
  expect(ws.confirmCraft()).toEqual({ ok: true });
  const product = bag().items.at(-1)!;
  expect(product.gradeDesc).toBe('永恒');
  expect(product.alchemy?.review).toBe('合格');
  expect(alchemyState()?.evidence['冷却' + product.alchemy!.batch]).toBe(1);
});

it('改良图纸法力预留与实扣一致，小额消耗至少一 EP', async () => {
  const ws = createWorkshop();
  const id = '灵魂甘露';
  prepare(id, PHARM);
  const base = quoteAlchemy(craft().session.learned)!.ep;
  const a = alchemyDraft();
  a.variant[id] = '改良';
  saveAlchemy(a, '改良');
  const before = player().mp;
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const quote = craft().session.alchemyQuote!;
  expect(quote.ep).toBe(Math.max(1, Math.ceil(base * .9)));
  expect(alchemyEnergy(craft().session)).toBe(quote.ep);
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(player().mp).toBe(before - quote.ep);
  expect(bag().items.at(-1)?.alchemy?.variant).toBe('改良');
});
