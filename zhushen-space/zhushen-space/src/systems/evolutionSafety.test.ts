import { describe, expect, it, vi } from 'vitest';
import { hasEvolutionOutput, retryNpcEvolution, runNpcQueue } from './evolutionSafety';
import { StateTransactionError } from './stateTransactionCore';

describe('NPC 调度', () => {
  const result = '<state></state>';
  it('模型明确输出空块才算无变化，截断、空回复及无关文字均不算完成', () => {
    expect(hasEvolutionOutput(result)).toBe(true);
    expect(hasEvolutionOutput('<upstore />')).toBe(true);
    expect(hasEvolutionOutput('<自述 id="C1">我是他。</自述>')).toBe(true);
    for (const raw of ['<state>半截指令', '正在考虑', '']) expect(hasEvolutionOutput(raw)).toBe(false);
  });
  it('瞬时错误按配置重试，取消、永久错误和缺少正式内容不重试', async () => {
    const retry = vi.fn().mockRejectedValueOnce(new Error('HTTP 503')).mockResolvedValue(result);
    await expect(retryNpcEvolution(retry, 2, () => true)).resolves.toBe(result);
    expect(retry).toHaveBeenCalledTimes(2);
    for (const error of [new Error('HTTP 400'), new Error('HTTP 401'), new DOMException('停止', 'AbortError'), new Error('模型仅返回推理')]) {
      const run = vi.fn().mockRejectedValue(error);
      await expect(retryNpcEvolution(run, 2, () => true)).rejects.toBe(error);
      expect(run).toHaveBeenCalledOnce();
    }
  });
  it('来源回合已过期时拒绝迟到回复，不重试也不领取后续目标', async () => {
    let valid = true;
    const request = vi.fn(async () => { valid = false; return result; });
    const write = vi.fn();
    const summary = await runNpcQueue(['C1', 'C2'], 1, () => valid, async () => {
      await retryNpcEvolution(request, 2, () => valid);
      write();
    });
    expect(request).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    expect(summary.success).toBe(0);
  });
  it('空位及时分配，失败目标单列，不把整轮标成成功', async () => {
    const started: string[] = [];
    let release!: () => void;
    const first = new Promise<void>(resolve => { release = resolve; });
    const done = runNpcQueue(['C1', 'C2', 'C3'], 2, () => true, async id => {
      started.push(id);
      if (id === 'C1') await first;
      if (id === 'C2') throw new Error('失败');
    });
    await vi.waitFor(() => expect(started).toEqual(['C1', 'C2', 'C3']));
    release();
    expect(await done).toEqual({ success: 2, failed: ['C2'] });
  });

  it('事务失败停止派发，其他在途目标失去写权限，全部退出后才把原始错误交给屏障', async () => {
    const failure = new StateTransactionError('重点演化', new Error('档案失败'), []);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let writable!: () => boolean;
    const events: string[] = [];
    const queue = runNpcQueue(['C1', 'C2', 'C3'], 2, () => true, async (id, mayWrite) => {
      events.push(id);
      if (id === 'C2') throw failure;
      writable = mayWrite;
      await pending;
      if (mayWrite()) events.push('越界写入');
      events.push('结束');
    }).catch(error => { events.push('屏障'); return error; });
    await vi.waitFor(() => expect(writable()).toBe(false));
    expect(events).toEqual(['C1', 'C2']);
    release();
    expect(await queue).toBe(failure);
    expect(events).toEqual(['C1', 'C2', '结束', '屏障']);
  });
});
