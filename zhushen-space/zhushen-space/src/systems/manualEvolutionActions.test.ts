import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { floorRange, countNarrativeFloors, ManualBatches, type ManualProgress } from './manualEvolution';
import { createManualEvolution, latestNarrative } from './manualEvolutionActions';
import { createEvolutionContext, initialStatus, updatePhaseLog } from './useEvolutionStatus';
import { TurnManager } from './turnManager';
import { recordTurnNotice } from './turnChanges';

vi.mock('./turnChanges', () => ({ recordTurnNotice: vi.fn() }));

const rows: ChatMessage[] = [
  { id: 1, role: 'user', content: '出发' }, { id: 2, role: 'assistant', content: '山脚' },
  { id: 3, role: 'user', content: '登山' }, { id: 4, role: 'assistant', content: '山顶' },
];
const range = floorRange(2, '1', '2', '1');
function wait() {
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { resume = resolve; });
  return { resume, ready };
}

function setup() {
  const turns = new TurnManager();
  const session = { generationEpoch: { current: 0 }, turnCountRef: { current: 2 } };
  const evolution = createEvolutionContext(session);
  const progress: ManualProgress[] = [];
  const jobs = new ManualBatches(value => progress.push(value));
  const run = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
  const markers: Record<string, boolean>[] = [{ item: true }];
  const ctx = {
    jobs, turns, evolution, saveChanges: vi.fn(async () => {}), rows: () => rows, narrative: () => latestNarrative('', rows),
    blocked: vi.fn(() => false), online: vi.fn(() => false), setItemLog: vi.fn(), error: vi.fn(),
    setFailure(fn: (prior: Record<string, boolean>) => Record<string, boolean>) { markers.push(fn(markers.at(-1)!)); },
    runners: {
      item: run, player: run, npc: run, pet: run, faction: run, territory: run, team: run, cosmos: run,
      misc: run,
    },
  };
  return { ...ctx, ...createManualEvolution(ctx), run, progress, markers, session };
}
afterEach(() => { vi.clearAllMocks(); localStorage.clear(); });

it.each(['player', 'misc', 'npc', 'item'] as const)('%s 重算落库后更新自动档，整段楼层只保存一次，失败和迟到不覆盖存档', async phase => {
  const c = setup();
  c.run.mockResolvedValue(true);
  await c.runFloorBatches(phase, range, '');
  expect(c.run).toHaveBeenCalledTimes(2);
  expect(c.saveChanges).toHaveBeenCalledOnce();
  await c.recalculate(phase);
  expect(c.saveChanges).toHaveBeenCalledTimes(2);
  c.run.mockResolvedValue(false);
  await c.runFloorBatches(phase, range, '');
  await c.triggerItemPhaseManually();
  const pending = wait();
  c.run.mockImplementationOnce(async () => { await pending.ready; return true; });
  const late = c.runFloorBatches(phase, range, '');
  c.jobs.reset();
  pending.resume();
  await late;
  expect(c.saveChanges).toHaveBeenCalledTimes(2);
});

it('列表页的一次重算、楼层批次、背包更新共享同一项的占用，不阻止其他楼层阶段', async () => {
  const c = setup(), pending = wait();
  c.run.mockReturnValueOnce(pending.ready);
  const original = c.recalculate('item');
  await c.triggerItemPhaseManually();
  await c.recalculate('item');
  await c.runFloorBatches('item', range, '');
  expect(c.run).toHaveBeenCalledExactlyOnceWith('山顶');
  expect(c.markers).toHaveLength(2);
  await c.runFloorBatches('npc', range, '');
  expect(c.run.mock.calls.slice(1)).toEqual([['山脚', true], ['山顶', true]]);
  expect(c.progress.at(-1)).toEqual({ item: { cur: 1, total: 1, single: true } });
  pending.resume();
  await original;
  expect(c.progress.at(-1)).toEqual({});
});

it('批量更新中从背包和记录面板提交同一变量，不会插入额外重算', async () => {
  const c = setup(), pending = wait();
  c.run.mockReturnValueOnce(pending.ready);
  const batch = c.runFloorBatches('item', range, '');
  await c.triggerItemPhaseManually();
  await c.recalculate('item');
  expect(c.run).toHaveBeenCalledExactlyOnceWith('山脚');
  pending.resume();
  await batch;
  expect(c.run.mock.calls).toEqual([['山脚'], ['山顶']]);
});

