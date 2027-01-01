import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { debouncedStorage } from '../systems/compressedStorage';   // 合并写盘：trees 含整套内置星图定义，单次写不小
import type { CharacterData, Skill, Trait } from './characterStore';
import { nameEq, useCharacters } from './characterStore';
import type { GrowthTarget } from '../systems/growthLinks';
import { indexProgress, migratePages, resolvePage, selectPage, type TreeAccount, type TreePage } from '../systems/treeProgress';
import { usePlayer } from './playerStore';
import { equipmentGradeNumber, useItems } from './itemStore';
import { isLoanItem } from '../systems/mpExchangeGuard';
import { isBrokenDurability } from '../systems/mvu/itemLifecycle';
import type { AttrDelta } from '../systems/attrBonus';
import {
  canRankUp, nodeRank, validateTree, autoLayout, defaultCost, refreshTrainingNames,
  DEFAULT_BRANCH_COLORS, SKILLTREE_TUNING, treeAttrDelta, constellationStatus,
  isBigNode, respecMinorPoints, coinPerPP, clampRanksToMaxRank,
  expressBranchIds, ownedNameSet, nodeCostFor, growthSummary,
} from '../systems/skillTree';
import { registerTreePool } from '../systems/treePool';
import { runStateTransaction } from '../systems/stateTransaction';
import { recordPanelFact } from '../systems/panelHistory';
import { daomoReady, connectMiefaPath, miefaAfterRank, miefaGate, newMiefa, withoutMiefaIntro, type MiefaState } from '../systems/miefa';
import { heritageStatBonus } from '../systems/miefaHeritage';
import { grantKey, miefaStamp, switchMiefaLoadout, type MiefaArchive } from '../systems/miefaLoadout';
import { attrCapForTier } from '../systems/derivedStats';
import {
  buildMiefaTree, visibleMiefaTree, MIEFA_TREE_ID, MIEFA_LEGACY_ID, MIEFA_LEGACY_TITLE,
  miefaHasLegacy, miefaLegacyReview, type MiefaReview, lingyingEffect, LINGYING_DESC, miefaSkillBlock, isMiefaSpell, recordedLevel,
} from '../systems/miefaTree';
import { useCombat } from './combatStore';
import { daomoTreeDelta, planDaomoTransfer, preserveHiddenTree, type Preview } from '../systems/daomoTransfer';
import { ROAM_TREE_ID, newRoam, roamStage, type RoamState } from '../systems/roam';
import { buildRoamTree, roamGate } from '../systems/roamTree';
import { syncRoamLoadout, type RoamArchive } from '../systems/roamLoadout';
import { useMp } from './multiplayerStore';
import { MOLIAN_TREE_ID, newMolian, type MolianRoute, type MolianState } from '../systems/molian';
import { buildMolianTree, molianAfterRank, molianGate } from '../systems/molianTree';
import { allowedWeapon } from '../systems/molianHeritage';
import { syncMolianLoadout, reassignMolianRoute, type MolianArchive } from '../systems/molianLoadout';

/* 主角(或某角色)当前技能树的六维总加成（普通等值；普通节点普通点、sink 真实点 ×80）。
   供 combat/dice/bio/属性面板把它折进有效属性 base，使所有判定生效。 */
export function playerTreeAttrBonus(charId = 'B1'): AttrDelta {
  const s = useSkillTree.getState();
  const p = s.progress[charId];
  const tree = p?.activeTreeId ? s.trees[p.activeTreeId] : undefined;
  const inherited = acquiredMiefa(charId);
  if (tree?.id === MIEFA_TREE_ID && !inherited) return {};
  if (tree?.id===ROAM_TREE_ID && !acquiredRoam(charId)) return {};
  if (tree?.id===MOLIAN_TREE_ID && !acquiredMolian(charId)) return {};
  // 存在未确认的重复旧编号时，仅原生效树保留其原有属性，不能跨树激活。
  const legacy = tree && p.legacyTreeId === tree.id ? p.pendingLegacy : undefined;
  const bonuses = treeAttrDelta(tree, legacy ? { ...p, ranks: { ...legacy.ranks, ...p.ranks }, sockets: { ...legacy.sockets, ...p.sockets } } : p);
  // 碑刻只读取基础四维和永久直加，不把装备、微星和本次派生计回基线。
  if (inherited?.slots.includes('完美体质')) {
    const profile = usePlayer.getState().profile;
    const native: Record<string,number> = {};
    const keys = ['str','agi','con','int'] as const;
    for (const k of keys) native[k] = profile.attrs[k] + (profile.realAttrs?.[k] ?? 0);
    const delta = heritageStatBonus(inherited,native,attrCapForTier(profile.tier,profile.level));
    for (const k of keys) if (delta[k]) bonuses[k] = (bonuses[k] ?? 0) + delta[k];
  }
  return bonuses;
}

/* 主角技能树「成长方向」摘要（喂正文让剧情呼应；需 level/tier 判阶位 gate）。无树/无进度 → ''。 */
export function playerGrowthSummary(charId = 'B1', level = 1, tier?: string): string {
  const s = useSkillTree.getState();
  const prog = s.progress[charId];
  const tree = prog?.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
  if (!tree || (tree.id === MIEFA_TREE_ID && !acquiredMiefa(charId))) return '';
  if (tree.id===ROAM_TREE_ID && !acquiredRoam(charId)) return '';
  if (tree.id===MOLIAN_TREE_ID && !acquiredMolian(charId)) return '';
  const ch = useCharacters.getState().characters['B1'];
  const expressBranches = expressBranchIds(tree, ownedNameSet(ch?.skills, ch?.traits));
  return growthSummary(visibleMiefaTree(tree,prog.miefa), prog, { level, tier, expressBranches, charId });
}

/* ════════════════════════════════════════════════════════════════════════════
   职业技能树 store（drpg-skilltree）
   两半：trees=职业树模板库（配置，可导出/分享）｜progress=每角色进度（随存档重置）
   解锁结算/校验在 systems/skillTree.ts（确定性）；此处只管状态 + 写 characterStore。
   ──────────────────────────────────────────────────────────────────────────── */

export interface TreeBranch { id: string; name: string; color: string; desc?: string }

export interface NodeGrants {
  skill?: Omit<Skill, 'id' | 'addedAt'>;   // 解锁 → characterStore.addSkill('B1',…)
  trait?: Omit<Trait, 'addedAt'>;          // 解锁 → characterStore.addTrait('B1',…)
  attr?: AttrDelta;                         // 解锁 → 合成一条「潜能」被动天赋承载六维加成
  recipe?: { name: string; tier?: string; materials?: string; output?: string; desc?: string };   // 副职业树专用：解锁 → characterStore.addRecipe(tree.profession,…)（进副职业面板，不进技能/天赋栏）
}

export interface TreeNode {
  id: string;
  name: string;
  branch: string;          // 所属流派支 id（软分组：决定列位/配色）
  layer: number;           // 第几层（1 起；纵向排位 + 默认阶位 gate 参考）
  tierGate: string;        // 解锁所需最低阶位（TIERS 之一；空=不限）
  cost: number;            // 每点消耗潜能点（每个节点可点多次，每次 cost）
  prereqs: string[];       // 前置节点 id（前置 rank≥1 才可点；空=起点）
  kind: 'minor' | 'medium' | 'major' | 'capstone';  // 微星(只属性)/中型(衍生子技能)/流派核心/终极
  grants: NodeGrants;      // rank 1 时灌入技能/天赋
  maxRank?: number;        // 可点次数（豆子数），默认 3；sink 节点为大数=无上限
  ptAttr?: AttrDelta;      // 每点六维加成（线性等差）；普通节点=普通属性点；主星可用负值=代价
  realAttr?: boolean;      // ptAttr 是否按「真实属性点」(×80)；仅各线终点后的 sink 节点
  sink?: boolean;          // 无上限点数节点：每线终点后，全树点满才解锁，防后期点数溢出
  spentGate?: number;      // 节奏闸门：累计投入潜能点 ≥ 此值 才解锁（锁外环，逼先建基础）
  socket?: boolean;        // 星核镶嵌位：玩家选背包物品 → AI 生成星核 → 嵌入，半径内已点亮微星受其属性增益
  socketRadius?: number;   // 该 socket 的作用半径（画布像素，缺省用 SKILLTREE_TUNING.socketRadius）
  desc?: string;
  x?: number;              // 画布坐标（编辑器手摆；缺省 autoLayout 补）
  y?: number;
}

/* 星座：一组节点全部点亮(rank≥1)即「成型」，触发一次额外奖励（觉醒技/质变被动）*/
export interface TreeConstellation {
  id: string;
  name: string;
  nodeIds: string[];       // 组成该星座的节点 id（全部 rank≥1 即成型）
  reward: NodeGrants;      // 成型奖励（skill / trait）
  desc?: string;
}

export interface TreeDef {
  id: string;
  profession: string;      // 职业名（对 profile.profession 匹配）；副职业树里 = 副职业名（炼金术/锻造…）
  title?: string;          // 显示标题
  branches: TreeBranch[];
  nodes: TreeNode[];
  constellations?: TreeConstellation[];   // 星座成型奖励
  source: 'builtin' | 'ai' | 'manual';
  version: number;
  recipeLabel?: string;    // 副职业树专用：配方的叫法（图纸/药方/食谱/锻造图…），仅副职业树用，技能树忽略
  category?: string;       // 副职业树专用：副职业大类（制造/医疗/生活…）
  noTierGate?: boolean;    // 生成时选「不加阶位限制」：validateTree 不分配 tierGate（节点 tierGate 留空→gatePass 恒过），任意阶位都可点
  maxRankOverride?: number;// 「每个节点可点几次(豆子数)」统一设置：1=点一次就点满(只有一个豆)；缺省=各节点自带 maxRank/默认 3。sink 无尽端点与免费节点(core/星核位)不受影响
  layout?: 'radial' | 'trunk';   // 布局：radial=四周放射(默认)；trunk=主干式(先一条通用主干往上，再从主干顶端分出各流派)
  userEdited?: boolean;    // 玩家改过这棵树（改名/改节点…）→ 内置树版本升级时的 re-seed 不再覆盖它（保住玩家对内置树的编辑，治"改完没保存/被还原"）
}

export interface GrantedRef { kind: 'skill' | 'trait'; name: string; nodeId?: string; skillId?: string; traitAddedAt?: number; miefaOnly?:string; molianOnly?:string; roamOnly?:string }

export interface CharTreeProgress extends TreeAccount {
  /** 职业档案和旧档认领凭据归角色，切换主修不改变这些记录。 */
  miefa?: MiefaState;
  miefaCarry?: Record<string,MiefaReview>;
  miefaArchive?: MiefaArchive;
  daomoPast?: { route:string; page:TreePage; cards:MiefaArchive; credit:Record<string,number[]> };
  roam?: RoamState;
  roamArchive?: RoamArchive;
  molian?: MolianState;
  molianArchive?: MolianArchive;
  activeTreeId?: string;
  target?: GrowthTarget;
  minorPaid?: Record<string, number[]>;   // 小节点每次实际支付的潜能点（传承/原价）
  ranks: Record<string, number>;  // 节点 id → 当前点数(0..maxRank)
  upgrades?: Record<string, NodeGrants>;  // 大节点 rank2/3 升级后的技能/天赋（覆盖 node.grants 显示，与技能栏一致）
  constellationsGranted?: string[];  // 已发放成型奖励的星座 id（防重复发放 + 洗点回滚）
  constellationUpgrades?: Record<string, NodeGrants>;  // 星座觉醒奖励的 AI 强化版（覆盖模板 reward 显示）
  sockets?: Record<string, { itemId?:string; itemName?: string; name?: string; effect?: string; ptAttr?: AttrDelta; radius?: number; chainNodeIds?: string[]; active?: boolean }>;  // 星核镶嵌位 id → 已嵌入的星核(+生成的链节点 id+是否激活)
  aiBonusPP: number;        // 兑换/任务/奇遇额外潜能点累计
  exchangedPP?: number;     // 累计【乐园币兑换】出的潜能点数（用于"越买越贵"递增定价，单调不减）
  spent: number;            // 已花潜能点（= Σ rank×cost）
  grantedRefs: GrantedRef[];// 本树灌出的技能/天赋名（洗点反向移除用）
}

