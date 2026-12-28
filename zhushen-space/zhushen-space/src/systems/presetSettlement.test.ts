import { afterEach, describe, expect, it } from 'vitest';
import type { ArchivedTask, MiscTask } from '../store/miscStore';
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore';
import { settlementTasks } from './presetSettlement';

const task: MiscTask = {
  id: 'T_1', name: '交付货签', kind: '主线', worldName: '雾港', status: '已完成',
  addedAt: 210, desc: '', reward: '', penalty: '', startTime: '', endTime: '',
};
const archived: ArchivedTask = { ...task, settledAt: 220 };
const visit: WorldRecord = {
  id: 'second', name: '雾港', instanceId: 2, status: 'active', tier: '一阶',
  entryTimestamp: 200, createdAt: 200, updatedAt: 200,
};
const past: WorldRecord = {
  ...visit, id: 'first', instanceId: 1, entryTimestamp: 100, departureTimestamp: 180, status: 'left',
};
const current = { worldName: '雾港', lastWorldSettleAt: 200, archivedTasks: [], tasks: [] };

describe('结算只取本次到访', () => {
  afterEach(() => useWorldRecord.getState().clearAll());

  it('同名重进按实际入场时间排除历史归档和在途旧任务，旧任务在本趟才完成则按完成时间计入', () => {
    useWorldRecord.setState({ records: [past, visit], activeId: visit.id });
    const old = { ...archived, name: '已发奖', addedAt: 120, settledAt: 150 };
    const result = settlementTasks({ ...current, lastWorldSettleAt: 0,
      archivedTasks: [old, { ...archived, addedAt: 120 }],
      tasks: [{ ...task, addedAt: 120, name: '旧环', rings: [{ idx: 1, goal: '抵达', status: 'done' }] }],
    });
    expect(result?.done.map(t => t.name)).toEqual(['交付货签']);
    expect(result?.summary).toContain('1（主线）＋ 0（支线）');
  });

  it('读取活动记录时仍遵守已经向前推进的结算边界', () => {
    useWorldRecord.setState({ records: [visit], activeId: visit.id });
    expect(settlementTasks({ ...current, lastWorldSettleAt: 220, archivedTasks: [archived] })).toBeUndefined();
  });

  it('不同世界即使刚结算或仍有已完成环也不纳入，不以世界名子串认作同世界', () => {
    const others = ['新雾港', '雾港外传', '平原', '轮回乐园'];
    const result = settlementTasks({ ...current,
      archivedTasks: others.map(worldName => ({ ...archived, worldName })),
      tasks: others.map(worldName => ({ ...task, worldName, rings: [{ idx: 1, goal: '交接', status: 'done' }] })),
    });
    expect(result).toBeUndefined();
  });

  it('旧存档无行程时用边界排除同名旧档，接受本次完成但未记世界名的归档', () => {
    const result = settlementTasks({ ...current, archivedTasks: [
      { ...archived, addedAt: 100, settledAt: 150, name: '旧账' }, { ...archived, worldName: undefined },
    ] });
    expect(result?.done.map(t => t.name)).toEqual(['交付货签']);
    expect(settlementTasks({ ...current, worldName: '主神空间', archivedTasks: [archived] })).toBeUndefined();
  });

  it('已有行程时地点别名不能穿过本次入场边界', () => {
    useWorldRecord.setState({ records: [past, visit], activeId: visit.id });
    const sibling = { ...archived, worldName: '雾港·南街' };
    const result = settlementTasks({ ...current, worldName: '雾港·北街',
      archivedTasks: [sibling, { ...sibling, addedAt: 140, settledAt: 160, name: '上次交付' }],
    });
    expect(result?.done.map(t => t.name)).toEqual(['交付货签']);
  });

  it('可结算未归档的无环完成任务，不把进行中或未完成也计入', () => {
    const result = settlementTasks({ ...current, tasks: [task, { ...task, status: '进行中' },
      { ...task, status: '未完成' }, { ...task, status: '未达成' }, { ...task, status: '已失败' }] });
    expect(result?.done).toEqual([task]);
    expect(result?.summary).toContain('1（主线）＋ 0（支线）');
  });

  it('同一毫秒入场与结算时，识别 MVU 新任务的边界后建档时间', () => {
    const row = { ...archived, addedAt: 201, settledAt: 200 };
    expect(settlementTasks({ ...current, archivedTasks: [row] })?.done).toEqual([row]);
  });

  it('明确继承时保留原行程解封的在途任务，已发奖的归档仍排除', () => {
    useWorldRecord.setState({ records: [past, { ...visit, fromInstance: past.id }], activeId: visit.id });
    const restored: MiscTask = { ...task, addedAt: 110, status: '进行中',
      rings: [{ idx: 1, goal: '抵港', status: 'done' }, { idx: 2, goal: '出港', status: 'active' }] };
    const result = settlementTasks({ ...current, tasks: [restored],
      archivedTasks: [{ ...archived, addedAt: 112, settledAt: 170 }] });
    expect(result?.done).toEqual([restored]);
    expect(result?.summary).toContain('0（主线）＋ 0（支线）');
  });

  it('继承已正式结算的旧行程时，不能凭原来达到的强制环再次领取奖励', () => {
    useWorldRecord.setState({ records: [{ ...past, departureMessageId: 17 }, { ...visit, fromInstance: past.id }], activeId: visit.id });
    const restored: MiscTask = { ...task, addedAt: 110, status: '进行中',
      rings: [{ idx: 1, goal: '抵港', status: 'done' }, { idx: 2, goal: '收集原件', status: 'active', optional: true }] };
    expect(settlementTasks({ ...current, tasks: [restored] })).toBeUndefined();
    const later = { ...archived, addedAt: 110 };
    expect(settlementTasks({ ...current, archivedTasks: [later] })?.done).toEqual([later]);
  });
});
