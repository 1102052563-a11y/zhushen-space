import { describe, expect, it } from 'vitest';
import { allNonSinkMaxed, canRankUp, nodeMaxRank, refreshTrainingNames, treeProgressStats, validateTree } from './skillTree';
import { buildTreePlan, treeDetailRequest, treePlanRequest, type TreeRequest } from './treePlan';
import { SKILLTREE_STRUCT_PROMPT, SKILLTREE_SKILLS_PROMPT, SUBPROFTREE_STRUCT_PROMPT, SUBPROFTREE_RECIPE_PROMPT } from '../promptRules';
import { gamePrompts } from './modelPrompts/game';

function example(type: TreeRequest['type'], count: number) {
  const skill = type === 'skill';
  return {
    core: '启蒙', trunk: { attr: 'int', practice: ['基础', '调息', '感知'], medium: ['疾走', '翻滚'] },
    branches: Array.from({ length: count }, (_, i) => ({
      name: '流派' + i, desc: '方向' + i, attr: 'agi',
      practice: Array.from({ length: skill ? 6 : 4 }, (_, j) => '训练' + i + j),
      medium: Array.from({ length: skill ? 5 : 2 }, (_, j) => '能力' + i + j),
      major: '招牌' + i, capstone: '终极' + i,
    })),
  };
}

const request: TreeRequest = { type: 'skill', profession: '游侠', count: 2 };

