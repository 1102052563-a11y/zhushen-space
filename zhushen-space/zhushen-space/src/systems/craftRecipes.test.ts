import * as api from './apiChat';
import { generatedCombatStat } from './combatEquipment';
import { usePlayer } from '../store/playerStore';
import { realmFromLevel } from './derivedStats';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCraft } from '../store/craftStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { createWorkshop } from './craftSession';
import { craftInputOf, availableForCraft, craftMaterials } from './craftRecipes';
import { craftMode, craftOdds } from './craftEngine';

const ore: InventoryItem = {
  id: 'ore', name: '霜晶+1', category: '材料', subType: '矿石', gradeDesc: '蓝色',
  quantity: 5, equipped: false, tags: [], addedAt: 1, effect: '',
};
const sword: InventoryItem = { ...ore, id: 'sword', name: '旧剑', category: '武器', subType: '剑', quantity: 1 };
const craft = useCraft.getState;
const bag = useItems.getState;
const config = craft().config;

beforeEach(() => {
  craft().clearCraft();
  craft().setConfig(config);
  useItems.setState({ items: [ore, sword], currency: { ...bag().currency, 乐园币: 100_000 } });
});

describe('合成工坊·结算与重试', () => {
  it('单次批量去重，过滤借入物品，分解仅选一件', () => {
    expect(availableForCraft({ ...ore, id: 'ore__mp_loan_123' })).toBe(false);
    craft().addInputs([craftInputOf(ore, 1.7), craftInputOf(ore, 3)]);
    expect(craft().session.inputs.map(x => x.qty)).toEqual([1]);
    craft().setInputQty(ore.id, NaN);
    expect(craft().session.inputs[0].qty).toBe(1);
    craft().setMode('salvage');
    craft().addInputs([craftInputOf(ore, 3), craftInputOf(sword)]);
    expect(craft().session.inputs.map(x => x.qty)).toEqual([1]);
  });

  it('忽略取消的接口也会超时，重试保留上次可确认预览，不重复扣费或发奖', async () => {
    vi.useFakeTimers();
    const { craftApi, craftUseSharedApi } = craft();
    const workshop = createWorkshop();
    try {
      craft().setCraftUseSharedApi(false);
      craft().setCraftApi({ apiKey: 'test', baseUrl: 'https://example.invalid' });
      craft().setMode('forge');
      craft().addInput(craftInputOf(ore, 3));
      vi.spyOn(Math, 'random').mockReturnValue(.5);
      const request = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({
        content: '[{"name":"星剑","category":"武器","combatStat":"攻击力 +99999999"}]', api: craftApi,
      }).mockImplementationOnce(() => new Promise(() => {}));
      expect(await workshop.runCraftPhase()).toEqual({ ok: true });
      const original = craft().session;
      const product = original.pending![0];
      const profile = usePlayer.getState().profile;
      expect(product.combatStat).toBe(generatedCombatStat(profile.tier || realmFromLevel(profile.level),
        '武器', product.gradeDesc, product.name, product.score));
      const balance = bag().currency.乐园币;
      const retry = workshop.runCraftPhase(true);
      expect((await workshop.runCraftPhase(true)).ok).toBe(false);
      await vi.advanceTimersByTimeAsync(300_001);
      expect(await retry).toMatchObject({ ok: false, error: expect.stringContaining('超时') });
      expect(request.mock.calls[1][2]?.signal?.aborted).toBe(true);
      expect(craft().session).toBe(original);
      expect(workshop.confirmCraft().ok).toBe(true);
      expect(workshop.confirmCraft().ok).toBe(false);
      expect(bag().currency.乐园币).toBe(balance);
      expect(bag().items.find(it => it.id === ore.id)?.quantity).toBe(2);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
      craft().setCraftApi(craftApi);
      craft().setCraftUseSharedApi(craftUseSharedApi);
    }
  });
});