// 预览读取模板。学习以后仅认角色实体，避免用未强化的模板覆盖角色进修，也不复活已遗忘能力。
export function nodeEffectiveGrant(progress: CharTreeProgress | undefined, node: TreeNode, charId = 'B1'): NodeGrants & {
  skill?: NodeGrants['skill'] & { id?:string };
} {
  const base = progress?.upgrades?.[node.id] ?? node.grants ?? {};
  if (!progress || !nodeRank(progress, node.id)) return base;
  const c = useCharacters.getState().characters[charId];
  const refs = progress.grantedRefs?.filter(r => r.nodeId === node.id) ?? [];
  const sr = refs.find(r => r.kind === 'skill');
  const sid = sr?.skillId;
  const tr = refs.find(r => r.kind === 'trait');
  if (progress.activeTreeId===MOLIAN_TREE_ID && sr?.molianOnly) {
    const skill=c?.skills.find(sk=>sk.molianGrant===sr.molianOnly) ??
      progress.molianArchive?.skills.find(sk=>sk.molianGrant===sr.molianOnly);
    return {...base,skill};
  }
  const archive = progress.activeTreeId === MIEFA_TREE_ID && !activeMiefaTree(charId) ? progress.miefaArchive : undefined;
  const skill = (sr?.miefaOnly && archive?.skills.find(v=>grantKey(v)===sr.miefaOnly)) ||
    c?.skills.find(v => sid ? v.id === sid && (!sr?.miefaOnly || grantKey(v) === sr.miefaOnly || nameEq(v.name,sr.name)) : nameEq(v.name, base.skill?.name));
  const traits = c?.traits.filter(v => tr?.traitAddedAt && v.addedAt === tr.traitAddedAt);
  const trait = c?.traits.find(v => nameEq(v.name, tr?.name ?? base.trait?.name)) ??
    (tr?.miefaOnly ? c?.traits.find(v=>grantKey(v)===tr.miefaOnly) : traits?.length === 1 ? traits[0] : undefined);
  return { ...base, skill, trait: (tr?.miefaOnly && archive?.traits.find(v=>grantKey(v)===tr.miefaOnly)) || trait };
}

export function migrateSkillTreeProgress(raw: CharTreeProgress, trees: Record<string, TreeDef>, charId = 'B1', loading = true): CharTreeProgress {
  // 旧档 A0、B3 等编号早于魔镰，多棵树共享，不能用新模板抢占原有归属。
  const candidates=!raw.byTree&&!raw.molian&&trees[MOLIAN_TREE_ID]?
    Object.fromEntries(Object.entries(trees).filter(([id])=>id!==MOLIAN_TREE_ID)):trees;
  let p = migratePages(raw, candidates, useCharacters.getState().characters[charId]);
  if(loading && p.miefa?.route && p.miefa.route!=='daomo' && p.miefa.daomoLegacy===undefined)
    p={...p,miefa:{...p.miefa,daomoLegacy:!p.daomoPast}};
  if(p.target && !visibleGrowthTarget(p) && p.activeTreeId===MIEFA_TREE_ID) p={...p,target:undefined};
  if (p.activeTreeId===ROAM_TREE_ID && (charId!=='B1'||!p.roam?.enrolled||!p.roam.eligible)) return selectPage(p);
  if (p.activeTreeId===MOLIAN_TREE_ID && (charId!=='B1'||!p.molian)) return selectPage(p);
  // 旧版只浏览过五脉的空白档没有选择过四道传承，不能替玩家开启新主修。
  if (p.activeTreeId === MIEFA_LEGACY_ID && !miefaHasLegacy(p)) return selectPage(p);
  return p;
}

export function skillTreeProgress(charId = 'B1', treeId?: string) {
  const { progress, trees } = useSkillTree.getState();
  const current = progress[charId];
  if (!current) return;
  const p = migrateSkillTreeProgress(current, trees, charId, false);
  const page = !treeId || p.activeTreeId === treeId ? p : selectPage(p, treeId);
  // 角色可能已经修复了原技能或旧档归属。预览和实际投入均从当前实体核对，不写回预览。
  if (page.activeTreeId===MOLIAN_TREE_ID) return {...page,molianWeaponUnavailable:missingMolianWeapon(page.molian)};
  if (page.activeTreeId === MIEFA_TREE_ID) {
    const ch = useCharacters.getState().characters[charId];
    return { ...page,miefaCarry:carryMiefa(page,trees,ch),miefaWeaponUnavailable:missingMiefaWeapon(page,trees,ch) };
  }
  return page;
}

/** 只认玩家实际选中的主修。预览页、职业文字和旧版五脉均不启用。 */
export function activeMiefaTree(charId = 'B1'): boolean {
  return charId === 'B1' && useSkillTree.getState().progress[charId]?.activeTreeId === MIEFA_TREE_ID;
}

/** 完成初醒才应用职业能力。切换主修后原进度仍保留，直至再次选回。 */
export function acquiredMiefa(charId = 'B1') {
  if (!activeMiefaTree(charId)) return;
  const p = useSkillTree.getState().progress[charId];
  if (p?.miefa?.eligible && p.miefa.nodes.includes('A0') && p.ranks?.A0 > 0) return p.miefa;
}

export function activeRoamTree(charId='B1') {
  const p=useSkillTree.getState().progress[charId];
  return charId==='B1' && p?.activeTreeId===ROAM_TREE_ID && !!p.roam?.enrolled && p.roam.eligible;
}
export function acquiredRoam(charId='B1'):RoamState|undefined {
  if(!activeRoamTree(charId)) return;
  const p=useSkillTree.getState().progress[charId];
  if(p.ranks?.['roam.A0']>0 && p.roam?.nodes.includes('A0'))return p.roam;
}
function roamBlocked(){
  return useCombat.getState().battle.active || ['connecting','connected'].includes(useMp.getState().status);
}
function refreshRoamPage(p:CharTreeProgress, tree?:TreeDef) {
  if(!p.roam)return p;
  const m={...p.roam,revision:p.roam.revision+1};
  if(tree) {
    m.nodes=tree.nodes.filter(n=>p.ranks[n.id]>0 && (n.branch==='trunk'||n.branch===m.route)).map(n=>n.id.slice(5));
    m.stage=roamStage(m);
  }
  const original=useCharacters.getState().characters.B1;
  const {page,actor}=syncRoamLoadout({...p,roam:m},tree,original);
  if(actor && actor!==original)useCharacters.setState(s=>({characters:{...s.characters,B1:actor}}));
  return page;
}
// 使用实付页重建当前可用节点。换道时旧路的节点、实付与星核仍留在原位。
export function writeRoam(next:RoamState) {
  const s=useSkillTree.getState(), current=s.progress.B1, tree=s.trees[ROAM_TREE_ID];
  const old=current?.roam;
  if(!tree||!old||!activeRoamTree()||old.revision!==next.revision||!next.enrolled||!next.eligible)return false;
  if(old.route!==next.route && (old.busy||roamBlocked()))return false;
  const page=old.route!==next.route || old.stage!==roamStage(next)
    ?refreshRoamPage({...current,roam:next},tree)
    :{...current,roam:{...next,stage:old.stage,nodes:old.nodes,revision:old.revision+1}};
  useSkillTree.setState({progress:indexProgress(s.progress,{...s.progress,B1:page},s.trees)});
  return true;
}

export function activeMolianTree(charId='B1') {
  const p=useSkillTree.getState().progress[charId];
  return charId==='B1' && p?.activeTreeId===MOLIAN_TREE_ID && !!p.molian;
}

export function acquiredMolian(charId='B1'):MolianState|undefined {
  if(!activeMolianTree(charId)) return;
  const p=useSkillTree.getState().progress[charId];
  if(p.ranks?.A0>0 && p.molian?.eligible && p.molian.nodes.includes('A0')) return p.molian;
}

function missingMolianWeapon(m?:MolianState) {
  const it=useItems.getState().items.find(v=>v.id===m?.weapon);
  return !m || !allowedWeapon(it,m) || !it.equipped || it.equipSlot!=='weapon:main';
}

function refreshMolianPage(p:CharTreeProgress,tree:TreeDef|undefined) {
  const original=useCharacters.getState().characters.B1;
  const {page,actor}=syncMolianLoadout(p,tree,original);
  if(actor && actor!==original) useCharacters.setState(s=>({characters:{...s.characters,B1:actor}}));
  return page;
}

function writeMolian(next:MolianState,change?:MolianRoute) {
  const s=useSkillTree.getState();
  const current=s.progress.B1;
  const tree=s.trees[MOLIAN_TREE_ID];
  if(!activeMolianTree()||!tree||!current?.molian)return false;
  const old=current.molian.route;
  if(old && old!==next.route && (!change||change!==next.route))return false;
  const p=change?reassignMolianRoute(current,tree,change):current;
  if(!p)return false;
  const molian={...next,nodes:tree.nodes.filter(n=>p.ranks[n.id]>0 &&
    (n.branch==='trunk'||n.branch===next.route)).map(n=>n.id)};
  const changed=change||current.molian.stage!==molian.stage||current.molian.fire!==molian.fire;
  const updated={...p,molian};
  const page=changed?refreshMolianPage(updated,tree):updated;
  useSkillTree.setState({progress:indexProgress(s.progress,{...s.progress,B1:page},s.trees)});
  return true;
}

export function updateMolian(next:MolianState) {
  return writeMolian(next);
}

export function switchMolianRoute(route:MolianRoute,next:MolianState) {
  if(useCombat.getState().battle.active||!acquiredMolian()||next.route!==route||
    !next.done.includes(route+'.entry'))return false;
  return runStateTransaction('魔镰换修',()=>writeMolian(next,route));
}

export function visibleGrowthTarget(p?:CharTreeProgress) {
  const t=p?.target;
  if(t?.treeId===MIEFA_TREE_ID && t.nodeId.startsWith('daomo.') &&
     (p?.activeTreeId!==MIEFA_TREE_ID || !p.ranks?.A0 || !p.miefa?.daomo?.revealed)) return;
  return t;
}
export function setGrowthTarget(target?: GrowthTarget) {
  if(target?.treeId===MIEFA_TREE_ID && !visibleGrowthTarget({...useSkillTree.getState().progress.B1,target})) return;
  useSkillTree.setState(s => ({ progress: { ...s.progress, B1: { ...(s.progress.B1 ?? newProgress()), target } } }));
}

// 只登记实际落库的技能和天赋，包括本次刚成型的星座奖励。
function recordGrants(source: string, owner: string, before: CharacterData | undefined) {
  const now = useCharacters.getState().characters[owner];
  if (!now || before === now) return;
  for (const [key, kind] of [['skills', '技能'], ['traits', '天赋']] as const) {
    const prior = new Set<Skill | Trait>(before?.[key] ?? []);
    for (const row of now[key]) {
      if (prior.has(row)) continue;
      const name = row.name;
      recordPanelFact(source, kind + '「' + name + '」' + [row.level, row.rarity].filter(Boolean).join('·'), { owner, kind, name });
    }
  }
}

const newProgress = (): CharTreeProgress => ({ byTree: {}, treeSpent: 0, ranks: {}, upgrades: {}, constellationsGranted: [], constellationUpgrades: {}, sockets: {}, aiBonusPP: 0, exchangedPP: 0, spent: 0, grantedRefs: [] });

/* ── 星图组装器：core 放射 + 每臂(起始星点→中间星点→显赫节点→侧分叉)→终点后「无尽」sink。
   每节点可点 3 次(豆子)，ptAttr 按层递增(越深每点普通属性加成越多)；
   各臂终点后挂一个 sink 节点(realAttr 真实属性点·无上限·全树点满才解锁)，消化后期溢出潜能点。 */
