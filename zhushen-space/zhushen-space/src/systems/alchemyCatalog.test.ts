import { expect, it } from 'vitest';
import type { Recipe } from '../store/characterStore';
import type { InventoryItem } from '../store/itemStore';
import { ALCHEMY_FORMULAS, alchemyFormula, type AlchemyFormula } from './alchemyCatalog';
import { inspectLearnedRecipe, recipeParts } from './craftLearned';

it('原典编号唯一，先修全部存在、同档或更早可学，递归无环', () => {
  const seen = new Set<string>();
  function visit(f: AlchemyFormula, path: string[]) {
    expect(path, f.name).not.toContain(f.id);
    for (const p of f.requires ?? []) {
      const parent = alchemyFormula(p);
      expect(parent, p).toBeDefined();
      expect(parent!.tier).toBeLessThanOrEqual(f.tier);
      visit(parent!, [...path, f.id]);
    }
  }
  for (const f of ALCHEMY_FORMULAS) {
    expect(seen.has(f.id), f.name).toBe(false);
    seen.add(f.id);
    expect(f.id).toBe(f.name);
    expect(alchemyFormula(f.id)).toBe(f);
    expect(f.materials && f.source && f.effect && f.family).toBeTruthy();
    expect(f.tier).toBeOneOf([0, 1, 2, 3, 4]);
    if (f.progress) {
      expect(f.requires?.[0]).toBeTruthy();
      expect(f.progress).toBeLessThanOrEqual(100);
    }
    visit(f, []);
  }
});

it.each(ALCHEMY_FORMULAS)('$name 配料可直接通过工坊核方，缺任一材料不能入炉', f => {
  const job = f.branch === '药学' ? '药剂学' : '炼金术';
  const recipe: Recipe = { id: 'r', alchemyId: f.id, addedAt: 1, name: f.name, materials: f.materials };
  const parts = recipeParts(recipe);
  expect(parts.map(p => p.name + ' ×' + p.qty).join('、')).toBe(f.materials);
  const bag: InventoryItem[] = parts.map(({ name, qty }) => ({
    name, id: name, category: '材料', quantity: qty, equipped: false,
    tags: [], addedAt: 1, effect: '', gradeDesc: '白色',
  }));
  expect(inspectLearnedRecipe(job, recipe, bag)).toMatchObject({ ok: true, batches: 1, modeId: 'alchemy' });
  expect(inspectLearnedRecipe(job, recipe, bag.slice(1)).ok).toBe(false);
});

it('按作品定用途，近名配方分开，未确认和受限物品不生成制造权', () => {
  expect(alchemyFormula('活力药液')?.use).toBe('永久');
  expect(alchemyFormula('活力原液')?.use).toBe('饮用');
  expect(alchemyFormula('上古秘药')?.use).toBe('永久');
  expect(alchemyFormula('远古秘药')?.use).toBe('饮用');
  expect(alchemyFormula('生命特性·01号')?.use).toBe('永久');
  expect(alchemyFormula('1号药剂')?.use).toBe('饮用');
  expect(alchemyFormula('极之体壳')?.use).toBe('场景');
  expect(alchemyFormula('林荫药剂')?.use).toBe('携带');
  expect(alchemyFormula('龙之力')?.use).toBe('外用');
  expect(alchemyFormula('燃烧药剂')?.use).toBe('投掷');
  for (const id of [undefined, '', '自制·活力原液', '神秘之眼', '吞噬者', '荣誉复苏药剂', '全能药剂']) {
    expect(alchemyFormula(id)).toBeUndefined();
  }
});

it('原典中级、高级、特级先修熟练度与两科考核一致', () => {
  for (const [end, expected] of [['精神力炸弹', [40, 50, 50]], ['炼金秘药', [40, 50, 70]]] as const) {
    const versions = ['低级', '中级', '高级', '特级'].map(x => alchemyFormula(x + end)!);
    expect(versions.slice(1).map(x => x.progress)).toEqual(expected);
    expect(versions.slice(1).map(x => x.requires?.[0])).toEqual(versions.slice(0, -1).map(x => x.id));
  }
  expect(new Set(ALCHEMY_FORMULAS.filter(f => f.name.endsWith('级炼金秘药')).map(f => f.family))).toEqual(new Set(['基础恢复']));
});
