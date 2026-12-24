import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as network from '../platform/network';
import { useImageBusy } from '../store/imageBusyStore';
import { useImageGen } from '../store/imageGenStore';
import { abortAllImageGen, generateImage } from './imageGen';

const initial = useImageGen.getState();
const baseUrl = 'https://test.invalid';
const prompt = 'rain';

beforeEach(() => {
  vi.useFakeTimers();
  useImageGen.setState({
    openai: { ...initial.openai, baseUrl, apiKey: 'test' },
    comfy: { ...initial.comfy, apiUrl: baseUrl, workflowJson: '{}', pollIntervalMs: 5000, timeoutSec: 20 },
    nai: { ...initial.nai, apiUrl: baseUrl, apiToken: 'test', queueEnabled: true, queueGapSec: 5 },
  });
});

afterEach(() => {
  abortAllImageGen();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useImageGen.setState(initial, true);
});

describe('取消生图的队列、轮询和迟到回复', () => {
  it('请求忽略取消时也立即移除提示；其他任务继续展示，迟到的 finally 不重复减数', async () => {
    const pending: ((value: Response) => void)[] = [];
    vi.spyOn(network, 'modelFetch').mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    const controller = new AbortController();
    const first = generateImage('openai', { prompt: 'lake', label: '装备' });
    const stale = generateImage('openai', { prompt, label: '旧肖像', signal: controller.signal });
    expect(useImageBusy.getState()).toMatchObject({ busy: 2, title: '旧肖像' });
    controller.abort();
    expect(useImageBusy.getState()).toMatchObject({ busy: 1, title: '装备', preview: 'lake' });
    pending[1](new Response('{"data":[{"b64_json":"AA"}]}'));
    await expect(stale).rejects.toThrow('取消');
    expect(useImageBusy.getState().busy).toBe(1);
    pending[0](new Response('{"data":[{"b64_json":"BB"}]}'));
    await first;
    expect(useImageBusy.getState()).toMatchObject({ busy: 0, title: '', preview: '' });
  });

  it('NAI 等待限速时停止全部，不会再发旧请求或多占一次限速间隔', async () => {
    const fetch = vi.spyOn(network, 'modelFetch').mockRejectedValue(new Error('无可用图片'));
    await expect(generateImage('nai', { prompt })).rejects.toThrow('无可用图片');
    const second = generateImage('nai', { prompt });
    const third = generateImage('nai', { prompt });
    const cancelled = Promise.allSettled([second, third]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(1);
    abortAllImageGen();
    expect((await cancelled).map(item => item.status)).toEqual(['rejected', 'rejected']);
    expect(useImageBusy.getState().busy).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const retry = expect(generateImage('nai', { prompt })).rejects.toThrow('无可用图片');
    await vi.advanceTimersByTimeAsync(3999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await retry;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('ComfyUI 已提交但尚未轮询时取消，释放轮询与超时定时器', async () => {
    const fetch = vi.spyOn(network, 'modelFetch').mockResolvedValue(new Response('{"prompt_id":"task"}'));
    const controller = new AbortController();
    const result = expect(generateImage('comfy', { prompt, signal: controller.signal })).rejects.toThrow('取消');
    await vi.advanceTimersByTimeAsync(100);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(2);
    controller.abort();
    await result;
    expect(vi.getTimerCount()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(useImageBusy.getState().busy).toBe(0);
  });

  it('即使实际请求忽略了取消，也不会把旧图交还调用方；新请求可照常出图并释放订阅', async () => {
    const fetch = vi.spyOn(network, 'modelFetch').mockImplementation(async () => new Response('{"data":[{"b64_json":"AA"}]}'));
    const { signal } = new AbortController();
    const attach = vi.spyOn(signal, 'addEventListener');
    const detach = vi.spyOn(signal, 'removeEventListener');
    const stale = generateImage('openai', { prompt, signal });
    abortAllImageGen();
    const fresh = generateImage('openai', { prompt, signal });
    await expect(stale).rejects.toThrow('取消');
    await expect(fresh).resolves.toBe('data:image/png;base64,AA');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(attach).toHaveBeenCalledTimes(2);
    for (const [, listener] of attach.mock.calls) expect(detach).toHaveBeenCalledWith('abort', listener);
    expect(useImageBusy.getState().busy).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