interface StarNotable { name: string; kind: 'major' | 'capstone'; tier: string; skill?: any; trait?: any }
interface StarBranch { id: string; name: string; color: string; a: string; desc: string; training: string[]; notables: StarNotable[] }
function assembleStar(opts: {
  id: string; profession: string; title: string; version: number;
  core: { name: string; ptAttr?: any; grants?: any; desc?: string };
  branches: StarBranch[];
}): any {
  const { branches } = opts;
  const ptByLayer = (layer: number) => 1 + Math.floor(layer / 2);   // 递增：越深每点加成越多
  const nodes: any[] = [
    { id: 'core', name: opts.core.name, branch: branches[0].id, layer: 0, kind: 'minor', cost: 0, maxRank: 1, prereqs: [], grants: opts.core.grants ?? {}, ptAttr: opts.core.ptAttr, desc: opts.core.desc },
  ];
  let c = 0; const nid = () => `n${++c}`;
  const ATTRLBL: Record<string, string> = { str: '力量', agi: '敏捷', con: '体质', int: '智力', cha: '魅力', luck: '幸运' };
  const constellations: any[] = [];
  for (const b of branches) {
    const A = b.a;
    const s1 = nid(), s2 = nid();
    nodes.push({ id: s1, name: b.training[0], branch: b.id, layer: 1, kind: 'minor', cost: 1, prereqs: ['core'], ptAttr: { [A]: ptByLayer(1) }, desc: `踏入${b.name}一脉。` });
    nodes.push({ id: s2, name: b.training[1], branch: b.id, layer: 1, kind: 'minor', cost: 1, prereqs: ['core'], ptAttr: { [A]: ptByLayer(1) } });
    // 星核镶嵌位（每臂一个，嵌入星核增益半径内已点亮微星）
    nodes.push({ id: nid(), name: `${b.name}·星核位`, branch: b.id, layer: 2, kind: 'minor', cost: 0, maxRank: 1, prereqs: [s2], socket: true, desc: `${b.name}的星核镶嵌位：选背包物品炼成星核嵌入，作用半径内每颗已点亮的微星额外获得星核属性。` });
    let prev = s1, layer = 2;
    const notableIds: string[] = [];
    b.notables.forEach((nb, i) => {
      if (i > 0) {   // 显赫节点前插中间星点，拉长路径(不要太快拿到大节点)
        const mid = nid();
        nodes.push({ id: mid, name: b.training[2 * i + 1], branch: b.id, layer, kind: 'minor', cost: 2, prereqs: [prev], ptAttr: { [A]: ptByLayer(layer) } });
        prev = mid; layer++;
      }
      const id = nid();
      const grants = nb.skill ? { skill: nb.skill } : (nb.trait ? { trait: nb.trait } : {});
      nodes.push({ id, name: nb.name, branch: b.id, layer, kind: nb.kind, cost: nb.kind === 'capstone' ? 14 : 6, tierGate: nb.tier, prereqs: [prev], grants, ptAttr: { [A]: ptByLayer(layer) + (nb.kind === 'capstone' ? 2 : 1) }, ...(nb.kind === 'capstone' ? { spentGate: 16 } : {}) });   // 主星加节奏闸门：累计 16 点才开
      notableIds.push(id);
      if (i < b.notables.length - 1) nodes.push({ id: nid(), name: b.training[2 * i + 2], branch: b.id, layer, kind: 'minor', cost: 2, prereqs: [prev], ptAttr: { [A]: ptByLayer(layer) } });
      prev = id; layer++;
    });
    // 终点后：无上限真实属性 sink（需先点满全树其余节点才解锁）
    nodes.push({ id: nid(), name: `${b.name}·无尽`, branch: b.id, layer, kind: 'capstone', cost: 4, prereqs: [prev], sink: true, realAttr: true, maxRank: 999, ptAttr: { [A]: 1 }, desc: `${b.name}极致之后的无尽之径：每点投入 +1 真实属性，可无限投放潜能点（需先点满全树其余所有节点），用于消化后期溢出的潜能点。` });
    // 星座：点亮该支全部显赫节点 → 流派觉醒奖励
    if (notableIds.length >= 2) {
      constellations.push({
        id: `cst_${b.id}`, name: `${b.name}·星座`, nodeIds: notableIds,
        reward: { trait: { name: `${b.name}·星座觉醒`, level: '星座·觉醒', rarity: 'SS', category: '特殊异能类', source: `技能树·点亮「${b.name}」全线`, effect: `点亮「${b.name}」整条星座，觉醒该流派的星之印记：大幅强化${b.name}一脉全部技能的威力与施放效率。`, attrBonus: `${ATTRLBL[A] ?? '力量'}+12` } },
        desc: `点亮「${b.name}」流派的全部 ${notableIds.length} 颗显赫节点即成型。`,
      });
    }
  }
  return { id: opts.id, profession: opts.profession, title: opts.title, source: 'builtin', version: opts.version, branches: branches.map((b) => ({ id: b.id, name: b.name, color: b.color, desc: b.desc })), nodes, constellations };
}

/* ── 内置星图①：剑士·四道流派（御剑/铁卫/影杀/灵刃） ── */
function buildJianshiStar() {
  const COL = DEFAULT_BRANCH_COLORS;
  return assembleStar({
    id: 'tree_jianshi_v1', profession: '剑士', title: '剑士·星图', version: 6,
    core: { name: '武者觉醒', ptAttr: { str: 1, con: 1, agi: 1, int: 1 }, desc: '踏入武道，群星之始——免费起手。' },
    branches: [
      { id: 'yujian', name: '御剑', color: COL[0], a: 'str', desc: '远距离牵引剑势，以多剑齐发压制敌群。', training: ['开锋', '引气入刃', '分光', '踏剑', '御风', '剑阵归一'], notables: [
        { name: '剑气斩', kind: 'major', tier: '三阶', skill: { name: '剑气斩', level: '入门·Lv.1', rarity: '精良', skillType: '主动', target: '单体', effect: '凝气于刃，造成 120% 物理伤害', attrBonus: '力量+2' } },
        { name: '御剑飞行', kind: 'major', tier: '五阶', skill: { name: '御剑飞行', level: '小成·Lv.1', rarity: '稀有', skillType: '主动', target: '自身', effect: '身剑合一，突进并附剑气追击', attrBonus: '敏捷+3' } },
        { name: '万剑归宗', kind: 'capstone', tier: '七阶', skill: { name: '万剑归宗', level: '大成·Lv.1', rarity: '传说', skillType: '奥义', target: '群体', effect: '万剑齐发，范围 400% 物理轰击', attrBonus: '力量+6' } },
      ] },
      { id: 'tiewei', name: '铁卫', color: COL[1], a: 'con', desc: '稳住身位，架盾替同伴分担伤害。', training: ['沉肩', '盾心配重', '卸力', '固守', '列阵', '铸身'], notables: [
        { name: '铁壁', kind: 'major', tier: '三阶', trait: { name: '铁壁', rarity: 'B', category: '能量类', source: '技能树·铁卫', effect: '格挡时减伤提升', attrBonus: '体质+3' } },
        { name: '盾墙', kind: 'major', tier: '五阶', skill: { name: '盾墙', level: '小成·Lv.1', rarity: '稀有', skillType: '主动', target: '自身', effect: '架起护盾吸收伤害，持续 2 回合', attrBonus: '体质+3' } },
        { name: '不动金身', kind: 'capstone', tier: '七阶', trait: { name: '不动金身', rarity: 'S', category: '能量类', source: '技能树·铁卫', effect: '大幅提升减伤，受控时间减半', attrBonus: '体质+8' } },
      ] },
      { id: 'yingsha', name: '影杀', color: COL[2], a: 'agi', desc: '借遮蔽靠近敌人，锁定破绽后迅速脱离。', training: ['敛息', '轻身', '听风', '寻隙', '折影', '封喉'], notables: [
        { name: '匿踪', kind: 'major', tier: '三阶', skill: { name: '匿踪', level: '入门·Lv.1', rarity: '精良', skillType: '主动', target: '自身', effect: '隐入暗影，下一击必暴击', attrBonus: '敏捷+2' } },
        { name: '致命背刺', kind: 'major', tier: '五阶', skill: { name: '致命背刺', level: '小成·Lv.1', rarity: '史诗', skillType: '主动', target: '单体', effect: '对未察觉目标造成 300% 物理伤害', attrBonus: '敏捷+4' } },
        { name: '影杀宗师', kind: 'capstone', tier: '七阶', trait: { name: '影杀宗师', rarity: 'S', category: '技巧类', source: '技能树·影杀', effect: '暴击率与暴击伤害大幅提升', attrBonus: '敏捷+8' } },
      ] },
      { id: 'lingjian', name: '灵刃', color: COL[3], a: 'int', desc: '感知敌人剑路，构筑领域限制走位。', training: ['静心', '引灵入刃', '观隙', '聚念', '定界', '明心'], notables: [
        { name: '剑识', kind: 'major', tier: '三阶', skill: { name: '剑识', level: '入门·Lv.1', rarity: '精良', skillType: '被动', target: '自身', effect: '以神识御剑，命中与法术穿透提升', attrBonus: '智力+3' } },
        { name: '剑域', kind: 'major', tier: '五阶', skill: { name: '剑域', level: '小成·Lv.1', rarity: '史诗', skillType: '领域', target: '范围', effect: '展开剑域，域内敌人持续受创、我方剑势增幅', attrBonus: '智力+4' } },
        { name: '剑心通明', kind: 'capstone', tier: '七阶', trait: { name: '剑心通明', rarity: 'S', category: '特殊异能类', source: '技能树·灵刃', effect: '剑心澄澈，免疫心神干扰，技能冷却缩减', attrBonus: '智力+8' } },
      ] },
    ],
  });
}
const BUILTIN_JIANSHI: TreeDef = autoLayout(validateTree(buildJianshiStar()).tree);

/* ── 内置星图②：灭法之影·星图（轮回乐园·苏晓主职业，据百度百科 item/灭法之影 + 原著严格构建）。
   中心「灵影体质」放射五臂：根基·灭法(青钢影/本源系统/灭法天赋) · 断魂影(单挑最强) ·
   破空影(高速穿透空间·魔刃连续斩杀) · 噬魔影(群战无敌·吞噬·魔灵) · 秘传副职。
   三进阶路线可兼修；技能/天赋效果严格照资料、不省略。 ── */
