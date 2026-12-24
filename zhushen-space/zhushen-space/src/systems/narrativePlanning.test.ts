import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import type { ChatMessage } from './chatMessage';
import { createNarrativePlanning } from './narrativePlanning';

vi.mock('./apiChat', async importOriginal => ({
  ...await importOriginal<typeof import('./apiChat')>(), apiChatFallback: vi.fn(),
}));

const original = useSettings.getState();
const originalNpc = useNpc.getState();
const api = { ...original.textApi, baseUrl: 'https://example.invalid', apiKey: 'mock' };
const history: ChatMessage[] = [{ id: 1, role: 'assistant', content: '昨日余雪' }];
const reply = (content: string) => ({ content, api });
const chat = vi.mocked(apiChatFallback);

beforeEach(() => {
  useSettings.setState({ textUseSharedApi: false, textApi: api, castBrief: false });
});
afterEach(() => {
  vi.useRealTimers();
  chat.mockReset();
  useSettings.setState(original, true);
  useNpc.setState(originalNpc, true);
});

function delay() {
  let release!: (text: string) => void;
  chat.mockImplementationOnce(() => new Promise(resolve => { release = text => resolve(reply(text)); }));
  return (text: string) => release(text);
}

function setup() {
  const show = vi.fn<Parameters<typeof createNarrativePlanning>[0]>();
  const busy = vi.fn();
  const planning = createNarrativePlanning(show, busy);
  const request = new AbortController();
  const review = () => planning.runPlanReview('北上', history);
  const modal = () => show.mock.calls.at(-1)?.[0];
  return { planning, request, review, modal, busy };
}

it('确认前取消指导，旧请求的迟到回包不能重开弹窗', async () => {
  const { planning, review, modal } = setup();
  const release = delay();
  const decision = review();
  planning.clearDraft();
  expect(await decision).toBeNull();
  expect(chat.mock.calls[0][2]?.signal?.aborted).toBe(true);
  release('旧指导');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(modal()).toBeNull();
});

it('剧情指导按时完成会清理计时器，超时会终止底层请求', async () => {
  vi.useFakeTimers();
  const { planning, request } = setup();
  const run = () => planning.runPlotGuidance(request.signal, history, '北上');
  chat.mockResolvedValueOnce(reply('去山口探路'));
  expect(await run()).toBe('去山口探路');
  expect(chat.mock.calls[0][2]?.requireContent).toBe(true);
  expect(chat.mock.calls[0][1][1].content).toContain('[正文] 昨日余雪');
  expect(vi.getTimerCount()).toBe(0);
  const release = delay();
  const stalled = run();
  await vi.advanceTimersByTimeAsync(35000);
  expect(await stalled).toBe('');
  expect(chat.mock.calls[1][2]?.signal?.aborted).toBe(true);
  release('迟到的指导');
  expect(vi.getTimerCount()).toBe(0);
});

it('剧情指导停止后可编辑，再生成同样会拦截误写的正文', async () => {
  const { planning, review, modal } = setup();
  const release = delay();
  const decision = review();
  planning.stopReview();
  expect(chat.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(modal()).toMatchObject({ loading: false, text: '' });
  chat.mockResolvedValueOnce(reply('【正文】误写的正文，时间结算'));
  await planning.regenerateReview();
  release('迟到的指导');
  expect(modal()?.text).toContain('疑似生成');
  planning.resolveReview('改为南下');
  expect(await decision).toBe('改为南下');
});

it('重新生成时旧回包不能清除新一轮的忙碌状态，也不能覆盖最新指导', async () => {
  const { planning, review, busy, modal } = setup();
  const release = delay();
  const decision = review();
  const fresh = delay();
  const regenerate = planning.regenerateReview();
  release('废弃');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(modal()?.loading).toBe(true);
  fresh('赶路');
  await regenerate;
  expect(modal()?.text).toContain('赶路');
  planning.resolveReview(null);
  expect(await decision).toBeNull();
  expect(modal()).toBeNull();
});

it('角色心流每次发送只消费一次，取消后即使旧模型迟到也不再生成导演注', async () => {
  const { planning } = setup();
  useSettings.setState({ mindflowEnabled: true });
  useNpc.setState({ npcs: { C1: { id: 'C1', name: '林榆', onScene: true } as NpcRecord } });
  const release = delay();
  planning.startMindflowForTurn('北上', history);
  const pending = planning.takeMindflow();
  expect(pending).not.toBeNull();
  expect(planning.takeMindflow()).toBeNull();
  expect(chat.mock.calls[0][2]?.requireContent).toBe(true);
  planning.clearDraft();
  expect(chat.mock.calls[0][2]?.signal?.aborted).toBe(true);
  release('要北上了。城门关闭前至少还要赶半个时辰，我可得提醒他。');
  expect(await pending).toBe('');
});
