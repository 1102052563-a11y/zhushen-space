import { useCombat } from './combatStore';
import { SEAL_PLANS } from '../systems/sealCatalog';
import { MECH_PLANS } from '../systems/mechanicCatalog';
import { JEWEL_PLANS } from '../systems/jewelCatalog';
import { ENCHANT_PLANS } from '../systems/enchantCatalog';
import { create } from 'zustand';
import { persist } from '../platform/persist';
import { sameProf, nameEq, useCharacters, type Recipe } from './characterStore';
import { indexProgress, migratePages, resolvePage, selectPage, type TreeAccount } from '../systems/treeProgress';
import { runStateTransaction } from '../systems/stateTransaction';
import { recordPanelFact } from '../systems/panelHistory';
import { usePlayer } from './playerStore';
import { useItems } from './itemStore';
import type { TreeDef, TreeNode, TreeBranch, NodeGrants } from './skillTreeStore';
import {
  canRankUp, nodeRank, validateTree, autoLayout, defaultCost, refreshTrainingNames,
  DEFAULT_BRANCH_COLORS, SKILLTREE_TUNING, coinPerPP, nodeCostFor, isBigNode,
} from '../systems/skillTree';
import { registerTreePool } from '../systems/treePool';

/* ════════════════════════════════════════════════════════════════════════════
   副职业树 store（drpg-subproftree）——「职业技能树」的孪生：同一套径向星图引擎，
   区别在于节点解锁的是【配方】(炼金图纸/锻造图…)而非技能/天赋：
     · 配方节点(medium/major/capstone)：rank1 学会配方(进副职业面板的配方清单·不进技能/天赋栏)；
       rank2/3 钻研精进 → 提升该配方熟练度。
     · 微星(minor)：磨练基本功 → 提升【副职业总熟练度】(不给六维属性·全程无属性加成)。
   潜能点与技能树【共用一池】(treePool 登记)。可同时拥有多棵副职业树（炼金 + 锻造…），切换 activeTreeId 查看，
   ranks 按树隔离，spent 跨树累计。模板(trees)=配置可分享；progress=每角色进度(随存档重置)。
   ──────────────────────────────────────────────────────────────────────────── */

export interface SubProfTreeProgress extends TreeAccount {
  alchemy?: import('../systems/alchemyTypes').AlchemyState;
  seal?: import('../systems/sealTypes').SealState;
  mechanic?: import('../systems/mechanicTypes').MechState;
  jewel?: import('../systems/jewelTypes').JewelState;
  enchant?: import('../systems/enchantTypes').EnchantState;
  smith?: import('../systems/smithCatalog').SmithState;
  activeTreeId?: string;
  legacyMastery?: Record<string, number>;
  ranks: Record<string, number>;   // 节点 id → 当前点数(0..maxRank)
  aiBonusPP: number;               // 兑换/任务额外潜能点（计入共享池）
  exchangedPP?: number;            // 累计【乐园币兑换】出的潜能点（越买越贵的递增基数）
  spent: number;                   // 已花潜能点（= Σ rank×cost，计入共享池）
  evoSeenTier?: Record<string, number>;   // 副职业名 → 演化阶段上次见到的熟练度档序（升档→质变全部配方）
  bonusMastery?: Record<string, number>;  // 副职业名 → 技能升级面板花技能点直接喂的熟练度（独立加成·不动配方树节点·计入 subProfTreeSpent）
}

const newProgress = (): SubProfTreeProgress => ({ byTree: {}, treeSpent: 0, ranks: {}, aiBonusPP: 0, exchangedPP: 0, spent: 0, bonusMastery: {} });

export function migrateSubProfTreeProgress(raw: SubProfTreeProgress, trees: Record<string, TreeDef>, charId = 'B1'): SubProfTreeProgress {
  return migratePages(raw, trees, useCharacters.getState().characters[charId]);
}

export function subProfTreeProgress(charId = 'B1', treeId?: string) {
  const { progress, trees } = useSubProfTree.getState();
  const current = progress[charId];
  if (!current) return;
  const p = migrateSubProfTreeProgress(current, trees, charId);
  return !treeId || p.activeTreeId === treeId ? p : selectPage(p, treeId);
}

export function learnedNodeRecipe(prog: SubProfTreeProgress | undefined, tree: TreeDef, node: TreeNode, charId = 'B1'): Recipe | undefined {
  if (!prog || prog.activeTreeId !== tree.id || !nodeRank(prog, node.id)) return;
  const sp = useCharacters.getState().characters[charId]?.subProfessions?.find(p => sameProf(p.name, tree.profession));
  const id = prog.recipeIds?.[node.id];
  const recipes = sp?.recipes?.filter(r => id ? r.id === id : nameEq(r.name, node.grants?.recipe?.name));
  return recipes?.length === 1 ? recipes[0] : undefined;
}

/* 解锁配方时给的初始熟练度（学了图纸但还没多练）；越高阶起步越低 */
const LEARN_PROGRESS: Record<string, number> = { medium: 30, major: 15, capstone: 6 };

/* ── 副职业熟练度 = 在该副职业配方树上累计耗费的潜能点（总盘约 400），按阶梯升档：达阈值才升一档。
   每次升档 → 对该副职业名下所有配方做一次「质变」（演化阶段触发，~4 次/整盘，省 token）。 ── */
export const SUBPROF_MASTERY_LADDER: { tier: string; min: number }[] = [
  { tier: '新手', min: 0 }, { tier: '熟练', min: 50 }, { tier: '专家', min: 130 }, { tier: '大师', min: 250 }, { tier: '宗师', min: 400 },
];
const GROWTH_MUL = [1.0, 1.4, 1.9, 2.5, 3.2];   // 副职业熟练度越高，配方熟练度涨得越快（喂给演化阶段的 bumpRecipe 乘子）

/** 技能升级面板：每 1 技能点喂给副职业的熟练度（宗师阈值=400；新手起约 20 技能点到顶，有配方树进度则更少）。 */
export const SUBPROF_MASTERY_PER_SKILLPOINT = 20;

