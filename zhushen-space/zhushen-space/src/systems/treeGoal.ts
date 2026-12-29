import type { TreeDef, TreeNode } from '../store/skillTreeStore';
import { isUnlocked, nodeCostFor, nodeMaxRank, nodeRank, gatePass, tierIdxOf, type TreeCtx, type ProgressLike } from './skillTree';

type GoalStep = { node: TreeNode; from: number; to: number; cost: number };

/** 从目标反推每个前置所需的最高等级。共享前置只算一次，门槛不假定玩家选择了其它路线。 */
export function goalRoute(tree: TreeDef, target: TreeNode, progress: (ProgressLike & { treeSpent?: number }) | undefined, ctx: TreeCtx) {
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  const needs = new Map<string, GoalStep>();
  const visiting = new Set<string>();
  let invalid = false;
  function requireRank(node: TreeNode, to: number) {
    const current = node.socket ? Number(isUnlocked(progress, node.id)) : nodeRank(progress, node.id);
    if (current >= to) return;
    const prior = needs.get(node.id);
    if (prior) {
      prior.to = Math.max(to, prior.to);
      prior.cost = (prior.to - prior.from) * nodeCostFor(node, ctx);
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
    needs.set(node.id, { node, from: current, to, cost: node.socket ? 0 : (to - current) * nodeCostFor(node, ctx) });
  }
  if (target.sink) for (const n of tree.nodes) {
    if (!n.sink && !n.socket) requireRank(n, nodeMaxRank(n, tree));
  }
  requireRank(target, Math.min(nodeMaxRank(target, tree), nodeRank(progress, target.id) + 1));
  const steps = Array.from(needs.values());
  let tier = '', gate = 0;
  const spent = progress?.treeSpent ?? progress?.spent ?? 0;
  let cost = 0;
  for (const step of steps) {
    const n = step.node;
    if (!n.socket && !ctx.expressBranches?.has(n.branch)) {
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
