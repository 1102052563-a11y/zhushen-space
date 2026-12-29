import type { TreeBranch, TreeDef, TreeNode } from '../store/skillTreeStore';
import { ATTR_KEYS } from './attrBonus';
import { defaultCost, DEFAULT_BRANCH_COLORS, validateTree } from './skillTree';

export interface TreeRequest {
  type: 'skill' | 'recipe';
  profession: string;
  count: number;
  trunk?: boolean;
  ref?: string;
  desc?: string;
}

export function treePlanRequest({ type, profession, count, trunk, ref, desc }: TreeRequest): string {
  return [
    (type === 'skill' ? '职业' : '副职业') + '名称为「' + profession + '」。',
    'branches 必须包含 ' + count + ' 个不同专精。',
    type === 'skill' && (trunk ? '主干式。另填 trunk 作为共通基础，不计入专精数。' : '放射式。各专精从起点分流，省略 trunk。'),
    ref && '参考风格或来源\n' + ref,
    desc && '玩家期望\n' + desc,
    '只交付路线规划 JSON，检查各专精的名称、招牌与终点不重复。',
  ].filter(Boolean).join('\n');
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}
function title(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  const name = fields(value).name;
  return typeof name === 'string' ? name.trim() : '';
}

const COLORS = [...DEFAULT_BRANCH_COLORS, '#2dd4bf', '#fb923c', '#818cf8', '#a3e635', '#e879f9', '#22d3ee', '#f87171'];

// 新生成的树由模型选方向、命名，前端负责可达性、阶位与费用。
// 旧接口可继续给完整 nodes，手工模板和存档不经过这个函数。
export function buildTreePlan(input: unknown, request: TreeRequest): TreeDef {
  const data = fields(input);
  if (Array.isArray(data.nodes) && data.nodes.length) {
    const legacy = validateTree({ ...data, source: 'ai', layout: request.trunk ? 'trunk' : undefined });
    if (!legacy.ok) throw new Error(legacy.errors[0]);
    return legacy.tree;
  }
  const { profession, count } = request;
  const recipes = request.type === 'recipe';
  const trunk = !recipes && request.trunk;
  const plans = Array.isArray(data.branches) ? data.branches.map(fields) : [];
  if (plans.length !== count) throw new Error('需要 ' + count + ' 条专精，实际收到 ' + plans.length + ' 条。尚未调用详写。');
  const names = new Set<string>();
  const branches: TreeBranch[] = plans.map((plan, i) => {
    const name = title(plan.name);
    if (!name || names.has(name)) throw new Error('第 ' + (i + 1) + ' 条专精缺少名称或重名，请明确各专精方向。');
    names.add(name);
    return { id: 'b' + (i + 1), name, color: COLORS[i % COLORS.length], desc: title(plan.desc) || undefined };
  });
  if (trunk) branches.unshift({ id: 'trunk', name: '通用', color: '#c2a879' });
  const nodes: TreeNode[] = [];
  // 不同树的 ranks 共用一张表，自动生成的节点需要树内唯一且跨树不复用。
  const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const grants = new Set<string>();
  let branch = branches[0];
  let attr = ATTR_KEYS[0];
  const add = (name: string, kind: TreeNode['kind'], prev: TreeNode[], gate: number, options: Partial<TreeNode> = {}) => {
    const node: TreeNode = {
      id: key + '_' + nodes.length.toString(36), name, branch: branch.id, kind,
      prereqs: prev.map(n => n.id), layer: prev.length ? 1 + Math.max(...prev.map(n => n.layer)) : 0,
      cost: defaultCost(kind), grants: {}, tierGate: recipes ? '' : '一二三四五六七'[gate - 1] + '阶',
      ...options,
    };
    nodes.push(node);
    return node;
  };
  const notable = (name: string, kind: 'medium' | 'major' | 'capstone', prev: TreeNode, gate: number) => {
    if (!name || grants.has(name)) {
      throw new Error('「' + branch.name + '」' + (name ? '与其他节点重名「' + name + '」' : '缺少' + (recipes ? '配方' : '招式') + '名称') + '，尚未调用详写。');
    }
    grants.add(name);
    return add(name, kind, [prev], gate, recipes && kind === 'capstone' ? { cost: 12 } : {});
  };
  let start = add(title(data.core) || profession + '基础', 'minor', [], 1, { cost: 0, maxRank: 1 });
  function sequence(plan: Fields) {
    const practice = Array.isArray(plan.practice) ? plan.practice.map(title) : [];
    const skills = Array.isArray(plan.medium) ? plan.medium.map(title) : [];
    const step = (i: number, prev: TreeNode[], tier: number) =>
      add(practice[i] || branch.name + '·' + ['起势', '辨析', '调和', '精修', '应变', '贯通'][i],
        'minor', prev, tier, { cost: i ? 2 : 1, ptAttr: recipes ? undefined : { [attr]: 1 } });
    const move = (i: number, prev: TreeNode, tier: number) => notable(skills[i], 'medium', prev, tier);
    return { step, move };
  }
  if (trunk) {
    const common = fields(data.trunk);
    attr = ATTR_KEYS.find(a => a === common.attr) ?? 'str';
    const { step, move } = sequence(common);
    const first = step(0, [start], 1);
    const second = step(1, [move(0, first, 1)], 1);
    start = step(2, [move(1, second, 1)], 1);
  }
  for (const [i, plan] of plans.entries()) {
    branch = branches[i + (trunk ? 1 : 0)];
    attr = ATTR_KEYS.find(a => a === plan.attr) ?? 'str';
    const { step, move } = sequence(plan);
    const entry = step(0, [start], 1);
    const base = move(0, entry, 1);
    if (recipes) {
      // 两项基本工艺走向不同成品，汇合后再解锁最终配方。
      const companion = move(1, entry, 1);
      const focus = step(1, [base], 2);
      const support = step(2, [companion], 2);
      const special = notable(title(plan.major), 'major', focus, 4);
      const master = step(3, [special, support], 5);
      notable(title(plan.capstone), 'capstone', master, 7);
    } else {
      add(branch.name + '·星核位', 'minor', [entry], 1, { socket: true, cost: 0, maxRank: 1 });
      const left = move(1, base, 2), right = move(2, base, 2);
      const action = step(1, [left], 2), counter = step(2, [right], 2);
      const combo = move(3, action, 3), response = move(4, counter, 3);
      const focus = step(3, [combo], 4), support = step(4, [response], 4);
      const special = notable(title(plan.major), 'major', focus, 5);
      const mastery = step(5, [special, support], 6);
      const peak = notable(title(plan.capstone), 'capstone', mastery, 7);
      add(branch.name + '·无尽', 'capstone', [peak], 7,
        { sink: true, realAttr: true, cost: 4, maxRank: 999, ptAttr: { [attr]: 1 } });
    }
  }
  return {
    id: (recipes ? 'subtree_' : 'tree_') + key, title: title(data.title) || profession,
    profession, branches, nodes, version: 1, source: 'ai', layout: trunk ? 'trunk' : undefined,
    noTierGate: recipes || undefined,
    recipeLabel: recipes ? title(data.recipeLabel) || '配方' : undefined,
    category: recipes ? title(data.category) || undefined : undefined,
  };
}

