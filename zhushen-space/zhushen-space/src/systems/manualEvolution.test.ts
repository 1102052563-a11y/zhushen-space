import { describe, expect, it, vi } from 'vitest';
import { StateTransactionError } from './stateTransactionCore';
import {
  canRetryChange, countNarrativeFloors, floorRange, ManualBatches, manualPhases, runManualPhase, selectNarrativeFloors,
  type ManualPhase, type ManualProgress, type ManualRunners,
} from './manualEvolution';

function messages() {
  return [
    { id: 1, role: 'system' as const, content: '公告' },
    { id: 2, role: 'assistant' as const, content: '甲', images: ['忽略'] },
    { id: 5, role: 'assistant' as const, content: '' },
    { id: 6, role: 'user' as const, content: '行动' },
    { id: 8, role: 'assistant' as const, content: '乙' },
    { id: 9, role: 'assistant' as const, content: '丙' },
  ];
}

function setup(key: ManualPhase = 'misc') {
  const run = vi.fn(async (..._args: unknown[]) => {});
  const runners: ManualRunners = {
    item: run, player: run, npc: run, pet: run, faction: run, territory: run, team: run,
    cosmos: run, misc: run,
  };
  const progress: ManualProgress[] = [];
  const tasks = new ManualBatches(value => progress.push(value));
  const batch = { key, range: floorRange(3, '1', '3', '2'), extra: '', current: () => true, runners };
  return { run, tasks, batch, progress };
}

function pause() {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  return { resume, wait };
}

describe('按正文楼层选择范围', () => {
  it('只统计有内容的 AI 楼层，空历史不派发', async () => {
    expect(countNarrativeFloors(messages())).toBe(3);
    const { tasks, batch, run, progress } = setup();
    const range = floorRange(0, '1', '1', '1');
    expect(range).toMatchObject({ span: 0, times: 0 });
    await tasks.run([], { ...batch, range });
    expect(run).not.toHaveBeenCalled();
    expect(progress).toEqual([]);
  });

  it('起止可颠倒或缺省，批次大小限制在选区内', () => {
    expect(floorRange(6, '7', '2.2', '1.6')).toEqual({ total: 6, lo: 2, hi: 6, span: 5, step: 2, times: 3 });
    expect(floorRange(6, '', '', '999')).toMatchObject({ lo: 1, hi: 6, step: 6, times: 1 });
    expect(floorRange(6, '-1', 'bad', '-1')).toMatchObject({ lo: 1, hi: 6, step: 1, times: 6 });
  });

  it('从头或尾筛选都按旧到新排序，只保留选中的正文与 id', () => {
    const expected = [{ id: 2, content: '甲' }, { id: 8, content: '乙' }, { id: 9, content: '丙' }];
    for (let i = 1; i <= 3; i++) for (let j = i; j <= 3; j++) {
      const range = floorRange(3, String(i), String(j), '1');
      expect(selectNarrativeFloors(messages(), range)).toEqual(expected.slice(i - 1, j));
    }
  });

  it('已知总数，重算最新一层无需再次遍历历史', () => {
    const rows = new Array<ReturnType<typeof messages>[number]>(10000);
    rows[9999] = messages()[5];
    Object.defineProperty(rows, 9998, { get() { throw new Error('不应读取之前的楼层'); } });
    expect(selectNarrativeFloors(rows, floorRange(10000, '10000', '10000', '1'))).toEqual([{ id: 9, content: '丙' }]);
  });
});