function professionTotals(profName: string, charId: string) {
  const prog = subProfTreeProgress(charId);
  const pages = Object.values(prog?.byTree ?? {}).filter(page => sameProf(page.profession, profName));
  const bonus = (data?: Record<string, number>) => Object.entries(data ?? {})
    .reduce((sum, [name, n]) => sum + (sameProf(name, profName) ? n : 0), 0);
  const training = bonus(prog?.bonusMastery);
  let legacy = bonus(prog?.legacyMastery);
  // 早期存档只保留职业档与本档百分比。首次进修或首次在树上投入时锁定换算值。
  if (!legacy && !training && !pages.some(page => Object.keys(page.ranks).length)) {
    const job = useCharacters.getState().characters[charId]?.subProfessions?.find(sp => sameProf(sp.name, profName));
    const idx = SUBPROF_MASTERY_LADDER.findIndex(x => x.tier === job?.tier);
    if (idx >= 0 && job) {
      const cur = SUBPROF_MASTERY_LADDER[idx].min, next = SUBPROF_MASTERY_LADDER[idx + 1]?.min;
      const pct = Number.isFinite(job.progress) ? Math.max(0, Math.min(100, job.progress!)) : 0;
      legacy = cur + (next ? Math.min(next - cur - 1, Math.round((next - cur) * pct / 100)) : 0);
    }
  }
  return { spent: pages.reduce((sum, page) => sum + page.treeSpent, training + legacy), legacy };
}
export function subProfTreeSpent(profName: string, charId = 'B1'): number {
  return professionTotals(profName, charId).spent;
}
/** 副职业熟练度档位信息：原始点数 spent、档序 idx、档名 tier、下一档阈值、配方成长倍率、本档进度% */
export function subProfMastery(profName: string, charId = 'B1'): { spent: number; idx: number; tier: string; nextMin?: number; growthMul: number; pct: number; legacy?: boolean } {
  const { spent, legacy } = professionTotals(profName, charId);
  let idx = 0;
  for (let i = SUBPROF_MASTERY_LADDER.length - 1; i >= 0; i--) { if (spent >= SUBPROF_MASTERY_LADDER[i].min) { idx = i; break; } }
  const cur = SUBPROF_MASTERY_LADDER[idx], next = SUBPROF_MASTERY_LADDER[idx + 1];
  return { spent, idx, tier: cur.tier, nextMin: next?.min, growthMul: GROWTH_MUL[idx] ?? 1, pct: next ? Math.min(100, Math.round((spent - cur.min) / (next.min - cur.min) * 100)) : 100, ...(legacy ? { legacy: true } : {}) };
}

/* ── 配方星图组装器：core 放射 N 条流派臂；每臂 起步微星 → 配方(medium) → 径(minor) → 配方(major) → … → 终极配方(capstone)。
   微星=基本功(无 grant·点了加总熟练度)；配方节点 grants.recipe（图纸信息完整）。无属性/无星核/无星座。 */
interface RecipeNotable { name: string; kind: 'medium' | 'major' | 'capstone'; tier: string; recipe: NodeGrants['recipe'] }
interface RecipeBranch { id: string; name: string; color: string; desc: string; training: string[]; notables: RecipeNotable[] }
function assembleRecipeStar(opts: {
  id: string; profession: string; title: string; version: number; recipeLabel: string; category: string;
  coreName: string; coreDesc?: string; nodePrefix?: string;
  branches: RecipeBranch[];
}): any {
  const { branches } = opts;
  const prefix = opts.nodePrefix ?? '', core = prefix + 'core';
  const nodes: any[] = [
    { id: core, name: opts.coreName, branch: branches[0].id, layer: 0, kind: 'minor', cost: 0, maxRank: 1, prereqs: [], grants: {}, desc: opts.coreDesc },
  ];
  let c = 0; const nid = () => prefix + `r${++c}`;
  for (const b of branches) {
    const s1 = nid();
    nodes.push({ id: s1, name: b.training[0], branch: b.id, layer: 1, kind: 'minor', cost: 1, prereqs: [core], desc: `踏入「${b.name}」一脉，磨练基本功（提升副职业总熟练度）。` });
    let prev = s1, layer = 2;
    b.notables.forEach((nb, i) => {
      if (i > 0) {   // 配方之间插一颗「基本功」微星，拉长路径
        const mid = nid();
        nodes.push({ id: mid, name: b.training[i], branch: b.id, layer, kind: 'minor', cost: 2, prereqs: [prev], desc: '反复研习，磨练手艺（提升副职业总熟练度）。' });
        prev = mid; layer++;
      }
      const id = nid();
      nodes.push({
        id, name: nb.name, branch: b.id, layer, kind: nb.kind,
        cost: nb.kind === 'capstone' ? 12 : nb.kind === 'major' ? 6 : 4, tierGate: nb.tier, prereqs: [prev],
        grants: { recipe: nb.recipe }, ...(nb.kind === 'capstone' ? { spentGate: 14 } : {}),
      });
      prev = id; layer++;
    });
  }
  return {
    id: opts.id, profession: opts.profession, title: opts.title, source: 'builtin', version: opts.version,
    recipeLabel: opts.recipeLabel, category: opts.category,
    branches: branches.map((b) => ({ id: b.id, name: b.name, color: b.color, desc: b.desc })), nodes,
  };
}

