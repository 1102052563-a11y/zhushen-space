import { describe, expect, it } from 'vitest';
import { migrateStoryMemory } from './migration';
import { applySummary, editSummary, editThread, nextLarge, nextSmall, reconcileStory, recordTurn, regeneratePlan,
  summaryPrompt, unarchivedSmall } from './summaryManager';
import { defaultStoryConfig as config, emptyStory, type StoryMemory, type StoryTurn } from './types';

const short = { ...config, smallEvery: 2, largeEvery: 2 };
const row = (turn: number, world = '海港'): StoryTurn => ({
  turn, rowId: turn * 2, world, input: '行动' + turn, text: '结果' + turn,
});
const reply = (text: string, threads: unknown[] = []) => JSON.stringify({ title: '标题', text,
  characters: ['小王', ' 小王 ', null], items: ['铜铃'], threads });
function add(m: StoryMemory, ...turns: number[]) {
  return turns.reduce((s, turn) => recordTurn(s, row(turn)), m);
}
function run(n: number, cfg = config) {
  let m = emptyStory();
  for (let turn = 1; turn <= n; turn++) {
    m = recordTurn(m, row(turn));
    const small = nextSmall(m, cfg);
    if (small) m = applySummary(m, small, reply('小结' + turn));
    const large = nextLarge(m, cfg);
    if (large) m = applySummary(m, large, reply('大结' + turn));
  }
  return m;
}