describe('手动演化', () => {
  it('菜单与记录共用调用规则，强制演化只传给支持它的阶段', async () => {
    expect(manualPhases.filter(p => canRetryChange(p.key)).map(p => p.key)).toEqual(['item', 'player', 'npc', 'misc']);
    expect(canRetryChange('toString')).toBe(false);
    const { batch } = setup();
    for (const { key } of manualPhases) {
      const run = vi.fn(async (..._args: unknown[]) => {});
      await runManualPhase({ ...batch.runners, [key]: run }, key, '正文');
      const args = key === 'item' ? ['正文'] : ['正文', key === 'misc' ? undefined : true];
      expect(run.mock.lastCall).toEqual(args);
    }
  });

  it('按序等待每批，额外要求追加到末尾，杂项总结使用批内最后一楼的 id', async () => {
    const rows = messages();
    const { tasks, batch, run, progress } = setup();
    const first = pause();
    run.mockReturnValueOnce(first.wait);
    const finished = tasks.run(rows, { ...batch, extra: '  留意天气  ' });
    rows[5].content = '执行中修改';
    expect(run).toHaveBeenCalledTimes(1);
    first.resume();
    await finished;
    const suffix = '\n\n【本次手动更新·玩家额外要求（请在更新该变量时优先遵循）】：留意天气';
    expect(run.mock.calls).toEqual([['甲\n\n乙' + suffix, 8, { body: '甲\n\n乙', single: false }],
      ['丙' + suffix, 9, { body: '丙', single: false }]]);
    expect(progress).toEqual([{ misc: { cur: 1, total: 2 } }, { misc: { cur: 2, total: 2 } }, {}]);
  });

  it('普通失败跳过该批，事务失败终止并交给上层提示', async () => {
    const { tasks, batch, run, progress } = setup('npc');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      run.mockRejectedValueOnce(new Error('超时'));
      await tasks.run(messages(), batch);
      expect(run.mock.calls).toEqual([['甲\n\n乙', true], ['丙', true]]);
      const failure = new StateTransactionError('NPC', Error('写入失败'), []);
      run.mockClear().mockRejectedValueOnce(failure);
      await expect(tasks.run(messages(), batch)).rejects.toBe(failure);
      expect(run).toHaveBeenCalledTimes(1);
      expect(progress.at(-1)).toEqual({});
    } finally { warn.mockRestore(); }
  });

  it('世界或回合变化后丢弃旧错误并取消后续批次', async () => {
    const { tasks, batch, run, progress } = setup();
    let active = true;
    run.mockImplementationOnce(async () => {
      active = false;
      throw new StateTransactionError('杂项', '旧任务', []);
    });
    await tasks.run(messages(), { ...batch, current: () => active });
    expect(run).toHaveBeenCalledTimes(1);
    expect(progress.at(-1)).toEqual({});
  });

  it('同一阶段禁止重复提交，不同阶段各自保有进度', async () => {
    const { tasks, batch, run, progress } = setup();
    const first = pause();
    run.mockReturnValueOnce(first.wait);
    const finished = tasks.run(messages(), batch);
    await tasks.run(messages(), batch);
    expect(run).toHaveBeenCalledTimes(1);
    await tasks.run(messages(), { ...batch, key: 'npc' });
    expect(progress[2]).toEqual({ misc: { cur: 1, total: 2 }, npc: { cur: 2, total: 2 } });
    expect(progress.at(-1)).toEqual({ misc: { cur: 1, total: 2 } });
    first.resume();
    await finished;
    expect(progress.at(-1)).toEqual({});
  });

  it('停止后立即重开同一阶段，旧请求不会继续执行或清除新进度', async () => {
    const { tasks, batch, run, progress } = setup();
    const first = pause(), next = pause();
    run.mockReturnValueOnce(first.wait).mockReturnValueOnce(next.wait);
    const old = tasks.run(messages(), batch);
    tasks.reset();
    expect(progress.at(-1)).toEqual({});
    const fresh = tasks.run(messages(), batch);
    first.resume();
    await old;
    expect(run).toHaveBeenCalledTimes(2);
    expect(progress.at(-1)).toEqual({ misc: { cur: 1, total: 2 } });
    next.resume();
    await fresh;
    expect(run).toHaveBeenCalledTimes(3);
    expect(progress.at(-1)).toEqual({});
  });
});