describe('职业与副职业路线编排', () => {
  it.each([
    { type: 'skill', profession: '游侠', count: 4, trunk: false },
    { type: 'skill', profession: '游侠', count: 12, trunk: true },
    { type: 'recipe', profession: '制甲', count: 10, trunk: false },
  ] as const)('$profession 每条路线分叉合流，节点均可按先修顺序点亮', options => {
    const tree = buildTreePlan(example(options.type, options.count), options);
    const skill = options.type === 'skill';
    expect(validateTree(tree).errors).toEqual([]);
    expect(tree.branches.length).toBe(options.count + Number(options.trunk));
    expect(new Set(tree.nodes.map(n => n.id)).size).toBe(tree.nodes.length);
    expect(tree.nodes.filter(n => !n.prereqs.length)).toHaveLength(1);
    const central = options.trunk ? tree.nodes.filter(n => n.branch === 'trunk') : tree.nodes.slice(0, 1);
    expect(central.length).toBe(options.trunk ? 6 : 1);
    expect(central[0]).toMatchObject({ cost: 0, maxRank: 1, layer: 0 });
    for (const b of tree.branches.filter(b => b.id !== 'trunk')) {
      const route = tree.nodes.filter(n => n.branch === b.id && n.layer);
      expect(route.length).toBe(skill ? 15 : 8);
      expect(route[0].prereqs).toEqual([central.at(-1)!.id]);
      expect(route.filter(n => n.kind === 'medium')).toHaveLength(skill ? 5 : 2);
      expect(route.filter(n => n.kind === 'major')).toHaveLength(1);
      expect(route.filter(n => n.kind === 'capstone' && !n.sink)).toHaveLength(1);
      expect(route.filter(n => n.prereqs.length === 2)).toHaveLength(1);
      expect(route.filter(n => n.socket)).toHaveLength(skill ? 1 : 0);
      for (const n of route) {
        expect(route.filter(m => m.layer === n.layer).length).toBeLessThanOrEqual(2);
        if (!skill) {
          expect(n.ptAttr).toBeUndefined();
          expect(n.tierGate).toBe('');
        }
        const previous = tree.nodes.filter(p => n.prereqs.includes(p.id));
        expect(previous.map(p => p.id)).toHaveLength(n.prereqs.length);
        expect(n.layer).toEqual(1 + Math.max(...previous.map(p => p.layer)));
      }
    }
    const ranks: Record<string, number> = {};
    for (const n of tree.nodes.filter(n => !n.sink && !n.socket)) {
      const check = canRankUp(tree, n.id, { ranks, aiBonusPP: 5000 }, { level: 100, tier: '七阶' });
      expect(check.ok, check.reason).toBe(true);
      ranks[n.id] = nodeMaxRank(n);
    }
    expect(allNonSinkMaxed(tree, { ranks })).toBe(true);
  });

  it('跨树节点 ID 隔离，旧版完整 nodes 回复保留编号和先修', () => {
    const raw = example('skill', 2);
    const first = buildTreePlan(raw, request);
    const second = buildTreePlan(raw, request);
    const ids = new Set(first.nodes.map(n => n.id));
    expect(second.nodes.some(n => ids.has(n.id))).toBe(false);
    const legacy = buildTreePlan({
      branches: [{ id: 'a', name: '甲' }], nodes: [
        { id: 'core', name: '起点', branch: 'a', layer: 0 },
        { id: 'strike', name: '攻击', kind: 'major', branch: 'a', prereqs: ['core'] },
      ],
    }, request);
    expect(legacy.nodes[1]).toMatchObject({ id: 'strike', name: '攻击', prereqs: ['core'] });
  });

  it('失配或缺少能力名时在批量详写之前停止', () => {
    expect(() => buildTreePlan(example('skill', 1), request)).toThrow('2 条专精');
    const malformed = example('skill', 2);
    malformed.branches[1].medium.pop();
    expect(() => buildTreePlan(malformed, request)).toThrow('尚未调用详写');
    malformed.branches[1].medium.push('能力00');
    expect(() => buildTreePlan(malformed, request)).toThrow('重名');
  });

  it('跨批次带上真实先修名称、职业设定和定位，不重传其他路线', () => {
    const tree = buildTreePlan(example('skill', 2), request);
    const peak = tree.nodes.find(n => n.name === '终极0')!;
    const details = treeDetailRequest(tree, { ...request, ref: '远行', desc: '用弩' }, [peak]);
    for (const key of ['远行', '用弩', '方向0', '招牌0', '能力04', '终极0']) expect(details).toContain(key);
    expect(details).not.toContain('方向1');
  });

  it('空星核位不锁死无尽，已嵌星核仅计激活数，无尽追加点数不突破有限总点数', () => {
    const tree = buildTreePlan(example('skill', 2), request);
    const plain = tree.nodes.filter(n => !n.socket && !n.sink);
    const ranks = Object.fromEntries(plain.map(n => [n.id, nodeMaxRank(n)]));
    const socket = tree.nodes.find(n => n.socket)!;
    const sink = tree.nodes.find(n => n.sink)!;
    const progress = { ranks, aiBonusPP: 5000, sockets: { [socket.id]: { active: true } } };
    expect(canRankUp(tree, sink.id, progress, { level: 100 }).ok).toBe(true);
    ranks[sink.id] = 10;
    const stats = treeProgressStats(tree, progress);
    expect(stats.ranksOwned).toBe(stats.ranksMax);
    expect(stats.unlocked).toBe(plain.length + 2);
    progress.sockets[socket.id].active = false;
    expect(treeProgressStats(tree, progress).unlocked).toBe(plain.length + 1);
    ranks[plain[1].id]--;
    expect(allNonSinkMaxed(tree, progress)).toBe(false);
  });

  it('内置旧模板只改占位名，不影响自定义名称与额外节点', () => {
    const fresh = validateTree({
      id: 'builtin', source: 'builtin', branches: [{ id: 'x', name: '御剑', desc: '剑意操控' }],
      nodes: [{ id: 'a', branch: 'x', name: '开锋' }, { id: 'b', branch: 'x', name: '御风' }],
    }).tree;
    const old = validateTree({
      ...fresh, branches: [{ id: 'x', name: '御剑' }], nodes: [
        { id: 'a', branch: 'x', name: '御剑·入径', cost: 20 },
        { id: 'b', branch: 'x', name: '我的名字' }, { id: 'extra', branch: 'x', name: '自定义' },
      ],
    }).tree;
    const next = refreshTrainingNames(old, fresh);
    expect(next.nodes.map(n => n.name)).toEqual(['开锋', '我的名字', '自定义']);
    expect(next.nodes[0].cost).toBe(20);
    expect(next.branches[0].desc).toBe('剑意操控');
    expect(refreshTrainingNames({ ...old, userEdited: true }, fresh).nodes[0].name).toBe('御剑·入径');
  });

  it('预设和两种模型都只传新结构要求，保留玩家的主干选择', () => {
    expect(treePlanRequest(request)).toContain('放射式');
    expect(treePlanRequest({ ...request, trunk: true })).toContain('主干式');
    for (const rule of [SKILLTREE_STRUCT_PROMPT, SUBPROFTREE_STRUCT_PROMPT, SKILLTREE_SKILLS_PROMPT, SUBPROFTREE_RECIPE_PROMPT]) {
      expect(rule).not.toMatch(/<think>|思维链|优先调用 Google/);
      expect(rule).toContain('JSON');
    }
    expect(gamePrompts.skillTreePlan.deepseek).toContain('medium[5]');
    expect(gamePrompts.recipeTreePlan.deepseek).toContain('medium[2]');
    expect(gamePrompts.recipeTreePlan.gemini).toContain('工艺');
  });
});
