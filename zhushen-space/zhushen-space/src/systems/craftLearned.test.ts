import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCraft } from '../store/craftStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useCharacters, type Recipe } from '../store/characterStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { createWorkshop } from './craftSession';
import { craftInputOf } from './craftRecipes';
import { inspectLearnedRecipe, ownedRecipe, recipeParts } from './craftLearned';
import * as api from './apiChat';

const craft = useCraft.getState;
const bag = useItems.getState;
const ch = useCharacters.getState;
const reset = [useCraft, useItems, useCharacters, useSubProfTree].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const job = '炼金术';
const recipe: Recipe = { id: 'r1', name: '初级治疗药剂', tier: '熟练', materials: '红草 ×2、净水 ×1、空瓶 ×1',
  output: '初级治疗药剂：回复生命', addedAt: 1, progress: 30 };
const inventory: InventoryItem[] = ['红草', '净水', '空瓶'].map(name => ({
  name, id: name, category: '材料', quantity: 4, equipped: false, tags: [], addedAt: 1, effect: '', gradeDesc: '白色',
}));
const get = () => ownedRecipe(job, recipe.id)!;
const prepare = () => craft().prepareLearned(job, recipe.id);
const response = (effect = '回复生命', name = recipe.name) =>
  ({ content: JSON.stringify([{ name, effect, category: '消耗品' }]), api: craft().craftApi });

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useSubProfTree.setState({ progress: {} });
  ch().addRecipe('B1', job, recipe);
  craft().clearCraft();
  craft().setCraftUseSharedApi(false);
  craft().setCraftApi({ apiKey: 'test', baseUrl: 'https://example.invalid' });
  useItems.setState({ items: inventory, currency: { ...bag().currency, 乐园币: 10_000 }, panelEvents: [] });
  vi.spyOn(Math, 'random').mockReturnValue(.45);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(response());
});
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()); });

it('两炉用量与实扣对应，开炉、重试、入库只分别结算一次，记录单方熟练度', async () => {
  const ws = createWorkshop();
  useSubProfTree.getState().addSubProfMastery('B1', job, 60);
  expect(inspectLearnedRecipe(job, get(), inventory)).toMatchObject({ ok: true, batches: 2, modeId: 'alchemy' });
  expect(prepare()).toBeUndefined();
  expect(craft().session.inputs.map(i => i.qty)).toEqual([2, 1, 1]);
  expect(bag().currency.乐园币).toBe(10_000);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(await ws.runCraftPhase(true)).toEqual({ ok: true });
  expect(bag().currency.乐园币).toBe(9800);
  expect(bag().items).toEqual(inventory);
  expect(get().progress).toBe(30);
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items.find(it => it.name === recipe.name)?.quantity).toBe(1);
  expect(bag().items.find(it => it.name === '红草')?.quantity).toBe(2);
  expect(get().progress).toBe(37);
  expect(bag().panelEvents.at(-1)?.facts?.[0]?.target).toMatchObject({ kind: '配方', name: recipe.name, profession: job });
});

it('同规格分堆可用，重名异品、锁定、门类关闭和非制作技法不代选', () => {
  const [grass, ...rest] = inventory;
  const inspect = (extra: InventoryItem[]) => inspectLearnedRecipe(job, recipe, [...extra, ...rest]);
  expect(inspect([{ ...grass, locked: true }]).reason).toContain('还缺 2');
  expect(inspect([{ ...grass, quantity: 1 }, { ...grass, quantity: 1, id: 'g2' }])).toMatchObject({ ok: true, batches: 1 });
  expect(inspect([grass, { ...grass, id: 'g3', gradeDesc: '蓝色' }]).reason).toContain('手动');
  expect(inspectLearnedRecipe(job, recipe, inventory, { alchemy: false }).ok).toBe(false);
  expect(inspectLearnedRecipe('医术', recipe, inventory).modeId).toBeUndefined();
});