function buildMiefaStar() {
  const COL = DEFAULT_BRANCH_COLORS;
  return assembleStar({
    id: MIEFA_LEGACY_ID, profession: '灭法之影', title: MIEFA_LEGACY_TITLE, version: 6,
    core: {
      name: '灵影体质·觉醒', ptAttr: { str: 1, agi: 1, int: 1 },
      grants: { trait: { name: '灵影体质', level: '传承·觉醒', rarity: 'SSS', category: '特殊异能类', source: '主神空间·灭法之影传承', effect: '灭法之影传承的核心被动体质：将脑部储蓄的法力值分散到身体各处(血液、肌肉、骨骼等组织)，与身体融合形成循环，从而大幅提升生命值——生命值提升总量 = 最大法力值的一定比例：初始 30%，突破上限后 45%，最终可达 100%。亦使灭法者得以驾驭魔灵、吞噬本源、修习灭法系技能', attrBonus: '智力+2、敏捷+2' } },
      desc: '继承灭法之影传承(灵影体质)，群星之始——免费起手。',
    },
    branches: [
    { id: 'jiben', name: '根基·灭法', color: COL[1], a: 'int', desc: '以青钢影侵蚀能量，逐步掌握灭法之力。', training: ['辨识能量', '引流', '刃上附能', '能量束缚', '容器扩充', '本源凝聚'], notables: [
      { name: '青钢影', kind: 'major', tier: '三阶', skill: { name: '青钢影', level: '入门·Lv.1', skillType: '状态·主动', rarity: '稀有', cost: '2点法力/分钟', cooldown: '无', target: '自身', damage: '—', effect: '开启后，这股能量先途经手臂、之后蔓延到手中的【斩龙闪】上，斩龙闪表面骤然包裹一层蓝光，仔细观察还能看到细微的蓝白色电弧在跳动；持续期间每分钟消耗 2 点法力值，为【魔刃】斩杀持续供能', attrBonus: '智力+3', tags: ['增益', '雷', '蓄能'], desc: '灭法系状态技，魔刃斩杀的能量来源。' } },
      { name: '本源容器', kind: 'major', tier: '五阶', skill: { name: '本源容器', level: '小成·Lv.1', skillType: '被动·光环', rarity: '史诗', cost: '—', cooldown: '被动', target: '范围', damage: '—', effect: '灭法者可自行吸收周边 1000 米内飘散的本源能量，存入本源容器；与灭法天赋、唤醒之碑配合：击杀敌人→本源容器吸收本源能量→灭法天赋转化为魂能→魂能满转灭法技能点', attrBonus: '智力+4', tags: ['本源', '吸收'], desc: '灭法者的能量循环：本源能量系统的入口。' } },
      { name: '灭法天赋', kind: 'capstone', tier: '七阶', trait: { name: '灭法天赋', level: '觉醒·Lv.1', rarity: 'S', category: '能量类', source: '灭法之影·独有天赋(一次觉醒)', effect: '灭法之影独有天赋(S 级·一次觉醒)。主动效果：击杀敌人后，吞噬之核将吸收敌人还未消散的本源能量，转化为魂能；当魂能达到 100% 时获得 1 点灭法系技能点，于唤醒之碑处激活灭法技能点以提升灭法技能等级', attrBonus: '智力+6', desc: '灭法之影的成长引擎：本源→魂能→灭法技能点。' } },
    ] },
    { id: 'duanhun', name: '断魂影', color: COL[0], a: 'str', desc: '让魔刃锁定单体，凭魂核制造斩杀时机。', training: ['感知魂息', '魂刃刻印', '锁定', '凝魂', '同步魂核', '断魂'], notables: [
      { name: '魔刃', kind: 'major', tier: '三阶', skill: { name: '魔刃', level: '核心·Lv.1', skillType: '核心·主动', rarity: '史诗', cost: '青钢影供能', cooldown: '—', target: '单体', damage: '斩杀(无视抗性/豁免/防御)', effect: '攻击生命值 25% 以下的敌方单位时，可外放出斩龙闪内的【刃之魔灵】，刃之魔灵将借助青钢影能量侵入敌人体内，对敌人造成无视抗性、豁免、防御的斩杀效果', attrBonus: '力量+4', tags: ['斩杀', '魔灵', '核心'], desc: '灭法之影的招牌斩杀，残血即死。' } },
      { name: '魂核', kind: 'major', tier: '五阶', skill: { name: '魂核', level: '小成·Lv.1', skillType: '断魂影专属·被动', rarity: '史诗', cost: '—', cooldown: '被动', target: '自身', damage: '—', effect: '断魂影路线专属的魂核能力，强化魔刃与单体作战，是断魂影「单挑最强」的根源', attrBonus: '力量+4', tags: ['魂核', '斩杀', '单挑'], desc: '断魂影流派专属，单挑最强之源。' } },
      { name: '断魂影', kind: 'capstone', tier: '七阶', skill: { name: '断魂影', level: '大成·Lv.1', skillType: '进阶路线·精通', rarity: '奥义', cost: '—', cooldown: '—', target: '单体', damage: '魔刃·魂核斩杀', effect: '灭法之影三进阶路线之一：拥有最强的魔刃能力与断魂影专属的魂核能力，单挑最强。对应主修属性：力、敏、体、意志、身体能量', attrBonus: '力量+8', tags: ['进阶路线', '斩杀', '单挑'], desc: '断魂影路线·单挑无敌。' } },
    ] },
    { id: 'pokong', name: '破空影', color: COL[2], a: 'agi', desc: '切入空间缝隙，连续追击受伤的目标。', training: ['辨位', '界隙感应', '错身', '折跃', '步刃同步', '破空连斩'], notables: [
      { name: '龙影闪', kind: 'major', tier: '三阶', skill: { name: '龙影闪', level: '入门·Lv.1', skillType: '主动·位移', rarity: '稀有', cost: '少量法力', cooldown: '短', target: '自身', damage: '—', effect: '高速穿透空间的瞬移身法，瞬间进行约 5 米的空间移动(由斩龙闪「金色」品质解锁)，可用于突进、闪避或衔接斩击', attrBonus: '敏捷+4', tags: ['位移', '穿透空间', '身法'], desc: '破空影路线的标志身法。' } },
      { name: '至尊锋刃', kind: 'major', tier: '五阶', skill: { name: '至尊锋刃', level: '小成·Lv.1', skillType: '灭法之影技能·武器', rarity: '史诗', cost: '祭献武器', cooldown: '被动', target: '自身', damage: '黑蓝色烟雾刀芒', effect: '灭法之影技能，绑定本命武器【斩龙闪】。通过祭献同品级刀类武器积累锋刃值，达标即晋升品质：白→绿→蓝→紫→暗紫→淡金→金→史诗→圣灵→永恒(评分 9250)。沿途获浴血奋战、血流如注、削铁如泥等被动；金色解锁龙影闪、史诗解锁魔刃。青影-魔刃形态外放黑蓝色烟雾刀芒', attrBonus: '力量+5', tags: ['武器', '成长', '祭献'], desc: '驱动斩龙闪祭献强化体系的灭法之影技能。' } },
      { name: '破空影', kind: 'capstone', tier: '七阶', skill: { name: '破空影', level: '大成·Lv.1', skillType: '进阶路线·精通', rarity: '奥义', cost: '—', cooldown: '—', target: '群体', damage: '连续魔刃斩杀(可叠加至100%)', effect: '灭法之影三进阶路线之一：高速穿透空间、连续斩杀流派——拥有最强的龙影闪能力与魔刃连续斩杀能力，接连多次的魔刃斩杀可叠加至 100%。对应主修属性：力、敏、体、魂、生命值', attrBonus: '敏捷+6、力量+4', tags: ['进阶路线', '连斩', '穿透空间'], desc: '破空影路线·速度最快、连斩收割。' } },
    ] },
    { id: 'shimo', name: '噬魔影', color: COL[3], a: 'int', desc: '吞噬残余本源，积蓄下一次爆发的能量。', training: ['捕捉残能', '魔灵共鸣', '汲取', '血气压缩', '聚兽', '噬能'], notables: [
      { name: '吞噬之核', kind: 'major', tier: '三阶', skill: { name: '吞噬之核', level: '入门·Lv.1', skillType: '主动', rarity: '史诗', cost: '—', cooldown: '—', target: '单体', damage: '吞噬转化', effect: '吞噬敌人尚未消散的本源能量，转化为自身魂能(与灭法天赋联动)；是噬魔影路线「最强吞噬之核」的根基，越杀越强', attrBonus: '智力+4', tags: ['吞噬', '本源', '魔灵'], desc: '噬魔影流派核心。' } },
      { name: '血之兽', kind: 'major', tier: '五阶', trait: { name: '血之兽', level: '成长·觉醒', rarity: 'SSS', category: '特殊异能类', source: '苏晓觉醒·SSS级成长天赋', effect: 'SSS 级成长天赋。可生成【血之兽】，造成无视防御的伤害', attrBonus: '智力+5', desc: 'SSS 成长天赋，无视防御。' } },
      { name: '噬灵者', kind: 'major', tier: '六阶', trait: { name: '噬灵者', level: '二次觉醒', rarity: 'SSS', category: '特殊异能类', source: '天赋·二次觉醒为 SSS 级', effect: '天赋(二次觉醒为 SSS 级)。能够剥离敌人的「灵」或「魂」，以提升自身', attrBonus: '智力+5', desc: '二次觉醒 SSS，剥灵夺魂。' } },
      { name: '噬魔影', kind: 'capstone', tier: '七阶', skill: { name: '噬魔影', level: '大成·Lv.1', skillType: '进阶路线·精通', rarity: '奥义', cost: '—', cooldown: '—', target: '群体', damage: '群体魔灵斩杀', effect: '灭法之影三进阶路线之一：拥有最强的吞噬之核与魔灵系能力，所有魔灵系能力都具斩杀特性；群战无敌。对应主修属性：力、敏、体、智、生命值、身体能量', attrBonus: '智力+8', tags: ['进阶路线', '魔灵', '群战'], desc: '噬魔影路线·群战无敌。' } },
    ] },
    { id: 'mizhuan', name: '秘传·副职', color: COL[4], a: 'cha', desc: '以炼金知识为基础，研习封印和深渊学识。', training: ['辨材', '铭纹', '调和', '封装', '辨识侵蚀', '深渊观测'], notables: [
      { name: '炼金师', kind: 'major', tier: '三阶', trait: { name: '炼金师', level: '副职业', rarity: 'A', category: '技巧类', source: '灭法之影·副职业', effect: '灭法之影副职业之一：炼金师。通晓炼金之术', attrBonus: '智力+3', desc: '灭法者三副职之一。' } },
      { name: '封印师', kind: 'major', tier: '五阶', trait: { name: '封印师', level: '副职业', rarity: 'A', category: '特殊异能类', source: '灭法之影·副职业', effect: '灭法之影副职业之一：封印师。掌握封印之术', attrBonus: '智力+3', desc: '灭法者三副职之一。' } },
      { name: '深渊学者', kind: 'capstone', tier: '七阶', trait: { name: '深渊学者', level: '副职业', rarity: 'S', category: '特殊异能类', source: '灭法之影·副职业', effect: '灭法之影副职业之一：深渊学者。研习深渊与法则知识', attrBonus: '智力+6', desc: '灭法者三副职之一。' } },
    ] },
    ],
  });
}
const LEGACY_MIEFA: TreeDef = autoLayout(validateTree(buildMiefaStar()).tree);
const BUILTIN_MIEFA: TreeDef = autoLayout(validateTree(buildMiefaTree()).tree);
const BUILTIN_ROAM: TreeDef = autoLayout(validateTree(buildRoamTree()).tree);
const BUILTIN_MOLIAN: TreeDef = autoLayout(validateTree(buildMolianTree()).tree);

/* 所有内置星图：纳入初始 trees + 老存档 merge 升级 */
const BUILTIN_TREES: TreeDef[] = [BUILTIN_JIANSHI, BUILTIN_MIEFA, LEGACY_MIEFA, BUILTIN_MOLIAN, BUILTIN_ROAM];

// 把旧能力关联到新树时，首笔费用为零。技能本身、旧树进度和实际支出仍归原记录。
export function daomoTreeMergePreview(tree:TreeDef):Preview|undefined {
  const change=daomoTreeDelta(tree,BUILTIN_MIEFA);
  if(!change)return;
  const valid=validateTree(change.merged);
  return {desc:change.desc,lock:change.lock||(!valid.ok?valid.errors.join('、'):undefined)};
}

export function mergeDaomoTree():boolean {
  return runStateTransaction('技能树学习',()=>{
    const st=useSkillTree.getState(),tree=st.trees[MIEFA_TREE_ID];
    if(!tree||!acquiredMiefa()?.daomo?.revealed||useCombat.getState().battle.active)return false;
    const delta=daomoTreeDelta(tree,BUILTIN_MIEFA);
    if(!delta||daomoTreeMergePreview(tree)?.lock)return false;
    st.upsertTree(delta.merged);
    recordPanelFact('技能树学习',delta.desc);
    return true;
  });
}

/** 只允许玩家在预览页主动点亮内置职业的免费起点，后续加点仍限当前主修。 */
export function mainEntryId(treeId:string) {
  if(treeId===ROAM_TREE_ID)return 'roam.A0';
  if(treeId===MIEFA_TREE_ID||treeId===MOLIAN_TREE_ID)return 'A0';
  if(treeId===BUILTIN_JIANSHI.id)return 'core';
}
export function learnMainEntry(treeId:string, expected:CharTreeProgress|undefined) {
  const st=useSkillTree.getState();
  const id=mainEntryId(treeId);
  const entry=id && st.trees[treeId]?.nodes.find(n=>n.id===id);
  if(!entry || entry.cost!==0 || entry.prereqs.length || st.progress.B1!==expected ||
    expected?.activeTreeId===treeId || useCombat.getState().battle.active)return false;
  if(treeId===ROAM_TREE_ID)return st.enrollRoam(expected);
  return runStateTransaction('技能树学习',()=>{
    st.setActiveTree('B1',treeId);
    if(useSkillTree.getState().progress.B1?.activeTreeId!==treeId)return false;
    if(!st.rankUpNode('B1',entry.id))throw Error('未能点亮「'+entry.name+'」，已保留原主修。请核对旧档归属和同名技能。');
    return true;
  });
}

export function upgradeMiefaDefinition(trees:Record<string,TreeDef>) {
  let old=trees[MIEFA_TREE_ID];
  // 同版本存档只更新内置起点的入门说明，保留编辑过的模板及已有星核。
  const root=BUILTIN_MIEFA.nodes.find(n=>n.id==='A0')!;
  if(old && !old.userEdited && old.nodes.some(n=>n.id==='A0' && n.desc!==root.desc)){
    old={...old,nodes:old.nodes.map(n=>n.id==='A0'?{...n,desc:root.desc,grants:root.grants}:n)};
    trees={...trees,[MIEFA_TREE_ID]:old};
  }
  if(!old||old.userEdited||old.version>=BUILTIN_MIEFA.version)return trees;
  const delta=daomoTreeDelta(old,BUILTIN_MIEFA);
  return {...trees,[MIEFA_TREE_ID]:delta?.lock?old:delta?.merged??{...old,version:BUILTIN_MIEFA.version}};
}

export function daomoTransferPreview():Preview {
  const st=useSkillTree.getState(),p=st.progress.B1,tree=st.trees[MIEFA_TREE_ID],s=acquiredMiefa();
  const owner=useCharacters.getState().characters.B1;
  const deny=(lock:string)=>({lock,desc:''});
  if(!s||!owner||!tree)return deny('请在灭法传承内操作');
  if(useCombat.getState().battle.active)return deny('战斗结束后才可定道');
  if(daomoTreeDelta(tree,BUILTIN_MIEFA))return deny('请先确认合入第五道的缺失节点');
  if(s.route==='daomo'||p.daomoPast||s.route&&s.daomoLegacy===false)return deny('已经定道，本角色不能再次补选');
  if(s.form==='致命绽放'||s.choice.seal==='封禁'||['half','full'].includes(s.vessel))return deny('原有载体或永久改造不可撤销');
  if(!s.route)return {desc:''};
  const plan=planDaomoTransfer(p,tree,owner);
  return {desc:plan.desc,lock:plan.lock};
}

