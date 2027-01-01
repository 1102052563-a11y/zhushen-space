import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCraft } from '../store/craftStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { useCharacters, type Recipe } from '../store/characterStore';
import { createWorkshop } from './craftSession';
import { craftGroups, craftInputOf, craftMaterials, matchCraftRecipe } from './craftRecipes';
import { inspectLearnedRecipe, learnedIssue, recipeParts } from './craftLearned';
import { craftMode, validateInputs } from './craftEngine';
import { recipeAiStock } from './recipeAi';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';
import * as api from './apiChat';

const craft = useCraft.getState;
const bag = useItems.getState;
const job = '烹饪';
const name = '碧鳞果';
const base: InventoryItem = { name, id: 'a', category: '材料', subType: '鲜果', gradeDesc: '绿色', quantity: 2,
  effect: '提神', equipped: false, addedAt: 1, tags: [] };
const b = { ...base, id: 'b', quantity: 3 };
const otherGrade = { ...base, id: 'blue', gradeDesc: '蓝色', quantity: 99 };
const otherEffect = { ...base, id: 'sour', effect: '酸涩', quantity: 80 };
const recipe: Recipe = { id: 'r', name: '碧鳞果汁', materials: name + ' ×4', output: '碧鳞果汁：提神', addedAt: 1 };
const save = (r: Recipe) => useCharacters.getState().addRecipe('B1', job, r);
const prepare = () => craft().prepareLearned(job, recipe.id);
const quantities = () => bag().items.map(i => [i.id, i.quantity]);
const reset = [useItems, useCraft, useLocks, useCharacters].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [otherGrade, base, otherEffect, b], currency: { ...bag().currency, 乐园币: 500_000 }, panelEvents: [] });
  craft().clearCraft();
  craft().setCraftUseSharedApi(false);
  craft().setCraftApi({ apiKey: 'test', baseUrl: 'https://example.invalid' });
  let n = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => .4 + ++n * 1e-7);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({
    content: JSON.stringify([{ name: recipe.name, category: '消耗品', effect: '提神' }]), api: craft().craftApi,
  });
});
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()); itemCoreReset(); });