// 让两个阶段与局部重写都认识同一路线。只带名字，避免跨批次重发整棵树及无关档案。
function writingContext(tree: TreeDef, type: TreeRequest['type'], batch: TreeNode[]) {
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  const routes = new Map(tree.branches.map(b => [b.id, b]));
  const children = new Map<string, TreeNode[]>();
  for (const n of tree.nodes) {
    if (n.sink || n.socket) continue;
    for (const id of n.prereqs) {
      const group = children.get(id) ?? [];
      group.push(n);
      children.set(id, group);
    }
  }
  return batch.map(({ id, name, kind, branch, tierGate, prereqs }) => {
    const route = routes.get(branch);
    const prior = new Set<string>();
    const training = new Set<string>();
    const queue = new Set(prereqs);
    for (const key of queue) {
      const n = byId.get(key);
      if (!n || n.id === id || n.socket || n.sink) continue;
      if (n.kind !== 'minor') prior.add(n.name);
      else {
        training.add(n.name);
        n.prereqs.forEach(p => queue.add(p));
      }
    }
    const next = new Set<string>();
    const ahead = new Set(children.get(id));
    for (const n of ahead) {
      if (n.branch !== branch || n.id === id) continue;
      if (n.kind !== 'minor') next.add(n.name);
      else children.get(n.id)?.forEach(child => ahead.add(child));
    }
    return {
      id, name, kind, 流派: route?.name || branch, 方向: route?.desc,
      阶位: type === 'skill' && tierGate ? tierGate : undefined,
      先修: [...prior], 训练: training.size ? [...training] : undefined,
      后续: next.size ? [...next] : undefined,
    };
  });
}

function subject(tree: TreeDef, type: TreeRequest['type']) {
  const profession = type === 'skill' ? '职业「' + tree.profession + '」' :
    '副职业「' + tree.profession + '」，配方称为「' + (tree.recipeLabel || '配方') + '」';
  return profession + '。' + (tree.title ? '星图《' + tree.title + '》。' : '');
}

export function treeDetailRequest(tree: TreeDef, request: TreeRequest, batch: TreeNode[]): string {
  const list = writingContext(tree, request.type, batch);
  return [
    subject(tree, request.type),
    request.ref && '参考风格或来源\n' + request.ref,
    request.desc && '玩家期望\n' + request.desc,
    '按下面的 ' + list.length + ' 个 id 逐项详写，保留每个 id 和 name。把训练动作写进用法，先修可衔接，后续只作伏笔，不能提前授予或依赖。',
    JSON.stringify(list),
  ].filter(Boolean).join('\n');
}

export function treeRewriteRequest(tree: TreeDef, type: TreeRequest['type'], picked: TreeNode[], request: string) {
  const list = writingContext(tree, type, picked).map((context, i) => {
    const { grants, ptAttr, desc } = picked[i];
    const current = type === 'recipe' ? { 当前配方: grants?.recipe } : {
      当前内容: grants?.skill ? { skill: grants.skill } : grants?.trait ? { trait: grants.trait } : { ptAttr },
    };
    return { ...context, ...current, 当前说明: desc };
  });
  return [
    subject(tree, type), '主角的要求：' + request,
    '只重写下面的 ' + list.length + ' 个节点，按 id 一一对应。先修与后续只供衔接，不要替其他节点改名、发放或结算。',
    JSON.stringify(list),
  ].join('\n');
}