describe('双层剧情总结', () => {
  it('每 5 回合一条，20 条合为一组，留存原文编号并稳定进入下一批', () => {
    const m = run(217);
    expect(m.small).toHaveLength(43);
    expect(m.large.map(s => [s.id, s.from, s.to])).toEqual([['L0001', 1, 100], ['L0002', 101, 200]]);
    expect(m.large[0].children).toEqual(m.small.slice(0, 20).map(s => s.id));
    expect(m.large[1].children).toEqual(m.small.slice(20, 40).map(s => s.id));
    expect(unarchivedSmall(m).map(s => s.id)).toEqual(['S0041', 'S0042', 'S0043']);
    expect(m.pending).toEqual([row(216), row(217)]);
    const long = run(1000);
    expect(long.large).toHaveLength(10);
    expect(long.small).toHaveLength(200);
    expect(long.large.flatMap(s => s.rowIds)).toEqual(Array.from({ length: 1000 }, (_, i) => (i + 1) * 2));
    expect(unarchivedSmall(long)).toHaveLength(0);
  });

  it('旧档片段不混入自动归档，重试和空白回合不占周期', () => {
    const legacy = migrateStoryMemory({ turnCount: 4, smallSummaries: ['旧事'], largeSummaries: ['往昔'] });
    const m = add(legacy, 5, 5, 4, 6);
    expect(recordTurn(m, { ...row(7), text: '  ' })).toBe(m);
    expect(m.pending).toEqual([row(5), row(6)]);
    const saved = applySummary(m, nextSmall(m, short)!, reply('新事'));
    expect(saved.small[1]).toMatchObject({ id: 'S0002', from: 5, to: 6, characters: ['小王'] });
    expect(nextLarge(saved, short, true)).toBeUndefined();
    expect(() => regeneratePlan(saved, 'S0001')).toThrow();
  });

  it('跨世界先收束旧片段，关闭自动总结后仍可手动补记，不提早归档', () => {
    const cfg = { ...config, autoSummary: false };
    const m = recordTurn(add(emptyStory(), 1, 2), row(3, '沙漠'));
    expect(nextSmall(m, cfg)).toBeUndefined();
    const plan = nextSmall(m, config)!;
    expect(plan).toMatchObject({ from: 1, to: 2, world: '海港' });
    const saved = applySummary(m, plan, reply('收束海港'));
    expect(saved.pending).toEqual([row(3, '沙漠')]);
    expect(nextLarge(saved, cfg, true)).toBeUndefined();
    expect(nextSmall(saved, cfg, true)).toMatchObject({ from: 3, to: 3, world: '沙漠' });
  });

  it('暂停总结时漏过的回合形成断点，不把两个不连续片段拼接为一条', () => {
    const m = add(emptyStory(), 1, 2, 5, 6);
    const plan = nextSmall(m, config)!;
    expect(plan).toMatchObject({ from: 1, to: 2 });
    const saved = applySummary(m, plan, reply('旧片段'));
    expect(saved.pending).toEqual([row(5), row(6)]);
    expect(regeneratePlan(saved, 'S0001', [row(1), row(2)])).toMatchObject({ from: 1, to: 2 });
    const later = nextSmall(add(saved, 7, 8, 9), config)!;
    expect(later).toMatchObject({ from: 5, to: 9 });
  });

  it('批处理严格限于本段原文，附加提示词可用，复用杂项时只接受独立完整块', () => {
    const m = add(emptyStory(), 1, 2, 3);
    const plan = nextSmall(m, short)!;
    const prompt = summaryPrompt(plan, { ...short, summaryPrompt:'突出物品来源' }, true);
    expect(prompt.user).toContain('行动1');
    expect(prompt.user).toContain('结果2');
    expect(prompt.user).not.toContain('结果3');
    expect(prompt.system).toContain('突出物品来源');
    const block = '<storySummary>' + reply('正式') + '</storySummary>';
    const res = applySummary(m, plan, '<think>' + block + '</think><state>other()</state>' + block, true);
    expect(res.small[0].text).toBe('正式');
    expect(res.pending).toEqual([row(3)]);
    for (const raw of [reply('错误'), block + block, '<storySummary>' + reply('部分'), '<think>' + block])
      expect(() => applySummary(m, plan, raw, true)).toThrow();
  });

  it('网络或格式错误不消耗批次和编号，重试保留后续回合，迟到的重复结果失效', () => {
    const source = add(emptyStory(), 1, 2);
    const plan = nextSmall(source, short)!;
    for (const invalid of ['{}', '{"text":"缺标题"}', '{"title":"标题","text":""}', reply('中断').slice(0,-1)])
      expect(() => applySummary(source, plan, invalid)).toThrow();
    const more = add({ ...source, error: '超时' }, 3, 4);
    expect(nextSmall(more, short)).toEqual(plan);
    const saved = applySummary(more, plan, reply('第一批'));
    expect(saved.error).toBeUndefined();
    expect(saved.pending).toEqual([row(3), row(4)]);
    expect(() => applySummary(saved, plan, reply('过期'))).toThrow();
    const second = applySummary(saved, nextSmall(saved, short)!, reply('第二批'));
    const group = nextLarge(second, short)!;
    expect(() => applySummary(second, group, '大总结被截断')).toThrow();
    expect(unarchivedSmall(second)).toHaveLength(2);
    expect(nextLarge(second, short)).toEqual(group);
    const edited = editSummary(second, 'S0001', { text: '修正' });
    expect(() => applySummary(edited, group, reply('过期'))).toThrow();
  });

  it('手动编辑或重写小总结后标记所属大总结，重新生成保持原编号和组成', () => {
    const m = run(8, short);
    const edited = editSummary(m, 'S0002', { text: '新版本' });
    expect(edited.large[0].stale).toBe(true);
    expect(edited.large[1].stale).toBeFalsy();
    expect(nextLarge(edited, short)).toBeUndefined();
    const plan = regeneratePlan(edited, 'L0001');
    const { user } = summaryPrompt(plan, short);
    expect(user).toContain('新版本');
    expect(user).not.toContain('小结6');
    const updated = applySummary(edited, plan, reply('新大总结'));
    expect(updated.large[0]).toMatchObject({ id:'L0001', text:'新大总结', children:['S0001','S0002'], stale:false });
    expect(() => regeneratePlan(updated, 'S0002', [row(3)])).toThrow();
    const second = regeneratePlan(updated, 'S0002', [row(3), row(4)]);
    const saved = applySummary(updated, second, reply('重写小总结'));
    expect(saved.small).toHaveLength(4);
    expect(saved.small[1].id).toBe('S0002');
    expect(saved.large[0].stale).toBe(true);
    expect(saved.nextSmall).toBe(m.nextSmall);
  });

  it('无快照回退到 98 回合时拆散跨界归档，保留 19 条小总结和 3 回合原文', () => {
    const m = run(101);
    const back = reconcileStory(m, 196, [row(96), row(97), row(98), row(99), row(100)]);
    expect(back.small).toHaveLength(19);
    expect(back.large).toHaveLength(0);
    expect(back.pending).toEqual([row(96), row(97), row(98)]);
    expect(back.turn).toBe(98);
    expect(back.lastRowId).toBe(196);
    const again = add(back, 99, 100);
    const plan = nextSmall(again, config)!;
    const replacement = applySummary(again, plan, reply('另一条路线'));
    expect(nextLarge(replacement, config)).toMatchObject({ from:1, to:100 });
    expect(nextLarge(replacement, config)?.id).not.toBe('L0001');
  });
});

