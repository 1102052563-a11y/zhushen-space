import { describe, it, expect, beforeEach } from 'vitest';
import { useMisc } from '../store/miscStore';
import { useCalendar } from '../store/calendarStore';
import { buildArcContext } from './storyArcContext';

function seedThreads(rows: string[][] = []) {
  useMisc.setState({ storyThreads: rows.map(([id,title,time,subject,state,expect]) => ({id,title,time,subject,state,expect})) });
}

beforeEach(() => {
  seedThreads([]);
  useCalendar.getState().clearAll();
  useMisc.setState({ tasks: [], worldTime: '斗罗历 2 月 17 日', worldName: '斗罗大陆', paradiseTime: '', weather: '' });
});

describe('buildArcContext（故事弧线的存档现状）', () => {
  it('列出任务 id / 伏笔编号 / 历 id；已回收伏笔不列', () => {
    useMisc.getState().upsertTask({ id: 'T_1', name: '入学试炼', kind: '主线', desc: '', reward: '', penalty: '', status: '进行中', startTime: '', endTime: '', addedAt: 1 });
    seedThreads([
      ['1', '活着的伏笔', '', '', '埋下', '预期A', ''],
      ['2', '收掉的伏笔', '', '', '已回收', '', ''],
    ]);
    useCalendar.getState().applyMany([{ name: '七夕', type: 'festival', month: 7, day: 7 }]);

    const ctx = buildArcContext();
    expect(ctx).toContain('斗罗大陆');
    expect(ctx).toMatch(/T_\d+｜主线「入学试炼」/);
    expect(ctx).toContain('1｜「活着的伏笔」');
    expect(ctx).not.toContain('收掉的伏笔');
    expect(ctx).toContain('7/7 节日「七夕」');
  });

  it('按当前世界过滤日历', () => {
    const C = useCalendar.getState();
    C.applyMany([
      { name: '本世界的开炉祭', month: 2, day: 22, world: '斗罗大陆' },
      { name: '别世界的节', month: 3, day: 3, world: '海贼王' },
      { name: '跨世界的纪念日', month: 6, day: 1, world: '' },
    ]);
    const ctx = buildArcContext();   // 当前 worldName = 斗罗大陆（见 beforeEach）
    expect(ctx).toContain('本世界的开炉祭');
    expect(ctx).toContain('跨世界的纪念日');
    expect(ctx).not.toContain('别世界的节');
  });

  it('全空时也给出「（无）」占位，不会拼出半截块', () => {
    const ctx = buildArcContext();
    expect(ctx).toContain('【进行中任务】（无）');
    expect(ctx).toContain('【未回收伏笔】（无）');
    expect(ctx).toContain('【世界历】（无）');
  });
});
