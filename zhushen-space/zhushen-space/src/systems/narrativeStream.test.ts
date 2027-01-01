import { afterEach, describe, expect, it, vi } from 'vitest';
import { narrativeUsage, readNarrativeStream, readNarrativeText, updatePreview } from './narrativeStream';
import { NarrativeTimer } from './narrativeTiming';

const encode = (s: string) => new TextEncoder().encode(s);
const frame = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n';

function setup() {
  vi.useFakeTimers();
  const abort = new AbortController();
  const preview = vi.fn();
  let source: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
  const result = readNarrativeStream(body, 'openai', abort.signal, preview);
  return { abort, preview, source: source!, result };
}

afterEach(() => vi.useRealTimers());

it('长时间无有效内容只更新状态，心跳不解除，恢复与关闭清理定时器', async()=>{
  vi.useFakeTimers();
  const abort = new AbortController(), onQuiet = vi.fn();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({start(c){stream=c;}});
  const data = readNarrativeStream(body,'openai',abort.signal,undefined,undefined,{onQuiet});
  await vi.advanceTimersByTimeAsync(30000);
  stream.enqueue(encode('data: {"choices":[{"delta":{"reasoning_content":"."}}]}\n'));
  await vi.advanceTimersByTimeAsync(30000);
  stream.enqueue(encode(': ping\n\ndata: {"usage":{"total_tokens":1234}}\n'));
  await vi.advanceTimersByTimeAsync(14990);
  expect(onQuiet).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(20);
  expect(onQuiet.mock.calls).toEqual([[true]]);
  stream.enqueue(encode(frame('风停了。')));
  await vi.advanceTimersByTimeAsync(20);
  expect(onQuiet.mock.calls).toEqual([[true],[false]]);
  stream.close();
  expect(await data).toMatchObject({accumulated:'风停了。',aborted:false});
  await vi.advanceTimersByTimeAsync(120000);
  expect(onQuiet).toHaveBeenCalledTimes(2);
});

describe('正文输入用量', () => {
  it('兼容单次 JSON 及多事件累计用量，输出片段计数按更新值覆盖', () => {
    expect(narrativeUsage({})).toBeUndefined();
    expect(narrativeUsage({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 170 } }))
      .toEqual({ prompt: 100, completion: 50, total: 170 });
    const start = narrativeUsage({ message: { usage: { input_tokens: 62, output_tokens: 1 } } });
    expect(narrativeUsage({ usage: { output_tokens: 30 } }, start)).toEqual({ prompt: 62, completion: 30, total: 92 });
  });
  it('分片更新只覆盖当前字段，多次收到明细也不重复计数', async () => {
    const raw = [
      { usage: { prompt_tokens: 90, prompt_tokens_details: { cached_tokens: 40 } } },
      { choices: [{ delta: { content: '正文' } }], usage: { completion_tokens: 5 } },
      { usage: { completion_tokens: 20, total_tokens: 110 } },
      { usage: { completion_tokens_details: { reasoning_tokens: 8 } } },
      { usage: { completion_tokens_details: { reasoning_tokens: 8 } } },
    ].map(row => 'data: ' + JSON.stringify(row) + '\n\n').join('') + 'data: [DONE]\n\n';
    const body = new ReadableStream<Uint8Array>({ start(c) {
      const bytes = encode(raw);
      for (let i = 0; i < bytes.length; i += 13) c.enqueue(bytes.slice(i, i + 13));
      c.close();
    } });
    const usage = vi.fn();
    const result = await readNarrativeStream(body, 'openai', new AbortController().signal, undefined, usage);
    expect(result.accumulated).toBe('正文');
    expect(usage).toHaveBeenLastCalledWith({ prompt: 90, completion: 20, total: 110, cached: 40, reasoning: 8 });
  });

  it('流末仅含用量的分片也能读取，正文保持原样', async () => {
    const body = new ReadableStream<Uint8Array>({ start(c) {
      c.enqueue(encode(frame('原文') + 'data: {"usage":{"prompt_tokens":10,"completion_tokens":5},"choices":[]}\ndata: [DONE]\n'));
      c.close();
    } });
    const usage = vi.fn();
    const result = await readNarrativeStream(body, 'openai', new AbortController().signal, undefined, usage);
    expect(result).toEqual({ accumulated: '原文', aborted: false });
    expect(usage).toHaveBeenCalledWith({ prompt: 10, completion: 5, total: 15 });
  });
});