describe('伏笔', () => {
  it('关掉自动跟踪后只更新小总结，忽略模型仍然给出的伏笔变更', () => {
    const cfg = { ...short, trackThreads: false };
    const initial = add(emptyStory(), 1, 2);
    const first = applySummary(initial, nextSmall(initial, short)!, reply('初遇', [{ text: '相约', status: 'open' }]));
    const next = add(first, 3, 4);
    const plan = nextSmall(next, cfg)!;
    expect(plan.threads).toEqual([]);
    expect(summaryPrompt(plan, cfg).system).toContain('本次不改动伏笔状态');
    const result = applySummary(next, plan, reply('再次相遇', [{ id:'F0001', status:'done' }, { text:'另一个约定', status:'open' }]));
    expect(result.small.at(-1)?.text).toBe('再次相遇');
    expect(result.threads).toEqual(first.threads);
    expect(result.nextThread).toBe(first.nextThread);
    expect(result.small.at(-1)?.threadIds).toEqual([]);
  });
  const create = () => {
    const m = add(emptyStory(), 1, 2);
    return applySummary(m, nextSmall(m,short)!, reply('承诺', [
      { text:'归还印章', status:'open' }, { text:' 归还印章 ', status:'open' }, { text:'伪造', status:'done' },
    ]));
  };
  it('由前端发号，拒绝陌生引用，回退时恢复先前状态并移除未来新增线索', () => {
    const m = add(create(), 3, 4);
    expect(m.threads).toEqual([{ id:'F0001', text:'归还印章', status:'open', source:'S0001' }]);
    const plan = nextSmall(m, short)!;
    expect(summaryPrompt(plan, short).user).toContain('F0001');
    const next = applySummary(m,plan,reply('兑现', [
      { id:'F0001', status:'done' }, { id:'F0077', text:'陌生引用', status:'open' },
      { text:'隐藏身份', status:'active' },
    ]));
    const largePlan = nextLarge(next,short)!;
    const { user } = summaryPrompt(largePlan,short);
    expect(user).toContain('"text":"归还印章","status":"done"');
    expect(user).toContain('"text":"隐藏身份","status":"active"');
    const grouped = applySummary(next, largePlan, reply('归档'));
    expect(grouped.threads.map(t => t.status)).toEqual(['done','active']);
    expect(grouped.large[0].threadIds).toEqual(['F0001','F0002']);
    const future = nextSmall(add(grouped,5,6),short)!;
    expect(future.threads.map(t => t.id)).toEqual(['F0002']);
    const back = reconcileStory(grouped,4,[row(1),row(2)]);
    expect(back.threads.map(t => t.status)).toEqual(['open']);
  });
  it('不能跨世界或覆盖玩家的手动修正，历史重生成不重放旧状态改变', () => {
    const m = create();
    const away = recordTurn(m,row(3,'沙漠'));
    const awayPlan = nextSmall(away,short,true)!;
    expect(awayPlan.threads).toHaveLength(0);
    const current = add(m,3,4);
    const plan = nextSmall(current,short)!;
    const edited = editThread(current,'F0001',{status:'uncertain'});
    const changes = reply('更新',[{ id:'F0001',status:'done' }]);
    const saved = applySummary(edited,plan,changes);
    expect(saved.threads[0].status).toBe('uncertain');
    const old = regeneratePlan(saved,'S0001',[row(1),row(2)]);
    expect(applySummary(saved,old,changes).threads).toEqual(saved.threads);
  });
});
