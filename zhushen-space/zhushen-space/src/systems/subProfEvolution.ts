import { useCharacters, type Recipe } from '../store/characterStore';
import { subProfMastery, useSubProfTree } from '../store/subProfTreeStore';
import { parseAllCharCommands } from './stateParser';
import { runStateTransaction } from './stateTransaction';
import { practicedRecipe } from './recipePractice';

export function prepareSubProfEvolution(narrative: string) {
  const subs = useCharacters.getState().characters['B1']?.subProfessions ?? [];
  if (!subs.length) return;

  // 各副职业当前熟练度档 + 「升档」检测（与上次演化所见对比 → 全配方质变）
  const seen = useSubProfTree.getState().progress['B1']?.evoSeenTier ?? {};
  const masteryOf: Record<string, ReturnType<typeof subProfMastery>> = Object.create(null);
  const tierUpProfs: string[] = [];
  for (const sp of subs) {
    const m = subProfMastery(sp.name, 'B1'); masteryOf[sp.name] = m;
    if (m.idx > (seen[sp.name] ?? 0)) tierUpProfs.push(sp.name);
  }
  const pending = tierUpProfs.flatMap(prof => (subs.find(x => x.name === prof)?.recipes ?? [])
    .filter(r => !r.alchemyId && !r.jewelId && !r.sealId && !r.mechanicId && !r.enchantId && r.mvuEvoTier !== masteryOf[prof].idx).map(r => ({ prof, id:r.id, name:r.name }))).slice(0,8);
  const qualiaList = pending.map(r => r.prof + '::' + r.name);

  // 预筛和落盘共用同一组实作证据。只回顾工坊、交付成品或读到图纸时不调成长接口。
  const single = subs.length === 1 && subs[0].recipes?.length === 1;
  const practiced = new Set(subs.flatMap(sp => (sp.recipes ?? [])
    .filter(r => !r.alchemyId && !r.jewelId && !r.sealId && !r.mechanicId && !r.enchantId && practicedRecipe(narrative || '', r.name, sp.name, single))));
  const mentioned = practiced.size > 0;
  if (!mentioned && qualiaList.length === 0) return;

  const ctxLines = subs.filter(sp => sp.recipes?.some(r => practiced.has(r)) ||
    pending.some(r => r.prof === sp.name)).map((sp) => {
    const m = masteryOf[sp.name];
    const recs = (sp.recipes ?? []).filter(r => practiced.has(r) || pending.some(x => x.prof === sp.name && x.id === r.id))
      .map(r => `  · ${r.name}（${r.tier ?? ''}·熟练${r.progress ?? 0}%）产物:${r.output ?? r.desc ?? ''}`).join('\n') || '  （本次没有指定配方）';
    return `【${sp.name}】副职业熟练度:${m.tier}（第${m.idx + 1}档·配方成长×${m.growthMul}）\n${recs}`;
  }).join('\n');
  const qualiaLine = qualiaList.length ? qualiaList.join('、') : '（本轮无副职业升档；除非正文明确写某配方"被改良/做得远胜从前"，否则一律别质变）';
  const userContent = `# 主角副职业与配方\n${ctxLines}\n\n# 待质变清单（这些配方所属副职业刚晋升，请逐张 addRecipe 质变）\n${qualiaLine}\n\n# 本轮正文\n${narrative}\n\n---\n据上面【铁则】只输出 <upstore> 指令块（无变化输出空 <upstore></upstore>）。`;
  return { userContent, mentioned, masteryOf, tierUpProfs, subs, pending, practiced };
}

type Plan = NonNullable<ReturnType<typeof prepareSubProfEvolution>>;
type RecipeUpdate = Partial<Recipe> & {
  prof?: string; subProfession?: string; profession?: string; recipe?: string; delta?: number; amount?: number;
};

