import { expect, it, vi } from 'vitest';
import { NarrativeTimer } from './narrativeTiming';
import { TurnManager } from './turnManager';

it('正文收完、结算完成、操作锁释放分开记录，未成功和过期操作不补记', async () => {
  for (const state of ['成功', '失败', '过期']) {
    const timer = new NarrativeTimer();
    timer.request();
    timer.storyComplete();
    const marks = vi.fn();
    const turns = new TurnManager();
    await turns.run('send', async () => {
      turns.beginTurn(1, 1);
      const done = turns.settle([state === '失败' ? Promise.reject(Error('中断')) : Promise.resolve()]);
      timer.observeSettlement(turns, () => state !== '过期', marks);
      await done;
      expect(marks).toHaveBeenCalledTimes(state === '成功' ? 1 : 0);
    });
    expect(marks).toHaveBeenCalledTimes(state === '成功' ? 2 : 0);
    if (state === '成功') {
      expect(marks.mock.calls[0][0].variablesMs).toBeGreaterThanOrEqual(timer.finish().storyCompleteMs!);
      expect(marks.mock.calls[1][0].readyMs).toBeGreaterThanOrEqual(marks.mock.calls[0][0].variablesMs);
    }
  }
});
