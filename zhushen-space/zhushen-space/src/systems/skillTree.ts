/* ════════════════════════════════════════════════════════════════════════════
   职业技能树 — 纯逻辑引擎（无 React / 无 store 副作用）
   职责：潜能点预算 · 阶位 gate · 解锁结算校验 · 树契约校验(DAG) · 自动布局
   类型定义在 store/skillTreeStore.ts（此处 type-only 引用，无运行时循环依赖）。
   ──────────────────────────────────────────────────────────────────────────── */
import { TIERS, normalizeTier, realmFromLevel, isAbyssLocked } from './derivedStats';
import { ATTR_KEYS, ATTR_LABEL, type AttrDelta } from './attrBonus';
import type { TreeDef, TreeNode } from '../store/skillTreeStore';
import { allTreePool } from './treePool';
import { miefaGate, type MiefaState } from './miefa';
import { MIEFA_TREE_ID, MIEFA_LEGACY_ID, miefaRequired, miefaSkillBlock, recordedLevel, type MiefaReview } from './miefaTree';
import { ROAM_TREE_ID, type RoamState } from './roam';
import { roamGate, roamRequired } from './roamTree';
import { MOLIAN_TREE_ID, type MolianState } from './molian';
import { molianGate, molianRequired } from './molianTree';

/* ── 调参旋钮（改即生效）────────────────────────────────────────────────────── */
export const SKILLTREE_TUNING = {
  ppBase: 0,            // 出生基础潜能点（2026-06-24：初始 0）
  ppPerLevel: 2,        // 每升一级获得潜能点（2026-06-24：4→2）
  ppPerTier: 0,         // 阶位里程碑额外潜能点（默认并入升级；保留旋钮）
  aiBonusTurnCap: 50,   // 单回合 AI/任务加成封顶（防刷）
  maxRankDefault: 3,    // 每个普通节点可点 3 次（3 个豆子）
  realAttrMul: 80,      // 真实属性点 → 普通属性等值（每 80 普通 = 1 真实）
  ppCoinBase: 1000,     // 乐园币兑换潜能点：1 潜能点基础价(一阶)；按阶位指数递增以防前期囤点
  ppCoinGrowth: 2,      // 每升一阶兑换价 ×此值（一阶1000→二阶2000→…→九阶25.6万）
  ppCoinStep: 1.25,     // 越买越贵：每兑换 1 潜能点，下一点价 ×此值（防一次性囤大量潜能点）
  respecCoinPerPoint: 200,  // 洗点代价：每洗 1 个小节点点数 花 200 乐园币（大节点不可洗）
  socketRadius: 240,    // 星核默认作用半径（画布像素）；半径内已点亮微星受其增益
  costByKind: { minor: 2, medium: 4, major: 6, capstone: 14 } as Record<TreeNode['kind'], number>,
  // 层 → 默认阶位 gate（编辑器「按层套用阶位」用；可被节点单独覆盖）
  layerTierGate: ['一阶', '三阶', '五阶', '七阶', '九阶'] as string[],
};

export const DEFAULT_BRANCH_COLORS = ['#38bdf8', '#f59e0b', '#a78bfa', '#34d399', '#f472b6'];

export interface TreeCtx { level: number; tier?: string; expressBranches?: Set<string>; charId?: string; ignoreTierGate?: boolean }

/* 「传承·提前解锁」：主角已通过其它途径获得某路【终极技能/天赋】(capstone) → 该路全程提前解锁(免阶位/累计闸门)、每节点仅 1 潜能点。 */
function normName(s?: string): string { return String(s ?? '').trim().toLowerCase(); }
/* 主角已拥有的技能+天赋名集合（规范化），喂给 expressBranchIds 判路。 */
export function ownedNameSet(skills?: { name?: string }[], traits?: { name?: string }[]): Set<string> {
  const out = new Set<string>();
  for (const x of skills ?? []) if (x?.name && !('roamGrant' in x && x.roamGrant) && !('molianGrant' in x && x.molianGrant)) out.add(normName(x.name));
  for (const x of traits ?? []) if (x?.name && !('roamGrant' in x && x.roamGrant)) out.add(normName(x.name));
  return out;
}
/* 哪些 branch 的终极(capstone)技能/天赋已被主角拥有 → 该 branch 提前解锁。 */
export function expressBranchIds(tree: TreeDef | undefined, owned: Set<string> | undefined): Set<string> {
  const out = new Set<string>();
  if (!tree || tree.id===ROAM_TREE_ID || !owned || !owned.size) return out;
  for (const n of tree.nodes) {
    if (n.kind !== 'capstone' || n.sink || !n.branch) continue;
    const nm = n.grants?.skill?.name || n.grants?.trait?.name;
    if (nm && owned.has(normName(nm))) out.add(n.branch);
  }
  return out;
}
/* 节点实际花费：传承提前解锁的路线全程 1 点；否则 node.cost。 */
export function nodeCostFor(node: TreeNode, ctx?: TreeCtx, progress?: ProgressLike): number {
  if (node.id.startsWith('roam.')) return node.cost??0;
  if (node.cost === 0) return 0;
  if (progress?.activeTreeId===MOLIAN_TREE_ID && node.sink) return 4;
  if (progress?.activeTreeId === MIEFA_TREE_ID) {
    if (node.sink) return 4;
    if (!nodeRank(progress, node.id) && progress.miefaCarry?.[node.id]?.status === '可沿用') return 0;
  }
  const price=node.branch && ctx?.expressBranches?.has(node.branch) ? 1 : node.cost ?? 0;
  // 原主道实付冻结在总账内，只抵对应节点对应次数。洗点仅退本次补差。
  if (progress?.activeTreeId===MIEFA_TREE_ID && node.branch==='daomo' && progress.miefa?.route==='daomo') {
    const paid=progress.daomoPast?.credit[node.id]?.[nodeRank(progress,node.id)] ?? 0;
    return Math.max(0,price-paid);
  }
  return price;
}

/* 阶位序号（一阶=0 … 无上之境=12）；取不到返回 -1 */
export function tierIdxOf(tier?: string): number {
  return TIERS.indexOf(normalizeTier(tier) as typeof TIERS[number]);
}

/* 有效阶位名 = max(名义阶位, 等级反推阶位)（与竞技场 effectiveTier 一致）*/
export function effectiveTierName(tier: string | undefined, level: number): string {
  const named = normalizeTier(tier);
  const byLevel = realmFromLevel(Math.max(1, Math.floor(level || 1)));
  const i1 = TIERS.indexOf(named as typeof TIERS[number]);
  const i2 = TIERS.indexOf(byLevel as typeof TIERS[number]);
  return (i1 >= i2 ? named : byLevel) || byLevel || '一阶';
}

