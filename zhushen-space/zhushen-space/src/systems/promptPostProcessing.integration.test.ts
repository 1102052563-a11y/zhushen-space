import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiConfig } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { attachImagesToLastUser, sendNarrativeRequest } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';

const endpoint: ApiConfig = {
  baseUrl: 'https://primary.invalid/v1', apiKey: 'mock', modelId: 'first',
  maxTokens: 4096, temperature: 0.6, topP: 0.9,
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('提示词后处理与实际接口请求', () => {
  it('主接口压成单条后，独立变量纠错仍能使用原始系统消息', async () => {
    const messages = [{ role: 'system', content: '更新规则' }, { role: 'user', content: '结算' }];
    const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      choices: [{ message: { content: '输出' }, finish_reason: 'stop' }],
    }));
    vi.stubGlobal('fetch', send);
    let prepared: typeof messages = [];
    let preview: typeof messages = [];
    await apiChatFallback([{ ...endpoint, promptPostProcessing: 'single' }], messages,
      { onPrepared: source => { prepared = [...source]; }, onInput: rows => { preview = [...rows]; } });
    await apiChatFallback([{ ...endpoint, modelId: 'repair', promptPostProcessing: 'strict' }], prepared);
    const [first, repair] = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(first.messages).toEqual([{ role: 'user', content: '更新规则\n\n结算' }]);
    expect(preview).toEqual(first.messages);
    expect(repair.messages).toEqual(messages);
  });

  it('正文换密钥不重复处理，切换接口时用原始图文重新生成该接口的消息和 MVU 要求', async () => {
    const messages = attachImagesToLastUser([
      { role: 'system', content: '场景设定' },
      { role: 'assistant', content: '眼前是石门。' },
      { role: 'system', content: '门上有刻痕。' },
      { role: 'user', content: '查看刻痕' },
    ], ['data:image/png;base64,AA']);
    const original = structuredClone(messages);
    const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({}))
      .mockResolvedValueOnce(new Response('限流', { status: 429 }))
      .mockResolvedValueOnce(new Response('不可用', { status: 503 }));

    const result = await sendNarrativeRequest({
      apiChain: [
        { ...endpoint, apiKey: 'first-key\nsecond-key', promptPostProcessing: 'single' },
        { ...endpoint, baseUrl: 'https://backup.invalid/v1', modelId: 'second', promptPostProcessing: 'strict' },
      ],
      outMessages: messages, promptProfile: 'off', jointMvu: true, useStream: false,
      signal: new AbortController().signal, timing: new NarrativeTimer(),
    }, send);

    expect(result.model).toBe('second');
    expect(send).toHaveBeenCalledTimes(3);
    const [first, retry, backup] = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(retry).toEqual(first);
    expect(first.messages).toEqual([{ role: 'user', content: expect.any(Array) }]);
    expect(backup.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(backup.messages[0]).toEqual(original[0]);
    expect(backup.messages[2]).toEqual(original[1]);
    for (const body of [first, backup]) {
      expect(body).not.toHaveProperty('promptPostProcessing');
      const content = JSON.stringify(body.messages.at(-1).content);
      expect(content).toMatch(/门上有刻痕。.*查看刻痕.*data:image\/png;base64,AA.*<UpdateVariable>.*<JSONPatch>/);
      expect(JSON.stringify(body.messages).match(/<UpdateVariable>/g)).toHaveLength(1);
    }
    expect(messages).toEqual(original);
  });

  it('技能树回退到 Gemini 后使用该接口的单条消息设置，联网工具仍按模型自动选择', async () => {
    const messages = [
      { role: 'system', content: '技能资料' },
      { role: 'assistant', content: '已有技能' },
      { role: 'system', content: '参考设定' },
      { role: 'user', content: '设计分支' },
    ];
    const extra = { tools: [{ google_search: {} }] };
    const original = structuredClone({ messages, extra });
    const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      candidates: [{ content: { parts: [{ text: '新分支' }] } }],
    })).mockResolvedValueOnce(new Response('不可用', { status: 503 }));
    vi.stubGlobal('fetch', send);

    const reply = await apiChatFallback([
      { ...endpoint, modelId: 'deepseek-chat', promptPostProcessing: 'semi' },
      { ...endpoint, baseUrl: 'https://backup.invalid', protocol: 'gemini', modelId: 'gemini-3.8-flash', promptPostProcessing: 'single' },
    ], messages, { promptTask: 'skillTreePlan', extra });

    expect(reply.content).toBe('新分支');
    expect(send).toHaveBeenCalledTimes(2);
    const [first, backup] = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(first.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'assistant', 'user']);
    expect(first.messages.at(-1).content).toMatch(/参考设定[\s\S]*设计分支/);
    expect(first).not.toHaveProperty('tools');
    expect(backup.tools).toEqual(original.extra.tools);
    expect(backup).not.toHaveProperty('systemInstruction');
    expect(backup.contents).toEqual([{ role: 'user', parts: expect.any(Array) }]);
    expect(JSON.stringify(backup.contents)).toMatch(/技能资料.*已有技能.*参考设定.*设计分支.*<task>/);
    expect({ messages, extra }).toEqual(original);
  });
});
