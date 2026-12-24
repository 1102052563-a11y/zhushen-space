import { afterEach, describe, expect, it, vi } from 'vitest';
import { TurnManager } from './turnManager';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('回合管理', () => {
  afterEach(() => { localStorage.clear(); });

  it('首帧前失败或中途停止后保留回退点，明确确认后才接受新的行动', async () => {
    const manager = new TurnManager();
    await manager.run('send', async () => {
      await manager.generate(async () => {
        manager.beginTurn(2, 3);
        manager.stop();
      });
    });
    const reload = new TurnManager();
    reload.restoreInterrupted(2, 3);
    expect(reload.snapshot().unfinished?.phase).toBe('generation');
    expect(await reload.run('send', vi.fn())).toBe(false);
    expect(await reload.run('world', vi.fn())).toBe(false);
    expect(await reload.run('restore', vi.fn())).toBe(true);
    reload.acknowledge();
    expect(await reload.run('send', vi.fn())).toBe(true);
  });

  it('异常重启时识别结算阶段，不重放成功回合，也不把标志带入不同存档', async () => {
    const manager = new TurnManager();
    manager.beginTurn(7, 12);
    const work = deferred();
    const done = manager.settle([work.promise]);
    const recover = new TurnManager();
    recover.restoreInterrupted(7, 12);
    expect(recover.snapshot().unfinished?.phase).toBe('settlement');
    work.resolve();
    await done;
    const after = new TurnManager();
    after.restoreInterrupted(7, 12);
    expect(after.snapshot().unfinished).toBeUndefined();
    manager.beginTurn(8, 14);
    after.restoreInterrupted(8, 22);
    expect(after.snapshot().unfinished).toBeUndefined();
  });

  it('结算异常不会丢掉中断标志，阻止已经排队的发送覆盖回退点', async () => {
    const manager = new TurnManager();
    manager.beginTurn(2, 3);
    const arm = vi.fn();
    manager.settle([Promise.reject(Error('最终对账失败'))], arm);
    expect(await manager.waitForSettlement()).toBe(false);
    expect(arm).not.toHaveBeenCalled();
    expect(manager.snapshot().unfinished?.phase).toBe('settlement');
    expect(await manager.run('send', vi.fn())).toBe(false);
  });

  it('整轮恢复完成前阻止存档，提交后取消排队的发送，重载前保持锁定', async () => {
    const manager = new TurnManager();
    manager.beginTurn(2, 3);
    const recovering = deferred(), ready = deferred(), arm = vi.fn(), action = vi.fn();
    const done = manager.settle([Promise.reject(Error('写入失败'))], arm, async () => {
      recovering.resolve();
      await ready.promise;
      manager.restored();
    });
    const queued = manager.waitForSettlement();
    await recovering.promise;
    expect(manager.isSettling()).toBe(true);
    expect(await manager.run('save', action)).toBe(false);
    ready.resolve();
    await done;
    expect(await queued).toBe(false);
    expect(await manager.waitForSettlement()).toBe(false);
    expect(manager.busy).toBe(true);
    expect(await manager.run('send', action)).toBe(false);
    expect(arm).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    const reload = new TurnManager();
    reload.restoreInterrupted(2, 3);
    expect(reload.snapshot().unfinished).toBeUndefined();
  });

  it('首次异步准备到审核、生成、尾页写入结束前，拒绝重复发送和读档', async () => {
    const manager = new TurnManager();
    const prepare = deferred(), tail = deferred(), generated = deferred();
    const run = manager.run('send', async () => {
      await prepare.promise;
      await manager.generate(async () => '细纲');
      await manager.generate(async () => '正文');
      generated.resolve();
      await tail.promise;
    });
    const duplicate = vi.fn();
    expect(await manager.run('send', duplicate)).toBe(false);
    prepare.resolve();
    await generated.promise;
    expect(manager.snapshot().generating).toBe(false);
    expect(await manager.run('restore', duplicate)).toBe(false);
    expect(duplicate).not.toHaveBeenCalled();
    tail.resolve();
    expect(await run).toBe(true);
    expect(manager.busy).toBe(false);
  });

  it('准备异常、恢复异常都释放锁和请求，后续回合使用新信号', async () => {
    const manager = new TurnManager();
    const listener = vi.fn();
    const unsubscribe = manager.subscribe(listener);
    await expect(manager.run('recover', async () => {
      await manager.generate(async () => { throw Error('预设加载失败'); });
    })).rejects.toThrow('预设加载失败');
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    expect(manager.busy).toBe(false);
    expect(await manager.generate(async ac => ac.signal.aborted)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('暂停原因只属于当前请求', async () => {
    const reason = 'narrative-pause';
    const manager = new TurnManager();
    const wait = deferred();
    const result = manager.generate(async ac => { await wait.promise; return ac.signal.reason; });
    manager.stop(reason);
    const duplicate = vi.fn();
    await manager.generate(duplicate);
    expect(duplicate).not.toHaveBeenCalled();
    wait.resolve();
    expect(await result).toBe(reason);
    expect(await manager.generate(async ac => ac.signal.aborted)).toBe(false);
  });

  it('超时拒绝推进，关键阶段失败仍等收尾，迟到的旧回合不能提前放行', async () => {
    vi.useFakeTimers();
    try {
      const manager = new TurnManager();
      const first = deferred(), second = deferred();
      const old = manager.settle([first.promise, Promise.reject(Error('阶段失败'))]);
      const wait = manager.waitForSettlement();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await wait).toBe(false);
      expect(manager.isSettling()).toBe(true);
      manager.settle([second.promise]);
      first.resolve();
      await old;
      expect(manager.isSettling()).toBe(true);
      const next = manager.waitForSettlement();
      second.resolve();
      expect(await next).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('关键写入失败保留未完成标记，禁用存档和新行动，允许回退和加载旧档', async () => {
    const manager = new TurnManager(), wait = deferred();
    const save = vi.fn(), notify = vi.fn(), problem = Error('写入失败');
    manager.beginTurn(4, 9);
    const done = manager.settle([Promise.reject(problem), wait.promise], save, notify);
    expect(await manager.run('save', save)).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    wait.resolve();
    await done;
    expect(notify).toHaveBeenCalledExactlyOnceWith(problem);
    expect(manager.snapshot().unfinished).toMatchObject({ phase: 'settlement', turn: 4 });
    expect(await manager.run('save', save)).toBe(false);
    expect(await manager.run('send', vi.fn())).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(await manager.run('restore', async () => manager.acknowledge())).toBe(true);
    expect(await manager.run('save', save)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
  });

  it('停止全部也取消正在等待结算的新发送，下一次生成可正常重启', async () => {
    const manager = new TurnManager();
    const phase = deferred();
    const arm = vi.fn();
    manager.beginTurn(3, 5);
    manager.settle([phase.promise], arm);
    const wait = manager.waitForSettlement();
    manager.stopAll();
    phase.resolve();
    expect(await wait).toBe(false);
    expect(manager.allStopped).toBe(true);
    expect(arm).not.toHaveBeenCalled();
    expect(manager.snapshot().unfinished?.phase).toBe('settlement');
    manager.acknowledge();
    expect(await manager.waitForSettlement()).toBe(true);
    await manager.generate(async () => {});
    expect(manager.allStopped).toBe(false);
  });

  it('停止即退回排队发送和自动推进，后台请求迟迟不结束时仍保护回退点', async () => {
    vi.useFakeTimers();
    try {
      const manager = new TurnManager(), phase = deferred();
      manager.beginTurn(4, 9);
      const arm = vi.fn(), send = vi.fn(), automatic = vi.fn();
      const settlement = manager.settle([phase.promise], arm);
      const queued = manager.run('send', async () => { if (await manager.waitForSettlement()) send(); });
      const loop = manager.waitForSettlement(null).then(automatic);
      expect(manager.busy).toBe(true);
      manager.stopAll();
      await vi.advanceTimersByTimeAsync(0);
      expect(manager.busy).toBe(false);
      expect(automatic).toHaveBeenCalledExactlyOnceWith(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(manager.isSettling()).toBe(true);
      expect(await manager.run('save', vi.fn())).toBe(false);
      expect(await manager.waitForSettlement()).toBe(false);
      manager.resumePhases();
      phase.resolve();
      await Promise.all([settlement, queued, loop]);
      expect(manager.isSettling()).toBe(false);
      expect(manager.snapshot().unfinished?.phase).toBe('settlement');
      expect(send).not.toHaveBeenCalled();
      expect(arm).not.toHaveBeenCalled();
      manager.acknowledge();
      expect(await manager.run('send', async () => { await manager.generate(async () => send()); })).toBe(true);
      expect(send).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('上一笔失败恢复迟到，不会解除后来结算的屏障或放行存档', async () => {
    const manager = new TurnManager(), recovering = deferred(), ready = deferred(), next = deferred();
    const first = manager.settle([Promise.reject(Error('写入失败'))], undefined, async () => {
      recovering.resolve();
      await ready.promise;
    });
    const oldWait = manager.waitForSettlement();
    await recovering.promise;
    const second = manager.settle([next.promise]);
    const newWait = manager.waitForSettlement();
    ready.resolve();
    await first;
    expect(manager.isSettling()).toBe(true);
    expect(manager.snapshot().settling).toBe(true);
    expect(await manager.run('save', vi.fn())).toBe(false);
    next.resolve();
    await second;
    expect(await oldWait).toBe(false);
    expect(await newWait).toBe(true);
  });

  it('先前被替换的慢结算不能借后来已成功的结算放行', async () => {
    const manager = new TurnManager(), phase = deferred();
    const old = manager.settle([phase.promise]);
    const wait = manager.waitForSettlement(null);
    await manager.settle([]);
    phase.resolve();
    await old;
    expect(await wait).toBe(false);
    expect(await manager.waitForSettlement()).toBe(true);
  });

  it.each(['失败', '离开房间'])('没有单机中断记录时，联机结算%s也不应放行已排队的行动', async reason => {
    const manager = new TurnManager();
    const arm = vi.fn();
    const settlement = manager.settle(reason === '失败' ? [Promise.reject(Error('写入异常'))] : [],
      arm, undefined, () => reason !== '离开房间');
    expect(await manager.waitForSettlement()).toBe(false);
    await settlement;
    expect(arm).not.toHaveBeenCalled();
    expect(await manager.waitForSettlement()).toBe(true);
  });

  it('同号回合重新开始后，不执行旧结算的完成回调', async () => {
    const manager = new TurnManager(), arm = vi.fn(), phase = deferred();
    manager.beginTurn(3, 5);
    const settlement = manager.settle([phase.promise], arm);
    manager.beginTurn(3, 5);
    phase.resolve();
    await settlement;
    expect(arm).not.toHaveBeenCalled();
    expect(manager.snapshot().unfinished?.phase).toBe('generation');
  });
});
