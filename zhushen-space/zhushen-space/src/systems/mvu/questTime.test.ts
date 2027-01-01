import { expect, it } from 'vitest';
import { questDeadlineText } from '../questRings';
import { questDeadline } from './questTime';

it('同一渡口的首日到第五日可用相同时分，显示实际日差，保留原始日期', () => {
  const start = '原生世界·烽火渡口 首日 17:30', end = '原生世界·烽火渡口 第五日 17:30';
  expect(questDeadline(start, end, 'T_13')).toBe(end);
  expect(questDeadlineText(start, end)).toBe(questDeadlineText(start.replace('首日', '第一日'), end));
  expect(questDeadlineText(start, end)).toContain('剩4天');
  for (const bad of [start, '17:00', end.replace('烽火渡口', '旧港'), start.replace('首日','第一日')])
    expect(() => questDeadline(start, bad, 'T_13')).toThrow('截止时间');
  expect(() => questDeadline(end, start.replace('17:30','18:15'), 'T_13')).toThrow('截止时间');
});

it('未标日历的地点时钟保留次日截止，倒计时算入跨过的午夜', () => {
  const start = '雾城1·城外驿站 19:03', end = '雾城1·城外驿站 次日01:00';
  expect(questDeadline(start, end, 'T_1')).toBe(end);
  expect(questDeadlineText(start, end)).toContain('剩5时57分');
  expect(questDeadlineText('19:03', questDeadline('19:03', '明日01:00', 'T_1'))).toContain('剩5时57分');
});

it.each([
  ['白城·第3日 19:03', '白城·翌日 01:00', '白城·第4日 01:00'],
  ['第1天 19:03', '次日19:03', '第2天 19:03'],
  ['2024-02-28 19:03:45', '明日１：００', '2024-02-29 01:00'],
  ['霜月12日 19:03', '次日01:00', '开始后357分钟'],
])('用开始时间 %s 解析 %s，不猜测自定义月份长度', (start, end, expected) => {
  expect(questDeadline(start, end, 'T_1')).toBe(expected);
});

it.each(['海岛·次日01:00', '01:00', '白城·第1日 次日20:00', '白城·第2日 19:03'])(
  '拒绝跨世界、无跨日依据或明确倒挂的时限 %s', end => {
    expect(() => questDeadline('白城·第2日 19:03', end, 'T_1')).toThrow('截止时间');
  });