/* ── 内置副职业树①：炼金术·图纸星图（药剂 / 转化 / 禁忌三脉）── */
function buildAlchemyTree() {
  const COL = DEFAULT_BRANCH_COLORS;
  return assembleRecipeStar({
    id: 'subtree_alchemy_v1', profession: '炼金术', title: '炼金术·图纸星图', version: 1,
    recipeLabel: '图纸', category: '制造',
    coreName: '炼金入门', coreDesc: '掌握炼金台与基础试剂操作，群图之始——免费起手。',
    branches: [
      { id: 'potion', name: '药剂', color: COL[0], desc: '从处理药材到稳定药效，制作恢复与强化药剂。', training: ['药材辨识', '魔力萃取', '强化调配', '稳定活性'], notables: [
        { name: '初级治疗药剂', kind: 'medium', tier: '一阶', recipe: { name: '初级治疗药剂', tier: '熟练', materials: '红草 ×2、净水 ×1、空瓶 ×1', output: '初级治疗药剂：饮用后立即回复少量生命，战斗内外通用', desc: '炼金师的入门款，回血消耗品，需求量极大。' } },
        { name: '法力回复药剂', kind: 'medium', tier: '二阶', recipe: { name: '法力回复药剂', tier: '熟练', materials: '蓝晶草 ×2、灵泉水 ×1、空瓶 ×1', output: '法力回复药剂：回复一定法力/精力，施法者必备', desc: '蓝瓶，续航核心。' } },
        { name: '巨力药剂', kind: 'major', tier: '三阶', recipe: { name: '巨力药剂', tier: '专家', materials: '蛮牛角粉 ×1、烈焰花 ×2、强化基液 ×1', output: '巨力药剂：限时大幅提升力量与近战伤害，有短暂后坐乏力', desc: '战前强化爆发药，战斗流派常备。' } },
        { name: '不朽生命药剂', kind: 'capstone', tier: '五阶', recipe: { name: '不朽生命药剂', tier: '大师', materials: '九叶回春草 ×1、凤凰之泪 ×1、贤者基液 ×1、龙血结晶 ×1', output: '不朽生命药剂：短时间内受到致命伤不死，并持续高额回血；珍稀保命底牌', desc: '炼金药剂一脉的巅峰之作，活命神药。' } },
      ] },
      { id: 'transmute', name: '转化', color: COL[2], desc: '重排物质与元素，制作转化阵与贤者之石。', training: ['矿质分离', '阵式刻画', '元素重构'], notables: [
        { name: '点金图谱', kind: 'medium', tier: '二阶', recipe: { name: '点金图谱', tier: '熟练', materials: '贱金属锭 ×3、点金触媒 ×1', output: '把贱金属转化为少量黄金/乐园币等价物，收益随熟练度提升', desc: '炼金生财之道，转化系入门。' } },
        { name: '元素转化阵', kind: 'major', tier: '四阶', recipe: { name: '元素转化阵', tier: '专家', materials: '元素结晶 ×2、转化符文 ×1、稳定剂 ×1', output: '将一种元素材料转化为另一种等阶元素材料，破解配方材料瓶颈', desc: '高阶炼金的材料调度术。' } },
        { name: '贤者之石', kind: 'capstone', tier: '六阶', recipe: { name: '贤者之石', tier: '宗师', materials: '完全元素 ×4、本源精粹 ×1、贤者基液 ×3、时之沙 ×1', output: '贤者之石：万能催化剂，大幅提升一切炼金产物品质，可短时点石成金、续命', desc: '炼金术的终极幻想，转化一脉的封顶图谱。' } },
      ] },
      { id: 'forbidden', name: '禁忌', color: COL[3], desc: '控制腐蚀性与活性，研究特殊生命制品。', training: ['辨毒', '血清调和', '活性封存'], notables: [
        { name: '腐蚀毒剂', kind: 'medium', tier: '三阶', recipe: { name: '腐蚀毒剂', tier: '专家', materials: '毒囊 ×2、强酸基液 ×1', output: '涂抹武器或投掷，使目标持续掉血并降低防御', desc: '禁忌炼金的下毒手艺。' } },
        { name: '魔像血清', kind: 'major', tier: '五阶', recipe: { name: '魔像血清', tier: '大师', materials: '魔核 ×1、活性血肉 ×3、禁忌触媒 ×1', output: '注入无生命躯体使其成为听命魔像，限时作战', desc: '游走道德边缘的造物术。' } },
        { name: '不死之触', kind: 'capstone', tier: '七阶', recipe: { name: '不死之触', tier: '宗师', materials: '亡者精魄 ×3、深渊基液 ×1、禁忌符文 ×2', output: '不死之触：将素材炼成不死仆从的核心药剂，亵渎而强大', desc: '禁忌炼金的终极禁术，慎用。' } },
      ] },
    ],
  });
}

/* ── 内置副职业树②：锻造·锻造图星图（武器 / 防具两脉）── */
function buildForgeTree() {
  const COL = DEFAULT_BRANCH_COLORS;
  return assembleRecipeStar({
    id: 'subtree_forge_v1', profession: '锻造', title: '锻造·锻造图星图', version: 1,
    recipeLabel: '锻造图', category: '制造',
    coreName: '锻造入门', coreDesc: '熟悉熔炉、铁砧与淬火，掌握基础锻打——免费起手。',
    branches: [
      { id: 'weapon', name: '兵器', color: COL[1], desc: '掌握控火与锻打，打造从长剑到巨刃的兵器。', training: ['控火锻坯', '淬火开刃', '重刃叠锻'], notables: [
        { name: '精铁长剑', kind: 'medium', tier: '一阶', recipe: { name: '精铁长剑', tier: '熟练', materials: '精铁锭 ×3、硬木 ×1', output: '精铁长剑：一把均衡的近战武器，攻击力随熟练度小幅提升', desc: '锻造师的第一把像样兵器。' } },
        { name: '寒锋利刃', kind: 'major', tier: '三阶', recipe: { name: '寒锋利刃', tier: '专家', materials: '玄铁锭 ×2、寒铁芯 ×1、淬冰液 ×1', output: '寒锋利刃：附带冰属性的利器，命中有几率减速', desc: '附魔兵器的代表作。' } },
        { name: '屠龙巨刃', kind: 'capstone', tier: '六阶', recipe: { name: '屠龙巨刃', tier: '宗师', materials: '陨铁锭 ×4、龙骨 ×1、星辉结晶 ×2、宗师锻油 ×1', output: '屠龙巨刃：对巨型/龙类目标造成额外重创的传说兵器', desc: '兵器锻造一脉的封顶之作。' } },
      ] },
      { id: 'armor', name: '甲胄', color: COL[4], desc: '以板材塑形和铆接工艺打造层叠重甲。', training: ['甲片塑形', '铆接承重', '复层加固'], notables: [
        { name: '铁甲胸铠', kind: 'medium', tier: '二阶', recipe: { name: '铁甲胸铠', tier: '熟练', materials: '精铁锭 ×4、皮革 ×2', output: '铁甲胸铠：提供稳定物理防御的基础护甲', desc: '护甲锻造的开端。' } },
        { name: '玄铁重铠', kind: 'major', tier: '四阶', recipe: { name: '玄铁重铠', tier: '专家', materials: '玄铁锭 ×4、龙筋 ×1、强化符 ×1', output: '玄铁重铠：高物理与元素双抗的重型护甲，略降敏捷', desc: '坦克流派的中坚装备。' } },
        { name: '不灭战甲', kind: 'capstone', tier: '七阶', recipe: { name: '不灭战甲', tier: '宗师', materials: '陨铁锭 ×4、不灭核心 ×1、星辉结晶 ×3、宗师锻油 ×2', output: '不灭战甲：受到致命一击时免疫并反弹部分伤害的传说护甲', desc: '甲胄锻造的终极幻想。' } },
      ] },
    ],
  });
}

/* 配方兜底：凡是配方档节点(medium/major/capstone)但没挂 grants.recipe 的（多见于 AI 生成时第二阶段详写失败/没对上 id），
   一律按节点名/说明补一张最简配方——保证「学了配方就一定进副职业面板的已学配方」，不会点了没反应。 */
function withRecipeFallback(tree: TreeDef): TreeDef {
  let changed = false;
  const nodes = tree.nodes.map((n) => {
    // 老存档会保留同版本的内置星图，仅替换旧版起点的登记指引。
    if (tree.source === 'builtin' && !tree.userEdited && !n.layer && !n.cost && n.desc) {
      const desc = n.desc.replace(/^(?:仅在副职业界面主动登记后开启|只在副职业面板登记后开启|主动登记后免费开启)。/, '免费加点入门。');
      if (desc !== n.desc) { changed = true; return { ...n, desc }; }
    }
    if (n.kind !== 'minor' && !n.grants?.recipe && n.name) {
      changed = true;
      return { ...n, grants: { ...(n.grants ?? {}), recipe: { name: n.name, tier: undefined, materials: undefined, output: n.desc || `${n.name}（配方详情可在面板手动补全）`, desc: n.desc } } };
    }
    return n;
  });
  return changed ? { ...tree, nodes } : tree;
}

