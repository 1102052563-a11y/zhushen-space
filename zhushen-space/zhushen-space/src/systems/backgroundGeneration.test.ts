import { afterEach, expect, it, vi } from 'vitest';
import { apiChatFallback } from './apiChat';
import { generateImage } from './imageGen';
import { runPhasePipeline } from './phasePipeline';
import { TurnManager } from './turnManager';

const begin = vi.hoisted(() => vi.fn(() => vi.fn()));
vi.mock('../platform/backgroundGeneration', () => ({ beginBackgroundGeneration: begin }));

afterEach(() => {
  vi.useRealTimers();
  begin.mockClear();
});

it('开局和正文准备阶段同步抛错也释放保护', async () => {
  const turns = new TurnManager();
  await expect(turns.generate(() => { throw Error('准备失败'); })).rejects.toThrow('准备失败');
  expect(begin).toHaveBeenCalledOnce();
  expect(begin.mock.results[0].value).toHaveBeenCalledOnce();
});

it('演化请求在取得并发名额前开始保护，取消排队后释放', async () => {
  const api = { baseUrl: 'https://model.test', apiKey: 'fake', modelId: 'local', temperature: 0.5, maxTokens: 400, topP: 1 };
  const signal = AbortSignal.abort();
  const pending = apiChatFallback([api], [{ role: 'user', content: 'test' }], { signal, timeoutMs: 5000 });
  expect(begin).toHaveBeenCalledOnce();
  expect(begin.mock.results[0].value).not.toHaveBeenCalled();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(begin.mock.results[0].value).toHaveBeenCalledOnce();
});

it('正文和结算屏障结束后继续保护延迟生图，取消生图后逐一释放', async () => {
  vi.useFakeTimers();
  const turns = new TurnManager();
  const pipeline = await turns.generate(async () => runPhasePipeline([
    { key: 'item', enabled: true, barrier: true, run() {} },
    { key: 'image', enabled: true, delayMs: 6000, run: async () => {
      await generateImage('openai', { prompt: 'test', signal: AbortSignal.abort() });
    } },
  ]));
  await pipeline!.barrierReady;
  expect(begin).toHaveBeenCalledTimes(2);
  expect(begin.mock.results[0].value).toHaveBeenCalledOnce();
  expect(begin.mock.results[1].value).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6000);
  await pipeline!.allDone;
  expect(begin).toHaveBeenCalledTimes(3);
  for (const result of begin.mock.results) expect(result.value).toHaveBeenCalledOnce();
});
