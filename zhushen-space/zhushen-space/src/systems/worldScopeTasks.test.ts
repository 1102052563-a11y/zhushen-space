import { describe, it, expect, beforeEach } from 'vitest';
import { useMisc, type MiscTask } from '../store/miscStore';
import { collectStaleThreads, threadInCurrentWorld, DUN_AGE } from './plotThreads';
import { pickThreads } from './storyStrip';

/* 🌍 世界作用域（worldScope 铁则）：轮回乐园是「一个世界一个世界进去做任务」——
   上个任务世界的未结算任务、未回收伏笔都不该跟进新世界。
   任务走**物理封存**（挪出 tasks ⇒ 所有读取点自动生效）；伏笔走**旁路索引 + 读时过滤**（表是 AI 可见的，不动结构）。 */

const task = (p: Partial<MiscTask> & { id: string; name: string }): MiscTask => ({
  desc: '', reward: '', penalty: '', status: '进行中', startTime: '', endTime: '', addedAt: 0, ...p,
});

beforeEach(() => {
  useMisc.setState({ tasks: [], archivedTasks: [], frozenTasks: [], worldName: '', lastWorldSettleAt: 0, worldTier: '' } as never);
  useMisc.setState({ storyThreads: [] });
});

describe('任务·离世封存 / 同名再入解封', () => {
  it('建档时自动记下所在世界；在乐园接的不记（＝跨世界，永不封存）', () => {
    useMisc.setState({ worldName: '斗罗大陆' } as never);
    useMisc.getState().upsertTask(task({ id: 'T_1', name: '入学试炼' }));
    expect(useMisc.getState().tasks[0].worldName).toBe('斗罗大陆');

    useMisc.setState({ worldName: '轮回乐园' } as never);
    useMisc.getState().upsertTask(task({ id: 'T_2', name: '乐园的委托' }));
    expect(useMisc.getState().tasks.find((t) => t.id === 'T_2')?.worldName).toBeUndefined();
  });

  it('★离开世界：本世界未结算任务挪进 frozenTasks，别的世界与乐园的任务原地不动', () => {
    useMisc.setState({
      tasks: [
        task({ id: 'T_1', name: '斗罗的', worldName: '斗罗大陆' }),
        task({ id: 'T_2', name: '海贼的', worldName: '海贼王' }),
        task({ id: 'T_3', name: '乐园的' }),                       // 无 worldName = 跨世界
      ],
    } as never);
    expect(useMisc.getState().freezeTasksOfWorld('斗罗大陆', 50)).toBe(1);
    expect(useMisc.getState().tasks.map((t) => t.id)).toEqual(['T_2', 'T_3']);
    expect(useMisc.getState().frozenTasks.map((t) => t.id)).toEqual(['T_1']);
    expect(useMisc.getState().frozenTasks[0].frozenAt).toBe(50);
  });

  it('★同名再入选「继承」→ 原样捞回进行中，frozenAt 清掉', () => {
    useMisc.setState({ tasks: [task({ id: 'T_1', name: '甲', worldName: '斗罗大陆' })] } as never);
    useMisc.getState().freezeTasksOfWorld('斗罗大陆', 50);
    expect(useMisc.getState().thawTasksOfWorld('斗罗大陆')).toBe(1);
    expect(useMisc.getState().frozenTasks).toHaveLength(0);
    expect(useMisc.getState().tasks[0]).toMatchObject({ id: 'T_1', name: '甲' });
    expect(useMisc.getState().tasks[0].frozenAt).toBeUndefined();
  });

  it('解封只认同名世界；别的世界的封存留着不动', () => {
    useMisc.setState({
      frozenTasks: [
        { ...task({ id: 'T_1', name: '斗罗的', worldName: '斗罗大陆' }), frozenAt: 1 },
        { ...task({ id: 'T_2', name: '海贼的', worldName: '海贼王' }), frozenAt: 1 },
      ],
    } as never);
    expect(useMisc.getState().thawTasksOfWorld('海贼王')).toBe(1);
    expect(useMisc.getState().tasks.map((t) => t.id)).toEqual(['T_2']);
    expect(useMisc.getState().frozenTasks.map((t) => t.id)).toEqual(['T_1']);
  });

  it('乐园名当入参 → 不封存任何东西（在乐园里不该触发离世封存）', () => {
    useMisc.setState({ tasks: [task({ id: 'T_1', name: '甲', worldName: '轮回乐园' })] } as never);
    expect(useMisc.getState().freezeTasksOfWorld('轮回乐园', 5)).toBe(0);
    expect(useMisc.getState().tasks).toHaveLength(1);
  });

  it('unfreezeTask：玩家手动捞回单条', () => {
    useMisc.setState({ frozenTasks: [{ ...task({ id: 'T_9', name: '手动捞', worldName: 'X' }), frozenAt: 3 }] } as never);
    useMisc.getState().unfreezeTask('T_9');
    expect(useMisc.getState().tasks.map((t) => t.id)).toEqual(['T_9']);
    expect(useMisc.getState().frozenTasks).toHaveLength(0);
  });
});

describe('伏笔的世界归属', () => {
  const here = { id: '1', title: '遗迹', world: '古城', touched: 1, state: '埋下' };
  const away = { ...here, id: '2', world: '海港' };
  it('在任务世界只保留本世界、枢纽和未知来源的伏笔', () => {
    expect(threadInCurrentWorld(away, '古城')).toBe(false);
    expect(threadInCurrentWorld(here, '古城')).toBe(true);
    expect(threadInCurrentWorld({ ...here, world: '' }, '古城')).toBe(true);
    expect(threadInCurrentWorld({ ...here, world: '轮回乐园' }, '古城')).toBe(true);
    expect(threadInCurrentWorld(here, '轮回乐园')).toBe(true);
    expect(threadInCurrentWorld(here, '')).toBe(true);
  });
  it('信息条与叙事共用筛选规则', () => {
    const storyThreads = [here, away];
    useMisc.setState({ storyThreads, worldName: '海港' });
    const turn = DUN_AGE + 2;
    expect(collectStaleThreads(turn).map(t => t.id)).toEqual(['2']);
    expect(pickThreads(storyThreads, turn, 6, '海港').map(t => t.id)).toEqual(['2']);
  });
});