describe('正文首包和推理信号', () => {
  it('首片不等换行，推理只通知一次，空分片不伪造推理，中止不补正文', async () => {
    vi.useFakeTimers();
    const timing = new NarrativeTimer();
    timing.request();
    const abort = new AbortController();
    const onReasoning = vi.fn();
    const preview = vi.fn();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    const result = readNarrativeStream(body, 'openai', abort.signal, preview, undefined, { timing, onReasoning });
    await vi.advanceTimersByTimeAsync(10);
    source.enqueue(encode('data: '));
    await vi.advanceTimersByTimeAsync(20);
    source.enqueue(encode('{"choices":[{"delta":{"reasoning_content":""}}]}\n: 心跳\n'));
    await vi.advanceTimersByTimeAsync(30);
    expect(onReasoning).not.toHaveBeenCalled();
    source.enqueue(encode('data: {"choices":[{"delta":{"reasoning_content":"内部"}}]}\n'.repeat(2)));
    await vi.advanceTimersByTimeAsync(40);
    abort.abort();
    const output = await result;
    expect(output).toEqual({ accumulated: '', aborted: true });
    expect(onReasoning.mock.calls).toEqual([[]]);
    expect(preview).not.toHaveBeenCalled();
    expect(timing.finish(output.aborted)).toEqual({
      attempts: 1, prepareMs: 0, firstByteMs: 10, reasoningMs: 60, totalMs: 100, aborted: true,
    });
  });

  it.each([
    ['openai', { choices: [{ delta: { reasoning: '内部', content: '雨' } }] }],
    ['anthropic', { type: 'content_block_delta', delta: { thinking: '内部', text: '雨' } }],
    ['gemini', { candidates: [{ content: { parts: [{ thought: true, text: '内部' }, { text: '雨' }] } }] }],
  ] as const)('%s 仅报告推理状态，混合分片保留正文及末包用量', async (protocol, event) => {
    vi.useFakeTimers();
    const timing = new NarrativeTimer();
    timing.request();
    const body = new Response('data: ' + JSON.stringify(event) + '\ndata: {"usage":{"total_tokens":27}}\ndata: [DONE]\n');
    const onReasoning = vi.fn();
    const usage = vi.fn();
    const result = await readNarrativeStream(body.body!, protocol, new AbortController().signal, undefined, usage, { timing, onReasoning });
    expect(result.accumulated).toBe('雨');
    expect(onReasoning.mock.calls).toEqual([[]]);
    expect(timing.finish()).toMatchObject({ reasoningMs: 0, reasoningEndMs: 0 });
    expect(usage).toHaveBeenCalledWith(expect.objectContaining({ total: 27 }));
  });

  it.each([
    ['openai', '{"choices":[{"delta":{"reasoning_content":"内部"}}]}', frame('正文')],
    ['gemini', '{"candidates":[{"content":{"parts":[{"thought":true,"text":"内部"}]}}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":"正文"}]}}]}\n'],
    ['anthropic', '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"内部"}}',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"正文"}}\n'],
  ] as const)('%s 以推理后首段正文计结束，心跳、空白、用量都不提前结束', async (protocol, thinking, content) => {
    vi.useFakeTimers();
    const timing = new NarrativeTimer();
    timing.request();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    const result = readNarrativeStream(body, protocol, new AbortController().signal, undefined, undefined, { timing });
    await vi.advanceTimersByTimeAsync(30);
    source.enqueue(encode('data: ' + thinking + '\n'));
    await vi.advanceTimersByTimeAsync(20);
    source.enqueue(encode(': ping\ndata: {"usage":{"total_tokens":10}}\n' + frame(' ')));
    await vi.advanceTimersByTimeAsync(50);
    source.enqueue(encode(content));
    await vi.advanceTimersByTimeAsync(10);
    source.close();
    expect((await result).accumulated.trim()).toBe('正文');
    expect(timing.finish()).toMatchObject({ reasoningMs: 30, reasoningEndMs: 100, totalMs: 110 });
  });

  it('Anthropic 以对应推理块的结束事件计时，忽略其他块的结束事件', async () => {
    vi.useFakeTimers();
    const timing = new NarrativeTimer();
    timing.request();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    const result = readNarrativeStream(body, 'anthropic', new AbortController().signal, undefined, undefined, { timing });
    source.enqueue(encode('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n'));
    await vi.advanceTimersByTimeAsync(10);
    source.enqueue(encode('data: {"type":"content_block_stop","index":1}\n'));
    await vi.advanceTimersByTimeAsync(30);
    source.enqueue(encode('data: {"type":"content_block_stop","index":0}\n'));
    await vi.advanceTimersByTimeAsync(60);
    source.enqueue(encode('data: {"type":"content_block_delta","index":2,"delta":{"text":"正文"}}\n'));
    source.close();
    expect((await result).accumulated).toBe('正文');
    expect(timing.finish()).toMatchObject({ reasoningMs: 0, reasoningEndMs: 40, totalMs: 100 });
  });

  it.each([frame('直接正文'), 'data: {"choices":[{"delta":{"reasoning":"内部"}}]}\n'])('直接回复或仅收到推理后断流均不推断推理结束', async input => {
    const timing = new NarrativeTimer();
    timing.request();
    const body = new Response(input + 'data: [DONE]\n');
    await readNarrativeStream(body.body!, 'openai', new AbortController().signal, undefined, undefined, { timing });
    expect(timing.finish().reasoningEndMs).toBeUndefined();
  });

  it('收到正文后才到的推理不会覆盖预览状态', async () => {
    const body = new Response(frame('正文') + 'data: {"choices":[{"delta":{"reasoning":"内部"}}]}\n');
    const onReasoning = vi.fn();
    const result = await readNarrativeStream(body.body!, 'openai', new AbortController().signal, undefined, undefined, { onReasoning });
    expect(result.accumulated).toBe('正文');
    expect(onReasoning).not.toHaveBeenCalled();
  });

  it('非流式按首个数据块计时，跨块字符仍正确解码，无推理不补推理时间', async () => {
    vi.useFakeTimers();
    const timing = new NarrativeTimer();
    timing.request();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    const text = readNarrativeText(new Response(body), timing);
    const bytes = encode('雨🌍');
    await vi.advanceTimersByTimeAsync(15);
    source.enqueue(bytes.slice(0, 2));
    await vi.advanceTimersByTimeAsync(100);
    source.enqueue(bytes.slice(2));
    source.close();
    await expect(text).resolves.toBe('雨🌍');
    timing.visible();
    expect(timing.finish()).toEqual({
      attempts: 1, prepareMs: 0, firstByteMs: 15, visibleMs: 115, totalMs: 115, aborted: false,
    });
  });

  it('非流式空响应不计首包，连接中止沿用原始错误', async () => {
    const timing = new NarrativeTimer();
    timing.request();
    await expect(readNarrativeText(new Response(null), timing)).resolves.toBe('');
    const error = new DOMException('已取消', 'AbortError');
    const body = new ReadableStream<Uint8Array>({ start(c) { c.error(error); } });
    await expect(readNarrativeText(new Response(body), timing)).rejects.toBe(error);
    expect(timing.finish(true).firstByteMs).toBeUndefined();
  });
});