/* 乐园币兑换潜能点·单价：按有效阶位指数递增（早期昂贵→防前期囤点；后期仍有意义）。 */
export function coinPerPP(tier: string | undefined, level: number): number {
  const idx = Math.max(0, tierIdxOf(effectiveTierName(tier, level)));
  return Math.max(1, Math.round(SKILLTREE_TUNING.ppCoinBase * Math.pow(SKILLTREE_TUNING.ppCoinGrowth, idx)));
}

/* 潜能点预算 = 等级线性 + 阶位里程碑（纯函数，不漂移）*/
export function potentialBudget(level: number, tier?: string): number {
  const lv = Math.max(1, Math.floor(level || 1));
  const ti = Math.max(0, tierIdxOf(effectiveTierName(tier, lv)));
  return SKILLTREE_TUNING.ppBase + SKILLTREE_TUNING.ppPerLevel * (lv - 1) + SKILLTREE_TUNING.ppPerTier * ti;
}

export function defaultCost(kind: TreeNode['kind']): number {
  return SKILLTREE_TUNING.costByKind[kind] ?? 2;
}

/* 节点最大点数（豆子数）；sink 无上限节点给一个很大的数。
   `tree.maxRankOverride`＝本树「每个节点可点几次」的统一设置（玩家在技能树面板/编辑器里选，1=点一次就点满·只有一个豆），
   优先于节点自带 maxRank。两类节点不受它影响：① sink 无尽端点(恒无上限) ② 星核位/免费节点(cost≤0 且自带上限，
   如中心 core)——否则把设置调高就能白嫖免费属性。 */
export function nodeMaxRank(node: TreeNode, tree?: { maxRankOverride?: number }): number {
  if (node.sink) return node.maxRank ?? 999;
  const ov = Math.floor(Number(tree?.maxRankOverride) || 0);
  if (ov >= 1) {
    if (node.socket || ((node.cost ?? 0) <= 0 && node.maxRank != null)) return node.maxRank ?? 1;
    return ov;
  }
  return node.maxRank ?? SKILLTREE_TUNING.maxRankDefault;
}

// 传承可能在多次加点之间生效。退点按每次实付倒序计算，旧档缺记录时才沿用节点原价。
function minorRefund(node: TreeNode, ranks: number, keep: number, paid?: number[]) {
  const history = paid?.slice(keep, ranks) ?? [];
  return (ranks - keep - history.length) * node.cost + history.reduce((sum, p) => sum + p, 0);
}

/* 调低上限和洗点均只退还小节点，大节点的技能、天赋保留。 */
export interface RankClampResult { ranks: Record<string, number>; refund: number; clamped: number }
export function clampRanksToMaxRank(
  tree: TreeDef | undefined, ranks: Record<string, number> | undefined, override?: number, progress?: ProgressLike,
): RankClampResult {
  const out: Record<string, number> = { ...(ranks ?? {}) };
  let refund = 0, clamped = 0;
  for (const n of tree?.nodes ?? []) {
    const cur = Math.max(0, Math.floor(out[n.id] ?? 0));
    if (!cur) continue;
    const max = nodeMaxRank(n, { maxRankOverride: override });
    if (cur <= max) continue;
    out[n.id] = max;
    clamped++;
    if (!isBigNode(n)) refund += minorRefund(n, cur, max, progress?.minorPaid?.[n.id]);
  }
  return { ranks: out, refund: Math.min(refund, progress?.treeSpent ?? progress?.spent ?? refund), clamped };
}

export interface SocketCore { itemId?:string; itemName?: string; name?: string; effect?: string; ptAttr?: AttrDelta; radius?: number; chainNodeIds?: string[]; active?: boolean }
export interface ProgressLike {
  activeTreeId?: string;
  miefa?: MiefaState;
  daomoPast?: { credit:Record<string,number[]> };
  roam?: RoamState;
  molian?: MolianState;
  molianWeaponUnavailable?: boolean;
  miefaCarry?: Record<string,MiefaReview>;
  miefaWeaponUnavailable?: boolean;
  ranks?: Record<string, number>; aiBonusPP?: number; spent?: number; treeSpent?: number;
  constellationUpgrades?: Record<string, TreeNode['grants']>;
  pendingLegacy?: { ranks: Record<string, number> };
  sockets?: Record<string, SocketCore>; minorPaid?: Record<string, number[]>;
}

export function nodeRank(progress: ProgressLike | undefined, id: string): number {
  return Math.max(0, Math.floor(progress?.ranks?.[id] ?? 0));
}
export function isUnlocked(progress: ProgressLike | undefined, id: string): boolean {
  if (nodeRank(progress, id) >= 1) return true;   // 点过 ≥1 次即可作前置
  const sk = progress?.sockets?.[id];   // 已嵌核(未拆卸)的星核位视为已解锁 → 其脉络链可继续点
  return !!(sk && sk.active !== false);
}

/* 当前可用潜能点 = 预算 + 累计(兑换/任务/奇遇) − 已花费。
   ctx.charId 存在时走「共享池」：预算 + 全部树合计额外 − 全部树合计已花（技能树与副职业树共用一池，
   任一棵点一点，另一棵可用同步减少）；不传 charId 时回退单树（向后兼容）。 */
export function availablePP(progress: ProgressLike | undefined, ctx: TreeCtx): number {
  const budget = potentialBudget(ctx.level, ctx.tier);
  if (ctx.charId) { const p = allTreePool(ctx.charId); return budget + p.bonus - p.spent; }
  return budget + (progress?.aiBonusPP ?? 0) - (progress?.spent ?? 0);
}

/* 阶位 gate（2026-06-23 重新启用·用户要求「每个节点加阶位限制·越后越高·封顶七阶」）：
   节点需主角「有效阶位」≥ node.tierGate 才能点亮。tierGate 由 validateTree 按前置链深度统一分配(空缺填充·显式保留·封顶七阶)。
   传承提前解锁(express)的路线免 gate（已凭终极技能证明掌握，仅在 canRankUp 里对 express 跳过本检查）。 */
export function gatePass(node: TreeNode, ctx: TreeCtx): boolean {
  if (ctx.ignoreTierGate) return true;                         // 副职业树：取消阶位限制（任何阶位都可学）
  const need = tierIdxOf(node.tierGate);
  if (need < 0) return true;                                   // 无阶位要求 → 放行
  return tierIdxOf(effectiveTierName(ctx.tier, ctx.level)) >= need;
}

