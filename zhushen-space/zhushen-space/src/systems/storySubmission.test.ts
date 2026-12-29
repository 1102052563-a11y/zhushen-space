import { afterEach, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import type { ChatMessage } from './chatMessage';
import { getResumeFlag, PENDING_REGEN_KEY } from './resumeFlag';
import { classifyStoryAI } from './storyIntentAI';
import { TurnManager } from './turnManager';
import { stageRegeneration, readRegeneration } from './turnReplay';
import { useActionSender as createTestSender } from './useActionSender';
import { createTurnReviews } from './useTurnReviews';

vi.mock('./storyIntentAI', () => ({ classifyStoryAI: vi.fn(), storyIntentApiChain: () => [{}] }));
vi.mock('./builtinPresets', () => ({ ensureBuiltins: async () => {} }));
// 替换发送器中唯一依赖 React 视图的房间等待钩子，其余单机发送和检查点路径照常执行。
vi.mock('./mpActions', async importOriginal => ({
  ...await importOriginal<typeof import('./mpActions')>(),
  useHostWait: () => ({ queued: () => false }),
}));
const defaults = useDice.getState();
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(classifyStoryAI).mockReset();
  useDice.setState(defaults, true);
  localStorage.clear();
  sessionStorage.clear();
});

function session() {
  defaults.setSettings({ enabled: true, autoMode: true, tabletop: false, mode: 'd20', judgeMode: 'ai', diceReview: false });
  vi.mocked(classifyStoryAI).mockResolvedValue([{
    action: '撬锁', kind: 'check', attr: 'agi', skill: '开锁', difficulty: '极难',
    reason: '精密门锁', good: '门开', bad: '错过时机',
  }]);
  vi.spyOn(Math, 'random').mockReturnValue(0.01);
  const history: ChatMessage[] = [{ id: 1, role: 'assistant', content: '守卫在走廊，锁孔狭窄。' }];
  const messagesRef = { current: history };
  const callApi = vi.fn(async (_text: string) => '正文');
  const error = vi.fn();
  const save = vi.fn(async (current: () => boolean) => current());
  const sender = createTestSender({
    messagesRef, msgId: { current: 1 }, setGenError: error, turns: new TurnManager(), callApi,
    state: { lastUserInputRef: { current: '' }, capturePublication: () => () => true },
    conversation: {
      hydrated: { current: true }, pageRef: {}, turn: {},
      setMessages: (fn: (rows: ChatMessage[]) => ChatMessage[]) => { messagesRef.current = fn(messagesRef.current); },
    },
    saves: { beforeChange: async () => true, beforeTurn: save },
    pending: () => false, stopAutoAdvance: vi.fn(), reviews: createTurnReviews(vi.fn()),
    views: { renderInput: (s: string) => ({ userDisplayText: '【' + s + '】', userPromptText: '行动 ' + s }) },
  } as unknown as Parameters<typeof createTestSender>[0]);
  return { sender, save, messagesRef, history, callApi, error };
}

it('发送、重生与换方法走完整的提交路径，重生不再请求分类或增加历史', async () => {
  const { sender, messagesRef, history, callApi, error } = session();
  await sender.sendMessage('撬锁');
  expect(error).not.toHaveBeenCalled();
  expect(classifyStoryAI).toHaveBeenCalledWith('撬锁', history[0].content, expect.any(String), expect.any(Array), expect.any(Array));
  const original = messagesRef.current.at(-1)!;
  expect(original.content).toBe('【撬锁】');
  expect(original.dice?.[0].story?.dice).toEqual([1]);
  expect(callApi.mock.calls[0][0]).toBe('行动 撬锁\n' + original.diceBlock);
  expect(useDice.getState().history).toHaveLength(1);
  stageRegeneration(2, original)();
  const action = readRegeneration(getResumeFlag(PENDING_REGEN_KEY)!, 1);
  messagesRef.current = history;
  const submitted = vi.fn();
  await sender.sendMessage(action.input, { replay: { decision: action.decision, submitted } });
  expect(submitted).toHaveBeenCalledOnce();
  expect(callApi.mock.calls[1][0]).toBe(callApi.mock.calls[0][0]);
  expect(messagesRef.current.at(-1)?.dice).toEqual(original.dice);
  messagesRef.current.push({ id: 4, role: 'assistant', content: '没能打开。' });
  await sender.sendMessage('撬锁。');
  expect(error).toHaveBeenCalledWith(expect.stringContaining('检定失败'));
  expect(classifyStoryAI).toHaveBeenCalledOnce();
  expect(callApi).toHaveBeenCalledTimes(2);
  expect(useDice.getState().history).toHaveLength(1);
  await sender.sendMessage('用新的工具撬锁');
  expect(classifyStoryAI).toHaveBeenCalledTimes(2);
  expect(callApi).toHaveBeenCalledTimes(3);
  expect(useDice.getState().history).toHaveLength(2);
});

it('回退点保存失败不记检定历史，也不写楼层', async () => {
  const { sender, save, messagesRef, history, callApi } = session();
  save.mockResolvedValueOnce(false);
  await sender.sendMessage('撬锁');
  expect(classifyStoryAI).toHaveBeenCalledOnce();
  expect(useDice.getState().history).toHaveLength(0);
  expect(callApi).not.toHaveBeenCalled();
  expect(messagesRef.current).toBe(history);
});