describe('正文流预览', () => {
  it('密集分片 100ms 只展示一次，完整结果含未换行的最后一条，结算后无迟到预览', async () => {
    const { source, preview, result } = setup();
    const parts = Array.from({ length: 200 }, (_, i) => '第' + i + '行\n');
    source.enqueue(encode(frame('开头🌍')));
    await vi.advanceTimersByTimeAsync(1);
    expect(preview).toHaveBeenLastCalledWith('开头🌍');
    for (const part of parts) source.enqueue(encode(frame(part)));
    await vi.advanceTimersByTimeAsync(90);
    expect(preview).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10);
    expect(preview).toHaveBeenLastCalledWith('开头🌍' + parts.join(''));
    source.enqueue(encode(frame('下一页') + frame('尾句').trimEnd()));
    source.close();
    await expect(result).resolves.toEqual({ accumulated: '开头🌍' + parts.join('') + '下一页尾句', aborted: false });
    await vi.runAllTimersAsync();
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it('停止时保留已读部分，取消待处理预览，即使服务端迟迟不关闭', async () => {
    const { abort, source, preview, result } = setup();
    source.enqueue(encode(frame('一')));
    await vi.advanceTimersByTimeAsync(2);
    source.enqueue(encode(frame('二')));
    await vi.advanceTimersByTimeAsync(2);
    abort.abort();
    await expect(result).resolves.toEqual({ accumulated: '一二', aborted: true });
    await vi.runAllTimersAsync();
    expect(preview.mock.calls).toEqual([['一']]);
  });

  it('连接异常会取消展示计时，并向调用方报告失败', async () => {
    const { source, preview, result } = setup();
    source.enqueue(encode(frame('a')));
    await vi.advanceTimersByTimeAsync(2);
    source.enqueue(encode(frame('b')));
    await vi.advanceTimersByTimeAsync(2);
    source.error(new Error('连接中断'));
    await expect(result).rejects.toThrow('连接中断');
    await vi.runAllTimersAsync();
    expect(preview.mock.calls).toEqual([['a']]);
  });

  it('多协议分片、心跳和语法错误不会混入正文', async () => {
    const signal = new AbortController().signal;
    const anthropic = new Response('event: test\n: 心跳\ndata: {坏数据}\ndata: {"type":"content_block_delta","delta":{"text":"雨"}}');
    const gemini = new Response('{"candidates":[{"content":{"parts":[{"thought":true,"text":"内部"},{"text":"雪"}]}}]}\n');
    expect((await readNarrativeStream(anthropic.body!, 'anthropic', signal)).accumulated).toBe('雨');
    expect((await readNarrativeStream(gemini.body!, 'gemini', signal)).accumulated).toBe('雪');
  });
});

describe('楼层更新', () => {
  it('直接命中末条，历史楼层保持引用，内容未变化不产生新列表', () => {
    const readId = vi.fn(() => 1);
    const history = { get id() { return readId(); }, content: '历史' };
    const current = { id: 2, content: '旧', think: '思考', images: ['头像'] };
    const prior = [history, current];
    const next = updatePreview(prior, 2, '新');
    expect(next[0]).toBe(history);
    expect(readId).not.toHaveBeenCalled();
    expect(next[1]).toEqual({ id: 2, content: '新', think: undefined, images: ['头像'] });
    expect(prior[1].content).toBe('旧');
    expect(updatePreview(next, 2, '新')).toBe(next);
  });

  it('并发追加消息时正确更新原楼层，已删除的楼层不会重建', () => {
    const prior = [{ id: 2, content: '旧' }, { id: 3, content: '系统' }];
    const next = updatePreview(prior, 2, '新');
    expect(next[1]).toBe(prior[1]);
    expect(next[0].content).toBe('新');
    expect(updatePreview(next, 9, '不存在')).toBe(next);
  });
});

it('分片末尾的连续数字属于 MVU 原始操作，不能按复读折叠', async () => {
  const { source, result } = setup();
  const a = '收到款项。<UpdateVariable><Analysis>Income</Analysis><JSONPatch>[{"op":"delta","path":"/主角/乐园币","value":11111111';
  const b = '}]</JSONPatch></UpdateVariable>';
  source.enqueue(encode(frame(a) + frame(b)));
  source.close();
  expect((await result).accumulated).toBe(a + b);
});
