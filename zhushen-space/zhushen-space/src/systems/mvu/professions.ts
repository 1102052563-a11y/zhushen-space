import * as z from 'zod/mini';
import { sameProf, stripRecipeLabel, useCharacters, type Recipe, type SubProfession } from '../../store/characterStore';
import { subProfMastery, useSubProfTree } from '../../store/subProfTreeStore';
import { boundedNumber } from './limits';
import { MvuValidationError } from './validation';
import { isRelaxedMvu } from './relaxed';
import { practicedRecipe } from '../recipePractice';

type Data = Record<string, unknown>;
const fail = (reason: string) => new MvuValidationError('MVU 副职业更新失败：' + reason);
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw fail(reason);
}
const current = () => useCharacters.getState().characters.B1?.subProfessions;
const show = (value?: string) => String(value ?? '').replace(/[\p{Cc}<>]/gu, ' ');
const key = (name: string) => name.replace(/[\s·•・\-—_,，.。、|｜()（）【】\[\]:：]/gu, '').toLowerCase();
const line = (length: number) => z.string().check(z.maxLength(length), z.refine(v =>
  !!v && v.trim() === v && !/[\p{Cc}\p{Cf}\u2028\u2029<>{}\\="]|[A-Za-z_]\w*\s*\(/u.test(v)));
const fields = { 档位: z.optional(line(64)), 材料: z.optional(line(1024)), 产物: z.optional(line(2048)), 描述: z.optional(line(2048)) };
const edit = z.strictObject({ ...fields, 基础增量: z.optional(z.unknown()) });
const add = z.strictObject({ ...fields, 名称: line(64), 材料: line(1024), 产物: line(2048) });

function named<T extends { name: string }>(rows: readonly T[]) {
  const used = new Set<string>();
  return rows.map(row => {
    let name = show(row.name);
    if (!name || name.startsWith('_') || name === 'prototype' || Object.hasOwn(Object.prototype, name)) name = '名称·' + name;
    const root = name;
    for (let i = 2; used.has(name); i++) name = root + '·' + i;
    used.add(name);
    return [name, row] as const;
  });
}
function treeRecipes() {
  return new Set(Object.values(useSubProfTree.getState().trees)
    .flatMap(tree => tree.nodes.map(n => n.grants?.recipe?.name)).filter((s): s is string => !!s).map(key));
}

function recipeView(r: Recipe, tree: Set<string>) {
  return {
    _编号: r.id, _名称: show(r.name), 档位: show(r.tier), _熟练度: r.progress ?? 0,
    材料: show(r.materials), 产物: show(r.output), 描述: show(r.desc), _加入时间: r.addedAt,
    _配方树节点: !!r.alchemyId || !!r.jewelId || !!r.sealId || !!r.mechanicId || !!r.enchantId || tree.has(key(r.name)), 基础增量: 0,
    ...(r.alchemyId || r.jewelId || r.sealId || r.mechanicId || r.enchantId ? { _原典: '只读，实作由合成工坊结算' } : {}),
  };
}

function professionView(sp: SubProfession, tree: Set<string>) {
  const m = subProfMastery(sp.name);
  const seen = useSubProfTree.getState().progress.B1?.evoSeenTier?.[sp.name] ?? 0;
  return {
    _名称: show(sp.name), _类别: show(sp.category), _档位: m.tier, _总熟练度: m.pct,
    _配方称呼: show(sp.recipeLabel), _描述: show(sp.desc), _效果: show(sp.effect), _加入时间: sp.addedAt,
    _当前档: m.tier, _本档进度: m.pct, _累计投入: m.spent, _下档所需: m.nextMin ?? null,
    _成长倍率: m.growthMul, _待全配方质变: m.idx > seen && (!sp.recipes?.length || sp.recipes.some(r => !r.alchemyId && !r.jewelId && !r.sealId && !r.mechanicId && !r.enchantId)),
    配方: Object.fromEntries(named(sp.recipes ?? []).map(([name, recipe]) => [name, {
      ...recipeView(recipe, tree), ...(m.idx > seen && (recipe.alchemyId || recipe.jewelId || recipe.sealId || recipe.mechanicId || recipe.enchantId || recipe.mvuEvoTier === m.idx) ? { _本档已质变: true } : {}),
      ...(recipe.specialty ? { _专精: ({ economy:'节材', potency:'增效', stability:'稳定复现' })[recipe.specialty] } : {}),
    }])),
    新增配方: [] as Data[],
  };
}

const rules = [
  '  副职业:',
  '    type: object',
  '    check:',
  '      - 沿用已解锁副职业名和配方名，职业、配方树和总熟练度只读。只在本轮实际练习、制作、使用或钻研配方后修改 /副职业/职业名/配方/配方名/基础增量。',
  '      - 每个实际练习的配方或技法只写一条 replace 到基础增量，值为 3 至 20 的整数，随手使用 3 至 8，反复制作钻研 10 至 20。前端自动乘成长倍率，配方熟练度最高 100。_熟练度是只读的当前值，不写新总数，不手动加倍。',
  '      - 工坊已经入库的制作不再扣款、耗材、发放、改良或加熟练。随后饮用、交付只处理本次新动作。买卖成品、持有图纸、回忆和计划不算练习。医术、鉴定、侦查等技法按实际行动记录，不生成无关产物。',
  '      - 只有正文明确改良或突破，才改配方的产物、材料、档位和描述，产物写清增强效果。_待全配方质变 为 true 时更新未标记 _本档已质变 的配方产物，部分更新会保留，全部更新后自动记档。',
  '      - 已解锁职业的配方若只登记了名称，可在正文明确说出该配方和具体内容时，用 replace 逐项补录空白材料、产物或描述，照录原文。补录不升档、不重复学习、不增加熟练度。首次学会树外配方时按下条登记，不要把同一配方重复登记成技能或物品。',
  '      - 仅当正文明确写出主角学会了某一树外配方，才向 /副职业/职业名/配方/- 插入名称、材料、产物，可附档位和描述。获得图纸不等于学会。配方树已有的节点只能由玩家点亮，禁止代学。所有文本使用单行字符串。',
].join('\n');

function visibleProfessions(subs: SubProfession[] | undefined) {
  const seal = useSubProfTree.getState().progress.B1?.seal;
  return (subs ?? []).filter(sp => !sameProf(sp.name, '封印师') || (seal?.version === 1 && seal.enrolled && !seal.pause));
}

export function buildProfessions(_input = ''): { data: Data; rules: string } {
  const tree = treeRecipes();
  const entries = named(visibleProfessions(current())).map(([name, sp]) => [name, professionView(sp, tree)]);
  return { data: { 副职业: Object.fromEntries(entries) }, rules: entries.length ? rules :
    '  副职业:\n    type: object\n    check:\n      - 尚无已解锁副职业。只能由玩家在配方树点亮，不根据原职业、开局背景或手中图纸自动建职业、学配方或加熟练度。' };
}

function record(row: unknown, ref: Data) {
  check(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length === Object.keys(ref).length && Object.keys(ref).every(k => Object.hasOwn(row, k)),
    '不能增删既有职业、配方或字段');
  return row as Data;
}

/** 只接收角色已解锁的副职业。配方树节点、主角潜能点和职业总进度永远由原系统结算。 */
export function planProfessions(before: Data, after: Data, narrative = ''): () => void {
  const relaxed = isRelaxedMvu();
  const subs = current();
  const state = useSubProfTree.getState();
  const data = buildProfessions().data;
  check(JSON.stringify(before) === JSON.stringify(data), '职业或配方已改变');
  const ref = data.副职业 as Data;
  const next = record(record(after, data).副职业, ref);
  const tree = treeRecipes();
  const steps: Array<() => void> = [];
  const chars = useCharacters.getState();
  const ids = new Set(subs?.flatMap(sp => (sp.recipes ?? []).map(r => r.id)));
  let counter = 0;
  for (const [profession, sp] of named(visibleProfessions(subs))) {
    const base = ref[profession] as ReturnType<typeof professionView>;
    const row = record(next[profession], base);
    for (const [k, v] of Object.entries(base)) {
      if (k.startsWith('_')) check(row[k] === v, '职业档案和总熟练度只读');
    }
    const recipes = record(row.配方, base.配方);
    const list = sp.recipes ?? [];
    const names = new Set(list.map(r => key(r.name)));
    const m = subProfMastery(sp.name);
    const start = steps.length;
    const upgraded = new Set(list.filter(r => r.alchemyId || r.jewelId || r.sealId || r.mechanicId || r.enchantId || r.mvuEvoTier === m.idx).map(r => r.id));
    for (const [name, r] of named(list)) {
      const old: Data = base.配方[name];
      const value = record(recipes[name], old);
      const changes = Object.fromEntries(Object.entries(old).filter(([k, v]) => v !== value[k]).map(([k]) => [k, value[k]]));
      if (!Object.keys(changes).length || r.alchemyId || r.jewelId || r.sealId || r.mechanicId || r.enchantId) continue;
      const parsed = edit.safeParse(changes);
      check(parsed.success, '配方字段只读、格式或基础增量不正确');
      check(names.size === list.length && !list.some(other => other !== r && (other.id === r.id || other.id === r.name)),
        '配方编号或名称重复，无法安全更新');
      const p = parsed.data;
      const mentions = relaxed ? [] : narrative.split(/[。！？；\n]/).filter(s => s.includes(r.name));
      if (p.基础增量 !== undefined) {
        if (!relaxed && narrative.trim()) check(practicedRecipe(narrative, r.name, sp.name, ids.size === 1),
          '本轮没有实际练习该配方，不能增加熟练度');
        const delta = boundedNumber(p.基础增量, r.name + '基础增量', 3, 20);
        steps.push(() => chars.bumpRecipe('B1', sp.name, r.name, Math.round(delta * m.growthMul)));
      }
      if (p.产物 || p.材料 || p.档位 || p.描述) {
        const fill = !p.档位 && !(p.材料 && r.materials || p.产物 && r.output || p.描述 && r.desc);
        const evolve = base._待全配方质变 && !old._本档已质变 && !!p.产物;
        if (!relaxed && fill && !evolve) {
          const facts = mentions.filter(s => !/听说|谣传|据说|计划|如果|尚未/.test(s));
          check([p.材料, p.产物, p.描述].every(v => !v || facts.some(s => s.includes(v))), '首次补录须有配方和具体内容');
        } else if (!relaxed) {
          check(evolve || p.产物 && mentions.length, '改良已有配方须提供对应产物');
        }
        const patch = { id: r.id, name: r.name, tier: p.档位 ?? r.tier, materials: p.材料 ?? r.materials,
          output: p.产物 ?? r.output, desc: p.描述 ?? r.desc, mvuEvoTier: evolve ? m.idx : r.mvuEvoTier };
        steps.push(() => chars.addRecipe('B1', sp.name, patch));
        if (evolve) upgraded.add(r.id);
      }
    }
    if (base._待全配方质变 && list.length && upgraded.size === list.length && steps.length > start) {
      steps.push(() => state.setEvoSeenTier('B1', sp.name, m.idx));
    }
    check(Array.isArray(row.新增配方), '新增配方必须是数组');
    for (const value of row.新增配方) {
      const parsed = add.safeParse(value);
      check(parsed.success, '新增配方字段不正确');
      // 与 addRecipe 的入库名称对齐，防止「配方：已有名称」绕过重名和树节点检查。
      const p = parsed.data, name = stripRecipeLabel(p.名称), k = key(name);
      check(k && !names.has(k) && !tree.has(k), '配方已存在或需要在配方树点亮');
      if (!relaxed) {
        const mentions = narrative.split(/[。！？；\n]/).filter(s => s.includes(name));
        check(mentions.some(s => !/尚未|还没|听说|预计|打算|准备|即将/.test(s) &&
          /学会|习得|掌握|领悟|悟出|学成|学得|解锁|学到|参透|自创|研发成功/.test(s)), '获得图纸不等于学会配方');
      }
      let id: string;
      do { id = 'R_B1_' + ++counter; } while (ids.has(id));
      ids.add(id);
      names.add(k);
      steps.push(() => chars.addRecipe('B1', sp.name, { id, name, tier: p.档位,
        materials: p.材料, output: p.产物, desc: p.描述, progress: 0 }));
    }
    if (steps.length > start) check(subs?.filter(x => sameProf(x.name, sp.name)).length === 1, '职业重名或名称不合法');
  }
  return () => {
    if (!steps.length) return;
    check(current() === subs && state.trees === useSubProfTree.getState().trees &&
      state.progress.B1 === useSubProfTree.getState().progress.B1, '配方树进度或已学配方有变化');
    for (const apply of steps) apply();
  };
}
