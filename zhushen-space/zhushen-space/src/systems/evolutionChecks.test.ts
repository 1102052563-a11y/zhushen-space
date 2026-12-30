import { describe, expect, it } from 'vitest';
import { diaryContext, diaryResult, worldReviewPrompt } from './evolutionChecks';

describe('演化和日记核对', () => {
  it('已推进的时钟不重复计算，关闭的维护项不写入', () => {
    expect(worldReviewPrompt(true, true, false, false)).toContain('绝对终点');
    expect(worldReviewPrompt(true, true, false, true)).not.toContain('绝对终点');
    expect(worldReviewPrompt(false, true, true, false)).not.toContain('时钟');
    expect(worldReviewPrompt(true, false, false, false)).not.toContain('已有任务');
    expect(worldReviewPrompt(true, true, true, false)).toContain('历史材料不参与本轮记账');
  });
  it('午夜前的物品、借还、应许与今日收到的个人礼物分开', () => {
    const clock = '城内·公历1998年09月29日 03:15';
    const input = { name: '守卫', gender: '男', deedLog: [
      { time: '9月28日23:55', description: '他送我一张枫叶书签' },
      { time: '9月29日02:55', description: '我把钢尺还给哈伦' },
      { time: '9月29日03:00', description: '凯文答应送我一张邮票' },
      { time: '9月29日03:10', description: '小贩送了我一片骨片，我收下了' },
    ] };
    const ctx = diaryContext(clock,input);
    expect(ctx.prompt).toContain('守卫 · 男');
    expect(ctx.deeds).toContain('昨天 · 9月28日23:55');
    for (const collection of ['枫叶书签','邮票','钢尺','无。','纪念币']) {
      expect(diaryResult(ctx,{ date:'昨天',collection })).toMatchObject({ date: clock, collection: undefined });
    }
    expect(diaryResult(ctx,{collection:'骨片——我留下了'}).collection).toBe('骨片——我留下了');
  });
  it('相同月日的旧年、异界纪元和未到的时刻不计为今日', () => {
    const times = ['128年3月8日','火历129年3月8日','129年3月8日 09:00','09:00'];
    const ctx = diaryContext('水历129年3月8日 08:00',{ name:'甲',deedLog:times.map(time=>({time,description:'我收到礼物'})) });
    expect(ctx.records.map(d=>d.day)).toEqual(['非当日','日期待核','晚于当前时刻，勿作已发生事件','日期待核']);
    expect(diaryResult(ctx,{collection:'礼物'}).collection).toBeUndefined();
  });
  it('按相对日保留实收物，交给别人后不再持有', () => {
    const clock='海港·第六日 10:00';
    const deedLog=[{time:'第五日',description:'船工送我一把钥匙'},{time:'第6天 09:30',description:'船工送给我一个贝壳扣'}];
    const before=diaryContext(clock,{name:'甲',deedLog});
    expect(diaryResult(before,{collection:'钥匙'}).collection).toBeUndefined();
    expect(diaryResult(before,{collection:'贝壳扣'}).collection).toBe('贝壳扣');
    deedLog.push({time:'第6天 09:55',description:'我把贝壳扣送给了船长'});
    expect(diaryResult(diaryContext(clock,{name:'甲',deedLog}),{collection:'贝壳扣'}).collection).toBeUndefined();
    expect(diaryResult(diaryContext('',{name:'甲'}),{date:'冬月初八'}).date).toBe('冬月初八');
  });
});
