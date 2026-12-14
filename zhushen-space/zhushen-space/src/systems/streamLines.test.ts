import { describe, expect, it, vi } from 'vitest';
import { readStreamLines } from './streamLines';

const encode = (s: string) => new TextEncoder().encode(s);

describe('模型响应分行', () => {
  it('逐字节切开 UTF-8、CRLF、空行和无行尾的末条，保留内容及原始响应', async () => {
    const raw = 'data: 第一行🌠\r\n\r\nevent: tick\rdata: 末尾\n最后一条';
    const body = new ReadableStream<Uint8Array>({ start(c) {
      for (const byte of encode(raw)) c.enqueue(Uint8Array.of(byte));
      c.close();
    } });
    const lines: string[] = [];
    const chunks: string[] = [];
    await readStreamLines(body, { onLine: s => lines.push(s), onChunk: s => chunks.push(s) });
    expect(lines).toEqual(['data: 第一行🌠', 'event: tick', 'data: 末尾', '最后一条']);
    expect(chunks.join('')).toBe(raw);
    expect(body.locked).toBe(false);
  });

  it.each(['data: [DONE]', '[DONE]'])('识别跨块的 %s 并主动释放长连接，忽略之后的数据', async marker => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel, start(c) {
      c.enqueue(encode('data: {"text":"[DONE]"}\n' + marker.slice(0, -2)));
      c.enqueue(encode(marker.slice(-2) + '\ndata: 不属于本次响应\n'));
    } });
    const lines: string[] = [];
    const raw: string[] = [];
    await readStreamLines(body, { onLine: s => lines.push(s), onChunk: s => raw.push(s) });
    expect(lines).toEqual(['data: {"text":"[DONE]"}']);
    expect(raw.join('')).not.toContain('不属于本次响应');
    expect(cancel).toHaveBeenCalledWith('done');
    expect(body.locked).toBe(false);
  });

  it('用户停止立即中断当前分片，不再解析后续行', async () => {
    const abort = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel, start(c) { c.enqueue(encode('1\n2\n')); } });
    const onLine = vi.fn(() => abort.abort());
    await expect(readStreamLines(body, { signal: abort.signal, onLine })).rejects.toMatchObject({ name: 'AbortError' });
    expect(onLine).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(undefined);
    expect(body.locked).toBe(false);
  });

  it('回调报错仍释放 reader，并保留报错原因', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel, start(c) { c.enqueue(encode('data: test\n')); } });
    await expect(readStreamLines(body, { onLine() { throw new Error('中断解析'); } })).rejects.toThrow('中断解析');
    expect(cancel).toHaveBeenCalledWith(undefined);
    expect(body.locked).toBe(false);
  });
});
