import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import MvuLoadoutAction from './MvuLoadoutAction';

const roster = vi.hoisted(() => ({ npcs: {} as Record<string, unknown>, characters: {} as Record<string, unknown> }));
vi.mock('../store/npcStore', () => ({ useNpc: (pick: (s: typeof roster) => unknown) => pick(roster) }));
vi.mock('../store/characterStore', () => ({ useCharacters: (pick: (s: typeof roster) => unknown) => pick(roster) }));
vi.mock('../store/adventureTeamStore', () => ({ useTeam: () => undefined }));
vi.mock('../store/miscStore', () => ({ useMisc: () => undefined }));
vi.mock('../systems/mvu/cast', () => ({ availableMvuNpc: () => true }));
vi.mock('../systems/mvu/castScene', () => ({ castName: (n: { name: string }) => n.name }));
vi.mock('../systems/petEvolution', () => ({ isPetLike: () => false }));

const actor = { id: 'C1', name: '南星', onScene: true, items: [
  { name: '银弓', category: '武器', equipped: true },
  { name: '皮甲', category: '防具', equipped: false },
  { name: '坠饰', category: '饰品', equipped: false },
  { name: '口粮', category: '消耗品', equipped: false },
] };
const render = () => renderToStaticMarkup(createElement(MvuLoadoutAction, { onFill: vi.fn() }));

afterEach(() => { roster.npcs = {}; roster.characters = {}; });

it('未穿戴装备也计入，消耗品与同名技能不重复计入，缺口与单人追加按钮并存', () => {
  roster.npcs.C1 = actor;
  roster.characters.C1 = { skills: [{ name: '追踪' }, { name: '追踪' }], traits: [{ name: '灵眼' }] };
  const html = render();
  for (const label of ['南星 · C1 · 缺 3 项', '3/3', '1/3', '1/2', '还缺 2', '还缺 1', '已穿戴 1'])
    expect(html).toContain(label);
  roster.characters.C1 = { skills: ['追踪', '潜行', '连射'].map(name => ({ name })), traits: [{ name: '灵眼' }, { name: '夜视' }] };
  expect(render()).toContain('南星 · C1 · 已达标');
  expect(render()).not.toMatch(/disabled=""|还缺/);
});

it('多人下拉项显示各自缺口，离场者不可选，未选择时不发起补录', () => {
  roster.npcs = { C1: actor, C2: { id: 'C2', name: '北月', onScene: true }, C3: { id: 'C3', name: '星河', onScene: false } };
  const html = render();
  expect(html).toContain('南星 · C1 · 缺 5 项');
  expect(html).toContain('北月 · C2 · 缺 8 项');
  expect(html).not.toContain('星河');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>补录所选人物/);
});
