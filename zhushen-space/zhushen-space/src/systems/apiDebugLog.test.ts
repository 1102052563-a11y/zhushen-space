import { apiChatFallback } from './apiChat';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiDebugLog, DEBUG_LOG_MIB, normApiUsage, responseUsage, useApiDebugLog } from './apiDebugLog';

const calls = () => useApiDebugLog.getState().calls;
const text = '正文'.repeat(DEBUG_LOG_MIB * 1024 * 1024 / 12);
const push = (content: string) => apiDebugLog.push('测试', [{ role: 'user', content }]);

afterEach(() => {
  useApiDebugLog.getState().clear();
  useApiDebugLog.getState().setCapturing(true);
});

it('正文成功和中止都能记录分段时间，保留独立的 API 耗时和用量', () => {
  for (const aborted of [true, false]) {
    const id = push('输入');
    const timing = { prepareMs: 120, firstByteMs: 25, attempts: 1, totalMs: 200, aborted };
    expect(calls()[0].timing).toBeUndefined();
    apiDebugLog.finish(id, '内容', !aborted, undefined, { timing, usage: { prompt: 10 } });
    expect(calls()[0]).toMatchObject({
      timing, usage: { prompt: 10 }, ok: !aborted, pending: false, ms: expect.any(Number),
    });
  }
});

describe('调试日志文本预算', () => {
  it('分段和返回都计入预算，只淘汰整条历史，后到的回执不能恢复旧日志', () => {
    const old = push(text);
    const last = apiDebugLog.push('正文', [{ role: 'user', content: text }], [{ role: 'system', content: text, label: '分段' }]);
    expect(calls().map(c => c.id)).toEqual([last]);
    apiDebugLog.finish(old, '旧', true);
    expect(calls()[0].pending).toBe(true);
    const next = push('小');
    apiDebugLog.finish(last, text, true);
    expect(calls().map(c => c.id)).toEqual([next]);
  });
  it('超出预算的最新一条完整可见，保留回复及实际消耗，再次捕获时回收', () => {
    const huge = text.repeat(4);
    const id = push(huge);
    apiDebugLog.finish(id, '最终回复', true, undefined, { usage: { total: 123 }, attempt: 2 });
    expect(calls()[0].messages[0].content.length).toBe(huge.length);
    expect(calls()[0]).toMatchObject({ charsOut: 4, response: '最终回复', attempt: 2, usage: { total: 123 } });
    const small = push('测试');
    expect(calls().map(c => c.id)).toEqual([small]);
  });
  it('小请求最多保留 60 条，关闭捕获、清理和迟到的失败回执都不会增加日志', () => {
    for (let i = 0; i < 61; i++) push('小');
    expect(calls()).toHaveLength(60);
    const id = calls()[0].id;
    useApiDebugLog.getState().setCapturing(false);
    expect(push(text)).toBe(-1);
    useApiDebugLog.getState().clear();
    apiDebugLog.finish(id, '', false, '失败');
    expect(calls()).toEqual([]);
  });
});

describe('接口报告的用量明细', () => {
  it('只保留数值，兼容不同协议的命中和推理字段，显式零值不丢失', () => {
    expect(normApiUsage({ input_tokens: 10, output_tokens: 3,
      input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 2 },
      reasoning_content: '测试占位', extra: '不可写入' }))
      .toEqual({ prompt: 10, completion: 3, total: 13, cached: 0, reasoning: 2 });
    expect(normApiUsage({ input_tokens: 8, output_tokens: 4, cache_read_input_tokens: 6, cache_creation_input_tokens: 5 }))
      .toEqual({ prompt: 8, completion: 4, cached: 6, total: 12 });
    expect(normApiUsage({ prompt_cache_hit_tokens: 9, reasoning_tokens: 0 }))
      .toEqual({ cached: 9, reasoning: 0 });
    expect(normApiUsage({ prompt_cache_hit_tokens: '9', completion_tokens_details: { reasoning_tokens: -1 },
      cached_tokens: Infinity, total_tokens: null })).toBeUndefined();
  });

  it('先收到上游总计时保留原值，不将缓存与推理再加一遍', () => {
    const initial = responseUsage({ usage: { total_tokens: 170 } });
    const next = responseUsage({ usage: { input_tokens: 100, output_tokens: 50 } }, initial);
    const detail = responseUsage({ usageMetadata: { cachedContentTokenCount: 80, thoughtsTokenCount: 20 } }, next);
    expect(detail).toEqual({ prompt: 100, completion: 50, total: 170, cached: 80, reasoning: 20 });
    expect(responseUsage({}, detail)).toBe(detail);
  });

  it('分离变量流的重复尾包不累加，另一条 JSON 调用独立登记', async () => {
    const data = [
      { message: { usage: { input_tokens: 42, cache_read_input_tokens: 21 } } },
      { choices: [{ delta: { content: '变量' } }], usage: { output_tokens: 1 } },
      { choices: [], usage: { output_tokens: 9, completion_tokens_details: { reasoning_tokens: 4 } } },
      { choices: [], usage: { output_tokens: 9 } },
    ];
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(data.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } }))
      .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: '第二次' }] } }],
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 6, totalTokenCount: 41,
          cachedContentTokenCount: 18, thoughtsTokenCount: 5 } }));
    vi.stubGlobal('fetch', fetch);
    try {
      const api = { baseUrl: 'https://mock.test', apiKey: 'test', modelId: 'local', temperature: .5, maxTokens: 256, topP: 1 };
      const messages = [{ role: 'user', content: '检查计量' }];
      await apiChatFallback([api], messages, { label: 'MVU', requireContent: true });
      await apiChatFallback([{ ...api, protocol: 'gemini' }], messages, { label: '单次响应', requireContent: true });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(calls()).toHaveLength(2);
      expect(calls()[1]).toMatchObject({ label: 'MVU', response: '变量',
        usage: { prompt: 42, completion: 9, total: 51, cached: 21, reasoning: 4 } });
      expect(calls()[0]).toMatchObject({ label: '单次响应', response: '第二次',
        usage: { prompt: 30, completion: 6, total: 41, cached: 18, reasoning: 5 } });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