const BUILTIN_ALCHEMY: TreeDef = withRecipeFallback(autoLayout(validateTree(buildAlchemyTree()).tree));
const BUILTIN_FORGE: TreeDef = withRecipeFallback(autoLayout(validateTree(buildForgeTree()).tree));
// 非制造手艺沿用配方树成本和熟练度，材料栏记录适用条件，技法在行动中使用。
// 仅新模板使用独立前缀，已有炼金与锻造存档保留原始节点编号。
type Technique = [training: string, name: string, condition: string, effect: string];
function techniqueTree(key: string, profession: string, category: string, routes: [string, Technique, Technique, Technique][]): TreeDef {
  const stages = [['medium', '一阶', '熟练'], ['major', '三阶', '专家'], ['capstone', '五阶', '大师']] as const;
  const raw = assembleRecipeStar({
    id: 'subtree_' + key + '_v1', nodePrefix: key + '_', profession, category, version: 1, recipeLabel: '技法',
    title: profession + '·技法星图', coreName: profession + '入门', coreDesc: '掌握' + profession + '基础，实际运用技法需符合行动条件。',
    branches: routes.map(([name, ...steps], index) => ({
      id: key + '_branch_' + index, name, color: DEFAULT_BRANCH_COLORS[index],
      desc: steps.map(step => step[1]).join(' · '), training: steps.map(step => step[0]),
      notables: steps.map(([, skill, condition, effect], i) => {
        const [kind, tier, grade] = stages[i];
        return { name: skill, kind, tier, recipe: { name: skill, tier: grade, materials: condition,
          output: effect, desc: '在行动中使用，按现场条件和检定结果结算，不能直接生成物品。' } };
      }),
    })),
  });
  return autoLayout(validateTree(raw).tree);
}
export const ENCHANT_TREE='subtree_enchant_v1';
const etBranches=[
  ['q','器纹师','把触发时机写进防具与武器','察材','稳线','分流','复纹','双印'],
  ['n','赋能师','为下一击选择元素和代价','封箔','引火','导雷','换相','余导'],
  ['f','符契师','留下证据、托管与传授','留记','指路','封存','验印','传本'],
];
const enchantTree = assembleRecipeStar({
  id:ENCHANT_TREE, profession:'附魔', title:'附魔·秘纹星图', version:1, category:'制造', recipeLabel:'附魔图',
  coreName:'识器',nodePrefix:'et_',coreDesc:'加点即开启附魔课程。主图需经附魔工坊试刻验收。',
  branches:etBranches.map(([id,name,desc,...training],i)=>({
    id,name,desc,training,color:DEFAULT_BRANCH_COLORS[i],
    notables:ENCHANT_PLANS.filter(p=>p.id.startsWith(id)&&p.id.length===2).map(p=>({
      name:p.name,kind:p.tier===4?'capstone':p.tier>=2?'major':'medium',tier:'一阶',
      recipe:{name:p.name,tier:['新手','熟练','专家','大师','宗师'][p.tier],
        materials:p.materials.map(m=>m.name+' ×'+m.qty).join('、'),output:p.description,desc:'附魔工坊验收后可用 · '+p.slot}
    }))
  }))
});
export const JEWEL_TREE='subtree_jewel_v1';
export const JEWEL_PROF='宝石工艺';
const jewelBranches=[
 ['c','切磨师','选择晶向，留下刻痕和另一种用途','认晶向','留腰线','分光','调晶脂','复刻切面'],
 ['s','催化师','预判合成的去向，让成长石定型','试相容','定主石','认属性池','稳定母座','结晶定型'],
 ['m','镶嵌师','保全原物，规划跨装备的装配','量孔','配护托','安全换座','排整套','校对装配图'],
];
const jewelTree = assembleRecipeStar({
 id:JEWEL_TREE,profession:JEWEL_PROF,title:'宝石·千面星图',version:1,category:'制造',recipeLabel:'宝石图',
 coreName:'识石',nodePrefix:'jw_',coreDesc:'加点即开启宝石课程。三脉独立，主图经宝石工坊实作验收后可用。',
 branches:jewelBranches.map(([id,name,desc,...training],i)=>({
  id,name,desc,training,color:DEFAULT_BRANCH_COLORS[i],
  notables:JEWEL_PLANS.filter(p=>p.id.startsWith(id)&&p.id.length===2).map(p=>({
   name:p.name,kind:p.tier===4?'capstone':p.tier>=2?'major':'medium',tier:'一阶',
   recipe:{name:p.name,tier:['新手','熟练','专家','大师','宗师'][p.tier],materials:p.materials,output:p.description,desc:p.limit}
  }))
 }))
});
export const MECH_TREE='subtree_mechanic_v1';
export const MECH_PROF='机械师';
const mechTree=assembleRecipeStar({
 id:MECH_TREE,profession:MECH_PROF,title:'机械师·机心百工',version:1,category:'制造',recipeLabel:'机械图',
 coreName:'识机',nodePrefix:'mc_',coreDesc:'免费加点入门。工会与星图均可取得图样，验收后开放机械工单。',
 branches:[
   ['b','机造师','制造传动装置，提前支撑与救援','支撑装配','牵引传动','动力分配','定时协作','多点承载'],
   ['s','侦械师','回传可达区域的证据，校对与保存记录','近面勘察','接力测绘','信号比对','现场还原','异地校时'],
   ['r','调修师','改装外件、诊断故障与修复供能','故障定位','接口适配','能路分流','负载管理','故障隔离'],
 ].map(([id,name,desc,...training],i)=>({
   id,name,desc,training,color:DEFAULT_BRANCH_COLORS[i],
   notables:MECH_PLANS.filter(p=>p.branch===id&&p.id.length===2).map(p=>({
     name:p.name,kind:p.tier===4?'capstone':p.tier>=2?'major':'medium',tier:'一阶',
     recipe:{name:p.name,tier:['新手','熟练','专家','大师','宗师'][p.tier],materials:p.materials,output:p.description,desc:p.limit},
   })),
 })),
});
export const SEAL_TREE='subtree_seal_v1';
export const SEAL_PROF='封印师';
const sealTree=assembleRecipeStar({
 id:SEAL_TREE,profession:SEAL_PROF,title:'封印师·留一道活扣',version:1,category:'制造',recipeLabel:'封印图',
 coreName:'识封',nodePrefix:'seal_',coreDesc:'免费加点入门。工会与星图均可取得图样，验收后开放封印工单。',
 branches:[
   ['a','封缄师','封存、换胆、交接','辨蜡','合媒','错位搭接','断桥换芯','传匣'],
   ['b','解封师','逆读、取证、保全内封','看扣','辨序','逆读','寻反锁','存真'],
   ['c','禁忌封印师','截流、预警、守护现场','听漏','定界','立副印','分担共振','交守'],
 ].map(([id,name,desc,...training],i)=>({
   id,name,desc,training,color:DEFAULT_BRANCH_COLORS[i],
   notables:SEAL_PLANS.filter(p=>p.branch===id&&p.id.length===2).map(p=>({
     name:p.name,kind:p.tier===4?'capstone':p.tier>=2?'major':'medium',tier:'一阶',
     recipe:{name:p.name,tier:['新手','熟练','专家','大师','宗师'][p.tier],materials:p.materials,output:p.description,desc:p.limit},
   })),
 })),
});
const BUILTIN_TREES: TreeDef[] = [
  BUILTIN_ALCHEMY, BUILTIN_FORGE, autoLayout(validateTree(enchantTree).tree), autoLayout(validateTree(jewelTree).tree), autoLayout(validateTree(mechTree).tree), autoLayout(validateTree(sealTree).tree),
  techniqueTree('medicine', '医术', '医疗', [
    ['战地救护',
      ['伤势观察', '战地包扎', '能接触受伤目标，备有可用的绷带或急救包', '尝试稳定目标的轻度外伤，耗材和伤势按救护结果变化，无法复原断肢。'],
      ['分辨要害', '伤情分级', '能够近距离查看多名伤员，有短暂的观察时间', '根据可见症状判断救援先后，隐藏伤情可能漏判。'],
      ['协同救援', '险境转运', '有协助者、可通行路线和转运工具', '组织伤员通过危险地段，尝试降低转运中的伤势恶化风险，无法消除环境威胁。']],
    ['异能诊察',
      ['气息辨认', '能量探诊', '目标允许接触，能感知其外泄的能量', '辨别异常能量的大致种类，不能直接鉴定来源或解除诅咒。'],
      ['波动比对', '侵蚀定位', '已经发现异常波动，目标在观察范围内', '尝试定位侵蚀最明显的区域，隐匿效果可能干扰判断。'],
      ['灵脉推演', '灵脉会诊', '能读取重复观测记录，并有具备相应知识的协作者', '综合已有线索排查能量病变的诱因，为进一步救治提供依据。']],
  ]),
  techniqueTree('appraisal', '鉴定', '鉴定', [
    ['器物鉴别',
      ['观察纹理', '材质辨识', '可以检查目标器物表面，光线足以分辨纹理', '辨别表层材质和磨损痕迹，不能看穿内部封装。'],
      ['工艺对照', '伪作辨析', '持有可比对的真品样本或可靠的工艺记录', '根据做工差异指出疑点，缺乏依据时保留结论。'],
      ['结构推演', '遗物溯源', '具备工艺特征、年代资料及可查证的流传线索', '缩小器物的可能产地和年代范围，不直接得知历任持有者。']],
    ['铭文辨读',
      ['拓纹记录', '铭记辨读', '有可见铭记，并能查阅相近文字样本', '读出能比对的字形或标记，不补造残缺内容。'],
      ['能量观察', '附魔鉴别', '能在安全距离内观察物品的能量反应', '判断已显露附魔的大致用途，未激活的效果可能被遗漏。'],
      ['符式推理', '封印研判', '具备相似封印的比对记录和足够观察时间', '分析封印层次与可能的触发风险，不解锁物品或解除封印。']],
  ]),
  techniqueTree('scout', '侦查', '侦查', [
    ['野外追迹',
      ['地貌观察', '足迹追踪', '现场存在尚未被破坏的足迹或拖痕', '根据痕迹判断可能的去向和新旧，不直接获知目标当前位置。'],
      ['分辨干扰', '踪迹复核', '能比对两处连续痕迹及周围环境变化', '识别部分折返或伪造迹象，证据不足时只给出备选路线。'],
      ['路径推演', '失踪重构', '已有多处可核对的行踪记录和地形信息', '重建可能的行动顺序与搜索范围，不确定环节保留分歧。']],
    ['环境警戒',
      ['听声辨向', '静默观察', '处于可短暂停留的观察点，有有效视野或听觉线索', '捕捉可感知的移动迹象，无法越过完全隔绝的屏障。'],
      ['环境对照', '异常排查', '能够观察可疑地点的环境细节，有时间比对异常', '指出存在伏击或机关的可疑区域，不自动规避危险。'],
      ['视域统筹', '协同警戒', '有愿意配合的队友和可用的通信方式', '汇总各自视野内的观察结果，识别覆盖空隙，不能共享未知信息。']],
  ]),
];

