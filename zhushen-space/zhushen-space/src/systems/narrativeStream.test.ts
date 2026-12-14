import { afterEach, describe, expect, it, vi } from 'vitest';
import { readNarrativeStream, updatePreview } from './narrativeStream';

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