/* 星核位由镶嵌激活，没有可分配的 rank。无尽节点只检查有限加点节点。 */
export function allNonSinkMaxed(tree: TreeDef, progress: ProgressLike | undefined): boolean {
  if (tree.id===ROAM_TREE_ID) {
    const m=progress?.roam;
    return !!m?.route && tree.nodes.every(n=>!roamRequired(n,m.route)||
      (!roamGate(n,m)&&nodeRank(progress,n.id)>=nodeMaxRank(n,tree)));
  }
  if (tree.id===MOLIAN_TREE_ID) {
    const m=progress?.molian;
    return !!(m?.route && m.eligible && nodeRank(progress,'A0')) && tree.nodes.every(n=>
      !molianRequired(n,m.route) || (!molianGate(n,m) && nodeRank(progress,n.id)>=nodeMaxRank(n,tree)));
  }
  if (tree.id === MIEFA_TREE_ID) {
    const state = progress?.miefa;
    if (!state?.route || !state.eligible || !nodeRank(progress,'A0')) return false;
    const page = { ranks: progress?.ranks ?? {}, sockets: progress?.sockets };
    return tree.nodes.every(n => !miefaRequired(n,state,page) || nodeRank(progress,n.id) >= nodeMaxRank(n,tree));
  }
  return tree.nodes.every(n => n.sink || n.socket || nodeRank(progress, n.id) >= nodeMaxRank(n, tree));
}

export interface UnlockCheck { ok: boolean; reason?: string }

/* 单节点能否「再点一次」（确定性）：未满级 · 前置全开 · gate 达标 · 潜能点够 · sink 需全树点满 */
export function canRankUp(
  tree: TreeDef | undefined, nodeId: string, progress: ProgressLike | undefined, ctx: TreeCtx,
): UnlockCheck {
  if (!tree) return { ok: false, reason: '无技能树' };
  const node = tree.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, reason: '节点不存在' };
  if (progress?.pendingLegacy?.ranks[nodeId]) return { ok: false, reason: '请在管理中确认旧档节点归属' };
  const cur = nodeRank(progress, nodeId);
  if (cur >= nodeMaxRank(node, tree)) return { ok: false, reason: node.sink ? '已达上限' : '已点满' };
  // 资格先于传承折扣、无阶位和自定义上限，预览与实际结算共用。
  if (tree.id===ROAM_TREE_ID) {
    if(tierIdxOf(node.tierGate)>=4 && isAbyssLocked(ctx))return {ok:false,reason:'五阶资料解封后可修习'};
    const reason=roamGate(node,progress?.roam);
    if(reason)return {ok:false,reason};
    if(!gatePass(node,{...ctx,ignoreTierGate:false}))return {ok:false,reason:'本次修行需要'+node.tierGate};
  }
  if (tree.id === MOLIAN_TREE_ID) {
    const reason=molianGate(node,progress?.molian);
    if (reason) return {ok:false,reason};
    if (nodeId!=='A0' && progress?.molianWeaponUnavailable) return {ok:false,reason:'指定镰不可用，请在「魔镰传承 → 入门与装备」重新指定'};
    if (nodeId!=='A0' && !nodeRank(progress,'A0')) return {ok:false,reason:'请先点亮挂镰与回镰'};
    if (!gatePass(node,{...ctx,ignoreTierGate:false})) return {ok:false,reason:'本次修行需要'+node.tierGate};
  }
  if (tree.id === MIEFA_TREE_ID) {
    const reason = miefaGate(nodeId,progress?.miefa);
    if (reason) return { ok:false, reason };
    if (node.branch==='daomo') {
      if(!gatePass(node,{...ctx,ignoreTierGate:false})) return {ok:false,reason:'本次修行需要'+node.tierGate};
      if(!['A1','A4','B2','D2','D3'].every(id=>nodeRank(progress,id))) return {ok:false,reason:'请先在本树实修刀术、至尊锋刃、吞噬之核、刃之魔灵与魔刃'};
      if(node.id==='daomo.R5' && (progress?.treeSpent??progress?.spent??0)<16) return {ok:false,reason:'本树需累计投入16潜能点'};
    }
    if (nodeId === 'A4' && progress?.miefaWeaponUnavailable) return { ok:false,reason:'指定兵器不可用，请回传承页重新指定' };
    if (nodeId !== 'A0' && !nodeRank(progress,'A0')) return { ok:false, reason:'请先点亮传承初醒' };
    if (node.branch !== 'trunk' && node.branch !== progress?.miefa?.route) return { ok:false, reason:'当前主道未选择这一路' };
    if (!cur && progress?.miefaCarry?.[nodeId]?.status === '待核对') return { ok:false, reason:'请先核对旧档授予记录，暂不扣点' };
  }
  if (tree.id === MIEFA_LEGACY_ID && (progress?.miefa?.nodes.includes('A0') ||
    !Object.values(progress?.ranks ?? {}).some(r => r > 0))) return { ok:false, reason:'旧版五脉仅供原有旧档使用，请前往灭法传承' };
  if (tree.id === MIEFA_TREE_ID && progress?.activeTreeId === MIEFA_TREE_ID && progress.miefa && node.grants?.skill) {
    const reason = miefaSkillBlock(progress.miefa,node.grants.skill,recordedLevel(node.grants.skill.level));
    if (reason) return { ok:false,reason };
  }
  const missing = (node.prereqs ?? []).filter((p) => !isUnlocked(progress, p));
  if (missing.length) {
    const names = missing.map((id) => tree.nodes.find((n) => n.id === id)?.name ?? id);
    return { ok: false, reason: `需先解锁：${names.join('、')}` };
  }
  // 大节点(中星/主星)：紧邻它的前置节点必须【点满】才能解锁（投满铺垫→再拿大招，增加爽感）；中型子技能不受此限
  if (node.kind === 'major' || node.kind === 'capstone') {
    const notMaxed = (node.prereqs ?? []).filter((p) => {
      const pn = tree.nodes.find((n) => n.id === p);
      if (!pn || pn.socket || pn.sink) return false;   // 星核位(嵌核即满足)/无尽端点(无上限) 不要求点满
      return nodeRank(progress, p) < nodeMaxRank(pn, tree);
    });
    if (notMaxed.length) {
      const names = notMaxed.map((id) => tree.nodes.find((n) => n.id === id)?.name ?? id);
      return { ok: false, reason: `需先点满前置节点：${names.join('、')}` };
    }
  }
  const express = !!(node.branch && ctx.expressBranches?.has(node.branch));
  if (!express && !gatePass(node, ctx)) return { ok: false, reason: `阶位不足：需 ${node.tierGate}（现 ${effectiveTierName(ctx.tier, ctx.level)}）` };
  const spent = progress?.treeSpent ?? progress?.spent ?? 0;
  if (!express && node.spentGate && spent < node.spentGate) return { ok: false, reason: `本树需累计投入 ${node.spentGate} 潜能点（现 ${spent}）` };
  if (node.sink && !allNonSinkMaxed(tree, progress)) return { ok: false, reason: tree.id===ROAM_TREE_ID || tree.id===MOLIAN_TREE_ID || tree.id === MIEFA_TREE_ID
    ? '需先点满共通必修、当前主道和生效的星核延伸' : '需先点满其余全部节点' };
  const avail = availablePP(progress, ctx);
  const cost = nodeCostFor(node, ctx,progress);
  // 老档可能因降阶或历史支出而超出预算，免费入门不会再增加支出。
  if (avail < cost && !(cost===0 && node.cost===0 && !cur && !node.prereqs?.length)) return { ok: false, reason: `潜能点不足（需 ${cost}，有 ${avail}）` };
  return { ok: true };
}