// 仅在改道和新考核通过时自动承接已付清的同级节点。缺资格、差价和精进都等待本人操作。
// 使用原学习事务取得真实技能、账本、星座，避免另造一条免门槛发放路径。
function claimPaidDaomoRanks(){
  const st=useSkillTree.getState(),tree=st.trees[MIEFA_TREE_ID];
  for(const id of ['daomo.R1','daomo.R2','daomo.R3','daomo.R4','daomo.R5']){
    const node=tree.nodes.find(n=>n.id===id);
    if(!node)continue;
    const limit=st.progress.B1.daomoPast?.credit[id]?.length??0;
    for(let i=0;i<limit;i++){
      const p=useSkillTree.getState().progress.B1,owner=useCharacters.getState().characters.B1;
      if(nodeRank(p,id)>=limit || (nodeRank(p,id)>0&&isBigNode(node)))break;
      const expressBranches=expressBranchIds(tree,ownedNameSet(owner.skills,owner.traits));
      const ctx={level:usePlayer.getState().profile.level,expressBranches};
      if(nodeCostFor(node,ctx,p)!==0||!st.rankUpNode('B1',id))break;
    }
  }
}

/** 由技能树面板确认。战报、正文、旧档迁移均不具备定道权限。 */
export function saveMiefaState(s:MiefaState,confirmDaomo=false):void {
  const st=useSkillTree.getState(),p=st.progress.B1,old=p?.miefa;
  if(!p||p.activeTreeId!==MIEFA_TREE_ID)throw Error('请先激活灭法传承');
  const changed=old?.route!==s.route;
  const founding=old?.route==='duanhun'&&s.route==='jizhi'&&s.done.includes('found')&&!old.done.includes('found');
  if(changed&&old?.route&&s.route!=='daomo'&&!founding)throw Error('已定主道不可更换');
  let next:CharTreeProgress={...p,miefa:s};
  if(changed&&s.route==='daomo'){
    const preview=daomoTransferPreview();
    if(!confirmDaomo||preview.lock||!old||!daomoReady(old)||!daomoReady(s)||
       !['A1','A4','B2','D2','D3'].every(id=>p.ranks[id]>0))throw Error(preview.lock||'请先亲自完成试道并确认选择');
    if(old.route){
      const plan=planDaomoTransfer(p,st.trees[MIEFA_TREE_ID],useCharacters.getState().characters.B1);
      s.nodes=s.nodes.filter(id=>!plan.belongs(id));
      s.done=s.done.filter(id=>id!=='daomo.mid'&&id!=='daomo.final');
      delete s.choice.focus;
      delete s.choice.soul;
      delete s.traits['技法初始上限'];
      delete s.traits['技法上限增量'];
      next={...plan.after,miefa:s};
      useCharacters.setState(chars=>({characters:{...chars.characters,B1:plan.hero}}));
    }
  }
  if(s.route)s.daomoLegacy=(changed&&!founding)||s.route==='daomo'?false:(old?.daomoLegacy??true);
  const progress=indexProgress(st.progress,{...st.progress,B1:next},st.trees);
  useSkillTree.setState({progress});
  if(next.daomoPast&&s.route==='daomo'&&(changed||['daomo.mid','daomo.final'].some(k=>s.done.includes(k)&&!old?.done.includes(k))))claimPaidDaomoRanks();
}

function carryMiefa(p:CharTreeProgress, trees:Record<string,TreeDef>, ch?:CharacterData) {
  const carry = { ...p.miefaCarry };
  for (const item of miefaLegacyReview(p,trees,ch)) {
    if (item.status === '保留旧档' || item.id === 'legacy' || p.ranks[item.id]) continue;
    if (item.conflict) carry[item.id] = item;
    else if (item.skillId || item.traitAddedAt != null) carry[item.id] = { ...item,status:'可沿用' };
    else delete carry[item.id];
  }
  const sword = ch?.skills.filter(v => /^(?:刀术专精|刀术大师|刀术宗师|刀术大宗师)$/.test(v.name));
  if (!p.ranks.A1 && sword?.length === 1) carry.A1 = { id:'A1', status:'可沿用', skillId:sword[0].id,
    name:sword[0].name, reason:'已掌握刀术，保留原等级。' };
  else if (!p.ranks.A1) delete carry.A1;
  return carry;
}

// 指定兵器与实际购买可能跨回合。已学者更换或丢失兵器走传承页的重建流程。
function missingMiefaWeapon(p:CharTreeProgress, trees:Record<string,TreeDef>, ch?:CharacterData) {
  if (p.ranks.A4 || !p.miefa?.weapon) return false;
  const item = useItems.getState().items.find(i => i.id === p.miefa?.weapon);
  if (!item || item.category !== '武器' || item.quantity !== 1 || item.archived ||
      isLoanItem(item) || isBrokenDurability(item.durability)) return true;
  const grade = equipmentGradeNumber(item);
  return grade !== 1 && !(grade > 0 && miefaLegacyReview(p,trees,ch).some(r => r.id === 'A4' && r.status === '可沿用'));
}

function canEmbed(tree:TreeDef|undefined, p:CharTreeProgress, id:string, core?:import('../systems/skillTree').SocketCore) {
  const slot = tree?.nodes.find(n => n.id === id && n.socket);
  if (!tree || !slot) return false;
  if(tree.id===ROAM_TREE_ID)return !!p.ranks['roam.A0'] && !roamBlocked() && !roamGate(slot,p.roam) &&
    slot.prereqs.every(parent=>nodeRank(p,parent)>0);
  if(tree.id===MOLIAN_TREE_ID)return !!p.ranks.A0 && !useCombat.getState().battle.active && !molianGate(slot,p.molian) &&
    slot.prereqs.every(parent=>nodeRank(p,parent)>0);
  if (tree.id === MIEFA_LEGACY_ID) return miefaHasLegacy(p) && !p.miefa?.nodes.includes('A0');
  if (tree.id !== MIEFA_TREE_ID) return true;
  if(useCombat.getState().battle.active)return false;
  if(slot.branch==='daomo'){
    const item=useItems.getState().items.find(i=>i.id===core?.itemId);
    if(!item||item.name!==core?.itemName||item.archived||item.quantity<=0||isLoanItem(item))return false;
    if(Object.entries(p.sockets??{}).some(([other,v])=>other!==id&&v.active!==false&&v.itemId===item.id))return false;
  }
  return !!p.ranks.A0 && !miefaGate(id,p.miefa) && (slot.branch === 'trunk' || slot.branch === p.miefa?.route) &&
    slot.prereqs.every(parent => nodeRank(p,parent) > 0);
}

interface SkillTreeState {
  trees: Record<string, TreeDef>;
  progress: Record<string, CharTreeProgress>;

  // 模板管理
  upsertTree: (tree: TreeDef) => void;
  removeTree: (id: string) => void;
  enrollRoam: (expected: CharTreeProgress | undefined, choice?:'守门'|'收线'|'护身') => boolean;
  setActiveTree: (charId: string, treeId: string) => void;
  resolveLegacy: (charId: string, treeId: string) => boolean;

  // 编辑器：节点/连线/分支/树信息
  addNode: (treeId: string, node: Partial<TreeNode> & { x: number; y: number }) => string | undefined;
  updateNode: (treeId: string, nodeId: string, patch: Partial<TreeNode>) => void;
  moveNode: (treeId: string, nodeId: string, x: number, y: number) => void;
  removeNode: (treeId: string, nodeId: string) => void;
  addEdge: (treeId: string, srcId: string, dstId: string) => boolean;   // src 为 dst 前置；返回是否成功（拒环）
  removeEdge: (treeId: string, srcId: string, dstId: string) => void;
  addBranch: (treeId: string, name: string) => void;
  updateBranch: (treeId: string, branchId: string, patch: Partial<TreeBranch>) => void;
  removeBranch: (treeId: string, branchId: string) => void;
  updateTreeMeta: (treeId: string, patch: Partial<Pick<TreeDef, 'profession' | 'title'>>) => void;
  setMaxRankOverride: (treeId: string, n: number) => { refund: number; clamped: number };   // 「每节点可点次数」设置：改完把超上限的点数削平 + 退还小节点潜能点
  relayout: (treeId: string) => void;
  // 编辑器：星座
  addConstellation: (treeId: string, c: TreeConstellation) => void;
  removeConstellation: (treeId: string, cstId: string) => void;
  updateConstellation: (treeId: string, cstId: string, patch: Partial<TreeConstellation>) => void;

  // 进度
  grantBonusPP: (charId: string, n: number) => void;
  rankUpNode: (charId: string, nodeId: string) => boolean;   // 给某节点加一点（rank0→1 灌技能，无 API）
  applyNodeUpgrade: (charId: string, nodeId: string, upd: NodeGrants) => boolean;  // 大节点 rank2/3：用 AI 升级后的技能/天赋 + 加一点（同步技能栏）
  reconcileConstellations: (charId: string) => void;   // 成型的星座发放奖励（rank 变化后调用）
  applyConstellationReward: (charId: string, cstId: string, reward: NodeGrants) => boolean;  // AI 觉醒强化某星座奖励（同步技能栏）
  embedSocket: (charId: string, socketId: string, core: import('../systems/skillTree').SocketCore) => void;  // 嵌入星核
  embedSocketChain: (charId: string, socketId: string, core: import('../systems/skillTree').SocketCore, terminal: NodeGrants) => void;  // 嵌入星核 + 生成「脉络链→终端大节点技能」
  clearSocket: (charId: string, socketId: string) => void;   // 彻底拆下星核（连带清除其生成的链节点）
  detachSocket: (charId: string, socketId: string) => void;   // 拆卸星核（加成关闭，但保留脉络链与点数，可复用）
  reactivateSocket: (charId: string, socketId: string) => void;   // 重新装回同一件物品（复活，无需 API）
  respec: (charId: string) => number;   // 洗点（仅小节点·花乐园币）；返回花掉的乐园币
  respecCoinCost: (charId: string) => number;   // 预算洗点代价（乐园币）
  exchangePP: (charId: string, count: number) => number;     // 乐园币兑换潜能点；返回实际兑换数
}

/* dst 是否能经前置链到达 target（用于拒绝制造环的连线）*/
function reaches(nodes: TreeNode[], from: string, target: string): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const p of byId.get(cur)?.prereqs ?? []) stack.push(p);
  }
  return false;
}

