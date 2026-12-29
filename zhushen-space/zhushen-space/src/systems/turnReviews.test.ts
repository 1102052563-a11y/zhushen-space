import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import { runAutoDice } from './autoDice';
import { classifyStoryAI } from './storyIntentAI';
import type { StoryIntent } from './storyTypes';
import { createTurnReviews, type TurnReviewProps } from './useTurnReviews';

vi.mock('./storyIntentAI', () => ({ classifyStoryAI: vi.fn(), storyIntentApiChain: () => [{}] }));
const classify = vi.mocked(classifyStoryAI);
const original = useDice.getState();
const dice = { block: '检定甲', cards: [] };

beforeEach(() => {
  original.setSettings({ enabled: true, autoMode: true, diceReview: true, judgeMode: 'ai' });
});
afterEach(() => {
  classify.mockReset();
  useDice.setState(original, true);
  vi.restoreAllMocks();
});

function pending<T>() {
  let resolve!: (value: T) => void;
  const wait = new Promise<T>(done => { resolve = done; });
  return { resolve, wait };
}
function setup() {
  let view!: TurnReviewProps;
  const reviews = createTurnReviews(value => { view = value; });
  return { reviews, view: () => view };
}

it('关闭审核直接采用初掷，开启后清空检定仍属确认；重复请求不替换未决窗口', async () => {
  const { reviews, view } = setup();
  original.setSettings({ diceReview: false });
  expect(await reviews.reviewDice('行动', dice)).toBe(dice);
  original.setSettings({ diceReview: true });
  const first = reviews.reviewDice('行动', dice);
  expect(await reviews.reviewDice('重复', dice)).toBeNull();
  expect(view().diceReviewModal?.text).toBe('行动');
  view().resolveDice({ ...dice, block: '' });
  expect(await first).toEqual({ block: '', cards: [] });
});

it.each([true, false])('取消重掷后迟到的 AI 分类不写历史、不启动兜底，旧按钮不能决定新审核 (AI=%s)', async usedAI => {
  const { reviews, view } = setup();
  const request = pending<StoryIntent[] | null>();
  classify.mockReturnValueOnce(request.wait);
  const first = reviews.reviewDice('观察山门', dice, () => true, '山门有机关');
  const old = view();
  const roll = old.rerollDice();
  expect(old.rerollDice()).toBe(roll);
  expect(classify).toHaveBeenCalledTimes(1);
  expect(classify.mock.calls[0][1]).toContain('山门有机关');
  old.resolveDice(dice);
  old.resolveDice(null);
  expect(await first).toBeNull();
  const next = reviews.reviewDice('下一次', dice);
  request.resolve(usedAI ? [{ action: '观察山门', kind: 'check', attr: 'int', difficulty: '普通',
    skill: '侦查', reason: '辨认细节', good: '发现机关', bad: '错过暗记' }] : null);
  expect(await roll).toBeNull();
  old.resolveDice(null);
  expect(await old.rerollDice()).toBeNull();
  expect(useDice.getState().history).toEqual(original.history);
  view().resolveDice(dice);
  expect(await next).toBe(dice);
});

it.each(['首掷', '重掷'])('审核窗口还在，但原对话已改变时，%s 的迟到分类也不写记录', async mode => {
  const { reviews, view } = setup();
  const request = pending<StoryIntent[] | null>();
  classify.mockReturnValueOnce(request.wait);
  let live = true;
  const decision = mode === '重掷' && reviews.reviewDice('观察山门', dice, () => live);
  const roll = decision ? view().rerollDice() : runAutoDice('观察山门', () => live);
  expect(classify).toHaveBeenCalledOnce();
  live = false;
  request.resolve(null);
  expect(await roll).toBeNull();
  expect(useDice.getState().history).toEqual(original.history);
  if (decision) {
    view().resolveDice(dice);
    expect(await decision).toBeNull();
  }
});
