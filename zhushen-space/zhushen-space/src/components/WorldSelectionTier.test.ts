import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CustomWorldTierHint, selectionPlayerTier, selectionTierName, type WorldOption } from './WorldSelector';
import WorldCardView from './WorldCardView';

// 服务端静态渲染会读取 Zustand 的初始快照，直接给选择器提供角色，无需改动存档。
const { hero, player } = vi.hoisted(() => {
  const hero = { name: '江渡', level: 2, tier: '一阶' };
  return { hero, player: { profile: hero } };
});
vi.mock('../store/playerStore', () => ({
  usePlayer: Object.assign((select: (s: typeof player) => unknown) => select(player), { getState: () => player }),
}));
vi.mock('./interactionFeedback', () => ({ useWorldReader: () => ({ current: null }) }));
function renderCard(tier: string, worldType = '衍生世界', profile = hero) {
  player.profile = profile;
  const world = { name: '旧码头', tier, worldType, entryPoint: '起雾时', dangerLevel: 'LV.26',
    peakPower: '九阶守卫' } as WorldOption;
  return renderToStaticMarkup(createElement(WorldCardView, { worlds: [world], index: 0, onPrev: vi.fn(), onNext: vi.fn(),
    onJump: vi.fn(), onSelect: vi.fn(), onEdit: vi.fn(), onClose: vi.fn(), profQuests: '送信', onEnterWithProf: vi.fn() }));
}

describe('自定义世界的可选阶位与越阶提醒', () => {
  it('不做隐式选阶，空阶提供说明和当前角色的便捷按钮', () => {
    const text = renderToStaticMarkup(createElement(CustomWorldTierHint, { tier: selectionPlayerTier(hero), onApply: vi.fn() }));
    expect(text).toContain('不限制阶位');
    expect(text).toContain('带入角色阶位 · 一阶');
    const blank = renderToStaticMarkup(createElement(CustomWorldTierHint, { tier: '', onApply: vi.fn() }));
    expect(blank).toContain('不限制阶位');
    expect(blank).not.toContain('button');
  });

  it('跳过未建档、未知阶位、矛盾档案与无效等级', () => {
    expect(selectionPlayerTier({ ...hero, name: '' })).toBe('');
    expect(selectionPlayerTier({ ...hero, tier: '三阶' })).toBe('');
    expect(selectionPlayerTier({ name: '江渡', level: NaN })).toBe('');
    expect(selectionPlayerTier({ name: '江渡', level: 0, tier: '未登记' })).toBe('');
    expect(selectionPlayerTier({ name: '江渡', level: 112 })).toBe('至强');
    expect(selectionPlayerTier({ name: '江渡', tier: '至强巅峰' })).toBe('巅峰至强');
    expect(selectionTierName('LV.26，守卫九阶')).toBe('');
    expect(selectionTierName('二阶（顶点九阶）')).toBe('二阶');
    expect(selectionTierName('3')).toBe('三阶');
  });

  it('一阶角色抽到三阶时两种入场按钮都保持可用，不改变固定切入点', () => {
    const html = renderCard('三阶');
    expect(html).toContain('角色一阶，世界三阶，高出 2 阶。仍可进入。');
    expect(html).toContain('起雾时');
    const buttons = html.match(/<button[^>]+aria-describedby="world-tier-warning"[^>]*>/g);
    expect(buttons).toHaveLength(2);
    expect(buttons?.join('')).not.toContain('disabled=""');
  });

  it('休闲、同阶、低阶、未知及档案冲突均不提醒，不把巅峰战力当世界阶位', () => {
    expect(renderCard('三阶', '休闲世界')).not.toContain('越阶提醒');
    expect(renderCard('一阶（顶点九阶）')).not.toContain('越阶提醒');
    expect(renderCard('一阶', '原生世界', { ...hero, tier: '三阶', level: 26 })).not.toContain('越阶提醒');
    expect(renderCard('')).not.toContain('越阶提醒');
    expect(renderCard('三阶', '原生世界', { ...hero, level: 72 })).not.toContain('越阶提醒');
    expect(renderCard('巅峰至强', '原生世界', { ...hero, tier: '至强', level: 120 })).toContain('高出 1 阶');
  });
});