/* 技能树累计六维加成 → 普通属性等值（喂给所有判定的有效六维 base）。
   普通节点 ptAttr 按普通点；sink 节点 realAttr=true 的 ptAttr 按真实点 ×80。 */
export function treeAttrDelta(tree: TreeDef | undefined, progress: ProgressLike | undefined): AttrDelta {
  const out: AttrDelta = {};
  if (!tree) return out;
  for (const n of tree.nodes) {
    if (tree.id===ROAM_TREE_ID && (!nodeRank(progress,'roam.A0')||roamGate(n,progress?.roam)))continue;
    if (tree.id===MOLIAN_TREE_ID && (!nodeRank(progress,'A0')||molianGate(n,progress?.molian))) continue;
    if (tree.id === MIEFA_TREE_ID && n.branch !== 'trunk' && n.branch !== progress?.miefa?.route) continue;
    const r = nodeRank(progress, n.id);
    if (r <= 0 || !n.ptAttr) continue;
    // 新灭法无尽从七阶起生效。四阶后六维已经直接使用真实属性口径，一次只加一点。
    const mul = n.realAttr && tree.id !== MIEFA_TREE_ID && tree.id !== MOLIAN_TREE_ID && tree.id !== ROAM_TREE_ID ? SKILLTREE_TUNING.realAttrMul : 1;
    for (const k of ATTR_KEYS) {
      const v = (n.ptAttr as any)[k];
      if (v) out[k] = (out[k] ?? 0) + v * r * mul;
    }
  }
  // 星核镶嵌：每个已嵌核 socket，作用半径内「已点亮微星」数 × 核 ptAttr → 加成（与设计的其它属性功能一同折进有效六维）
  const sockets = progress?.sockets ?? {};
  for (const [sid, core] of Object.entries(sockets)) {
    if (core?.active === false) continue;   // 已拆卸的星核不计加成（脉络链与已点点数保留）
    const sNode = tree.nodes.find((n) => n.id === sid);
    if (!sNode || !core?.ptAttr) continue;
    if(tree.id===ROAM_TREE_ID && (!nodeRank(progress,'roam.A0')||roamGate(sNode,progress?.roam)||
      !sNode.prereqs.every(id=>nodeRank(progress,id)>0)))continue;
    if(tree.id===MOLIAN_TREE_ID && (!nodeRank(progress,'A0')||molianGate(sNode,progress?.molian)||
      !sNode.prereqs.every(id=>nodeRank(progress,id)>0)))continue;
    if (tree.id === MIEFA_TREE_ID && (sNode.branch !== 'trunk' && sNode.branch !== progress?.miefa?.route ||
      !sNode.prereqs.every(id => nodeRank(progress,id) > 0))) continue;
    const radius = core.radius ?? SKILLTREE_TUNING.socketRadius;
    let cnt = 0;
    for (const n of tree.nodes) {
      if (tree.id === MIEFA_TREE_ID && n.branch !== 'trunk' && n.branch !== progress?.miefa?.route) continue;
      if(tree.id===ROAM_TREE_ID && roamGate(n,progress?.roam))continue;
      if(tree.id===MOLIAN_TREE_ID && molianGate(n,progress?.molian))continue;
      if (n.id === sid || isBigNode(n) || n.sink || n.socket || (n.layer ?? 0) <= 0) continue;   // 只算微星
      if (nodeRank(progress, n.id) < 1) continue;
      const dx = (n.x ?? 0) - (sNode.x ?? 0), dy = (n.y ?? 0) - (sNode.y ?? 0);
      if (dx * dx + dy * dy <= radius * radius) cnt++;
    }
    if (cnt > 0) for (const k of ATTR_KEYS) { const v = (core.ptAttr as any)[k]; if (v) out[k] = (out[k] ?? 0) + v * cnt; }
  }
  return out;
}

/* 「成长方向」摘要（喂正文·让剧情呼应主角在技能树上的钻研倾向）：
   ① 已投入偏重的流派(按已点 rank 求和) ② 处于「解锁边缘」的招牌大节点(未点·带技能/天赋·直接前置已解锁·阶位达标)。
   只给方向 + 临门招牌名，不含整棵树结构；表示"正在靠近/钻研"，不代表玩家已拥有。 */