it('旧文字配方核对后可重用，节材只减一次，改良后原规格失效且专精保留', () => {
  ch().addRecipe('B1', job, { ...recipe, progress: 100, specialty: 'economy', materials: '红草若干、净水适量' });
  expect(prepare()).toBeUndefined();
  expect(craft().session.inputs).toEqual([]);
  craft().addInputs(inventory.slice(0, 2).map(it => craftInputOf(it, 3)));
  expect(craft().startCraft().ok).toBe(false);
  expect(craft().confirmLearnedInputs()).toBeUndefined();
  expect(craft().session.inputs.map(it => it.qty)).toEqual([2, 3]);
  expect(recipeParts(get()).map(p => p.qty)).toEqual([2, 3]);
  ch().addRecipe('B1', job, { id: recipe.id, name: recipe.name, output: '改良后的回复效果' });
  expect(get().specialty).toBe('economy');
  expect(get().craftSpec).toBeUndefined();
});

it('投料改变不能按图开炉；错产物须重生成，预览后配方变化取消入库', async () => {
  const ws = createWorkshop();
  prepare();
  craft().setInputQty('红草', 1);
  expect((await ws.runCraftPhase()).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(10_000);
  prepare();
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(response('不匹配', '错误产物'));
  expect((await ws.runCraftPhase()).ok).toBe(false);
  expect((await ws.runCraftPhase(true)).ok).toBe(true);
  ch().addRecipe('B1', job, { ...recipe, materials: '红草 ×5' });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(inventory);
  expect(bag().currency.乐园币).toBe(9800);
  expect(get().progress).toBe(30);
});

it('稳定复现沿用同档上次成功效果，熟练度封顶', async () => {
  const ws = createWorkshop();
  ch().addRecipe('B1', job, { ...recipe, progress: 99 });
  prepare();
  expect((await ws.runCraftPhase()).ok).toBe(true);
  expect(ws.confirmCraft().ok).toBe(true);
  expect(get().progress).toBe(100);
  ch().addRecipe('B1', job, { ...get(), specialty: 'stability' });
  prepare();
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(response('另一个效果'));
  expect((await ws.runCraftPhase()).ok).toBe(true);
  expect(craft().session.pending?.[0].effect).toBe('回复生命');
});

it('增效后的同名药剂与旧堆分离，反向入库和背包整理也不串效果', async () => {
  const ws = createWorkshop();
  const old = { ...inventory[0], category: '消耗品' as const, id: 'old', name: recipe.name, quantity: 1, effect: '旧效果' };
  useItems.setState({ items: [...inventory, old] });
  ch().addRecipe('B1', job, { ...recipe, progress: 100, specialty: 'potency' });
  prepare();
  expect((await ws.runCraftPhase()).ok).toBe(true);
  expect(ws.confirmCraft().ok).toBe(true);
  bag().addItem({ ...old, id: 'another' });
  bag().dedupeByName();
  const products = bag().items.filter(it => it.name === recipe.name);
  expect(products).toHaveLength(2);
  expect(products.find(it => it.effect?.includes('增效'))?.quantity).toBe(1);
  expect(products.find(it => it.effect === '旧效果')?.quantity).toBe(2);
});

it('失败品确认时消耗材料且不发熟练度；自由合成解除图纸限制', async () => {
  const ws = createWorkshop();
  vi.mocked(Math.random).mockReturnValue(.9999);
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(response('无效', '废渣'));
  prepare();
  expect((await ws.runCraftPhase()).ok).toBe(true);
  expect(craft().session.quality?.tier).toBe('fail');
  expect(ws.confirmCraft().ok).toBe(true);
  expect(get().progress).toBe(30);
  expect(bag().items.find(it => it.name === '红草')?.quantity).toBe(2);
  prepare();
  craft().detachLearned();
  expect(craft().session.learned).toBeUndefined();
  expect(craft().session.inputs.length).toBe(3);
});
