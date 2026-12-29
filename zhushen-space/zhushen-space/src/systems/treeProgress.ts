import type { CharacterData } from '../store/characterStore';
import { nameEq, sameProf } from '../store/characterStore';
import type { CharTreeProgress, TreeDef, TreeNode } from '../store/skillTreeStore';

// 只有节点与奖励等局部数据属于某一棵树。spent、奖励、兑换次数、进修、追踪永远留在角色上。
export interface TreePage extends Pick<CharTreeProgress, 'ranks' | 'minorPaid' | 'upgrades' | 'sockets' |
  'constellationsGranted' | 'constellationUpgrades' | 'grantedRefs'> {
  treeSpent: number;
  profession?: string;
  recipeIds?: Record<string, string>;
  paid?: Record<string, number[]>;
}
export interface TreeAccount {
  byTree?: Record<string, TreePage>;
  treeSpent?: number;
  unassignedSpent?: number;
  pendingLegacy?: TreePage;
  legacyTreeId?: string;
  paid?: Record<string, number[]>;
  recipeIds?: Record<string, string>;
}
type Wallet = TreeAccount & Partial<TreePage> & {
  activeTreeId?: string; ranks: Record<string, number>; spent: number; aiBonusPP: number;
};
const empty = (): TreePage => ({ ranks: {}, treeSpent: 0, grantedRefs: [] });
const amount = (v?: number) => Number.isSafeInteger(v) && v! > 0 ? v! : 0;
const snapshot = (p: Wallet, profession?: string): TreePage => ({
  profession, treeSpent: amount(p.treeSpent), ranks: p.ranks, paid: p.paid, minorPaid: p.minorPaid,
  upgrades: p.upgrades, sockets: p.sockets, grantedRefs: p.grantedRefs ?? [], recipeIds: p.recipeIds,
  constellationsGranted: p.constellationsGranted, constellationUpgrades: p.constellationUpgrades,
});

// 顶层仍暴露当前树，让原有星图、存档和旧版调用者读取相同字段。切换时只替换局部数据。
export function selectPage<P extends Wallet>(p: P, id?: string): P {
  const page = id && p.byTree && Object.hasOwn(p.byTree, id) ? p.byTree[id] : empty();
  return { ...p, ...snapshot(page as Wallet & TreePage, page.profession), activeTreeId: id };
}

// 一次状态提交内刷新当前页；不靠 subscribe 二次写入，保证重算、回退、读档的原子性。
export function indexProgress<P extends Wallet>(
  before: Record<string, P>, changed: Record<string, P>, trees: Record<string, TreeDef>,
): Record<string, P> {
  if (before === changed) return changed;
  const progress = { ...changed };
  for (const [cid, p] of Object.entries(changed)) {
    const old = before[cid], id = p.activeTreeId;
    if (old === p || !id || !trees[id]) continue;
    const treeSpent = old?.activeTreeId === id && old.byTree === p.byTree
      ? amount((old.treeSpent ?? 0) + p.spent - old.spent) : amount(p.treeSpent);
    const page = snapshot({ ...p, treeSpent }, p.byTree?.[id]?.profession || trees[id].profession);
    progress[cid] = { ...p, treeSpent, byTree: { ...p.byTree, [id]: page } };
  }
  return progress;
}

type Trees = Record<string, TreeDef>;
type Legacy = Partial<Wallet> & { unlockedNodeIds?: string[] };
function matchesOwner(p: Legacy, tree: TreeDef, node: TreeNode, c?: CharacterData) {
  if (node.grants?.recipe) {
    const sp = c?.subProfessions?.find(job => sameProf(job.name, tree.profession));
    return sp?.recipes?.some(r => nameEq(r.name, node.grants.recipe?.name) ||
      (r.id === 'RT_' + node.id && !sp.recipes.some(other => nameEq(other.name, node.grants.recipe?.name))));
  }
  const grant = p.upgrades?.[node.id];
  const skill = node.grants?.skill?.name, trait = node.grants?.trait?.name;
  return (skill && (nameEq(grant?.skill?.name, skill) || p.grantedRefs?.some(r => r.kind === 'skill' && nameEq(r.name, skill)) ||
    c?.skills?.some(x => nameEq(x.name, skill)))) ||
    (trait && (nameEq(grant?.trait?.name, trait) || p.grantedRefs?.some(r => r.kind === 'trait' && nameEq(r.name, trait)) ||
    c?.traits?.some(x => nameEq(x.name, trait)))) ||
    (node.socket && p.sockets?.[node.id]?.chainNodeIds?.some(id => tree.nodes.some(n => n.id === id)));
}