export function growthSummary(tree: TreeDef | undefined, progress: ProgressLike | undefined, ctx: TreeCtx): string {
  if (!tree || !tree.nodes?.length) return '';
  const branchName = (id: string) => tree.branches.find((b) => b.id === id)?.name || id;
  const bp = new Map<string, number>();
  for (const n of tree.nodes) {
    const r = nodeRank(progress, n.id);
    if(tree.id===ROAM_TREE_ID && n.branch!=='trunk' && n.branch!==progress?.roam?.route)continue;
    if (r > 0 && n.branch && (n.layer > 0 || n.prereqs.length > 0)) bp.set(n.branch, (bp.get(n.branch) ?? 0) + r);
  }
  const topBranches = [...bp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => branchName(id));
  const frontier: string[] = [];
  for (const n of tree.nodes) {
    if (nodeRank(progress, n.id) > 0 || n.sink || n.socket) continue;
    if(tree.id===ROAM_TREE_ID && n.branch!=='trunk' && n.branch!==progress?.roam?.route)continue;
    if(tree.id===MOLIAN_TREE_ID && n.branch!=='trunk' && n.branch!==progress?.molian?.route) continue;
    if(tree.id===MIEFA_TREE_ID && n.branch!=='trunk' && n.branch!==progress?.miefa?.route) continue;
    const g = n.grants?.skill?.name || n.grants?.trait?.name;              // 只看带技能/天赋的招牌大节点
    if (!g) continue;
    if (!(n.prereqs ?? []).every((p) => isUnlocked(progress, p))) continue; // 直接前置都已解锁 → 临门一步
    const check = canRankUp(tree, n.id, progress, ctx);
    const state = check.ok ? '可学，尚未点亮' : check.reason;
    const label = `${g}（${state}）`;
    if (!frontier.includes(label)) frontier.push(label);
    if (frontier.length >= 5) break;
  }
  if (!topBranches.length && !frontier.length) return '';
  const treeName = tree.title || tree.profession;
  const dir = topBranches.length ? `已偏重「${topBranches.join('」「')}」方向` : '刚起步、方向未定';
  const next = frontier.length ? `；后续目标（尚未通过星图学习）：${frontier.join('、')}` : '';
  return `修习「${treeName}」，${dir}${next}。`;
}

/* 大节点 = 解锁技能/天赋/配方的节点（中星/主星）。洗点不动它们。*/
export function isBigNode(node: TreeNode | undefined): boolean {
  return !!(node && (node.grants?.skill || node.grants?.trait || node.grants?.recipe));
}
/* 洗点退还的小节点点数 → 乘 respecCoinPerPoint = 乐园币代价 */
export function respecMinorPoints(tree: TreeDef | undefined, progress: ProgressLike | undefined): number {
  if (!tree) return 0;
  let pts = 0;
  for (const n of tree.nodes) {
    if (!isBigNode(n)) pts += minorRefund(n, nodeRank(progress, n.id), 0, progress?.minorPaid?.[n.id]);
  }
  return Math.min(pts, progress?.treeSpent ?? progress?.spent ?? pts);
}

/* 六维增减 → 可读文本「力量+5、智力+3」（喂给合成被动天赋的 attrBonus）*/
export function attrDeltaText(a?: AttrDelta): string {
  if (!a) return '';
  return ATTR_KEYS.filter((k) => a[k]).map((k) => `${ATTR_LABEL[k]}${a[k]! > 0 ? '+' : ''}${a[k]}`).join('、');
}

/* ── 树契约校验：手动编辑 / AI 生成的 JSON 都过这关，产出规范化的 TreeDef ──────── */
function sanitizeAttr(a: any, clampPositive = false): AttrDelta | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const out: AttrDelta = {};
  for (const k of ATTR_KEYS) { let v = Math.trunc(Number((a as any)[k])); if (clampPositive && v < 0) v = 0; if (v) out[k] = v; }   // 技能树不产生负面/代价 → ptAttr 负值归零
  return Object.keys(out).length ? out : undefined;
}
/* 把 AI/手填的任意字段安全转成字符串（防对象/数组进了字符串字段，渲染时整页崩溃）*/
function fieldText(v: any): string | undefined {
  if (v == null) return undefined;
  if (typeof v === 'string') return v || undefined;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => fieldText(x)).filter(Boolean).join('、') || undefined;
  if (typeof v === 'object') return attrDeltaText(v) || Object.entries(v).map(([k, val]) => `${k}:${fieldText(val)}`).join('、') || undefined;
  return String(v);
}
/* tags 规整成字符串数组（字符串按分隔符拆、数组逐项转字符串）*/
function fieldTags(v: any): string[] | undefined {
  let arr: string[] = [];
  if (Array.isArray(v)) arr = v.map((x) => fieldText(x) ?? '').filter(Boolean);
  else if (typeof v === 'string') arr = v.split(/[,，、/|]/).map((s) => s.trim()).filter(Boolean);
  return arr.length ? arr : undefined;
}
function sanitizeSkill(s: any): any {
  if (!s || typeof s !== 'object') return undefined;
  return { ...s, name: fieldText(s.name) ?? '', level: fieldText(s.level), skillType: fieldText(s.skillType), rarity: fieldText(s.rarity), cost: fieldText(s.cost), cooldown: fieldText(s.cooldown), target: fieldText(s.target), damage: fieldText(s.damage), effect: fieldText(s.effect), attrBonus: fieldText(s.attrBonus), desc: fieldText(s.desc), tags: fieldTags(s.tags) };
}
function sanitizeTrait(t: any): any {
  if (!t || typeof t !== 'object') return undefined;
  return { ...t, name: fieldText(t.name) ?? '', level: fieldText(t.level), rarity: fieldText(t.rarity), category: fieldText(t.category), source: fieldText(t.source), effect: fieldText(t.effect), attrBonus: fieldText(t.attrBonus), desc: fieldText(t.desc) };
}
function sanitizeRecipe(r: any): any {
  if (!r || typeof r !== 'object') return undefined;
  const name = fieldText(r.name) ?? '';
  if (!name) return undefined;
  return { name, tier: fieldText(r.tier), materials: fieldText(r.materials), output: fieldText(r.output), desc: fieldText(r.desc) };
}
function sanitizeGrants(g: any): TreeNode['grants'] {
  if (!g || typeof g !== 'object') return {};
  const out: TreeNode['grants'] = {};
  if (g.skill && typeof g.skill === 'object') out.skill = sanitizeSkill(g.skill);   // 字段全转字符串/tags转数组，防崩溃
  if (g.trait && typeof g.trait === 'object') out.trait = sanitizeTrait(g.trait);
  if (g.recipe && typeof g.recipe === 'object') { const rec = sanitizeRecipe(g.recipe); if (rec) out.recipe = rec; }   // 副职业树：节点解锁的配方
  const a = sanitizeAttr(g.attr);
  if (a) out.attr = a;
  return out;
}

/** 星座觉醒只收一份奖励。模型有时沿用输入模板的 skill / trait 外层，类型以明确的外层为准。 */
export function readConstellationReward(raw: unknown): TreeNode['grants'] | undefined {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!record(raw)) return;
  const wrapped = raw.skill != null || raw.trait != null;
  if (wrapped && (raw.name != null || (raw.skill != null && raw.trait != null))) return;
  const entry = wrapped ? raw.skill ?? raw.trait : raw;
  if (!record(entry) || typeof entry.name !== 'string' || !entry.name.trim()) return;
  const skill = wrapped ? raw.skill != null : !!(entry.skillType || entry.damage || entry.cooldown || entry.target);
  const item = { ...entry, name: entry.name.trim() };
  return skill ? { skill: sanitizeSkill(item) } : { trait: sanitizeTrait(item) };
}