it('先停止再重启时，旧请求的迟到异常不能覆盖新进度、失败提示和变更记录', async () => {
  const c = setup(), stale = wait(), fresh = wait();
  c.run.mockImplementationOnce(async () => { await stale.ready; throw Error('旧请求失败'); });
  const original = c.recalculate('player');
  c.turns.stopAll();
  c.jobs.reset();
  c.run.mockReturnValueOnce(fresh.ready);
  const replacement = c.recalculate('player');
  stale.resume();
  await original;
  expect(c.jobs.busy('player')).toBe(true);
  expect(c.error).not.toHaveBeenCalled();
  expect(recordTurnNotice).not.toHaveBeenCalled();
  expect(c.markers.at(-1)).not.toHaveProperty('player');
  fresh.resume();
  await replacement;
  expect(c.jobs.busy()).toBe(false);
});

it('同一回合号重新生成时，旧请求失败不得写进新的记录', async () => {
  const c = setup(), pending = wait();
  c.run.mockImplementationOnce(async () => { await pending.ready; throw Error('旧请求失败'); });
  const original = c.recalculate('player');
  c.session.generationEpoch.current++;
  pending.resume();
  await original;
  expect(c.error).not.toHaveBeenCalled();
  expect(recordTurnNotice).not.toHaveBeenCalled();
  expect(c.jobs.busy()).toBe(false);
});

it('只在本次重算失败时写入当前回合记录，释放控制权后可再试', async () => {
  const c = setup();
  c.run.mockRejectedValueOnce(Error('重算失败'));
  await c.recalculate('player');
  expect(recordTurnNotice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: 'player', turn: 2, status: 'rejected' }));
  expect(c.markers.at(-1)?.player).toBe(true);
  await c.recalculate('player');
  expect(c.run).toHaveBeenCalledTimes(2);
  expect(c.markers.at(-1)?.player).toBeUndefined();
});

it('联机记录、尚未结束的回合或存档操作不能启动重算，也不能提前清除失败标记', async () => {
  const c = setup();
  c.online.mockReturnValueOnce(true);
  await c.recalculate('item');
  await c.turns.run('save', () => c.triggerItemPhaseManually());
  c.turns.beginTurn(3, 5);
  await c.runFloorBatches('item', range, '');
  await c.recalculate('item');
  expect(c.run).not.toHaveBeenCalled();
  expect(c.markers).toEqual([{ item: true }]);
});

it('失败文本过期不丢标记，其他阶段的更新不重放旧日志，同样的失败文字能再次标记', () => {
  let status = updatePhaseLog(initialStatus(), 'npc', '⚠ 更新失败');
  status = updatePhaseLog(status, 'npc', '');
  expect(status.failures).toEqual({ npc: true });
  status = updatePhaseLog(status, 'item', '⚠ 更新失败');
  status = { ...status, failures: {} };
  status = updatePhaseLog(status, 'npc', '✓ 已处理');
  expect(status.failures).toEqual({});
  status = updatePhaseLog(status, 'item', '⚠ 更新失败');
  expect(status.failures).toEqual({ item: true });
  status = updatePhaseLog(status, 'item', '✓ 任务失败后仍保留背包');
  expect(status.failures).toEqual({});
});

it('旧阶段的清理定时器不能替代新阶段，停止前的许可不可复用', () => {
  const { evolution, turns } = setup();
  const old = evolution.evolutionTurn(2, 'player');
  const item = evolution.evolutionTurn(2, 'item');
  const fresh = evolution.evolutionTurn(2, 'player');
  expect(old.current()).toBe(false);
  expect(old.latest()).toBe(false);
  expect(item.current()).toBe(true);
  expect(fresh.current()).toBe(true);
  turns.stopAll();
  turns.resumePhases();
  expect(fresh.current()).toBe(false);
  expect(evolution.evolutionTurn(2, 'player').current()).toBe(true);
});

it('读取旧局后，批量更新与单次重算都跳过空楼和未完成的草稿', () => {
  const history: ChatMessage[] = [...rows, { id: 5, role: 'assistant', content: '未提交', narrativeDraft: 'draft' },
    { id: 6, role: 'assistant', content: '  ' }];
  expect(latestNarrative('', history)).toEqual('山顶');
  expect(countNarrativeFloors(history)).toBe(2);
});