/* dst 是否能经前置链到达 target（拒绝制造环的连线）*/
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

interface SubProfTreeState {
  trees: Record<string, TreeDef>;
  progress: Record<string, SubProfTreeProgress>;

  // 模板
  upsertTree: (tree: TreeDef) => void;
  removeTree: (id: string) => void;
  setActiveTree: (charId: string, treeId: string) => void;
  resolveLegacy: (charId: string, treeId: string) => boolean;

  // 编辑器
  addNode: (treeId: string, node: Partial<TreeNode> & { x: number; y: number }) => string | undefined;
  updateNode: (treeId: string, nodeId: string, patch: Partial<TreeNode>) => void;
  moveNode: (treeId: string, nodeId: string, x: number, y: number) => void;
  removeNode: (treeId: string, nodeId: string) => void;
  addEdge: (treeId: string, srcId: string, dstId: string) => boolean;
  removeEdge: (treeId: string, srcId: string, dstId: string) => void;
  addBranch: (treeId: string, name: string) => void;
  updateBranch: (treeId: string, branchId: string, patch: Partial<TreeBranch>) => void;
  removeBranch: (treeId: string, branchId: string) => void;
  updateTreeMeta: (treeId: string, patch: Partial<Pick<TreeDef, 'profession' | 'title' | 'recipeLabel' | 'category'>>) => void;
  relayout: (treeId: string) => void;