export const useSkillTree = create<SkillTreeState>()(
  persist(
    (write, get): SkillTreeState => {
      const set = (update: (s: SkillTreeState) => Partial<SkillTreeState>) => write(s => {
        const next = update(s);
        const p=next.progress?.B1;
        if(p?.activeTreeId===ROAM_TREE_ID && p.roam?.enrolled &&
          (s.progress.B1?.activeTreeId!==ROAM_TREE_ID || p.ranks!==s.progress.B1.ranks ||
           p.constellationsGranted!==s.progress.B1.constellationsGranted)) {
          next.progress={...next.progress,B1:refreshRoamPage(p,s.trees[ROAM_TREE_ID])};
        }
        if(p?.activeTreeId===MOLIAN_TREE_ID && p.ranks.A0 && p.molian?.eligible &&
           (p.ranks!==s.progress.B1?.ranks || p.constellationsGranted!==s.progress.B1?.constellationsGranted)) {
          next.progress={...next.progress,B1:refreshMolianPage(p,s.trees[MOLIAN_TREE_ID])};
        }
        return next.progress && next.progress !== s.progress
          ? { ...next, progress: indexProgress(s.progress, next.progress, next.trees ?? s.trees) } : next;
      });
      const changePage = (charId:string, p:CharTreeProgress, treeId?:string) => {
        let after=selectPage(p,treeId);
        if(charId!=='B1')return after;
        if(p.activeTreeId===ROAM_TREE_ID) after=refreshRoamPage(after);
        if(p.activeTreeId===MOLIAN_TREE_ID) after=refreshMolianPage(after,undefined);
        if(p.activeTreeId===MIEFA_TREE_ID || treeId===MIEFA_TREE_ID) {
          const original=useCharacters.getState().characters.B1;
          const { progress,owner }=switchMiefaLoadout(p,after,original);
          if(owner && owner!==original)useCharacters.setState(chars=>({characters:{...chars.characters,B1:owner}}));
          after=progress;
        }
        if(treeId===MOLIAN_TREE_ID)after={...after,molian:after.molian??newMolian()};
        return after;
      };
      return {
      trees: Object.fromEntries(BUILTIN_TREES.map((t) => [t.id, t])),
      progress: {},

      upsertTree: (tree) => tree.id===ROAM_TREE_ID?undefined:set((s) => ({ trees: { ...s.trees, [tree.id]: preserveHiddenTree(s.trees[tree.id],tree,s.progress.B1?.miefa) } })),

      removeTree: (id) => runStateTransaction('删除技能树', () => set((s) => {
        if(id===ROAM_TREE_ID)return s;
        if(id===MOLIAN_TREE_ID && useCombat.getState().battle.active)return s;
        const trees = { ...s.trees }; delete trees[id];
        // 谁在用这棵树就解绑
        const progress = { ...s.progress };
        for (const [cid, p] of Object.entries(progress)) {
          if (p.activeTreeId === id) progress[cid] = changePage(cid,p);
        }
        return { trees, progress };
      })),

      // 点亮踏线和切树一起提交。保留旧选择记录，直接入门不代选。
      enrollRoam: (expected,choice) => runStateTransaction('技能树学习',()=>{
        const s=get();
        if(roamBlocked() || s.progress.B1!==expected || !s.trees[ROAM_TREE_ID] ||
           (choice!==undefined&&!['守门','收线','护身'].includes(choice)) || activeRoamTree())return false;
        const p=migrateSkillTreeProgress(expected??newProgress(),s.trees);
        const roam=p.roam?.enrolled?p.roam:{...newRoam(),eligible:true,enrolled:true,done:choice?['intro.'+choice]:[]};
        set(st=>({progress:{...st.progress,B1:changePage('B1',{...p,roam},ROAM_TREE_ID)}}));
        if(!acquiredRoam()&&!get().rankUpNode('B1','roam.A0'))throw Error('未能点亮踏线，已保留原主修');
        if(!acquiredRoam())throw Error('漫游猎人登记失败，请重试');
        return true;
      }),
      setActiveTree: (charId, treeId) => runStateTransaction('切换主修', () => set(s => {
        if (!Object.hasOwn(s.trees, treeId)) return s;
        const p = migrateSkillTreeProgress(s.progress[charId] ?? newProgress(), s.trees, charId);
        if(treeId===ROAM_TREE_ID || (p.activeTreeId===ROAM_TREE_ID && (p.roam?.busy||roamBlocked())))return s;
        if(treeId===MOLIAN_TREE_ID && charId!=='B1')return s;
        if((treeId===MOLIAN_TREE_ID||p.activeTreeId===MOLIAN_TREE_ID||treeId===MIEFA_TREE_ID||p.activeTreeId===MIEFA_TREE_ID)&&useCombat.getState().battle.active)return s;
        if (treeId === MIEFA_LEGACY_ID && !miefaHasLegacy(p)) return s;
        if (p.activeTreeId === treeId && p === s.progress[charId]) return s;
        return { progress: { ...s.progress, [charId]: changePage(charId,p,treeId) } };
      })),
      resolveLegacy: (charId, treeId) => {
        if(treeId===ROAM_TREE_ID)return false;
        const s = get(), next = resolvePage(s.progress[charId], s.trees[treeId]);
        if (!next) return false;
        set(() => ({ progress: { ...s.progress, [charId]: next } }));
        return true;
      },

      addNode: (treeId, node) => {
        if(treeId===ROAM_TREE_ID)return undefined;
        const id = `N_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
        let added = false;
        set((s) => {
          const t = s.trees[treeId]; if (!t) return s;
          const kind = node.kind ?? 'minor';
          const nn: TreeNode = {
            id, name: node.name ?? '新节点', branch: node.branch ?? (t.branches[0]?.id ?? ''),
            layer: node.layer ?? 1, tierGate: node.tierGate ?? '', cost: node.cost ?? defaultCost(kind),
            prereqs: node.prereqs ?? [], kind, grants: node.grants ?? {}, desc: node.desc, x: node.x, y: node.y,
          };
          added = true;
          return { trees: { ...s.trees, [treeId]: { ...t, nodes: [...t.nodes, nn], userEdited: true } } };
        });
        return added ? id : undefined;
      },

      updateNode: (treeId, nodeId, patch) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === nodeId ? { ...n, ...patch, id: n.id } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes, userEdited: true } } };
      }),

      moveNode: (treeId, nodeId, x, y) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === nodeId ? { ...n, x, y } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes, userEdited: true } } };
      }),

      removeNode: (treeId, nodeId) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.filter((n) => n.id !== nodeId)
          .map((n) => n.prereqs.includes(nodeId) ? { ...n, prereqs: n.prereqs.filter((p) => p !== nodeId) } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes, userEdited: true } } };
      }),

      addEdge: (treeId, srcId, dstId) => {
        if(treeId===ROAM_TREE_ID)return false;
        let ok = false;
        set((s) => {
          const t = s.trees[treeId]; if (!t || srcId === dstId) return s;
          const dst = t.nodes.find((n) => n.id === dstId); if (!dst) return s;
          if (dst.prereqs.includes(srcId)) return s;            // 已存在
          if (reaches(t.nodes, srcId, dstId)) return s;          // src 已依赖 dst → 连线会成环，拒绝
          const nodes = t.nodes.map((n) => n.id === dstId ? { ...n, prereqs: [...n.prereqs, srcId] } : n);
          ok = true;
          return { trees: { ...s.trees, [treeId]: { ...t, nodes, userEdited: true } } };
        });
        return ok;
      },

      removeEdge: (treeId, srcId, dstId) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === dstId ? { ...n, prereqs: n.prereqs.filter((p) => p !== srcId) } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes, userEdited: true } } };
      }),

      addBranch: (treeId, name) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const id = `br_${Date.now().toString(36)}`;
        const color = DEFAULT_BRANCH_COLORS[t.branches.length % DEFAULT_BRANCH_COLORS.length];
        return { trees: { ...s.trees, [treeId]: { ...t, branches: [...t.branches, { id, name: name || `流派${t.branches.length + 1}`, color }], userEdited: true } } };
      }),

      updateBranch: (treeId, branchId, patch) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const branches = t.branches.map((b) => b.id === branchId ? { ...b, ...patch, id: b.id } : b);
        return { trees: { ...s.trees, [treeId]: { ...t, branches, userEdited: true } } };
      }),

      removeBranch: (treeId, branchId) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const branches = t.branches.filter((b) => b.id !== branchId);
        const fallback = branches[0]?.id ?? '';
        const nodes = t.nodes.map((n) => n.branch === branchId ? { ...n, branch: fallback } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, branches, nodes, userEdited: true } } };
      }),

      updateTreeMeta: (treeId, patch) => {
        if(treeId===ROAM_TREE_ID)return undefined;
        set((s) => {
          const t = s.trees[treeId]; if (!t) return s;
          return { trees: { ...s.trees, [treeId]: { ...t, ...patch, userEdited: true } } };
        });
      },

      // 「每个节点可点几次(豆子数)」：n≥1 统一生效；n≤0 恢复默认(按节点自带 maxRank/默认 3)。
      // 调低后已超上限的点数就地削平：小节点(星点)按 rank×cost 退回潜能点，大节点同洗点规矩只削平不退（技能/天赋保留）。
      setMaxRankOverride: (treeId, n) => runStateTransaction('技能树洗点', () => {
        if(treeId===ROAM_TREE_ID && (roamBlocked() || ![0,1].includes(n)))return {refund:0,clamped:0};
        if(treeId===MOLIAN_TREE_ID && useCombat.getState().battle.active)return {refund:0,clamped:0};
        const ov = Math.floor(Number(n) || 0);
        const val = ov >= 1 ? Math.min(99, ov) : undefined;
        let refund = 0, clamped = 0;
        set((s) => {
          const t = s.trees[treeId]; if (!t) return s;
          const tree: TreeDef = { ...t, maxRankOverride: val, userEdited: true };
          const progress = { ...s.progress };
          for (const [cid, account] of Object.entries(progress)) {
            if (account.activeTreeId !== treeId && !account.byTree?.[treeId]) continue;
            const p = selectPage(account, treeId);
            const r = clampRanksToMaxRank(tree, p.ranks, val, p);
            if (!r.clamped) continue;
            refund += r.refund; clamped += r.clamped;
            const minorPaid = Object.fromEntries(Object.entries(p.minorPaid ?? {}).map(([id, list]) => [id, list.slice(0, r.ranks[id] ?? 0)]));
            const paid = Object.fromEntries(Object.entries(p.paid ?? {}).map(([id, list]) => [id, list.slice(0, r.ranks[id] ?? 0)]));
            const reduced = { ...p, minorPaid, paid, ranks: r.ranks, spent: Math.max(0, (p.spent ?? 0) - r.refund) };
            const updated = indexProgress({ [cid]: p }, { [cid]: reduced }, s.trees)[cid];
            progress[cid] = selectPage(updated, account.activeTreeId);
          }
          return { trees: { ...s.trees, [treeId]: tree }, progress };
        });
        if (clamped) recordPanelFact('技能树洗点', '调整上限，削减 ' + clamped + ' 个节点，返还 ' + refund + ' 潜能点');
        return { refund, clamped };
      }),

      relayout: (treeId) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        // 清掉坐标再 autoLayout，强制重排
        const cleared = { ...t, nodes: t.nodes.map((n) => ({ ...n, x: undefined, y: undefined })) };
        return { trees: { ...s.trees, [treeId]: { ...autoLayout(cleared), userEdited: true } } };
      }),

      addConstellation: (treeId, c) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        return { trees: { ...s.trees, [treeId]: { ...t, constellations: [...(t.constellations ?? []), c], userEdited: true } } };
      }),
      removeConstellation: (treeId, cstId) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        return { trees: { ...s.trees, [treeId]: { ...t, constellations: (t.constellations ?? []).filter((c) => c.id !== cstId), userEdited: true } } };
      }),
      updateConstellation: (treeId, cstId, patch) => set((s) => {
        if(treeId===ROAM_TREE_ID)return s;
        const t = s.trees[treeId]; if (!t) return s;
        const constellations = (t.constellations ?? []).map((c) => c.id === cstId ? { ...c, ...patch, id: c.id } : c);
        return { trees: { ...s.trees, [treeId]: { ...t, constellations, userEdited: true } } };
      }),

      grantBonusPP: (charId, n) => set((s) => {
        const p = s.progress[charId] ?? newProgress();
        return { progress: { ...s.progress, [charId]: { ...p, aiBonusPP: Math.max(0, (p.aiBonusPP ?? 0) + n) } } };
      }),

      rankUpNode: (charId, nodeId) => runStateTransaction('技能树学习', () => {
        const s = get();
        let prog = s.progress[charId] ?? newProgress();
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
        if (!tree) return false;
        const profile = usePlayer.getState().profile;
        const ch = useCharacters.getState().characters[charId];
        const miefa = tree.id === MIEFA_TREE_ID;
        const roam=tree.id===ROAM_TREE_ID;
        if(roam && (!activeRoamTree(charId)||roamBlocked()))return false;
        const molian=tree.id===MOLIAN_TREE_ID;
        if(molian&&(!activeMolianTree(charId)||useCombat.getState().battle.active||(nodeId!=='A0' && missingMolianWeapon(prog.molian))))return false;
        if (miefa) {
          if (charId !== 'B1' || useCombat.getState().battle.active) return false;
          if (nodeId === 'A0') {
            const state = withoutMiefaIntro(prog.miefa ?? newMiefa());
            const sealed = (ch?.skills ?? []).filter(isMiefaSpell).map(skill => skill.id);
            prog = { ...prog, miefa:{...state, eligible:true, sealed:[...new Set([...state.sealed,...sealed])]} };
          } else if (!prog.miefa) return false;
          if (nodeId === 'A4' && missingMiefaWeapon(prog,s.trees,ch)) return false;
          const carry = carryMiefa(prog,s.trees,ch);
          prog = { ...prog, miefaCarry:carry };
          const previous = carry[nodeId];
          if (previous && !prog.ranks[nodeId]) {
            // 复查原实体，旧档核对后若已失去或被替换，不得免费复活。
            const found = previous.skillId ? ch?.skills.find(v => v.id === previous.skillId) :
              ch?.traits.find(v => v.addedAt === previous.traitAddedAt && v.name === previous.name);
            if (previous.status !== '可沿用' || !found || found.name !== previous.name) return false;
          }
        }
        const expressBranches = expressBranchIds(tree, ownedNameSet(ch?.skills, ch?.traits));   // 传承提前解锁的路线
        const ctx = { level: profile.level, tier: profile.tier, expressBranches, charId };   // charId → availablePP 走共享池（与副职业树共用潜能）
        if (!canRankUp(tree, nodeId, prog, ctx).ok) return false;
        const node = tree.nodes.find((n) => n.id === nodeId)!;
        const wasRank = nodeRank(prog, nodeId);
        if (node.socket || (wasRank && isBigNode(node))) return false; // 已学大节点只能走精进事务
        let updatedMiefa = prog.miefa;
        if (miefa && !wasRank) {
          updatedMiefa = miefaAfterRank(prog.miefa!,nodeId);
          if (nodeId === 'A0') {
            const original = ch?.skills.find(v => nameEq(v.name,'青钢影'));
            const qing = Math.max(updatedMiefa.qing,recordedLevel(original?.level));
            updatedMiefa = { ...updatedMiefa, qing };
          }
        }
        const paid = nodeCostFor(node, ctx,prog);

        if (!Number.isSafeInteger(paid) || paid < 0) return false;
        const minorPaid = { ...prog.minorPaid };
        if (!isBigNode(node)) {
          const history = minorPaid[nodeId] ?? [];
          minorPaid[nodeId] = [...Array.from({ length: wasRank }, (_, i) => history[i] ?? node.cost), paid];
        }
        // 仅 rank 0→1 时灌一次 grants（技能/天赋）；属性走 treeAttrDelta，不再合成天赋
        const refs: GrantedRef[] = [...prog.grantedRefs];
        if (wasRank === 0 && !molian && !roam) {
          if (node.grants?.skill) {
            const name = (miefa && prog.miefaCarry?.[nodeId]?.name) || node.grants.skill.name || node.name;
            const fresh = !ch?.skills.some(v => nameEq(v.name, name));
            const key = miefa && fresh ? 'skill.'+nodeId : undefined;
            if (fresh) useCharacters.getState().addSkill(charId, { ...node.grants.skill, id: '', name, ...miefaStamp(key) });
            const found = useCharacters.getState().characters[charId]?.skills.filter(v => nameEq(v.name, name));
            if (found?.length !== 1) throw Error('技能未写入或同名冲突，未扣除潜能点');
            refs.push({ kind: 'skill', name: found[0].name, nodeId, skillId: found[0].id, ...(key && {miefaOnly:key}) });
          }
          if (node.grants?.trait) {
            const name = node.grants.trait.name || node.name;
            const fresh = !ch?.traits.some(v => nameEq(v.name, name));
            const key = miefa && fresh ? 'trait.'+nodeId : undefined;
            if (fresh) useCharacters.getState().addTrait(charId, { ...node.grants.trait, name, ...miefaStamp(key) });
            const found = useCharacters.getState().characters[charId]?.traits.filter(v => nameEq(v.name, name));
            if (found?.length !== 1) throw Error('天赋未写入或同名冲突，未扣除潜能点');
            refs.push({ kind: 'trait', name: found[0].name, nodeId, traitAddedAt: found[0].addedAt, ...(key && {miefaOnly:key}) });
          }
        }

        set((st) => {
          const cur = st.progress[charId] ?? newProgress();
          return {
            progress: {
              ...st.progress,
              [charId]: {
                ...cur,
                activeTreeId: prog.activeTreeId,
                ...(molian && !wasRank ? {molian:molianAfterRank(prog.molian!,nodeId)} : {}),
                ...(miefa ? {
                  miefa: updatedMiefa,
                  miefaCarry: prog.miefaCarry,
                } : {}),
                ranks: { ...cur.ranks, [nodeId]: nodeRank(cur, nodeId) + 1 },
                spent: (cur.spent ?? 0) + paid,
                paid: { ...cur.paid, [nodeId]: [...(cur.paid?.[nodeId] ?? []), paid] },
                minorPaid,
                grantedRefs: refs,
              },
            },
          };
        });
        get().reconcileConstellations(charId);
        recordPanelFact('技能树学习', '点亮「' + node.name + '」第 ' + (wasRank + 1) + ' 次，消耗 ' + paid + ' 潜能点');
        recordGrants('技能树学习', charId, ch);
        return true;
      }),

      // 大节点 rank2/3：把 AI 升级后的技能/天赋写回（技能栏 upsert by name + 节点 upgrades 覆盖）+ 加一点
      applyNodeUpgrade: (charId, nodeId, upd) => runStateTransaction('技能树升级', () => {
        const s = get();
        const prog = s.progress[charId] ?? newProgress();
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
        if (!tree) return false;
        const profile = usePlayer.getState().profile;
        const ch = useCharacters.getState().characters[charId];
        const ctx = { level: profile.level, tier: profile.tier, charId, expressBranches: expressBranchIds(tree, ownedNameSet(ch?.skills, ch?.traits)) };
        if (!canRankUp(tree, nodeId, prog, ctx).ok || !nodeRank(prog, nodeId)) return false;
        const node = tree.nodes.find((n) => n.id === nodeId); if (!node) return false;
        const base = nodeEffectiveGrant(prog, node, charId);
        if(tree.id===MIEFA_TREE_ID && useCombat.getState().battle.active)return false;
        if(tree.id===ROAM_TREE_ID)return false;
        if(tree.id===MOLIAN_TREE_ID && (useCombat.getState().battle.active||
          !isBigNode(node)||node.id==='A0'||upd.trait||!upd.skill||
          !ch?.skills.some(sk=>sk.molianGrant==='skill.'+nodeId)))return false;
        const inherited = acquiredMiefa(charId);
        if (inherited && upd.skill && (miefaSkillBlock(inherited,base.skill ?? {}) ||
            miefaSkillBlock(inherited,upd.skill,recordedLevel(upd.skill.level)))) return false;
        if (inherited && upd.trait?.name === '灵影体质' && inherited.nodes.includes('A3')) {
          upd = { ...upd,trait:{ ...upd.trait,effect:lingyingEffect(inherited),desc:LINGYING_DESC,attrBonus:'' } };
        }
        if ((!upd.skill?.name && !upd.trait?.name) || (upd.skill && upd.skill.name !== base.skill?.name) ||
            (upd.trait && upd.trait.name !== base.trait?.name)) return false;
        if (tree.id === MIEFA_TREE_ID && (!isBigNode(node) || node.id === 'A0' ||
          (!!upd.skill && !!upd.trait))) return false;
        const paid = nodeCostFor(node, ctx,prog);
        if (!Number.isSafeInteger(paid) || paid < 0) return false;
        const refs: GrantedRef[] = [...prog.grantedRefs];
        if (upd.skill?.name) {
          if (ch?.skills.filter(v => nameEq(v.name, upd.skill!.name)).length !== 1) return false;
          useCharacters.getState().addSkill(charId, { ...upd.skill, id: '' });
          if (useCharacters.getState().characters[charId]?.skills === ch.skills) throw Error('技能未更新，未扣除潜能点');
          if (!refs.some((r) => r.kind === 'skill' && r.name === upd.skill!.name)) refs.push({ kind: 'skill', name: upd.skill.name });
        }
        if (upd.trait?.name) {
          useCharacters.getState().addTrait(charId, { ...upd.trait });
          if (useCharacters.getState().characters[charId]?.traits === ch?.traits) throw Error('天赋未更新，未扣除潜能点');
          if (!refs.some((r) => r.kind === 'trait' && r.name === upd.trait!.name)) refs.push({ kind: 'trait', name: upd.trait.name });
        }
        set((st) => {
          const cur = st.progress[charId] ?? newProgress();
          return {
            progress: {
              ...st.progress,
              [charId]: {
                ...cur,
                activeTreeId: prog.activeTreeId,
                ranks: { ...cur.ranks, [nodeId]: nodeRank(cur, nodeId) + 1 },
                upgrades: { ...(cur.upgrades ?? {}), [nodeId]: upd },
                paid: { ...cur.paid, [nodeId]: [...(cur.paid?.[nodeId] ?? []), paid] },
                spent: (cur.spent ?? 0) + paid,
                grantedRefs: refs,
              },
            },
          };
        });
        get().reconcileConstellations(charId);
        recordPanelFact('技能树升级', '精进「' + node.name + '」，消耗 ' + paid + ' 潜能点');
        recordGrants('技能树升级', charId, ch);
        return true;
      }),

      // 成型星座发奖：所有 nodeIds rank≥1 且未发过 → 灌入 reward 技能/天赋（同名 upsert）+ 标记 + 记 ref（洗点回滚）
      reconcileConstellations: (charId) => {
        const s = get();
        const prog = s.progress[charId]; if (!prog) return;
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined; if (!tree) return;
        const granted = new Set(prog.constellationsGranted ?? []);
        const newlyDone = constellationStatus(tree, prog).filter((c) => c.complete && !granted.has(c.id) && !prog.pendingLegacy?.constellationsGranted?.includes(c.id)
          && (tree.id !== MIEFA_TREE_ID || c.nodeIds.every(id => !miefaGate(id,prog.miefa))));
        if (!newlyDone.length) return;
        const refs: GrantedRef[] = [...prog.grantedRefs];
        for (const c of newlyDone) {
          if(tree.id===ROAM_TREE_ID) {
            if(acquiredRoam(charId)&&c.nodeIds.every(id=>prog.roam?.nodes.includes(id.slice(5))))granted.add(c.id);
            continue;
          }
          if(tree.id===MOLIAN_TREE_ID) {
            if(acquiredMolian(charId)&&c.nodeIds.every(id=>prog.molian?.nodes.includes(id)))granted.add(c.id);
            continue;
          }
          const { skill, trait } = c.reward ?? {};
          if (skill && miefaSkillBlock(acquiredMiefa(charId),skill,recordedLevel(skill.level))) continue;
          const owner = useCharacters.getState().characters[charId];
          if (skill?.name && !owner?.skills.some(v => nameEq(v.name, skill.name))) {
            const key = tree.id === MIEFA_TREE_ID ? 'star.skill.'+c.id : undefined;
            useCharacters.getState().addSkill(charId, { ...skill, id: '',...miefaStamp(key) });
            refs.push({ kind: 'skill', name: skill.name,...(key && {miefaOnly:key}) });
          }
          if (trait?.name && !owner?.traits.some(v => nameEq(v.name, trait.name))) {
            const key = tree.id === MIEFA_TREE_ID ? 'star.trait.'+c.id : undefined;
            useCharacters.getState().addTrait(charId, { ...trait,...miefaStamp(key) });
            refs.push({ kind: 'trait', name: trait.name,...(key && {miefaOnly:key}) });
          }
          granted.add(c.id);
        }
        set((st) => {
          const cur = st.progress[charId] ?? newProgress();
          return { progress: { ...st.progress, [charId]: { ...cur, constellationsGranted: [...granted], grantedRefs: refs } } };
        });
      },

      // AI 觉醒：把某星座的奖励强化版写回（技能栏同名 upsert + 星座 reward 覆盖）。不改 rank/点数。
      applyConstellationReward: (charId, cstId, reward) => runStateTransaction('星座觉醒', () => {
        const s = get();
        const prog = s.progress[charId]; if (!prog) return false;
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined; if (!tree) return false;
        if (!reward.skill?.name && !reward.trait?.name) return false;
        if (reward.skill && miefaSkillBlock(acquiredMiefa(charId),reward.skill,recordedLevel(reward.skill.level))) return false;
        const ch = useCharacters.getState().characters[charId];
        const cst = (tree.constellations ?? []).find((c) => c.id === cstId); if (!cst) return false;
        if(tree.id===ROAM_TREE_ID)return false;
        if(tree.id===MOLIAN_TREE_ID && (!acquiredMolian(charId)||useCombat.getState().battle.active||
          !prog.constellationsGranted?.includes(cstId)||reward.skill||reward.trait?.name!==cst.reward.trait?.name||
          !ch?.traits.some(t=>t.molianGrant==='trait.star.'+cstId)))return false;
        if (tree.id === MIEFA_TREE_ID && (!prog.constellationsGranted?.includes(cstId) ||
            cst.nodeIds.some(id => miefaGate(id,prog.miefa)) || reward.trait?.name !== cst.reward.trait?.name || reward.skill)) return false;
        if (!constellationStatus(tree, prog).find((c) => c.id === cstId)?.complete) return false;   // 仅成型星座可觉醒
        const refs: GrantedRef[] = [...prog.grantedRefs];
        if (reward.skill?.name) { useCharacters.getState().addSkill(charId, { ...reward.skill, id: '' }); if (!refs.some((r) => r.kind === 'skill' && r.name === reward.skill!.name)) refs.push({ kind: 'skill', name: reward.skill.name }); }
        if (reward.trait?.name) { useCharacters.getState().addTrait(charId, { ...reward.trait }); if (!refs.some((r) => r.kind === 'trait' && r.name === reward.trait!.name)) refs.push({ kind: 'trait', name: reward.trait.name }); }
        set((st) => { const cur = st.progress[charId] ?? newProgress(); return { progress: { ...st.progress, [charId]: { ...cur, constellationUpgrades: { ...(cur.constellationUpgrades ?? {}), [cstId]: reward }, grantedRefs: refs } } }; });
        recordGrants('星座觉醒', charId, ch);
        return true;
      }),

      // 星核镶嵌：嵌入（core 由 AI 据背包物品生成）；六维加成经 treeAttrDelta 自动入所有判定
      embedSocket: (charId, socketId, core) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        if (!canEmbed(st.trees[cur.activeTreeId ?? ''],cur,socketId,core)) return st;
        return { progress: { ...st.progress, [charId]: { ...cur, sockets: { ...(cur.sockets ?? {}), [socketId]: { ...core, active: true } } } } };
      }),

      // 嵌入星核 + 据物品生成的【终端大节点技能/天赋】，从星核往外排出一条「脉络链」(2 微星 → 1 大节点技能)。
      // 重新炼核会替换旧链；节点直接落进当前激活树(模板)，刷新仍在(merge 不动同版本树)。
      embedSocketChain: (charId, socketId, core, terminal) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        const treeId = cur.activeTreeId; const tree = treeId ? st.trees[treeId] : undefined;
        if (!tree || !treeId) return st;
        if (!canEmbed(tree,cur,socketId,core)) return st;
        if (tree.id === MIEFA_TREE_ID || tree.id === MOLIAN_TREE_ID || tree.id===ROAM_TREE_ID) {
          // 专属树星核只作用于附近微星，不借生成的终端节点越过四道资格。
          const { itemId,itemName,name,effect,ptAttr,radius } = core;
          return { progress: { ...st.progress, [charId]: { ...cur, sockets: { ...cur.sockets,
            [socketId]: { itemId,itemName,name,effect,ptAttr,radius,active:true } } } } };
        }
        const socket = tree.nodes.find((n) => n.id === socketId); if (!socket) return st;
        const prevSocket = cur.sockets?.[socketId];
        // 同一件物品重新安装 → 保留原脉络链(连同已点点数)，仅刷新核 + 重新激活，不重生成（省 API、不丢进度）
        if (prevSocket?.itemName && core?.itemName && prevSocket.itemName === core.itemName && prevSocket.chainNodeIds?.length) {
          const merged = { ...prevSocket, ...core, chainNodeIds: prevSocket.chainNodeIds, active: true };
          return { progress: { ...st.progress, [charId]: { ...cur, sockets: { ...(cur.sockets ?? {}), [socketId]: merged } } } };
        }
        // 否则（新物品 / 无旧链）：清掉旧链（老链消失）再生成新链
        const oldChain = prevSocket?.chainNodeIds ?? [];
        let nodes = tree.nodes.filter((n) => !oldChain.includes(n.id))
          .map((n) => (n.prereqs ?? []).some((p) => oldChain.includes(p)) ? { ...n, prereqs: (n.prereqs ?? []).filter((p) => !oldChain.includes(p)) } : n);
        const ranks = { ...cur.ranks }; for (const id of oldChain) delete ranks[id];
        // 位置：从星图中心朝星核方向往外排
        const xs = nodes.map((n) => n.x ?? 0), ys = nodes.map((n) => n.y ?? 0);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        let dx = (socket.x ?? 0) - cx, dy = (socket.y ?? 0) - cy; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        const STEP = 130, baseLayer = socket.layer ?? 2, bid = socket.branch || tree.branches[0]?.id || '';
        const ATTR = ['str', 'agi', 'con', 'int', 'cha', 'luck'] as const;
        const kk = ATTR.reduce((a, k) => Math.abs(Number((core?.ptAttr as any)?.[k] ?? 0)) > Math.abs(Number((core?.ptAttr as any)?.[a] ?? 0)) ? k : a, 'str' as typeof ATTR[number]);
        const mAttr = { [kk]: 2 } as any, bAttr = { [kk]: 3 } as any;
        const uid = () => `SC_${Date.now().toString(36)}${Math.floor(Math.random() * 1e5).toString(36)}`;
        const id1 = uid(), id2 = uid(), id3 = uid();
        const at = (k: number) => ({ x: Math.round((socket.x ?? 0) + dx * STEP * k), y: Math.round((socket.y ?? 0) + dy * STEP * k) });
        const coreName = core?.name || '星核';
        const termName = terminal?.skill?.name || terminal?.trait?.name || `${coreName}·觉醒`;
        const chain: TreeNode[] = [
          { id: id1, name: `${coreName}·脉一`, branch: bid, layer: baseLayer + 1, tierGate: '', cost: 1, prereqs: [socketId], kind: 'minor', grants: {}, ptAttr: mAttr, ...at(1), desc: '星核引出的能量脉络。' },
          { id: id2, name: `${coreName}·脉二`, branch: bid, layer: baseLayer + 2, tierGate: '', cost: 1, prereqs: [id1], kind: 'minor', grants: {}, ptAttr: mAttr, ...at(2), desc: '星核能量沿脉络汇聚。' },
          { id: id3, name: termName, branch: bid, layer: baseLayer + 3, tierGate: '', cost: 6, prereqs: [id2], kind: 'major', grants: terminal || {}, ptAttr: bAttr, ...at(3), desc: '星核脉络的终端·大节点技能，解锁即入技能/天赋栏。' },
        ];
        nodes = [...nodes, ...chain];
        const newCore = { ...core, chainNodeIds: [id1, id2, id3], active: true };
        return {
          trees: { ...st.trees, [treeId]: { ...tree, nodes } },
          progress: { ...st.progress, [charId]: { ...cur, ranks, sockets: { ...(cur.sockets ?? {}), [socketId]: newCore } } },
        };
      }),

      clearSocket: (charId, socketId) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        const chain = cur.sockets?.[socketId]?.chainNodeIds ?? [];
        const sockets = { ...(cur.sockets ?? {}) }; delete sockets[socketId];
        const treeId = cur.activeTreeId;
        if (chain.length && treeId && st.trees[treeId]) {
          const t = st.trees[treeId];
          const nodes = t.nodes.filter((n) => !chain.includes(n.id))
            .map((n) => (n.prereqs ?? []).some((p) => chain.includes(p)) ? { ...n, prereqs: (n.prereqs ?? []).filter((p) => !chain.includes(p)) } : n);
          const ranks = { ...cur.ranks }; for (const id of chain) delete ranks[id];
          return { trees: { ...st.trees, [treeId]: { ...t, nodes } }, progress: { ...st.progress, [charId]: { ...cur, ranks, sockets } } };
        }
        return { progress: { ...st.progress, [charId]: { ...cur, sockets } } };
      }),

      // 拆卸星核：关掉其加成(active=false)，但**保留脉络链与已点点数**——同一件物品重新装回即复用，新物品才替换。
      detachSocket: (charId, socketId) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        if(cur.activeTreeId===ROAM_TREE_ID && roamBlocked())return st;
        const core = cur.sockets?.[socketId]; if (!core) return st;
        return { progress: { ...st.progress, [charId]: { ...cur, sockets: { ...(cur.sockets ?? {}), [socketId]: { ...core, active: false } } } } };
      }),
      // 重新装回同一件物品：直接复活(无 API、保留原链)。
      reactivateSocket: (charId, socketId) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        if(cur.activeTreeId===ROAM_TREE_ID && roamBlocked())return st;
        const core = cur.sockets?.[socketId]; if (!core) return st;
        if (!canEmbed(st.trees[cur.activeTreeId ?? ''],cur,socketId,core)) return st;
        return { progress: { ...st.progress, [charId]: { ...cur, sockets: { ...(cur.sockets ?? {}), [socketId]: { ...core, active: true } } } } };
      }),

      // 洗点：仅退还「小节点」(非大节点)的点数，花乐园币为代价；大节点/技能/天赋/升级/星座奖励全保留。返回花掉的乐园币。
      respecCoinCost: (charId) => {
        const s = get();
        const prog = s.progress[charId]; if (!prog) return 0;
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
        return respecMinorPoints(tree, prog) * SKILLTREE_TUNING.respecCoinPerPoint;
      },
      respec: (charId) => runStateTransaction('技能树洗点', () => {
        const s = get();
        const prog = s.progress[charId]; if (!prog) return 0;
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined; if (!tree) return 0;
        if(tree.id===ROAM_TREE_ID && roamBlocked())return 0;
        if((tree.id===MOLIAN_TREE_ID||tree.id===MIEFA_TREE_ID)&&useCombat.getState().battle.active)return 0;
        const refund = respecMinorPoints(tree, prog);
        if (!Number.isSafeInteger(refund) || refund <= 0) return 0;
        const cost = refund * SKILLTREE_TUNING.respecCoinPerPoint;
        const have = useItems.getState().currency['乐园币'] || 0;
        if (cost > have) return -1;   // 乐园币不足（UI 也会拦）
        useItems.getState().adjustCurrency('乐园币', -cost, '技能树·洗点', true);
        const ranks = { ...prog.ranks }, minorPaid = { ...prog.minorPaid }, paid = { ...prog.paid };
        for (const n of tree.nodes) {
          if (isBigNode(n)||n.id==='roam.A0') continue;
          delete ranks[n.id];
          delete minorPaid[n.id];
          delete paid[n.id];
        }
        set((st) => ({ progress: { ...st.progress, [charId]: { ...prog, ...(tree.id===MOLIAN_TREE_ID&&prog.molian?{molian:{...prog.molian,nodes:prog.molian.nodes.filter(id=>!!ranks[id])}}:{}), ranks, minorPaid, paid, spent: prog.spent - refund } } }));
        recordPanelFact('技能树洗点', '返还 ' + refund + ' 潜能点，保留已学技能与天赋');
        return cost;
      }),

      // 乐园币兑换潜能点：单价 = 阶位基础价(coinPerPP) × ppCoinStep^已兑换数（越买越贵，逐点递增）；返回实际兑换数
      exchangePP: (charId, count) => runStateTransaction('潜能点兑换', () => {
        const want = Math.max(0, Math.floor(count));
        if (!want) return 0;
        const prof = usePlayer.getState().profile;
        const base = coinPerPP(prof.tier, prof.level);
        const bought = get().progress[charId]?.exchangedPP ?? 0;
        const have = useItems.getState().currency['乐园币'] || 0;
        let got = 0, cost = 0;
        for (let i = 0; i < want; i++) {
          const price = Math.max(1, Math.round(base * Math.pow(SKILLTREE_TUNING.ppCoinStep, bought + got)));
          if (have - cost < price) break;   // 钱不够，停在能买到的数量
          cost += price; got++;
        }
        if (got <= 0) return 0;
        useItems.getState().adjustCurrency('乐园币', -cost, `技能树·兑换潜能点 ×${got}`, true);
        set((st) => {
          const p = st.progress[charId] ?? newProgress();
          return { progress: { ...st.progress, [charId]: { ...p, aiBonusPP: (p.aiBonusPP ?? 0) + got, exchangedPP: (p.exchangedPP ?? 0) + got } } };
        });
        recordPanelFact('潜能点兑换', '获得 ' + got + ' 潜能点');
        return got;
      }),
      };
    },
    {
      name: 'drpg-skilltree',
      storage: debouncedStorage(),   // 合并写盘（300ms）：底层仍是裸 JSON 同一格式，切换零迁移
      partialize: (s) => ({ trees: s.trees, progress: s.progress }),
      // 内置树版本升级：把老存档里的旧内置树替换为最新星图（保留用户自建树与解锁进度）
      // 用 TreeDef.version 自判，不动 persist 顶层 version（避免无 migrate 时的迁移告警）
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<SkillTreeState, 'trees' | 'progress'>>;
        // 即使旧持久化对象先列出五脉，按职业查找也要优先命中新树。
        const trees: Record<string, TreeDef> = { [BUILTIN_JIANSHI.id]:BUILTIN_JIANSHI, [MIEFA_TREE_ID]:BUILTIN_MIEFA, [MOLIAN_TREE_ID]:BUILTIN_MOLIAN, ...(p.trees ?? {}) };
        const roamLimit=trees[ROAM_TREE_ID]?.maxRankOverride;
        trees[ROAM_TREE_ID]=roamLimit===1?{...BUILTIN_ROAM,maxRankOverride:1}:BUILTIN_ROAM;
        trees[MIEFA_TREE_ID]=upgradeMiefaDefinition(trees)[MIEFA_TREE_ID];
        for (const bt of BUILTIN_TREES) {   // 缺失则补入、旧版本则升级（保留用户自建树与解锁进度）
          const old = trees[bt.id];
          if (!old || (!old.userEdited && (old.version ?? 0) < bt.version)) trees[bt.id] = bt;   // 玩家改过的内置树(userEdited)不被版本升级覆盖 → 保住编辑
          else trees[bt.id] = refreshTrainingNames(old, bt);
        }
        const legacy = trees[MIEFA_LEGACY_ID];
        if (legacy && !legacy.userEdited && legacy.title !== MIEFA_LEGACY_TITLE)
          trees[MIEFA_LEGACY_ID] = { ...legacy, title:MIEFA_LEGACY_TITLE };
        // 进度迁移：旧档 progress.* 用 unlockedNodeIds[]，新模型用 ranks{}；把旧解锁记为 rank 1
        const progress: Record<string, CharTreeProgress> = {};
        for (const [cid, raw] of Object.entries((p.progress ?? {}) as Record<string, any>)) {
          if (raw) progress[cid] = migrateSkillTreeProgress(raw, trees, cid);
        }
        return { ...current, trees, progress };
      },
    },
  ),
);

// 共享潜能池：把「技能树已花/额外潜能点」登记进 treePool，与副职业树合并计算可用潜能（任一棵点点，另一棵同步减少）
connectMiefaPath(acquiredMiefa);
registerTreePool((charId) => {
  const p = useSkillTree.getState().progress[charId];
  return { spent: p?.spent ?? 0, bonus: p?.aiBonusPP ?? 0, kind: 'skill' };
});
