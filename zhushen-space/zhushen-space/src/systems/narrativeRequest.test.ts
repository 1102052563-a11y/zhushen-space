import { describe, expect, it, vi } from 'vitest';
import type { ApiConfig } from '../store/settingsStore';
import { attachImagesToLastUser, readNarrativeReply, sendNarrativeRequest } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';

const endpoint: ApiConfig = {
  baseUrl: 'https://example.invalid/v1', apiKey: 'mock', modelId: 'first',
  maxTokens: 1400, topP: 0.7, temperature: 0.6,
};
const options = (controller = new AbortController()) => ({
  apiChain: [endpoint], outMessages: [{ role: 'user', content: '敲门' }],
  useStream: false, signal: controller.signal, timing: new NarrativeTimer(),
});
const reply = { choices: [{ message: { content: '门开了' } }], usage: { prompt_tokens: 3, completion_tokens: 7 } };

describe('正文请求与读取', () => {
  it('图片只挂到最后一条 user，保留原始历史和 assistant 预填', () => {
    const history = [
      { role: 'user', content: '前一轮' }, { role: 'user', content: '当前行动' },
      { role: 'assistant', content: '预填' },
    ];
    expect(attachImagesToLastUser(history, [])).toBe(history);
    const withImages = attachImagesToLastUser(history, ['data:image/png;base64,AA']);
    expect(withImages[0]).toBe(history[0]);
    expect(withImages[2]).toBe(history[2]);
    expect(withImages[1].content).toEqual([
      { type: 'text', text: '当前行动' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } },
    ]);
    expect(history[1].content).toBe('当前行动');
  });

  it('预设覆盖采样参数并保留零值，按接口排除参数，非流式返回用量', async () => {
    const opts = options();
    const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply));
    const result = await sendNarrativeRequest({
      ...opts, apiChain: [{ ...endpoint, omitParams: ['top_p'] }],
      preset: { temperature: 0, max_tokens: 1200, frequency_penalty: 0, presence_penalty: -0.3, seed: 0, n: 2 },
    }, send);
    const body = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(body).toEqual({
      temperature: 0, max_tokens: 1200, seed: 0, presence_penalty: -0.3, n: 2,
      model: 'first', messages: opts.outMessages, stream: false,
    });
    expect(send.mock.calls[0][1]?.signal).toBe(opts.signal);
    expect(await readNarrativeReply(result, opts)).toMatchObject({
      reply: '门开了', aborted: false, usage: { prompt: 3, completion: 7, total: 10 },
    });
  });

  it('限流时在同接口重试，普通错误切备用接口，用成功接口的协议解析响应', async () => {
    const opts = options();
    const backup: ApiConfig = { ...endpoint, baseUrl: 'https://backup.invalid', modelId: 'second', protocol: 'anthropic' };
    const results = [
      new Response('限流', { status: 429 }), new Response('不可用', { status: 503 }),
      Response.json({ content: [{ type: 'text', text: '来自备用接口' }] }),
    ];
    const send = vi.fn(async () => results.shift()!);
    const result = await sendNarrativeRequest({
      ...opts, apiChain: [{ ...endpoint, apiKey: 'one\ntwo\nthree' }, backup],
    }, send);
    expect(send).toHaveBeenCalledTimes(3);
    expect(result.model).toBe('second');
    expect((await readNarrativeReply(result, opts)).reply).toBe('来自备用接口');
    expect(opts.timing.finish().attempts).toBe(3);
  });

  it('停止后不换接口，不把迟到的成功响应交给结算', async () => {
    const ac = new AbortController();
    const send = vi.fn(async () => { ac.abort(); return Response.json(reply); });
    await expect(sendNarrativeRequest({ ...options(ac), apiChain: [endpoint, endpoint] }, send))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('流式与非流式的正文、用量一致', async () => {
    const opts = { ...options(), useStream: true };
    const response = new Response('data: ' + JSON.stringify(reply) + '\n\ndata: [DONE]\n');
    const result = await sendNarrativeRequest(opts, async () => response);
    const received = await readNarrativeReply(result, opts);
    expect(received).toEqual({ reply: '门开了', raw: '门开了', aborted: false, usage: { prompt: 3, completion: 7, total: 10 } });
  });
});
