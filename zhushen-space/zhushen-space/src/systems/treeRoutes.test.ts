import { describe, expect, it } from 'vitest';
import type { TreeDef, TreeNode } from '../store/skillTreeStore';
import { treeRoutes, placeRoutes, precedingNodes } from './treeRoutes';

function node(id: string, branch: string, ...prereqs: string[]): TreeNode {
  return { id, name: id, branch, prereqs, kind: 'minor', layer: 1, tierGate: '', cost: 1, grants: {}, x: 81, y: 52 };
}
function tree(nodes: TreeNode[], layout: TreeDef['layout'] = 'radial'): TreeDef {
  return { id: 't', profession: '剑士', nodes, version: 1, source: 'manual', layout,
    branches: ['main','left','right'].map(id => ({ id, name: id, color: '#369' })) };
}

describe('成长树按前置关系展示', () => {
  it('按依赖顺序放置共同起点和合流点，不改动原始坐标或存档顺序', () => {
    const source = tree([node('end','left','l','r'), node('r','right','start'), node('start','main'), node('l','left','start')]);
    const before = JSON.stringify(source);
    const graph = treeRoutes(source);
    const { spots } = placeRoutes(graph);
    expect(spots.get('start')?.x).toBe(0.5);
    expect(spots.get('l')!.y).toBe(spots.get('r')!.y);
    expect(spots.get('end')!.y).toBeGreaterThan(spots.get('l')!.y);
    expect(precedingNodes(graph,'end')).toEqual(new Set(['end','start','l','r']));
    expect(JSON.stringify(source)).toBe(before);
  });
  it('小屏查看单支仍保留通用主干，兄弟节点顺序与上层一致', () => {
    const graph = treeRoutes(tree([
      node('first','main'),node('pass','main','first'),node('leftA','left','pass'),node('leftB','left','pass'),
      node('rightA','right','pass'),node('b','left','leftB'),node('a','left','leftA'),
    ], 'trunk'));
    const { spots } = placeRoutes(graph, 'left');
    expect(spots.has('rightA')).toBe(false);
    expect(spots.get('pass')?.x).toBe(0.5);
    expect(spots.get('a')!.x).toBeLessThan(spots.get('b')!.x);
  });
  it('错误的环和失效的前置不会造成死循环或丢失节点', () => {
    const graph = treeRoutes(tree([node('a','left','b'),node('b','right','a'),node('c','main','missing')]));
    expect(placeRoutes(graph).spots.size).toBe(3);
    expect(precedingNodes(graph,'a')).toEqual(new Set(['a','b']));
  });
});
