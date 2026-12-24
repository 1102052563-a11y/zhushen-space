import { afterEach, describe, expect, it } from 'vitest';
import { apiDebugLog, DEBUG_LOG_MIB, useApiDebugLog } from './apiDebugLog';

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
