import { describe, expect, it, vi } from 'vitest';
import type { ApiConfig } from '../store/settingsStore';
import { directScene, attachImagesToLastUser, readNarrativeReply, sendNarrativeRequest } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';

it('把控制权留在玩家手中，只在发给模型的最后一条输入后说明，保留多模态与原行动',()=>{
  const marker={role:'system',content:'【行动边界】玩家作主'};
  const old={role:'user',content:'买一枚硬币'};
  const player={role:'user',content:'# 轮回乐园·开局\n天赋：辨弦'};
  const messages=[marker,old,{role:'system',content:'【MVU 随正文更新 · 当前回合】'},player];
  const direct=directScene(messages);
  expect(direct[1]).toBe(old);
  expect(direct.at(-1)?.content).toContain('让印记显示编号和附近的去处');
  expect(direct.at(-1)?.content).not.toContain('让别人的举动带出一件我可以介入的事');
  expect(direct.at(-1)?.content).toContain('第一步由我');
  expect(direct.at(-1)?.content).not.toContain('<UpdateVariable>');
  expect(player.content).not.toContain('旁白要求');
  const img=attachImagesToLastUser([marker,old],['a.png']);
  const parts=directScene(img).at(-1)?.content;
  expect(parts).toHaveLength(3);
  expect(parts?.[1]).toEqual({type:'image_url',image_url:{url:'a.png'}});
  expect(img.at(-1)?.content).toHaveLength(2);
  const ordinary=[old,player];
  expect(directScene(ordinary)).toBe(ordinary);
});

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
  it('变量要求只发给联合正文，跟随模型适配后的末条用户消息，图片、预填和历史原样保留', async () => {
    const source = attachImagesToLastUser([
      { role: 'system', content: '【行动边界】玩家作主' },
      { role: 'user', content: '上一轮' }, { role: 'assistant', content: '推开门。' },
      { role: 'user', content: '看看门外' }, { role: 'assistant', content: '门外' },
    ], ['data:image/png;base64,AA']);
    const original = JSON.stringify(source);
    for (const promptProfile of ['gemini', 'deepseek', 'off'] as const) {
      for (const jointMvu of [true, false]) {
        const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply));
        const jointMvuView = { 主角档案: { 性格详情: '', 种族详情: '', 编号: '隐藏资料', 原职业: '', _锁定: ['原职业'] } };
        await sendNarrativeRequest({ ...options(), outMessages: source, promptProfile, jointMvu, jointMvuView }, send);
        expect(send).toHaveBeenCalledTimes(1);
        const { messages } = JSON.parse(String(send.mock.calls[0][1]?.body));
        const last = messages.filter((m: { role: string }) => m.role === 'user').at(-1);
        const tail = typeof last.content === 'string' ? last.content : last.content.at(-1).text;
        expect(messages[1]).toEqual(source[1]);
        expect(messages[3].content[1]).toEqual(source[3].content[1]);
        expect(messages[4]).toEqual(source[4]);
        expect(JSON.stringify(messages).match(/<UpdateVariable>/g) ?? []).toHaveLength(jointMvu ? 1 : 0);
        expect(tail.includes('按独立结算的标准')).toBe(jointMvu);
        if (jointMvu) {
          expect(tail).toContain('本轮待核对：种族详情、性格详情。');
          expect(tail).not.toMatch(/隐藏资料|原职业/);
          for (const cue of ['/经历/-', '/限时状态/-', '剩余时长', '契约者动向', '/杂项/真相/-', '人物与世界',
            '任务进度', '已结算', '未选行动', '首次确认']) expect(tail).toContain(cue);
          expect(tail.indexOf('限时效果')).toBeLessThan(tail.indexOf('<JSONPatch>'));
          expect(tail).toContain('<JSONPatch>');
          expect(tail).toContain('[]');
          expect(tail).toContain('不要额外的结算标签');
        }
        expect(JSON.stringify(source)).toBe(original);
      }
    }
  });

  it.each([true, false])('分离推理和元数据，记录只接收正式文本，流式=%s', async useStream => {
    const capture = vi.fn();
    const raw = JSON.stringify({ choices: [{ message: { reasoning_content: '隐藏草稿', content: '门开了' } }] });
    const response = new Response(useStream ? 'data: ' + raw + '\ndata: [DONE]\n' : raw);
    const result = await readNarrativeReply({ response, model: 'test', protocol: 'openai' }, { ...options(), useStream, capture });
    expect(result).toMatchObject({ reply: '门开了', raw: useStream ? '门开了' : raw });
    expect(capture.mock.calls).toEqual([['门开了']]);
  });

  it.each([
    ['{"choices":[{"message":{"reasoning_content":"隐藏草稿","content":null}}]}', '仅返回推理'],
    ['{"error":{"message":"服务故障"},"thinking":"隐藏草稿"}', '服务故障'],
    ['{"reasoning_content":"隐藏草稿"', '完整的 JSON'],
  ])('非流式失败时不记录响应封装，分类为 %s', async (raw, problem) => {
    const capture = vi.fn();
    const response = new Response(raw);
    await expect(readNarrativeReply({ response, model: 'test', protocol: 'openai' }, { ...options(), capture }))
      .rejects.toThrow(problem);
    expect(capture).not.toHaveBeenCalled();
  });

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

  it('兼容接口的正文尊重显式思考档位，未选时保持原参数和输出长度', async () => {
    for (const effort of [undefined, 'low'] as const) {
      const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply));
      await sendNarrativeRequest({
        ...options(), apiChain: [{ ...endpoint, modelId: 'gemini-4-carbon', reasoningEffort: effort }],
      }, send);
      const body = JSON.parse(String(send.mock.calls[0][1]?.body));
      expect(body.reasoning_effort).toBe(effort);
      expect(body.max_tokens).toBe(60000);
    }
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
