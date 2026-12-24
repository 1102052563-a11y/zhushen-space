import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useMemory } from '../store/memoryStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { cancelBackground } from './backgroundTasks';
import { runMemoryCompressionPhase } from './memoryCompression';

vi.mock('./apiChat', async original => ({
  ...await original<typeof import('./apiChat')>(),
  apiChatFallback: vi.fn(),
}));

const api = { ...useSettings.getState().api, baseUrl: 'https://example.invalid', apiKey: 'mock' };
const chat = vi.mocked(apiChatFallback);
const reset = [useSettings, useNpc, useMisc, useCharacters, useMemory].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
beforeEach(() => {
  chat.mockReset();
  useSettings.setState({ api, textUseSharedApi: true, nmUseSharedApi: true });
});
afterEach(() => {
  cancelBackground();
  reset.forEach(restore => restore());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('来宾压缩只发主角，提供游戏时间地点和原文，阈值以下不发请求', async () => {
  useMemory.getState().setSettings({ enabled: true, shortTermThreshold: 2, prompt: '${characters_payload}' });
  useMemory.setState({ memoryUseSharedApi: true });
  useMisc.setState({ worldTime: '第3日', worldName: '北城' });
  for (const id of ['B1', 'C1']) useCharacters.getState().setMemory(id, {
    shortTerm: [{ time: '第2日', location: '北城', content: '收到 $&' }], longTerm: [],
  });
  await runMemoryCompressionPhase();
  expect(chat).not.toHaveBeenCalled();
  useMemory.getState().setSettings({ shortTermThreshold: 1 });
  chat.mockResolvedValueOnce({ api, content: '{"results":{}}' });
  await runMemoryCompressionPhase(true);
  const payload = JSON.parse(chat.mock.calls[0][1][0].content);
  expect(payload).toMatchObject([{ id: 'B1', currentTime: '第3日', currentLocation: expect.any(String), shortTerm: [{ content: '收到 $&' }] }]);
  expect(chat.mock.calls[0][2]?.requireContent).toBe(true);
});