// 旧版将所有树的节点混在同一个字典中。按唯一编号、奖励/配方归属、先修关系找证据，
// 不能仅凭最后浏览过的 activeTreeId 归档。任何未确认的支出继续占用钱包，不会在迁移时退款。
export function migratePages<P extends Wallet>(source: P, trees: Trees, character?: CharacterData): P {
  if (source.byTree) return source;
  const raw: Legacy = source;
  const ranks = raw.ranks ?? Object.fromEntries((raw.unlockedNodeIds ?? []).map(id => [id, 1]));
  const p: P = { ...source, ranks, spent: amount(raw.spent), aiBonusPP: amount(raw.aiBonusPP) };
  const ids = new Set([...Object.keys(ranks), ...Object.keys(p.sockets ?? {}), ...Object.keys(p.upgrades ?? {})]);
  const owners = new Map<string, TreeDef>();
  const candidates = new Map<string, TreeDef[]>();
  for (const id of ids) {
    const all = Object.values(trees).filter(t => t.nodes.some(n => n.id === id));
    const hits = all.filter(t => matchesOwner(p, t, t.nodes.find(n => n.id === id)!, character));
    const jobs = all.filter(t => t.recipeLabel && character?.subProfessions?.some(job => sameProf(job.name, t.profession)));
    const choices = hits.length ? hits : jobs.length ? jobs : all;
    candidates.set(id, choices);
    if (choices.length === 1) owners.set(id, choices[0]);
  }
  // 同一条路径上的微星跟随唯一可证实的后继节点，分支交叉且存在多种解释时保持待核对。
  const upstream = new Map<string, Set<TreeDef>>();
  for (const [id, t] of owners) {
    const stack = [id], seen = new Set<string>();
    while (stack.length) {
      const n = stack.pop()!;
      if (seen.has(n) || !ids.has(n)) continue;
      seen.add(n);
      const hints = upstream.get(n) ?? new Set<TreeDef>();
      hints.add(t);
      upstream.set(n, hints);
      stack.push(...(t.nodes.find(x => x.id === n)?.prereqs ?? []));
    }
  }
  for (const [id, hints] of upstream) {
    const allowed = candidates.get(id)?.filter(t => hints.has(t));
    if (allowed?.length === 1) owners.set(id, allowed[0]);
  }
  const pages = new Map<string, TreePage>();
  const pending = empty();
  function page(t?: TreeDef) {
    if (!t) return pending;
    if (!pages.has(t.id)) pages.set(t.id, { ...empty(), profession: t.profession });
    return pages.get(t.id)!;
  }
  for (const id of ids) {
    const tree = owners.get(id), dest = page(tree);
    if (ranks[id]) dest.ranks[id] = ranks[id];
    if (p.sockets?.[id]) (dest.sockets ??= {})[id] = p.sockets[id];
    if (p.upgrades?.[id]) (dest.upgrades ??= {})[id] = p.upgrades[id];
    if (p.minorPaid?.[id]) (dest.minorPaid ??= {})[id] = p.minorPaid[id];
    if (p.paid?.[id]) (dest.paid ??= {})[id] = p.paid[id];
    const node = tree?.nodes.find(n => n.id === id);
    const history = p.paid?.[id] ?? p.minorPaid?.[id];
    if (node && ranks[id]) dest.treeSpent += history?.length === ranks[id]
      ? history.reduce((sum, n) => sum + amount(n), 0) : amount(node.cost * ranks[id]);
    if (tree && node?.grants?.recipe) {
      const job = character?.subProfessions?.find(sp => sameProf(sp.name, tree.profession));
      const recipe = job?.recipes.find(r => nameEq(r.name, node.grants.recipe?.name)) ?? job?.recipes.find(r => r.id === 'RT_' + id);
      if (recipe) (dest.recipeIds ??= {})[id] = recipe.id;
    }
  }
  for (const id of p.constellationsGranted ?? []) {
    const opts = Object.values(trees).filter(t => t.constellations?.some(c => c.id === id));
    const matches = opts.filter(t => t.constellations!.find(c => c.id === id)!.nodeIds.some(n => owners.get(n) === t));
    const dest = page(matches.length === 1 ? matches[0] : opts.length === 1 ? opts[0] : undefined);
    (dest.constellationsGranted ??= []).push(id);
    if (p.constellationUpgrades?.[id]) (dest.constellationUpgrades ??= {})[id] = p.constellationUpgrades[id];
  }
  for (const ref of p.grantedRefs ?? []) {
    const match = [...pages.keys()].filter(id => trees[id].nodes.some(n => owners.get(n.id)?.id === id && nameEq(n.grants[ref.kind]?.name, ref.name)) ||
      trees[id].constellations?.some(c => pages.get(id)?.constellationsGranted?.includes(c.id) && nameEq(c.reward[ref.kind]?.name, ref.name)));
    page(match.length === 1 ? trees[match[0]] : undefined).grantedRefs.push(ref);
  }
  const unresolved = ids.size > owners.size || !!pending.constellationsGranted?.length;
  let rest = p.spent;
  for (const record of pages.values()) {
    record.treeSpent = pages.size === 1 && !unresolved ? rest : Math.min(rest, record.treeSpent);
    rest -= record.treeSpent;
  }
  pending.treeSpent = rest;
  p.byTree = Object.fromEntries(pages);
  if (unresolved || rest || pending.grantedRefs.length) {
    p.pendingLegacy = pending;
    p.unassignedSpent = rest;
    p.legacyTreeId = p.activeTreeId;
  }
  return selectPage(p, p.activeTreeId);
}