describe('合成配方簿', () => {
  it('炼晶确认后才记配方，复用按新背包回填，不会自动开炉；新游戏清空', async () => {
    const workshop = createWorkshop();
    craft().setMode('crystal');
    craft().addInput(craftInputOf(ore, 2));
    craft().setTendency('力量');
    expect(await workshop.runCraftPhase()).toEqual({ ok: true });
    expect(craft().discovered).toEqual({});
    const product = craft().session.pending![0].name;
    expect(workshop.confirmCraft()).toEqual({ ok: true });
    const [[key, record]] = Object.entries(craft().discovered);
    expect(record).toMatchObject({ name: product, recipe: { inputs: [{ name: ore.name, qty: 2 }] } });

    useItems.setState({ items: [{ ...ore, id: 'new', quantity: 7 }] });
    const before = bag();
    expect(craft().stageRecipe(key)).toBeUndefined();
    expect(craft().session).toMatchObject({
      modeId: 'crystal', phase: 'idle', quality: null, cost: 0, pending: null, tendency: '力量',
      inputs: [{ itemId: 'new', qty: 2, maxQty: 7 }],
    });
    expect(bag()).toBe(before);
    craft().clearCraft();
    expect(craft().discovered).toEqual({});
    expect(craft().session.inputs).toEqual([]);
  });

  it('同材不同配比独立保留，复用时恢复门类、件数与倾向', () => {
    craft().setMode('suit');
    craft().setTendency('轻甲');
    craft().setSuitPieces(5);
    craft().addInputs([craftInputOf(ore, 3), craftInputOf(sword)]);
    craft().recordDiscovered(['霜狼']);
    craft().setInputQty(ore.id, 1);
    craft().recordDiscovered(['霜鹰']);
    const records = Object.entries(craft().discovered);
    expect(records).toHaveLength(2);
    craft().setMode('forge');
    expect(craft().stageRecipe(records.find(([, r]) => r.name === '霜狼')![0])).toBeUndefined();
    expect(craft().session).toMatchObject({
      modeId: 'suit', suitPieces: 5, tendency: '轻甲',
      inputs: [{ itemId: ore.id, qty: 3 }, { itemId: sword.id, qty: 1 }],
    });
  });

  it('分堆总数足够时沿用一格投料，按实际编号跨组扣除，品质概率不变', () => {
    craft().addInput(craftInputOf(ore, 3));
    const odds = craftOdds(craft().session.inputs, craftMode('forge'));
    craft().recordDiscovered(['霜刃']);
    const [key] = Object.keys(craft().discovered);
    craft().clearInputs();
    useItems.setState({ items: [{ ...ore, quantity: 2 }, { ...ore, id: 'other', quantity: 2 }] });
    expect(craft().stageRecipe(key)).toBeUndefined();
    const { inputs } = craft().session;
    expect(inputs).toHaveLength(1);
    expect(craftMaterials(inputs).map(it => [it.itemId, it.qty])).toEqual([['ore', 2], ['other', 1]]);
    expect(craftOdds(inputs, craftMode('forge'))).toEqual(odds);
  });

  it.each([
    ['不足', [{ ...ore, quantity: 2 }, sword]],
    ['已装备', [ore, { ...sword, equipped: true }]],
    ['已锁定', [ore, { ...sword, locked: true }]],
    ['已归档', [ore, { ...sword, archived: true }]],
    ['品级不同', [ore, { ...sword, gradeDesc: '白色' }]],
    ['同名装备', [ore, sword, { ...sword, id: 'duplicate' }]],
    ['门类关闭', [ore, sword]],
    ['已在生成', [ore, sword]],
    ['旧存档', [ore, sword]],
  ] as const)('%s 时不会覆盖原有投料或花费资源', (reason, items) => {
    craft().addInputs([craftInputOf(ore, 3), craftInputOf(sword)]);
    craft().recordDiscovered(['霜剑']);
    const [key] = Object.keys(craft().discovered);
    craft().setMode('crystal');
    craft().addInput(craftInputOf(ore));
    useItems.setState({ items: [...items] });
    if (reason === '门类关闭') craft().toggleMode('forge');
    if (reason === '已在生成') craft().setGenerating();
    if (reason === '旧存档') useCraft.setState({ discovered: { [key]: { name: '霜剑', at: 1 } } });
    const before = bag(), session = craft().session;
    expect(craft().stageRecipe(key)).toBeTruthy();
    expect(craft().session).toBe(session);
    expect(bag()).toBe(before);
  });
});
