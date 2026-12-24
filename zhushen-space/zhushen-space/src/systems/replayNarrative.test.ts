import { expect, it, vi } from 'vitest';
import { replayNarrative } from './replayNarrative';

vi.mock('../store/promptOverrideStore', () => ({ setLastUserMessage: vi.fn() }));
vi.mock('./narrativeOutput', () => ({
  parseNarrativeReply(text: string) {
    if (!text.trim()) throw Error('正文为空');
    return { text };
  },
}));

function setup() {
  const state = {
    invalidateReplay: vi.fn(), turnCountRef: { current: 9 }, lastUserInputRef: { current: '上一轮' },
    advanceTurnCount: vi.fn(() => ++state.turnCountRef.current),
  };
  return {
    state, turns: { beginTurn: vi.fn() }, saves: { resumeReplay: vi.fn() }, msgId: { current: 45 },
    preset: undefined, applyRegex: vi.fn(() => '显示文本'), prepareTurnState: vi.fn(),
    append: vi.fn(), publish: vi.fn(),
  };
}
const data = { input: '当时的模型输入', narrative: '车站的钟声响起', drops: [], point: { before: 9, id: 'old' } };

it('重算恢复原始行动和图片，保留原提示词与掉落，不再调用输入正则', () => {
  const ctx = setup(), started = vi.fn();
  const user = { content: '当时显示的行动', raw: '原输入', inputImages: ['图'] };
  replayNarrative(ctx, { ...data, user }, started);
  expect(started).toHaveBeenCalledOnce();
  expect(ctx.saves.resumeReplay).toHaveBeenCalledWith(data.point);
  expect(ctx.turns.beginTurn).toHaveBeenCalledWith(10, 46);
  expect(ctx.state.lastUserInputRef.current).toBe(data.input);
  expect(ctx.applyRegex).not.toHaveBeenCalled();
  expect(ctx.append).toHaveBeenCalledWith({ ...user, id: 46, role: 'user' });
  expect(ctx.publish).toHaveBeenCalledWith({ text: data.narrative }, undefined, { id: 47 }, undefined, data.drops);
  expect(() => replayNarrative(ctx, data, started)).toThrow('已变化');
  expect(ctx.state.turnCountRef.current).toBe(10);
  expect(ctx.publish).toHaveBeenCalledOnce();
});

it('旧档重建玩家显示文本，提示词原文留在 raw', () => {
  const ctx = setup();
  replayNarrative(ctx, data, vi.fn());
  expect(ctx.append).toHaveBeenCalledWith({ id: 46, role: 'user', content: '显示文本', raw: data.input });
});

it('空正文、过期回退点或输入转换异常都不能消耗回合与楼号', () => {
  const ctx = setup(), started = vi.fn();
  expect(() => replayNarrative(ctx, { ...data, narrative: ' ' }, started)).toThrow('正文为空');
  expect(() => replayNarrative(ctx, { ...data, point: { before: 8, id: 'old' } }, started)).toThrow('已变化');
  ctx.applyRegex.mockImplementationOnce(() => { throw Error('转换失败'); });
  expect(() => replayNarrative(ctx, data, started)).toThrow('转换失败');
  expect(started).not.toHaveBeenCalled();
  expect(ctx.turns.beginTurn).not.toHaveBeenCalled();
  expect(ctx.state.invalidateReplay).not.toHaveBeenCalled();
  expect(ctx.saves.resumeReplay).not.toHaveBeenCalled();
  expect(ctx.state.lastUserInputRef.current).toBe('上一轮');
  expect(ctx.msgId.current).toBe(45);
});

it('首轮重 Roll 恢复到零楼，重建开场快照，不启用普通回退', () => {
  const ctx = setup();
  ctx.state.turnCountRef.current = 0;
  ctx.msgId.current = 0;
  replayNarrative(ctx, {
    input: '创角开局', narrative: '大厅', user: { content: '创角开局' }, drops: [],
    mvu: { reroll: { content: '大厅', code: '新变量' } },
  }, vi.fn());
  expect(ctx.saves.resumeReplay).not.toHaveBeenCalled();
  expect(ctx.state.advanceTurnCount).toHaveBeenCalledExactlyOnceWith('创角开局');
  expect(ctx.turns.beginTurn).toHaveBeenCalledWith(1, 1);
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith({ id: 1, role: 'user', content: '创角开局' });
  expect(ctx.msgId.current).toBe(2);
});
