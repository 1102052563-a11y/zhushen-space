import { describe, it, expect } from 'vitest';
import { turnPlan, allowSkip } from './turnPlan';

const story = (prose: string, marker: string) => prose + '\n<state>\nevolve = ' + marker + '\n</state>';
describe('混合剧情按需演化', () => {
  it('不根据玩家的聊天意图提前跳过，正文交付、战斗全部生效', () => {
    const plan = turnPlan(story('我向她问好，又递给她一瓶药剂。她交给我圣殿钥匙，突然一支箭划伤肩膀，我发动龙影闪。', '无'));
    for (const k of ['player', 'item'] as const) expect(allowSkip(k, plan)).toBe(false);
  });
  it('标记只缩减单回合的额外调用', () => {
    const plan = turnPlan(story('她承诺明天去。', '主角'));
    expect(allowSkip('item', plan)).toBe(true);
    expect(allowSkip('player', plan)).toBe(false);
    expect(turnPlan(story('她承诺明天去。', '主角,任务'))).toEqual(plan);
    expect(allowSkip('item', plan, { read: 2 })).toBe(false);
    expect(allowSkip('item', plan, { every: 3 })).toBe(false);
    expect(allowSkip('item', plan, {}, 3)).toBe(false);
  });
  it('无标记、错误、多份或截断时回退完整调度', () => {
    for (const s of ['问候', 'evolve = 无', story('问候', '略'), story('', '无').repeat(2), story('', '无') + '<state>', story('<世界结算>', '无')])
      expect(turnPlan(s)).toBeUndefined();
  });
  it('已有 HP 变化或隐藏物品指令优先于无变化标记', () => {
    const plan = turnPlan(story('闲聊。', '无') + '<state>hp.B1 -= 5</state><edit>item.use 药 x1</edit>');
    expect(plan?.has('player')).toBe(true);
    expect(plan?.has('item')).toBe(true);
  });
});
