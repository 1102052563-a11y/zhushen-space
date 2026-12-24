import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TASK_LOG_KEY, decodeTaskLog } from './modelTaskLog';
import { gameStorageKeys } from './storageKeys';

const saved = () => localStorage.getItem(TASK_LOG_KEY);
async function open(desktop = true) {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('isTauri', desktop);
  return import('./modelTasks');
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('桌面 AI 运行日志', () => {
  it('重启后可区分主动暂停、取消与意外中断，筛选导出不混入其他任务', async () => {
    const { beginModelTask } = await open();
    beginModelTask('narrative').finish('paused');
    beginModelTask('narrative').finish('cancelled');
    beginModelTask('background');
    window.dispatchEvent(new Event('pagehide'));
    const { modelTasks } = await open();
    const rows = modelTasks.snapshot();
    expect(rows.map(t => t.stage)).toEqual(['interrupted', 'cancelled', 'paused']);
    const result = decodeTaskLog(modelTasks.exportHistory(rows.filter(t => t.stage === 'paused')));
    expect(result).toMatchObject([{ kind: 'narrative', stage: 'paused', cancellable: false }]);
  });
  it('中断恢复只生成历史，不重发请求或恢复取消回调，计时不包含离线时长', async () => {
    const first = await open();
    const cancel = vi.fn();
    const createdAt = Date.now();
    const task = first.beginModelTask('background', cancel, 'NPC演化 敏感人物名');
    task.attempt();
    vi.advanceTimersByTime(400);
    task.stage('running');
    vi.advanceTimersByTime(125);
    task.stage('receiving');
    vi.advanceTimersByTime(500);
    window.dispatchEvent(new Event('lunhui:close'));
    vi.advanceTimersByTime(100_000);
    const next = await open();
    expect(next.modelTasks.snapshot()).toMatchObject([{
      id: task.id, stage: 'interrupted', category: 'NPC演化', attempts: 1, cancellable: false,
      createdAt, endedAt: createdAt + 1025, created: 0, started: 400, firstByte: 525, ended: 1025,
    }]);
    next.modelTasks.cancel(task.id);
    expect(cancel).not.toHaveBeenCalled();
    const following = next.beginModelTask('narrative');
    expect(following.id).toBeGreaterThan(task.id);
    following.finish('completed');
    window.dispatchEvent(new Event('pagehide'));
    const latest = await open();
    expect(latest.modelTasks.snapshot().map(t => t.stage)).toEqual(['completed', 'interrupted']);
  });

  it('首次入队即落盘，合并密集状态，清空会取消旧写入并保留活动任务', async () => {
    const { modelTasks, beginModelTask } = await open();
    const spy = vi.spyOn(localStorage, 'setItem');
    const live = beginModelTask('narrative');
    expect(decodeTaskLog(saved())).toMatchObject([{ id: live.id, stage: 'interrupted' }]);
    for (let i = 0; i < 110; i++) {
      const task = beginModelTask('auxiliary');
      task.attempt();
      task.stage('running');
      task.finish('completed');
    }
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(260);
    expect(spy).toHaveBeenCalledTimes(2);
    const rows = decodeTaskLog(saved());
    expect(rows).toHaveLength(100);
    expect(rows.slice(0, 2)).toMatchObject([{ id: live.id }, { id: live.id + 110, stage: 'completed' }]);
    live.attempt();
    modelTasks.clearHistory();
    expect(decodeTaskLog(saved())).toMatchObject([{ id: live.id, attempts: 1 }]);
    live.finish('cancelled');
    modelTasks.clearHistory();
    vi.advanceTimersByTime(2000);
    expect(saved()).toBeNull();
    expect(modelTasks.snapshot()).toHaveLength(0);
    expect(gameStorageKeys).not.toContain(TASK_LOG_KEY);
  });

  it('仅导出筛选后的已结束任务，拒绝标签、凭据、外部对象、未知字段和重复编号', async () => {
    const { modelTasks, beginModelTask } = await open();
    const failed = beginModelTask('background', undefined, '主角演化 用户原文 https://example.test/?key=私钥');
    failed.attempt();
    failed.attempt();
    failed.finish('failed');
    beginModelTask('narrative').finish('completed');
    beginModelTask('auxiliary');
    window.dispatchEvent(new Event('pagehide'));
    expect(saved()).not.toMatch(/用户原文|example|私钥/);
    const selected = modelTasks.snapshot().filter(t => t.stage !== 'completed');
    const exported = modelTasks.exportHistory(selected.map(t => ({ ...t, category: '私钥' })));
    const records = JSON.parse(exported).records;
    expect(records).toMatchObject([{ id: failed.id, attempts: 2, category: '主角演化', stage: 'failed' }]);
    const row = records[0];
    localStorage.setItem(TASK_LOG_KEY, JSON.stringify({ schema: 1, records: [
      null, { ...row, id: -2 }, { ...row, waitMs: -2 }, { ...row, firstByteMs: 0 },
      { ...row, stage: '私钥' }, { ...row, kind: '私钥' }, { ...row, attempts: '私钥' },
      { ...row, category: '主角演化 私钥', url: 'https://example.test', prompt: '用户原文', cancellable: true }, row,
    ] }));
    const restored = (await open()).modelTasks;
    expect(restored.snapshot()).toMatchObject([{ category: undefined, cancellable: false, stage: 'failed' }]);
    expect(restored.exportHistory()).not.toMatch(/私钥|用户原文|example|cancellable|prompt|url/);
  });

  it('本机日志不可用时保留运行中和历史状态，写入恢复后通知订阅者', async () => {
    const { modelTasks, beginModelTask } = await open();
    vi.spyOn(localStorage, 'getItem').mockImplementationOnce(() => { throw new Error('禁用'); });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('容量不足'); });
    expect(modelTasks.persistenceAvailable()).toBe(false);
    beginModelTask('narrative').finish('completed');
    expect(write).toHaveBeenCalledTimes(1);
    expect(modelTasks.snapshot()).toMatchObject([{ stage: 'completed' }]);
    const changed = vi.fn();
    const unsub = modelTasks.subscribe(changed);
    vi.advanceTimersByTime(300);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(modelTasks.persistenceAvailable()).toBe(true);
    unsub();
    expect(decodeTaskLog(saved())).toMatchObject([{ stage: 'completed' }]);
  });

  it('丢弃损坏和异常体积的元数据，网页不读写桌面日志', async () => {
    expect(decodeTaskLog('{')).toEqual([]);
    expect(decodeTaskLog(' '.repeat(65537))).toEqual([]);
    expect(decodeTaskLog('{"schema":2,"records":[]}')).toEqual([]);
    const { modelTasks, beginModelTask } = await open(false);
    const read = vi.spyOn(localStorage, 'getItem');
    const write = vi.spyOn(localStorage, 'setItem');
    const remove = vi.spyOn(localStorage, 'removeItem');
    for (let i = 0; i < 37; i++) beginModelTask('auxiliary').finish('completed');
    expect(modelTasks.snapshot()).toHaveLength(12);
    modelTasks.clearHistory();
    window.dispatchEvent(new Event('pagehide'));
    expect(read).not.toHaveBeenCalledWith(TASK_LOG_KEY);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
