import type { TreeDef, TreeNode } from '../store/skillTreeStore';

// 仅决定阅读顺序。原始星图的坐标仍用于编辑、星核半径和存档。
export function treeRoutes(tree: TreeDef) {
  const byId = new Map(tree.nodes.map(node => [node.id, node]));
  const next = new Map<string, TreeNode[]>();
  const depth = new Map<string, number>();
  const needed = new Map<string, number>();
  for (const node of tree.nodes) {
    const parents = new Set((node.prereqs ?? []).filter(id => byId.has(id) && node.id !== id));
    needed.set(node.id, parents.size);
    for (const parent of parents) {
      const children = next.get(parent) ?? [];
      children.push(node);
      next.set(parent, children);
    }
  }
  const roots = tree.nodes.filter(node => !needed.get(node.id));
  const queue = [...roots];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    const level = depth.get(node.id) ?? 0;
    depth.set(node.id, level);
    for (const child of next.get(node.id) ?? []) {
      depth.set(child.id, Math.max(level + 1, depth.get(child.id) ?? 0));
      const left = (needed.get(child.id) ?? 1) - 1;
      needed.set(child.id, left);
      if (!left) queue.push(child);
    }
  }
  // 异常导入的环不能让面板卡住或藏起节点。
  let fallback = Math.max(0, ...depth.values());
  for (const node of tree.nodes) if (needed.get(node.id)) depth.set(node.id, ++fallback);
  const trunk = tree.layout === 'trunk'
    ? tree.branches.find(b => /trunk|主干|通用|基础/i.test(b.id + b.name)) ?? tree.branches[0]
    : undefined;
  const common = new Set(tree.nodes.filter(n => (trunk && n.branch === trunk.id)
    || (roots.length === 1 && n === roots[0])).map(n => n.id));
  const routes = tree.branches.filter(b => b !== trunk && tree.nodes.some(n => n.branch === b.id && !common.has(n.id)));
  const routeIds = new Set(routes.map(b => b.id));
  for (const node of tree.nodes) if (!routeIds.has(node.branch)) common.add(node.id);
  return { byId, next, depth, common, routes };
}

export type Routes = ReturnType<typeof treeRoutes>;
export type TreeSpot = { node: TreeNode; x: number; y: number; span: number; lane: number };
export const ROUTE_STEP = 112;
export const ROUTE_TOP = 60;

// 横坐标按容器比例分配，纵坐标保持固定可读字号。共享起点或通用主干居中。
export function placeRoutes(graph: Routes, filter = '') {
  const lanes = graph.routes.filter(b => !filter || b.id === filter);
  const count = Math.max(1, lanes.length);
  const laneNumber = new Map(lanes.map((b, i) => [b.id, i]));
  const rows = new Map<number, Map<number, TreeNode[]>>();
  for (const node of graph.byId.values()) {
    const lane = graph.common.has(node.id) ? -1 : laneNumber.get(node.branch);
    if (lane === undefined) continue;
    const level = graph.depth.get(node.id) ?? 0;
    const row = rows.get(level) ?? new Map<number, TreeNode[]>();
    const cells = row.get(lane) ?? [];
    cells.push(node);
    row.set(lane, cells);
    rows.set(level, row);
  }
  const spots = new Map<string, TreeSpot>();
  let minWidth = count * 180;
  const parentX = (node: TreeNode) => {
    const points = (node.prereqs ?? []).map(id => spots.get(id)?.x).filter((x): x is number => x != null);
    return points.length ? points.reduce((a, b) => a + b, 0) / points.length : 0.5;
  };
  let y = ROUTE_TOP;
  for (const [, row] of [...rows.entries()].sort(([a], [b]) => a - b)) {
    // 手动树允许主干上同时长旁枝，给这两组各留一行，避免重叠。
    for (const shared of [true, false]) {
      let placed = false;
      for (const [lane, cells] of row) {
        if (shared !== (lane === -1)) continue;
        const span = 1 / (shared ? 1 : count) / cells.length;
        minWidth = Math.max(minWidth, Math.ceil(72 / span));
        // 按父节点中心排序，避免同一分支内两条线反复交叉。
        cells.sort((a, b) => parentX(a) - parentX(b));
        cells.forEach((node, i) => {
          const x = (shared ? 0 : lane / count) + (i + 0.5) * span;
          spots.set(node.id, { node, x, y, span, lane });
        });
        placed = true;
      }
      if (placed) y += ROUTE_STEP;
    }
  }
  return { lanes, spots, minWidth, height: y - ROUTE_TOP + 12 };
}

export function precedingNodes(graph: Routes, id?: string): Set<string> {
  const visited = new Set<string>();
  const pending = id ? [id] : [];
  while (pending.length) {
    const key = pending.pop()!;
    if (visited.has(key)) continue;
    visited.add(key);
    pending.push(...(graph.byId.get(key)?.prereqs ?? []));
  }
  return visited;
}
