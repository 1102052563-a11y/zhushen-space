import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { NpcRecord } from '../store/npcStore';
import NpcDiaryPanel from './NpcDiaryPanel';

const fixture = vi.hoisted(() => ({ npcs: {} as Record<string, Partial<NpcRecord>> }));
vi.mock('../store/npcStore', async importOriginal => ({
  ...await importOriginal<typeof import('../store/npcStore')>(),
  useNpc: (select: (state: typeof fixture) => unknown) => select(fixture),
}));

const extra = { 日记: [
  { at: 2, date: '第二天', weather: '晴', content: '我~~忘了~~【【记得】】那处██暗门██', collection: '钥匙' },
  { at: 1, date: '第一天', content: '旧事' },
] } as unknown as NpcRecord['extra'];

function panel(initialSelectedId?: string) {
  return renderToStaticMarkup(createElement(NpcDiaryPanel, {
    onClose: vi.fn(), onOpenNpc: vi.fn(), onOpenRoster: vi.fn(), initialSelectedId,
  }));
}

it('无日记时排除占位记录、已故、竞技对手和宠物，空名册能跳转档案', () => {
  fixture.npcs = {
    C1: { id: 'C1', name: 'C1' },
    C2: { id: 'C2', name: '故人', isDead: true },
    C3: { id: 'C3', name: '雪雀', npcTag: '宠物' },
    C4: { id: 'C4', name: '对手', npcTag: '竞技对手' },
    G1: { id: 'G1', name: '黑影', npcTag: '召唤物' },
  };
  const html = panel();
  expect(html).toContain('还没有可以查看的人物');
  expect(html).toContain('查看 NPC 档案');
  expect(html).not.toContain('生成日记');
});

it.each([
  { id: 'C1', name: '故人', isDead: true },
  { id: 'C1', name: '雪雀', npcTag: '宠物' },
  { id: 'C1', name: '旧友', npcTag: '竞技对手' },
  { id: 'C1', name: '黑影', npcTag: '召唤物' },
  { id: 'C1', name: 'C1' },
])('$name 不可再写时，仍能翻看已有日记', npc => {
  fixture.npcs = { C1: { ...npc, favor: -50, extra } };
  const html = panel('C1');
  expect(html).toContain(npc.name + '的日记');
  expect(html).toContain('第一天');
  expect(html).toContain('钥匙');
  expect(html).toContain('仅可查阅已有日记');
  expect(html).not.toContain('生成日记');
});

it('优先展示有日记的人物，切换日期时只渲染当前页，正文保留涂改与纪念品', () => {
  fixture.npcs = {
    C1: { id: 'C1', name: '甲', favor: 75 },
    C2: { id: 'C2', name: '乙', favor: -10, extra, onScene: false },
  };
  const html = panel();
  expect(html).toContain('乙的日记');
  expect(html).toContain('1 / 2 人有日记');
  expect(html).toContain('第一天');
  expect(html).not.toContain('旧事');
  expect(html).toContain('<mark>记得</mark>');
  expect(html).toContain('<s>忘了</s>');
  expect(html).not.toContain('暗门');
  expect(html).toContain('钥匙');
  expect(panel('C1')).toContain('还没有日记');
});

it.each([-100, 0, 49, undefined])('好感为 %s 时能读旧日记，也能直接生成首篇或续写', favor => {
  fixture.npcs = {
    C1: { id: 'C1', name: '丙', favor, extra },
    C2: { id: 'C2', name: '丁', favor },
  };
  const html = panel();
  expect(html).not.toContain('解锁');
  expect(html).toContain('第一天');
  expect(html).toContain('钥匙');
  expect(html).toContain('生成日记</button>');
  const blank = panel('C2');
  expect(blank).toContain('还没有日记');
  expect(blank).toContain('生成日记</button>');
  expect(blank).not.toContain('解锁');
});