  // 进度
  grantBonusPP: (charId: string, n: number) => void;
  addSubProfMastery: (charId: string, profName: string, amount: number) => void;   // 技能升级面板：花技能点直接加某副职业熟练度（独立加成·不动配方树·会推进 subProfMastery 档位到宗师）
  rankUpNode: (charId: string, nodeId: string) => boolean;   // 点一个点：配方节点 rank0→1 学会配方；其余（微星/配方加点）纯花潜能点（→副职业熟练度）。无 API
  applyRecipeUpgrade: (charId: string, nodeId: string, upgraded: { tier?: string; materials?: string; output?: string; desc?: string; progress?: number }) => boolean;  // 配方节点 rank≥1 再投点：用 AI 质变后的配方覆盖（同名 upsert·不重置熟练度）+ 加一点
  setEvoSeenTier: (charId: string, profName: string, idx: number) => void;   // 演化阶段记录某副职业已质变到的熟练度档（防重复触发全质变）
  exchangePP: (charId: string, count: number) => number;     // 乐园币兑换潜能点（计入共享池）；返回实际兑换数
}

export const useSubProfTree = create<SubProfTreeState>()(
  persist(
    (write, get): SubProfTreeState => {
      const set = (update: (s: SubProfTreeState) => Partial<SubProfTreeState>) => write(s => {
        const next = update(s);
        return next.progress && next.progress !== s.progress
          ? { ...next, progress: indexProgress(s.progress, next.progress, next.trees ?? s.trees) } : next;
      });
      return {
      trees: Object.fromEntries(BUILTIN_TREES.map((t) => [t.id, t])),
      progress: {},

      upsertTree: (tree) => set((s) => ({ trees: { ...s.trees, [tree.id]: withRecipeFallback(tree) } })),
      removeTree: (id) => set((s) => {
        const trees = { ...s.trees }; delete trees[id];
        const progress = { ...s.progress };
        for (const [cid, p] of Object.entries(progress)) if (p.activeTreeId === id) progress[cid] = selectPage(p);
        return { trees, progress };
      }),
      setActiveTree: (charId, treeId) => set((s) => {
        if (!Object.hasOwn(s.trees, treeId)) return s;
        const p = migrateSubProfTreeProgress(s.progress[charId] ?? newProgress(), s.trees, charId);
        if (p.activeTreeId === treeId && p === s.progress[charId]) return s;
        return { progress: { ...s.progress, [charId]: selectPage(p, treeId) } };
      }),
      resolveLegacy: (charId, treeId) => {
        const s = get(), next = resolvePage(s.progress[charId], s.trees[treeId]);
        if (!next) return false;
        set(() => ({ progress: { ...s.progress, [charId]: next } }));
        return true;
      },

      addNode: (treeId, node) => {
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
          return { trees: { ...s.trees, [treeId]: { ...t, nodes: [...t.nodes, nn] } } };
        });
        return added ? id : undefined;
      },
      updateNode: (treeId, nodeId, patch) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === nodeId ? { ...n, ...patch, id: n.id } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes } } };
      }),
      moveNode: (treeId, nodeId, x, y) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === nodeId ? { ...n, x, y } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes } } };
      }),
      removeNode: (treeId, nodeId) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.filter((n) => n.id !== nodeId)
          .map((n) => n.prereqs.includes(nodeId) ? { ...n, prereqs: n.prereqs.filter((p) => p !== nodeId) } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes } } };
      }),
      addEdge: (treeId, srcId, dstId) => {
        let ok = false;
        set((s) => {
          const t = s.trees[treeId]; if (!t || srcId === dstId) return s;
          const dst = t.nodes.find((n) => n.id === dstId); if (!dst) return s;
          if (dst.prereqs.includes(srcId)) return s;
          if (reaches(t.nodes, srcId, dstId)) return s;
          const nodes = t.nodes.map((n) => n.id === dstId ? { ...n, prereqs: [...n.prereqs, srcId] } : n);
          ok = true;
          return { trees: { ...s.trees, [treeId]: { ...t, nodes } } };
        });
        return ok;
      },
      removeEdge: (treeId, srcId, dstId) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const nodes = t.nodes.map((n) => n.id === dstId ? { ...n, prereqs: n.prereqs.filter((p) => p !== srcId) } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, nodes } } };
      }),
      addBranch: (treeId, name) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const id = `br_${Date.now().toString(36)}`;
        const color = DEFAULT_BRANCH_COLORS[t.branches.length % DEFAULT_BRANCH_COLORS.length];
        return { trees: { ...s.trees, [treeId]: { ...t, branches: [...t.branches, { id, name: name || `流派${t.branches.length + 1}`, color }] } } };
      }),
      updateBranch: (treeId, branchId, patch) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const branches = t.branches.map((b) => b.id === branchId ? { ...b, ...patch, id: b.id } : b);
        return { trees: { ...s.trees, [treeId]: { ...t, branches } } };
      }),
      removeBranch: (treeId, branchId) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const branches = t.branches.filter((b) => b.id !== branchId);
        const fallback = branches[0]?.id ?? '';
        const nodes = t.nodes.map((n) => n.branch === branchId ? { ...n, branch: fallback } : n);
        return { trees: { ...s.trees, [treeId]: { ...t, branches, nodes } } };
      }),
      updateTreeMeta: (treeId, patch) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        return { trees: { ...s.trees, [treeId]: { ...t, ...patch } } };
      }),
      relayout: (treeId) => set((s) => {
        const t = s.trees[treeId]; if (!t) return s;
        const cleared = { ...t, nodes: t.nodes.map((n) => ({ ...n, x: undefined, y: undefined })) };
        return { trees: { ...s.trees, [treeId]: autoLayout(cleared) } };
      }),

      grantBonusPP: (charId, n) => set((s) => {
        const p = s.progress[charId] ?? newProgress();
        return { progress: { ...s.progress, [charId]: { ...p, aiBonusPP: Math.max(0, (p.aiBonusPP ?? 0) + n) } } };
      }),

      addSubProfMastery: (charId, profName, amount) => set((s) => {
        const p = s.progress[charId] ?? newProgress();
        const bm = { ...(p.bonusMastery ?? {}) };
        const key = Object.keys(bm).find(n => sameProf(n, profName)) ?? profName;
        const { legacy } = professionTotals(profName, charId);
        bm[key] = Math.max(0, (bm[key] ?? 0) + amount);
        const legacyMastery = legacy && !Object.keys(p.legacyMastery ?? {}).some(n => sameProf(n, profName))
          ? { ...p.legacyMastery, [key]: legacy } : p.legacyMastery;
        return { progress: { ...s.progress, [charId]: { ...p, bonusMastery: bm, legacyMastery } } };
      }),

      rankUpNode: (charId, nodeId) => runStateTransaction('副职业学习', () => {
        const s = get();
        const prog = s.progress[charId] ?? newProgress();
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
        if (!tree) return false;
        const se=tree.id===SEAL_TREE;
        if (se && (useCombat.getState().battle.active || charId!=='B1'||prog.seal?.version!==1||!prog.seal.enrolled||prog.seal.pause||
          !useCharacters.getState().characters.B1?.subProfessions?.some(j=>sameProf(j.name,SEAL_PROF)))) return false;
        const mc=tree.id===MECH_TREE;
        if (mc && (charId!=='B1'||prog.mechanic?.version!==1||!prog.mechanic.enrolled||prog.mechanic.pause||
          !useCharacters.getState().characters.B1?.subProfessions?.some(j=>sameProf(j.name,MECH_PROF)))) return false;
        const jw=tree.id===JEWEL_TREE;
        if (jw && (charId!=='B1'||prog.jewel?.version!==1||prog.jewel.pause||
          !useCharacters.getState().characters.B1?.subProfessions?.some(j=>sameProf(j.name,JEWEL_PROF)))) return false;
        const et=tree.id===ENCHANT_TREE;
        if(et && (charId!=='B1'||prog.enchant?.version!==1||prog.enchant.pause||!useCharacters.getState().characters.B1?.subProfessions?.some(j=>sameProf(j.name,'附魔'))))return false;
        const profile = usePlayer.getState().profile;
        const ctx = { level: profile.level, tier: profile.tier, charId, ignoreTierGate: true };   // charId→共享池；ignoreTierGate→副职业树取消阶位限制
        if (!canRankUp(tree, nodeId, prog, ctx).ok) return false;
        const node = tree.nodes.find((n) => n.id === nodeId)!;
        const wasRank = nodeRank(prog, nodeId);
        const paid = nodeCostFor(node, ctx);
        const chars = useCharacters.getState();

        const rec = node.grants?.recipe;
        // 配方节点 rank≥1 的「再投点=质变」走 applyRecipeUpgrade（要调 AI），rankUpNode 不处理，交回面板
        const design=(et||jw||mc||se)&&rec ? (se?SEAL_PLANS:mc?MECH_PLANS:jw?JEWEL_PLANS:ENCHANT_PLANS).find(p=>p.name===rec.name&&p.id.length===2) : undefined;
        if((et||jw||mc||se)&&rec&&!design)return false;
        if ((!et && !jw && !mc && !se && rec?.name && wasRank >= 1) || !Number.isSafeInteger(paid) || paid < 0) return false;
        const known = chars.characters[charId]?.subProfessions?.find(p => sameProf(p.name, tree.profession));
        const { legacy } = professionTotals(tree.profession, charId);
        const legacyMastery = legacy && !Object.keys(prog.legacyMastery ?? {}).some(n => sameProf(n, tree.profession))
          ? { ...prog.legacyMastery, [tree.profession]: legacy } : prog.legacyMastery;
        const existing = rec?.name ? known?.recipes.filter(r => design ? (se?r.sealId:mc?r.mechanicId:jw?r.jewelId:r.enchantId)===design.id : nameEq(r.name, rec.name)) : undefined;
        if ((existing?.length ?? 0) > 1) throw Error('同名配方无法确定，请核对后再学习');
        if(design && !existing?.length && known?.recipes.some(r=>nameEq(r.name,design.name)&&!(se?r.sealId:mc?r.mechanicId:jw?r.jewelId:r.enchantId))
          && known.recipes.some(r=>nameEq(r.name,design.name+'·星图')))throw Error('同名旧图已占用，请先在图谱对照旧图');
        const recipeId = existing?.[0]?.id ?? 'RT_' + encodeURIComponent(tree.id) + ':' + encodeURIComponent(nodeId);
        if (!known) chars.addSubProfession(charId, { name: tree.profession, tier: '新手', category: tree.category, recipeLabel: tree.recipeLabel, desc: tree.title });
        if (rec?.name && wasRank === 0 && !existing?.length) {
          if (known?.recipes.some(r => r.id === recipeId)) throw Error('原配方已改名，请先核对配方');
          // 首次：学会该配方（进副职业面板的配方清单，绝不进技能/天赋栏）
          chars.addRecipe(charId, tree.profession, {
            id: recipeId, name: design&&known?.recipes.some(r=>nameEq(r.name,rec.name)) ? rec.name+'·星图' : rec.name, tier: rec.tier,
            ...(design ? (se?{sealId:design.id}:mc?{mechanicId:design.id}:jw?{jewelId:design.id}:{enchantId:design.id}):{}),
            progress: design?0:LEARN_PROGRESS[node.kind] ?? 20, materials: rec.materials, output: rec.output, desc: rec.desc,
          });
        }
        // 微星 / 任何节点：只花潜能点 → 累计耗费即「副职业熟练度」(subProfTreeSpent 派生·不再 bumpSubProf)

        set((st) => {
          const cur = st.progress[charId] ?? newProgress();
          return {
            progress: {
              ...st.progress,
              [charId]: { ...cur, activeTreeId: prog.activeTreeId, ranks: { ...cur.ranks, [nodeId]: nodeRank(cur, nodeId) + 1 }, spent: (cur.spent ?? 0) + paid,
                ...(se&&design&&cur.seal?{seal:{...cur.seal,revision:cur.seal.revision+1,
                  known:[...new Set([...cur.seal.known,design.id])],
                  flags:[...new Set([...cur.seal.flags,'星图'+(wasRank+1)+':'+design.id])]}}:{}),
                ...(mc&&design&&cur.mechanic?{mechanic:{...cur.mechanic,revision:cur.mechanic.revision+1,
                  known:[...new Set([...cur.mechanic.known,design.id])],
                  flags:[...new Set([...cur.mechanic.flags,'星图'+(wasRank+1)+':'+design.id])]}}:{}),
                ...(jw&&design&&cur.jewel?{jewel:{...cur.jewel,revision:cur.jewel.revision+1,
                  known:[...new Set([...cur.jewel.known,design.id])],
                  flags:[...new Set([...cur.jewel.flags,'星图'+(wasRank+1)+':'+design.id])]}}:{}),
                ...(et&&design&&cur.enchant?{enchant:{...cur.enchant,revision:cur.enchant.revision+1,
                  known:[...new Set([...cur.enchant.known,design.id])],
                  flags:[...new Set([...cur.enchant.flags,'星图'+(wasRank+1)+':'+design.id])]}}:{}),
                paid: { ...cur.paid, [nodeId]: [...(cur.paid?.[nodeId] ?? []), paid] }, legacyMastery,
                recipeIds: rec?.name ? { ...cur.recipeIds, [nodeId]: recipeId } : cur.recipeIds },
            },
          };
        });
        const profession = useCharacters.getState().characters[charId]?.subProfessions?.find(p => sameProf(p.name, tree.profession));
        if (!profession) throw Error('本次副职业未写入');
        const recipe = rec?.name && profession.recipes?.find(r => r.id === recipeId);
        if (rec?.name && !recipe) throw Error('本次配方未写入');
        recordPanelFact('副职业学习', '「' + profession.name + '」' + (recipe ? '学会「' + recipe.name + '」' : '点亮「' + node.name + '」') +
          '，消耗 ' + paid + ' 潜能点', recipe ? { owner: charId, kind: '配方', name: recipe.name, profession: profession.name } : undefined);
        return true;
      }),

      // 配方节点 rank≥1 再投点：先由面板调 AI 把配方【质变升级】（提产出/品质/效果/加新效果），再用结果覆盖配方（同名 upsert·不重置熟练度）+ 加一点 + 配方熟练度小涨。与职业技能树「大节点升级」一致。
      applyRecipeUpgrade: (charId, nodeId, upgraded) => runStateTransaction('配方升级', () => {
        const s = get();
        const prog = s.progress[charId] ?? newProgress();
        const tree = prog.activeTreeId ? s.trees[prog.activeTreeId] : undefined;
        if (!tree || tree.id===ENCHANT_TREE || tree.id===JEWEL_TREE || tree.id===MECH_TREE || tree.id===SEAL_TREE) return false;
        const profile = usePlayer.getState().profile;
        const ctx = { level: profile.level, tier: profile.tier, charId, ignoreTierGate: true };
        if (!canRankUp(tree, nodeId, prog, ctx).ok) return false;
        const node = tree.nodes.find((n) => n.id === nodeId); if (!node) return false;
        const rec = node.grants?.recipe; if (!rec?.name) return false;
        const chars = useCharacters.getState();
        const profession = chars.characters[charId]?.subProfessions?.find(p => sameProf(p.name, tree.profession));
        const current = learnedNodeRecipe(prog, tree, node, charId);
        const paid = nodeCostFor(node, ctx);
        if (!profession || !current || nodeRank(prog, nodeId) < 1 || !Number.isSafeInteger(paid) || paid < 0) return false;
        const patch = Object.fromEntries(Object.entries(upgraded).filter(([key, value]) =>
          ['tier', 'materials', 'output', 'desc'].includes(key) && typeof value === 'string' && value.trim()));
        if (!Object.keys(patch).length) return false;
        chars.addRecipe(charId, profession.name, { ...current, ...patch });
        chars.bumpRecipe(charId, profession.name, current.name, 25);   // 投点钻研 → 配方熟练度+25
        set((st) => {
          const cur = st.progress[charId] ?? newProgress();
          return { progress: { ...st.progress, [charId]: { ...cur, activeTreeId: prog.activeTreeId, ranks: { ...cur.ranks, [nodeId]: nodeRank(cur, nodeId) + 1 }, spent: (cur.spent ?? 0) + paid,
            paid: { ...cur.paid, [nodeId]: [...(cur.paid?.[nodeId] ?? []), paid] } } } };
        });
        const final = useCharacters.getState().characters[charId]?.subProfessions?.find(p => p.name === profession.name)?.recipes?.find(r => r.id === current.id);
        if (!final || final === current) throw Error('配方升级未写入');
        recordPanelFact('配方升级', '「' + profession.name + '」精进「' + final.name + '」，熟练度 ' +
          (current.progress ?? 0) + '→' + final.progress + '，消耗 ' + paid + ' 潜能点',
          { owner: charId, kind: '配方', name: final.name, profession: profession.name });
        return true;
      }),

      setEvoSeenTier: (charId, profName, idx) => set((st) => {
        const cur = st.progress[charId] ?? newProgress();
        return { progress: { ...st.progress, [charId]: { ...cur, evoSeenTier: { ...(cur.evoSeenTier ?? {}), [profName]: idx } } } };
      }),

      // 乐园币兑换潜能点：单价 = 阶位基础价 × ppCoinStep^已兑换数（越买越贵）；计入共享池。返回实际兑换数
      exchangePP: (charId, count) => runStateTransaction('副职业兑换', () => {
        const want = Math.max(0, Math.floor(count));
        if (!want) return 0;
        const prof = usePlayer.getState().profile;
        const base = coinPerPP(prof.tier, prof.level);
        const bought = get().progress[charId]?.exchangedPP ?? 0;
        const have = useItems.getState().currency['乐园币'] || 0;
        let got = 0, cost = 0;
        for (let i = 0; i < want; i++) {
          const price = Math.max(1, Math.round(base * Math.pow(SKILLTREE_TUNING.ppCoinStep, bought + got)));
          if (have - cost < price) break;
          cost += price; got++;
        }
        if (got <= 0) return 0;
        useItems.getState().adjustCurrency('乐园币', -cost, `副职业·兑换潜能点 ×${got}`, true);
        set((st) => {
          const p = st.progress[charId] ?? newProgress();
          return { progress: { ...st.progress, [charId]: { ...p, aiBonusPP: (p.aiBonusPP ?? 0) + got, exchangedPP: (p.exchangedPP ?? 0) + got } } };
        });
        recordPanelFact('副职业兑换', '获得 ' + got + ' 潜能点');
        return got;
      }),
      };
    },
    {
      name: 'drpg-subproftree',
      partialize: (s) => ({ trees: s.trees, progress: s.progress }),
      // 内置树版本升级：缺失补入 / 旧版本升级（保留用户自建树与解锁进度）
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<SubProfTreeState, 'trees' | 'progress'>>;
        const trees: Record<string, TreeDef> = {};
        for (const [tid, t] of Object.entries(p.trees ?? {})) trees[tid] = withRecipeFallback(t as TreeDef);   // 老存档里缺配方的旧树补兜底配方
        for (const bt of BUILTIN_TREES) {
          const old = trees[bt.id];
          if (!old || (old.version ?? 0) < bt.version) trees[bt.id] = bt;
          else trees[bt.id] = refreshTrainingNames(old, bt);
        }
        const progress: Record<string, SubProfTreeProgress> = {};
        for (const [cid, raw] of Object.entries((p.progress ?? {}) as Record<string, any>)) {
          if (raw) progress[cid] = migrateSubProfTreeProgress(raw, trees, cid);
        }
        return { ...current, trees, progress };
      },
    },
  ),
);

// 共享潜能池：把「副职业树已花/额外潜能点」登记进 treePool，与技能树合并计算可用潜能
registerTreePool((charId) => {
  const p = useSubProfTree.getState().progress[charId];
  return { spent: (p?.spent ?? 0) + (p?.alchemy?.pp ?? 0), bonus: p?.aiBonusPP ?? 0, kind: 'subProf' };
});

/* 是否大节点（解锁配方）——供面板判定「学/精进」按钮文案 */
export function isRecipeNode(node: TreeNode | undefined): boolean { return isBigNode(node); }
