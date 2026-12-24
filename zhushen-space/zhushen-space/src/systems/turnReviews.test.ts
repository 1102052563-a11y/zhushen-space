import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import { runAutoDice } from './autoDice';
import type { ChatMessage } from './chatMessage';
import { aiClassifyActions, type ClassifyOut } from './diceJudge';
import type { NarrativeOptions } from './turnSubmission';
import { createTurnReviews, type TurnReviewProps } from './useTurnReviews';

vi.mock('./diceJudge', () => ({ aiClassifyActions: vi.fn() }));
const classify = vi.mocked(aiClassifyActions);
const original = useDice.getState();
const dice = { block: '检定甲', cards: [] };
const input = '观察城门\n检定甲';
const history: ChatMessage[] = [{ role: 'assistant', id: 1, content: '山门未开' }];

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
  const stop = vi.fn();
  const requests: (ReturnType<typeof pending<string>> & { opts: NarrativeOptions })[] = [];
  const generate = vi.fn((_text: string, _history: ChatMessage[], opts: NarrativeOptions) => {
    const request = pending<string>();
    requests.push({ ...request, opts });
    return request.wait;
  });
  const open = () => reviews.reviewOutline(input, history, [], ['原图'], generate, stop);
  return { reviews, open, view: () => view, requests, generate, stop };
}

it('关闭审核直接采用初掷，开启后清空检定仍属确认；重复请求不替换未决窗口', async () => {
  const { reviews, view, open, generate } = setup();
  original.setSettings({ diceReview: false });
  expect(await reviews.reviewDice('行动', dice)).toBe(dice);
  original.setSettings({ diceReview: true });
  const first = reviews.reviewDice('行动', dice);
  expect(await open()).toBeNull();
  expect(generate).not.toHaveBeenCalled();
  expect(await reviews.reviewDice('重复', dice)).toBeNull();
  expect(view().diceReviewModal?.text).toBe('行动');
  view().resolveDice({ ...dice, block: '' });
  expect(await first).toEqual({ block: '', cards: [] });
});

it.each([true, false])('取消重掷后迟到的 AI 分类不写历史、不启动兜底，旧按钮不能决定新审核 (AI=%s)', async usedAI => {
  const { reviews, view } = setup();
  const request = pending<ClassifyOut>();
  classify.mockReturnValueOnce(request.wait);
  const first = reviews.reviewDice('观察山门', dice);
  const old = view();
  const roll = old.rerollDice();
  expect(old.rerollDice()).toBe(roll);
  expect(classify).toHaveBeenCalledTimes(1);
  old.resolveDice(dice);
  old.resolveDice(null);
  expect(await first).toBeNull();
  const next = reviews.reviewDice('下一次', dice);
  request.resolve({ usedAI, behaviors: [{ attr: '力量', difficulty: '普通' }] });
  expect(await roll).toBeNull();
  old.resolveDice(null);
  expect(await old.rerollDice()).toBeNull();
  expect(useDice.getState().history).toEqual(original.history);
  view().resolveDice(dice);
  expect(await next).toBe(dice);
});

it.each(['首掷', '重掷'])('审核窗口还在，但原对话已改变时，%s 的迟到分类也不写记录', async mode => {
  const { reviews, view } = setup();
  const request = pending<ClassifyOut>();
  classify.mockReturnValueOnce(request.wait);
  let live = true;
  const decision = mode === '重掷' && reviews.reviewDice('观察山门', dice, () => live);
  const roll = decision ? view().rerollDice() : runAutoDice('观察山门', () => live);
  expect(classify).toHaveBeenCalledOnce();
  live = false;
  request.resolve({ usedAI: false, behaviors: [] });
  expect(await roll).toBeNull();
  expect(useDice.getState().history).toEqual(original.history);
  if (decision) {
    view().resolveDice(dice);
    expect(await decision).toBeNull();
  }
});

it('生成中取消只中止一次，关闭后重开无旧流、旧结果或旧按钮副作用', async () => {
  const { open, requests, view, stop, reviews } = setup();
  const first = open();
  const old = view();
  old.resolveOutline(null);
  expect(await first).toBeNull();
  expect(view().outlineModal.open).toBe(false);
  const second = open();
  old.resolveOutline(null);
  old.stopOutline();
  old.regenerateOutline();
  requests[0].opts.onDelta?.('旧流');
  requests[0].resolve('旧稿');
  await requests[0].wait;
  expect(view().outlineModal).toMatchObject({ text: '', loading: true });
  reviews.cancel();
  reviews.cancel();
  expect(await second).toBeNull();
  expect(stop).toHaveBeenCalledOnce();
  requests[1].resolve('迟到的第二稿');
  await requests[1].wait;
  expect(view().outlineModal.open).toBe(false);
});

it('停止冻结流式可见文字，生成锁释放后允许重生，重复点击沿用唯一的图文与历史', async () => {
  const { reviews, view, generate, requests, stop } = setup();
  const rows = [...history];
  const images = ['附件甲', '附件乙'];
  const editing = reviews.reviewOutline(input, rows, [], images, generate, stop);
  rows.push({ role: 'user', content: input, id: 2 });
  images.pop();
  const first = requests[0];
  first.opts.onDelta?.('<剧情推演>草稿');
  expect(view().outlineModal.text).toBe('');
  first.opts.onDelta?.('<剧情推演>草稿</剧情推演>预览');
  view().stopOutline();
  view().stopOutline();
  view().resolveOutline('抢先确认');
  view().regenerateOutline();
  first.opts.onDelta?.('停止后到达');
  first.resolve('迟到的完成响应');
  await first.wait;
  expect(stop).toHaveBeenCalledOnce();
  expect(view().outlineModal).toMatchObject({ text: '预览', loading: false });
  const old = view();
  old.regenerateOutline();
  old.regenerateOutline();
  old.resolveOutline(null);
  first.opts.onDelta?.('上一稿末帧');
  expect(view().outlineModal).toMatchObject({ text: '', loading: true });
  expect(generate).toHaveBeenCalledTimes(2);
  for (const [text, sent, opts] of generate.mock.calls) {
    expect([text, sent]).toEqual([input, history]);
    expect(opts).toMatchObject({ task: 'outline', images: ['附件甲', '附件乙'] });
  }
  requests[1].resolve('新细纲');
  await requests[1].wait;
  requests[1].opts.onDelta?.('迟到的流式帧');
  expect(view().outlineModal).toMatchObject({ text: '新细纲', loading: false });
  const confirm = view();
  confirm.resolveOutline('手改稿');
  confirm.resolveOutline(null);
  expect(await editing).toBe('手改稿');
  expect(view().outlineModal.open).toBe(false);
});