/* DFS 环检测：返回卷入环的节点名（用于报错），无环返回 null */
function findCycleNode(nodes: TreeNode[]): string | null {
  const adj = new Map<string, string[]>();           // 前置 p → 后继 n（p 必须先于 n）
  for (const n of nodes) adj.set(n.id, []);
  for (const n of nodes) for (const p of n.prereqs ?? []) adj.get(p)?.push(n.id);
  const color = new Map<string, number>();           // 0 白 1 灰 2 黑
  nodes.forEach((n) => color.set(n.id, 0));
  let bad: string | null = null;
  const dfs = (u: string): void => {
    color.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      if (bad) return;
      if (color.get(v) === 1) { bad = nodes.find((n) => n.id === v)?.name ?? v; return; }
      if (color.get(v) === 0) { dfs(v); if (bad) return; }
    }
    color.set(u, 2);
  };
  for (const n of nodes) { if (color.get(n.id) === 0) { dfs(n.id); if (bad) break; } }
  return bad;
}

// 旧内置树只更新原有占位名，保留手改内容、连接、星核衍生节点及各节点 ID。
export function refreshTrainingNames(old: TreeDef, fresh: TreeDef): TreeDef {
  if (old.source !== 'builtin' || old.userEdited || old.id !== fresh.id || old.version !== fresh.version) return old;
  const routes = new Map(fresh.branches.map(b => [b.id, b]));
  const defaults = new Map(fresh.nodes.map(n => [n.id, n]));
  const nodes = old.nodes.map(n => {
    if (n.kind !== 'minor' || n.socket || n.sink) return n;
    const label = routes.get(n.branch)?.name, next = defaults.get(n.id);
    if (!label || next?.branch !== n.branch || next.kind !== 'minor') return n;
    if (!['入径', '砺', '径', '星', '入门', '研习'].some(word => n.name === label + '·' + word)) return n;
    return { ...n, name: next.name };
  });
  const branches = old.branches.map(b => b.desc || routes.get(b.id)?.name !== b.name ? b : { ...b, desc: routes.get(b.id)?.desc });
  return { ...old, nodes, branches };
}

export interface TreeValidation { ok: boolean; errors: string[]; warnings: string[]; tree: TreeDef }

