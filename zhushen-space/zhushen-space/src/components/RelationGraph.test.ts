import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { NpcRecord } from '../store/npcStore';
import { RelationGraphView } from './RelationGraph';

// 在 node 下只验证首次渲染，无需测量 SVG 画布。
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useLayoutEffect: react.useEffect };
});
// 服务端渲染默认读取 Zustand 的初始快照，直接为选择器提供每一步的档案。
const npcs: Record<string, NpcRecord> = {};
vi.mock('../store/npcStore', () => ({
  useNpc: (select: (s: { npcs: typeof npcs }) => unknown) => select({ npcs }),
  hasRealNpcName: (record: NpcRecord) => !!record.name,
}));
vi.mock('../store/playerStore', () => ({
  usePlayer: (select: (s: { profile: { name: string } }) => unknown) => select({ profile: { name: '旅人' } }),
}));
vi.mock('../systems/petEvolution', () => ({ isPetLike: () => false }));

it('默认显示未建档关系，仅看在场时隐藏，建档后可以打开档案', () => {
  npcs.C1 = { id: 'C1', name: '青岚', onScene: true, relations: '云曦:师姐;B1:同伴' } as NpcRecord;
  const render = (onlyOnScene = false) => renderToStaticMarkup(createElement(RelationGraphView,
    { centerId: 'C1', onlyOnScene, onSelect: vi.fn() }));
  const html = render();
  expect(html).toContain('云曦（未建档）');
  expect(html).toContain('青岚眼中 · 师姐');
  expect(html).not.toContain('查看云曦的档案');
  expect(render(true)).not.toContain('云曦');
  expect(Object.keys(npcs)).toEqual(['C1']);

  npcs.C2 = { id: 'C2', name: '云曦', onScene: true } as NpcRecord;
  expect(render(true)).toContain('查看云曦的档案');
  expect(render()).not.toContain('云曦（未建档）');
});
