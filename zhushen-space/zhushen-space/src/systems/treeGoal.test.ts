import { describe, it, expect } from 'vitest';
import { goalRoute } from './treeGoal';
import type { TreeDef, TreeNode } from '../store/skillTreeStore';

const base: TreeNode = { id:'start', name:'起点', branch:'main', layer:0, tierGate:'', kind:'minor', cost:0, prereqs:[], grants:{}, maxRank:1 };
const prep: TreeNode = { ...base, id:'n1', name:'开锋', cost:1, prereqs:['start'], maxRank:3 };
const goal: TreeNode = { ...base, id:'n4', name:'剑气斩', cost:6, prereqs:['n1'], tierGate:'三阶', kind:'major', maxRank:3 };
const tree: TreeDef = { id:'sword', profession:'剑士', source:'builtin', version:1, branches:[], nodes:[base, prep, goal] };
const ctx = { level:2, tier:'一阶' };

describe('追踪目标的路线与缺口', () => {
  it('大节点需要点满直接前置，按已投入等级计算缺口', () => {
    const plan = goalRoute(tree, goal, undefined, ctx);
    expect(plan.min).toBe(9);
    expect(plan.tier).toBe('三阶');
    expect(plan.steps.map(s => [s.node.id, s.to])).toEqual([['start',1],['n1',3],['n4',1]]);
    expect(goalRoute(tree, goal, { ranks:{ start:1, n1:2 } }, ctx).min).toBe(7);
    expect(goalRoute(tree, goal, { ranks:{ start:1, n1:3, n4:3 } }, ctx).steps).toEqual([]);
  });
  it('传承折扣与忽略阶位分别生效', () => {
    expect(goalRoute(tree, goal, {ranks:{start:1}}, {...ctx,expressBranches:new Set(['main'])})).toMatchObject({tier:'',min:4});
    const potion = {...goal,kind:'medium' as const,cost:4};
    expect(goalRoute({...tree,nodes:[base,prep,potion]},potion,undefined,{...ctx,ignoreTierGate:true})).toMatchObject({tier:'',min:5});
  });
  it('共享前置按最高要求去重，门槛只认本树消费', () => {
    const other = {...prep,id:'fork',cost:2,prereqs:['n1'],maxRank:1};
    const final = {...goal,prereqs:['fork','n1'],spentGate:14};
    const plan = goalRoute({...tree,nodes:[base,prep,other,final]},final,{treeSpent:1,spent:200,ranks:{start:1,n1:1}},ctx);
    expect(plan.cost).toBe(10);
    expect(plan.min).toBe(19);
    expect(plan.gate).toBe(14);
    expect(plan.steps.filter(s=>s.node===prep)).toHaveLength(1);
  });
  it('外部模板有环或缺失前置时给出异常，不递归卡住面板', () => {
    const cyclic = {...prep,prereqs:[goal.id]};
    expect(goalRoute({...tree,nodes:[goal,cyclic]},goal,undefined,ctx).invalid).toBe(true);
    expect(goalRoute({...tree,nodes:[goal]},goal,undefined,ctx).invalid).toBe(true);
  });
});