export function validateTree(raw: any): TreeValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const branches = (Array.isArray(raw?.branches) ? raw.branches : []).map((b: any, i: number) => ({
    id: String(b?.id || `br_${i + 1}`),
    name: String(b?.name || `流派${i + 1}`),
    color: String(b?.color || DEFAULT_BRANCH_COLORS[i % DEFAULT_BRANCH_COLORS.length]),
    desc: b?.desc ? String(b.desc) : undefined,
  }));
  const branchIds = new Set(branches.map((b: any) => b.id));
  const usedIds = new Set<string>();
  const rawNodes = Array.isArray(raw?.nodes) ? raw.nodes : [];
  const nodes: TreeNode[] = rawNodes.map((n: any, i: number) => {
    let id = String(n?.id || '').trim();
    if (!id || usedIds.has(id)) { let k = i + 1; while (usedIds.has(`N_${k}`)) k++; id = `N_${k}`; }
    usedIds.add(id);
    const kind: TreeNode['kind'] = n?.kind === 'major' || n?.kind === 'capstone' || n?.kind === 'medium' ? n.kind : 'minor';
    let branch = String(n?.branch || '').trim();
    if (branch && !branchIds.has(branch)) { warnings.push(`节点「${n?.name || id}」的分支不存在，已归入首支`); branch = branches[0]?.id || ''; }
    const tg = normalizeTier(n?.tierGate);
    return {
      id,
      name: String(n?.name || '未命名节点').trim(),
      branch,
      layer: Number.isFinite(Number(n?.layer)) ? Math.max(0, Math.floor(Number(n.layer))) : 1,   // 允许 0=中心节点
      tierGate: tg && TIERS.includes(tg as typeof TIERS[number]) ? tg : '',
      cost: Number.isFinite(Number(n?.cost)) ? Math.max(0, Math.floor(Number(n.cost))) : defaultCost(kind),   // 保留显式 0（免费 core），仅缺失/NaN 才取默认
      prereqs: Array.isArray(n?.prereqs) ? n.prereqs.map((x: any) => String(x)) : [],
      kind,
      grants: sanitizeGrants(n?.grants),
      maxRank: Number.isFinite(Number(n?.maxRank)) ? Math.max(1, Math.floor(Number(n.maxRank))) : undefined,
      ptAttr: sanitizeAttr(n?.ptAttr, true),   // 只留正值，负面/代价归零
      realAttr: !!n?.realAttr,
      sink: !!n?.sink,
      spentGate: Number.isFinite(Number(n?.spentGate)) ? Math.max(0, Math.floor(Number(n.spentGate))) : undefined,
      socket: !!n?.socket,
      socketRadius: Number.isFinite(Number(n?.socketRadius)) ? Math.max(60, Math.floor(Number(n.socketRadius))) : undefined,
      desc: n?.desc ? String(n.desc) : undefined,
      x: Number.isFinite(n?.x) ? Number(n.x) : undefined,
      y: Number.isFinite(n?.y) ? Number(n.y) : undefined,
    };
  });
  // 属性加成收口（2026-06-23·用户要求「减少每个节点属性·大中节点不给·每次点亮只 +1 属性点」——所有树含内置一律适用）：
  //  · 中型/大节点/终极(medium/major/capstone)一律不给六维——只留技能 + buff(buff 写 effect / 作天赋永久生效)。
  //  · 微星(minor)每次点亮只 +1 个属性点 → ptAttr 收敛到「单一主维·值 1」(取原值最大的那一维)，多维/大数值一律压成 +1。
  //  · 无尽端点(sink·真实属性 ×80) 与 星核位(socket) 不动；中心 core(kind=minor)也按此收敛(其 +1/+1/+1 → 单维 +1)。
  for (const n of nodes) {
    if (n.sink || n.socket) continue;
    if (n.kind === 'medium' || n.kind === 'major' || n.kind === 'capstone') {
      n.ptAttr = undefined;                                        // 去掉「每点 力量+1」类六维
      if (n.grants?.skill) (n.grants.skill as any).attrBonus = '';   // 去掉技能里的六维加成(buff 应写在 effect)
      if (n.grants?.trait) (n.grants.trait as any).attrBonus = '';   // 去掉天赋里的六维加成
    } else if (n.ptAttr) {                                          // 微星：每次点亮只 +1 属性点 → 单一主维·值 1
      let bestK: typeof ATTR_KEYS[number] | undefined; let bestV = 0;
      for (const k of ATTR_KEYS) { const v = Math.trunc(Number((n.ptAttr as any)[k]) || 0); if (v > bestV) { bestV = v; bestK = k; } }
      n.ptAttr = bestK ? ({ [bestK]: 1 } as AttrDelta) : undefined;
    }
  }
  // 清理悬空/自引用前置
  const idSet = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    const before = n.prereqs.length;
    n.prereqs = n.prereqs.filter((p) => idSet.has(p) && p !== n.id);
    if (n.prereqs.length !== before) warnings.push(`节点「${n.name}」有无效前置已清理`);
  }
  // 阶位 gate（2026-06-23·用户要求「每个节点加阶位限制·越往后越高·封顶七阶」；2026-06-24 加「生成时可选关闭」）：
  //  · noTierGate(生成时勾掉「阶位限制」) → 清空所有 tierGate，任意阶位都可点（与副职业树同效果）。
  //  · 否则按「前置链深度」递进分配：已有合法阶位保留(封顶七阶)；空缺者深度1=一阶，每深一层+1，封顶七阶(TIERS[6])。
  //  · 用前置链深度而非 layer，保证语义上「越往后(越靠依赖链末端)阶位越高」即便 layer 扁平也成立。
  if (raw?.noTierGate) {
    for (const n of nodes) n.tierGate = '';   // 无阶位限制：清空门槛 → gatePass 走 need<0 恒过
  } else {
    const NODE_TIER_CAP = 6;   // 七阶 = TIERS[6]
    const byId = new Map(nodes.map((n) => [n.id, n] as const));
    const depthMemo = new Map<string, number>();
    const depthOf = (id: string, stack: Set<string>): number => {
      const memo = depthMemo.get(id); if (memo != null) return memo;
      if (stack.has(id)) return 0;                                  // 环保护(环另有致命检测)
      stack.add(id);
      const nd = byId.get(id);
      const ps = (nd?.prereqs ?? []).filter((p) => byId.has(p) && p !== id);
      const d = ps.length ? 1 + Math.max(...ps.map((p) => depthOf(p, stack))) : Math.max(0, Math.floor(Number(nd?.layer) || 0));
      stack.delete(id);
      depthMemo.set(id, d);
      return d;
    };
    for (const n of nodes) {
      const cur = tierIdxOf(n.tierGate);
      if (cur >= 0) { n.tierGate = TIERS[Math.min(cur, NODE_TIER_CAP)]; continue; }   // 显式阶位保留·封顶七阶
      const idx = Math.min(NODE_TIER_CAP, Math.max(0, depthOf(n.id, new Set()) - 1));
      n.tierGate = TIERS[idx];
    }
  }
  // 环检测（致命）
  const cyc = findCycleNode(nodes);
  if (cyc) errors.push(`存在循环依赖（卷入「${cyc}」），玩家将永远无法解锁`);
  // 孤立提示（非致命）
  for (const n of nodes) {
    if ((n.prereqs?.length ?? 0) === 0 && n.layer > 1) warnings.push(`节点「${n.name}」位于第 ${n.layer} 层却无前置（玩家可直接解锁）`);
  }
  if (!nodes.length) errors.push('技能树没有任何节点');

  // 星座：归一化（nodeIds 过滤到存在的节点；保留 reward）
  const constellations = (Array.isArray(raw?.constellations) ? raw.constellations : []).map((c: any, i: number) => ({
    id: String(c?.id || `cst_${i + 1}`),
    name: String(c?.name || `星座${i + 1}`),
    nodeIds: (Array.isArray(c?.nodeIds) ? c.nodeIds.map((x: any) => String(x)) : []).filter((id: string) => idSet.has(id)),
    reward: sanitizeGrants(c?.reward),
    desc: c?.desc ? String(c.desc) : undefined,
  })).filter((c: any) => c.nodeIds.length >= 2 && (c.reward.skill || c.reward.trait));   // 至少 2 节点 + 有奖励才有效

  const tree: TreeDef = {
    id: String(raw?.id || `tree_${Date.now().toString(36)}`),
    profession: String(raw?.profession || raw?.title || '自定义职业').trim() || '自定义职业',
    title: raw?.title ? String(raw.title) : undefined,
    branches,
    nodes,
    constellations: constellations.length ? constellations : undefined,
    source: raw?.source === 'ai' || raw?.source === 'builtin' ? raw.source : 'manual',
    version: Math.max(1, Math.floor(Number(raw?.version) || 1)),
    recipeLabel: raw?.recipeLabel ? String(raw.recipeLabel) : undefined,   // 副职业树专用（技能树忽略）
    category: raw?.category ? String(raw.category) : undefined,
    noTierGate: raw?.noTierGate ? true : undefined,   // 「不加阶位限制」标志，随树保存/导出（节点 tierGate 已清空）
    maxRankOverride: Number(raw?.maxRankOverride) >= 1 ? Math.min(99, Math.floor(Number(raw.maxRankOverride))) : undefined,   // 「每节点可点次数」统一设置，随树保存/导出/分享
    layout: raw?.layout === 'trunk' ? 'trunk' : undefined,   // 主干式布局标志，随树保存（autoLayout 据此走主干排版）
    userEdited: raw?.userEdited ? true : undefined,   // 玩家改过标志：随树透传（节点重写/导入内置树时不丢·内置树 re-seed 据此不覆盖）
  };
  return { ok: errors.length === 0, errors, warnings, tree };
}

/* 星座成型状态：每个星座的 已点亮/总数 + 是否成型（全部 rank≥1）*/
export interface ConstellationStat {
  id: string; name: string; lit: number; total: number; complete: boolean; nodeIds: string[];
  reward: TreeNode['grants']; displayReward: TreeNode['grants']; desc?: string;
}
export function constellationStatus(tree: TreeDef | undefined, progress: ProgressLike | undefined): ConstellationStat[] {
  return (tree?.constellations ?? []).map((c) => {
    const lit = c.nodeIds.filter((id) => nodeRank(progress, id) >= 1).length;
    // 仅显示采用实际觉醒结果。成型发奖和下一次觉醒的模板仍取原树。
    const displayReward = progress?.constellationUpgrades?.[c.id] ?? c.reward;
    return { id: c.id, name: c.name, lit, total: c.nodeIds.length, complete: lit >= c.nodeIds.length && c.nodeIds.length > 0,
      nodeIds: c.nodeIds, reward: c.reward, displayReward, desc: c.desc };
  });
}