/** 变更配方和记录已完成的升档共用检查点，失败后该档仍可重试。 */
export function settleSubProfEvolution(guard: { current(): boolean }, plan: Plan, rawReply: string,
  panel?: ReturnType<typeof import('./panelGuard').panelGuard>) {
  if (!guard.current()) return;
  const { masteryOf, tierUpProfs, subs } = plan;
  // 配方树可在等待期间独立更新。禁止把旧档位的增量或质变应用到新配方。
  if (useCharacters.getState().characters.B1?.subProfessions !== subs ||
      subs.some(sp => subProfMastery(sp.name, 'B1').idx !== masteryOf[sp.name].idx)) return;
  return runStateTransaction('副职业演化', () => {
    const reply = (rawReply || '').replace(/<think[^>]*>[\s\S]*?<\/think>/gi, '').trim();
    const cmds = parseAllCharCommands(reply).filter((c) => c.charId === 'B1' && (c.type === 'bumpRecipe' || c.type === 'addRecipe'));
    let applied = 0;
    const appliedSteps = new Set<string>();
    const chars = useCharacters.getState();
    for (const c of cmds) {
      if (panel?.character(c) || !c.payload || typeof c.payload !== 'object') continue;
      const d = c.payload as RecipeUpdate;
      const prof = d.prof ?? d.subProfession ?? d.profession;
      if (typeof prof !== 'string' || !prof) continue;
      const requested = d.name ?? d.recipe;
      const matches = subs.find(sp => sp.name === prof)?.recipes?.filter(r => r.name === requested);
      if (matches?.length !== 1 || matches[0].alchemyId || matches[0].jewelId || matches[0].sealId || matches[0].mechanicId || matches[0].enchantId) continue;
      const key = JSON.stringify([prof, matches[0].id, c.type]);
      if (appliedSteps.has(key)) continue;
      if (c.type === 'bumpRecipe') {
        const name = d.name ?? d.recipe;
        const base = Number(d.delta ?? d.progress ?? d.amount);
        if (typeof name !== 'string' || !name || !Number.isFinite(base) || base <= 0) continue;
        if (!plan.practiced.has(matches[0])) continue;
        const m = masteryOf[prof] ?? subProfMastery(prof, 'B1');
        chars.bumpRecipe('B1', prof, name, Math.max(1, Math.round(Math.min(20,base) * m.growthMul)));
        appliedSteps.add(key);
        applied++;
      } else if (c.type === 'addRecipe' && d.name) {
        // 质变只更新已学配方。保留原有编号、熟练度和本次未提供的字段。
        const old = useCharacters.getState().characters.B1?.subProfessions
          ?.find(sp => sp.name === prof)?.recipes?.find(r => r.name === d.name);
        if (!old) continue;
        const promotion = tierUpProfs.includes(prof);
        if ([d.output, d.materials, d.desc, d.tier].some(v => v !== undefined && typeof v !== 'string')) continue;
        if (promotion && (!plan.pending.some(r => r.prof === prof && r.id === old.id) || !d.output?.trim())) continue;
        if (!promotion && !plan.practiced.has(matches[0])) continue;
        chars.addRecipe('B1', prof, {
          id: old.id, name: old.name, tier: d.tier ?? old.tier, materials: d.materials ?? old.materials,
          output: d.output ?? old.output, desc: d.desc ?? old.desc,
          mvuEvoTier: promotion ? masteryOf[prof].idx : old.mvuEvoTier,
        });
        appliedSteps.add(key);
        applied++;
      }
    }
    // 空指令或只提升熟练度不能消费升档。遗漏的质变让下一轮继续处理。
    for (const prof of tierUpProfs) {
      const recipes = useCharacters.getState().characters.B1?.subProfessions?.find(sp => sp.name === prof)?.recipes ?? [];
      if (recipes.length && recipes.every(recipe => recipe.alchemyId || recipe.jewelId || recipe.sealId || recipe.mechanicId || recipe.enchantId || recipe.mvuEvoTier === masteryOf[prof].idx)) {
        useSubProfTree.getState().setEvoSeenTier('B1', prof, masteryOf[prof].idx);
      }
    }
    return applied;
  });
}
