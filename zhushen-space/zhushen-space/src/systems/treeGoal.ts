import type { TreeDef, TreeNode } from '../store/skillTreeStore';
import { isUnlocked, nodeCostFor, nodeMaxRank, nodeRank, gatePass, tierIdxOf, type TreeCtx, type ProgressLike } from './skillTree';
import { MIEFA_TREE_ID, miefaRequired } from './miefaTree';
import { ROAM_TREE_ID, roamRequired } from './roamTree';
import { MOLIAN_TREE_ID, molianRequired } from './molianTree';

type GoalStep = { node: TreeNode; from: number; to: number; cost: number };

/** 从目标反推每个前置所需的最高等级。共享前置只算一次，门槛不假定玩家选择了其它路线。 */
export function goalRoute(tree: TreeDef, target: TreeNode, progress: (ProgressLike & { treeSpent?: number }) | undefined, ctx: TreeCtx) {
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  const needs = new Map<string, GoalStep>();
  const visiting = new Set<string>();
  let invalid = false;
  function stepCost(node:TreeNode, from:number, to:number) {
    if (node.socket) return 0;
    if(tree.id===MIEFA_TREE_ID && node.branch==='daomo' && progress?.daomoPast) {
      let total=0;
      for(let at=from;at<to;at++) total+=nodeCostFor(node,ctx,{...progress,ranks:{...progress.ranks,[node.id]:at}});
      return total;
    }
    // 旧能力只抵首次。其余精进照当前单价计算，终极到手后的后续操作再走传承优惠。
    return nodeCostFor(node,ctx,progress) +
      (to - from - 1) * ((tree.id===ROAM_TREE_ID || tree.id===MOLIAN_TREE_ID || tree.id === MIEFA_TREE_ID) && node.sink ? 4 : nodeCostFor(node,ctx));
  }
  function requireRank(node: TreeNode, to: number) {
    const current = node.socket ? Number(isUnlocked(progress, node.id)) : nodeRank(progress, node.id);
    if (current >= to) return;
    const prior = needs.get(node.id);
    if (prior) {
      prior.to = Math.max(to, prior.to);
      prior.cost = stepCost(node,prior.from,prior.to);
      return;
    }
    if (visiting.has(node.id)) { invalid = true; return; }
    visiting.add(node.id);
    const full = node.kind === 'major' || node.kind === 'capstone';
    for (const pid of node.prereqs) {
      const parent = byId.get(pid);
      if (!parent) { invalid = true; continue; }
      requireRank(parent, full && !parent.socket && !parent.sink ? nodeMaxRank(parent, tree) : 1);
    }
    visiting.delete(node.id);
    needs.set(node.id, { node, from: current, to, cost: stepCost(node,current,to) });
  }
  if (target.sink) for (const n of tree.nodes) {
    if(tree.id===ROAM_TREE_ID && !roamRequired(n,target.branch))continue;
    if(tree.id===MOLIAN_TREE_ID && !molianRequired(n,target.branch))continue;
    if (tree.id === MIEFA_TREE_ID && (!progress?.miefa ||
        !miefaRequired(n,progress.miefa,{ ranks:progress.ranks ?? {}, sockets:progress.sockets }))) continue;
    if (!n.sink && !n.socket) requireRank(n, nodeMaxRank(n, tree));
  }
  requireRank(target, Math.min(nodeMaxRank(target, tree), nodeRank(progress, target.id) + 1));
  const steps = Array.from(needs.values());
  let tier = '', gate = 0;
  const spent = progress?.treeSpent ?? progress?.spent ?? 0;
  let cost = 0;
  for (const step of steps) {
    const n = step.node;
    if (!n.socket && (tree.id===ROAM_TREE_ID||tree.id===MOLIAN_TREE_ID||(tree.id===MIEFA_TREE_ID&&n.branch==='daomo')||!ctx.expressBranches?.has(n.branch))) {
      if (!gatePass(n, ctx) && tierIdxOf(n.tierGate) > tierIdxOf(tier)) tier = n.tierGate;
      if (n.spentGate && spent + cost < n.spentGate) gate = Math.max(gate, n.spentGate);
    }
    cost += step.cost;
  }
  // 可从其它路线补足门槛，未确定补点方案前只展示下限。
  const min = Math.max(cost, gate - spent, (target.spentGate && !ctx.expressBranches?.has(target.branch) && steps.length)
    ? target.spentGate - spent + (steps.at(-1)?.cost ?? 0) : 0);
  return { steps, cost, min, tier, gate, invalid };
}