/* ── 径向「星图」布局：中心放射，流派支=臂(按角度均分)，层=同心环，同层兄弟扇开 ──
   只给缺 x/y 的节点摆位（手动拖动的保留）。layer<=0 视为中心节点。 */
const PAD = 110, RING_STEP = 150, BASE_R = 150, SIB_SPREAD = 0.34;
/* 主干式布局（tree.layout==='trunk'）：通用主干竖直居中由下往上，专精流派从主干顶端分列两侧、各成一列向上生长。
   深度用「前置链长度」算（不依赖 AI 给的 layer），保证分支起点接在主干末端之上。根在下、越深越上（像树往上长）。 */
function autoLayoutTrunk(tree: TreeDef): TreeDef {
  const VGAP = 96, HGAP = 88, COL_W = 380, PAD = 80;
  const byId = new Map(tree.nodes.map((n) => [n.id, n] as const));
  const memo = new Map<string, number>();
  const depthOf = (id: string, stack: Set<string>): number => {
    const m = memo.get(id); if (m != null) return m;
    if (stack.has(id)) return 0;
    stack.add(id);
    const nd = byId.get(id);
    const ps = (nd?.prereqs ?? []).filter((p) => byId.has(p) && p !== id);
    const d = ps.length ? 1 + Math.max(...ps.map((p) => depthOf(p, stack))) : 0;
    stack.delete(id); memo.set(id, d); return d;
  };
  // 主干 branch：id/name 含 trunk/主干/通用/基础 的优先，否则取第一条
  const trunkB = tree.branches.find((b) => /trunk|主干|通用|基础/i.test(`${b.id} ${b.name}`)) || tree.branches[0];
  const trunkId = trunkB?.id;
  const others = tree.branches.filter((b) => b.id !== trunkId);
  const colX = new Map<string, number>();
  if (trunkId) colX.set(trunkId, 0);
  others.forEach((b, i) => { const k = Math.floor(i / 2) + 1; colX.set(b.id, (i % 2 === 0 ? -1 : 1) * k * COL_W); });   // 两侧对称分列
  const groups = new Map<string, TreeNode[]>();
  for (const n of tree.nodes) {
    const d = depthOf(n.id, new Set());
    const k = `${n.branch}|${d}`;
    const arr = groups.get(k); if (arr) arr.push(n); else groups.set(k, [n]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [k, arr] of groups) {
    const cut = k.lastIndexOf('|');
    const bid = k.slice(0, cut);
    const d = Number(k.slice(cut + 1)) || 0;
    const cx = colX.get(bid) ?? 0;
    arr.forEach((n, i) => { const off = (i - (arr.length - 1) / 2) * HGAP; pos.set(n.id, { x: cx + off, y: -d * VGAP }); });   // 根在下(d=0)，越深 y 越小→越往上
  }
  let minX = Infinity, minY = Infinity;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; }
  const nodes = tree.nodes.map((n) => { const p = pos.get(n.id) ?? { x: 0, y: 0 }; return { ...n, x: Math.round(p.x - minX + PAD), y: Math.round(p.y - minY + PAD) }; });
  return { ...tree, nodes };
}

export function autoLayout(tree: TreeDef): TreeDef {
  if (tree.layout === 'trunk') return autoLayoutTrunk(tree);
  const branchOrder = tree.branches.map((b) => b.id);
  const N = Math.max(1, branchOrder.length);
  const baseAngle = (bid: string) => (Math.max(0, branchOrder.indexOf(bid)) / N) * Math.PI * 2 - Math.PI / 2; // 从正上方起，顺时针均分
  // 同 分支|层 分组，做角度扇开避免重叠
  const groups = new Map<string, TreeNode[]>();
  for (const n of tree.nodes) {
    const k = `${n.branch}|${n.layer}`;
    let arr = groups.get(k); if (!arr) { arr = []; groups.set(k, arr); }
    arr.push(n);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const n of tree.nodes) {
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) { pos.set(n.id, { x: n.x!, y: n.y! }); continue; }
    if ((n.layer ?? 0) <= 0) { pos.set(n.id, { x: 0, y: 0 }); continue; }   // 中心
    const sibs = groups.get(`${n.branch}|${n.layer}`) ?? [n];
    const idx = Math.max(0, sibs.indexOf(n)), cnt = sibs.length;
    const ang = baseAngle(n.branch) + (idx - (cnt - 1) / 2) * SIB_SPREAD;
    const r = BASE_R + (n.layer - 1) * RING_STEP;
    pos.set(n.id, { x: Math.cos(ang) * r, y: Math.sin(ang) * r });
  }
  // 归一化到正坐标 + padding
  let minX = Infinity, minY = Infinity;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; }
  const nodes = tree.nodes.map((n) => {
    const p = pos.get(n.id)!;
    return { ...n, x: Math.round(p.x - minX + PAD), y: Math.round(p.y - minY + PAD) };
  });
  return { ...tree, nodes };
}

/* 画布范围（供 SVG viewBox / 容器尺寸）*/
export function treeBounds(tree: TreeDef): { w: number; h: number } {
  let maxX = 0, maxY = 0;
  for (const n of tree.nodes) { maxX = Math.max(maxX, n.x ?? 0); maxY = Math.max(maxY, n.y ?? 0); }
  return { w: Math.max(420, maxX + PAD), h: Math.max(320, maxY + PAD) };
}

/* 节点进度计入已激活的星核，有限点数进度不计星核和无尽。 */
export function treeProgressStats(tree: TreeDef | undefined, progress: ProgressLike | undefined): { unlocked: number; total: number; ranksOwned: number; ranksMax: number } {
  const nodes = tree?.nodes ?? [];
  let unlocked = 0, ranksOwned = 0, ranksMax = 0;
  for (const n of nodes) {
    if (isUnlocked(progress, n.id)) unlocked++;
    if (n.socket || n.sink) continue;
    ranksOwned += nodeRank(progress, n.id);
    ranksMax += nodeMaxRank(n, tree);
  }
  return { unlocked, total: nodes.length, ranksOwned, ranksMax };
}