export function resolvePage<P extends Wallet>(p: P | undefined, tree: TreeDef | undefined): P | undefined {
  const pending = p?.pendingLegacy;
  if (!p || !pending || !tree) return;
  const dest = p.byTree?.[tree.id] ?? empty();
  if (Object.keys(pending.ranks).some(id => dest.ranks[id] || !tree.nodes.some(n => n.id === id))) return;
  if (Object.keys(pending.sockets ?? {}).some(id => !tree.nodes.some(n => n.id === id && n.socket))) return;
  if (pending.constellationsGranted?.some(id => !tree.constellations?.some(c => c.id === id))) return;
  const page: TreePage = {
    profession: dest.profession || tree.profession, treeSpent: dest.treeSpent + pending.treeSpent,
    ranks: { ...dest.ranks, ...pending.ranks }, minorPaid: { ...dest.minorPaid, ...pending.minorPaid },
    paid: { ...dest.paid, ...pending.paid }, grantedRefs: [...dest.grantedRefs, ...pending.grantedRefs],
    upgrades: { ...dest.upgrades, ...pending.upgrades }, sockets: { ...dest.sockets, ...pending.sockets },
    constellationsGranted: [...new Set([...(dest.constellationsGranted ?? []), ...(pending.constellationsGranted ?? [])])],
    constellationUpgrades: { ...dest.constellationUpgrades, ...pending.constellationUpgrades },
    recipeIds: { ...dest.recipeIds, ...pending.recipeIds },
  };
  return selectPage({ ...p, byTree: { ...p.byTree, [tree.id]: page }, pendingLegacy: undefined,
    legacyTreeId: undefined, unassignedSpent: 0 }, p.activeTreeId);
}