it('指定的品级和效果独立匹配，即使未注明类别也只跨同规格组扣除，成品与旧同名异效物分离', async () => {
  const ws = createWorkshop();
  save({ ...recipe, craftSpec: { inputs: [{ name, qty: 4, gradeDesc: '绿色', effect: base.effect }] } });
  const old = { ...base, name: recipe.name, id: 'old', category: '消耗品' as const, effect: '原效果' };
  useItems.setState({ items: [...bag().items, old] });
  seedItemsIfEmpty(bag().items);
  expect(prepare()).toBeUndefined();
  expect(craft().session.inputs).toMatchObject([{ qty: 4, maxQty: 5 }]);
  expect(craftMaterials(craft().session.inputs).map(p => [p.itemId, p.qty])).toEqual([['a', 2], ['b', 2]]);
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft()).toEqual({ ok: true });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(quantities().slice(0, 4)).toEqual([['blue', 99], ['sour', 80], ['b', 1], ['old', 2]]);
  expect(bag().items.at(-1)).toMatchObject({ name: recipe.name, quantity: 1, effect: '提神' });
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('未写品级的旧配方不自动动用唯一够数的高品级组，玩家可手动指定同品级分组', async () => {
  const ws = createWorkshop();
  useItems.setState({ items: [otherGrade, base, { ...b, quantity: 2 }] });
  save({ ...recipe, materials: name + ' ×5' });
  expect(prepare()).toBeUndefined();
  expect(craft().session.inputs).toEqual([]);
  expect((await ws.runCraftPhase()).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(500_000);
  useItems.setState({ items: [otherGrade, base, b] });
  craft().addInput(craftInputOf(b, 5));
  expect(craftMaterials(craft().session.inputs).map(p => p.itemId)).toEqual(['b', 'a']);
  expect(learnedIssue(craft().session, bag().items)).toBe('');
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  expect(ws.confirmCraft().ok).toBe(true);
  expect(bag().items[0]).toBe(otherGrade);
  expect(bag().items).toHaveLength(2);
});

it('同名同品级不同效果也不代选，未授权的材料效果不进入试做清单', () => {
  const inventory = [base, otherEffect, b];
  useItems.setState({ items: inventory });
  expect(inspectLearnedRecipe(job, recipe, inventory).reason).toContain('手动');
  expect(recipeAiStock().has(name)).toBe(false);
  useItems.setState({ items: [base, b, { ...otherEffect, locked: true }] });
  expect([...recipeAiStock()]).toEqual([[name, 5]]);
});

it('不同品级的配方用量独立核算，不足时不挪用另一组', () => {
  const inputs = [{ name, gradeDesc: '绿色', qty: 6 }, { name, gradeDesc: '蓝色', qty: 1 }];
  const r = { ...recipe, craftSpec: { inputs } };
  const inventory = [base, b, otherGrade];
  expect(inspectLearnedRecipe(job, r, inventory)).toMatchObject({ ok: false, batches: 0, inputs: [],
    materials: [{ available: 5 }, { available: 99 }] });
  inputs[0].qty = 4;
  expect(inspectLearnedRecipe(job, r, inventory)).toMatchObject({ ok: true, batches: 1,
    inputs: [{ qty: 4, gradeDesc: '绿色' }, { qty: 1, gradeDesc: '蓝色' }] });
});

it('多行用量先合计，炉数按同一材料库存总量核算，分组不提供额外种类', () => {
  const inventory = [base, b, { ...b, id: 'c' }];
  const r = { ...recipe, materials: name + ' ×1、' + name + ' ×3' };
  expect(recipeParts(r)).toEqual([{ name, qty: 4 }]);
  expect(inspectLearnedRecipe(job, r, inventory)).toMatchObject({ ok: true, batches: 2, materials: [{ available: 8 }] });
  const match = matchCraftRecipe({ modeId: 'forge', tendency: '', inputs: [
    { name, qty: 1 }, { name, qty: 3 },
  ] }, inventory, {});
  expect(match).toMatchObject({ ok: true, inputs: [{ qty: 4, maxQty: 8 }] });
  expect(match.ok && validateInputs(craftMode('fuse'), match.inputs).ok).toBe(false);
});

it('库存数量锁、归档、借用和已装备材料均不算入可用量', () => {
  useLocks.getState().lock(lkItemField('b', 'quantity'), 3);
  const inventory = [base, b, { ...b, id: 'other', archived: true }, { ...b, id: 'x__mp_loan_1' }, { ...b, id: 'gear', equipped: true }];
  expect(craftGroups(inventory)).toEqual([[base]]);
  expect(inspectLearnedRecipe(job, recipe, inventory)).toMatchObject({ ok: false, materials: [{ available: 2 }] });
});

it('同名分组编号重复时拒绝自动和手动开炉', async () => {
  useItems.setState({ items: [base] });
  // setState 会先按编号清理重复项，模拟旧档在清理前的异常库存。
  bag().items.push({ ...b, id: 'a' });
  expect(inspectLearnedRecipe(job, { ...recipe, materials: name + ' ×1' }, bag().items).ok).toBe(false);
  craft().setMode('crystal');
  craft().addInput(craftInputOf(base));
  expect((await createWorkshop().runCraftPhase()).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(500_000);
});

it.each([{ gradeDesc: '蓝色' }, { effect: '改变' }, { quantity: 1 }, { locked: true }, { subType: '果皮' },
  { id: 'new' }])('预览后第二组发生 %j 变化，整炉不扣且不改选其他组', async change => {
  const ws = createWorkshop();
  craft().setMode('crystal');
  craft().addInput(craftInputOf(base, 4));
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const altered = [base, { ...b, ...change }, { ...b, id: 'third' }];
  useItems.setState({ items: altered });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(altered);
  expect(craft().discovered).toEqual({});
});

it('第二组扣除失败回滚第一组，修复后只能确认一次', async () => {
  const ws = createWorkshop();
  craft().setMode('crystal');
  craft().addInput(craftInputOf(base, 4));
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const original = bag().consumeItem;
  const before = bag().items;
  useItems.setState({ consumeItem: (id, qty) => { if (id !== b.id) original(id, qty); } });
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(before);
  useItems.setState({ consumeItem: original });
  expect(ws.confirmCraft().ok).toBe(true);
  expect(ws.confirmCraft().ok).toBe(false);
  expect(quantities().slice(0, 3)).toEqual([['blue', 99], ['sour', 80], ['b', 1]]);
});

it('已审核的用量和预览成品不可原地更改，恢复原方案才能结算', async () => {
  const ws = createWorkshop();
  craft().setMode('crystal');
  craft().addInput(craftInputOf(base, 4));
  expect(await ws.runCraftPhase()).toEqual({ ok: true });
  const { inputs, pending } = craft().session;
  const before = bag().items;
  inputs[0].qty = 1;
  expect(ws.confirmCraft().ok).toBe(false);
  inputs[0].qty = 4;
  const effect = pending![0].effect;
  pending![0].effect = '替换';
  expect(ws.confirmCraft().ok).toBe(false);
  expect(bag().items).toEqual(before);
  pending![0].effect = effect;
  expect(ws.confirmCraft().ok).toBe(true);
});
