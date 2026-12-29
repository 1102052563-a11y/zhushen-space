// 发帖动机抽签单测：分组/数量/来源不变量（随机只测不变量）。
import { describe, it, expect } from 'vitest';
import { buildFeedTopicRule, buildMotiveDraw, CHANNEL_MOTIVES } from './channelFlavor';

describe('buildMotiveDraw', () => {
  it('空频道 / 仅无动机池的频道（system）→ 返回空串', () => {
    expect(buildMotiveDraw([])).toBe('');
    expect(buildMotiveDraw(['system'])).toBe('');
  });

  it('按频道分组；每频道 ≤ perChannel 个；动机全部来自该频道池且不重复', () => {
    const text = buildMotiveDraw(['general', 'trade'], 4);
    const lines = text.split('\n').filter((l) => l.startsWith('- '));
    expect(lines.length).toBe(2);
    const gLine = lines.find((l) => l.startsWith('- 综合：'))!;
    expect(gLine).toBeTruthy();
    const picked = gLine.replace('- 综合：', '').split('、');
    expect(picked.length).toBe(4);
    expect(new Set(picked).size).toBe(4);
    for (const p of picked) expect(CHANNEL_MOTIVES.general).toContain(p);
    expect(lines.some((l) => l.startsWith('- 交易：'))).toBe(true);
  });

  it('perChannel 超过池子大小时全取', () => {
    const text = buildMotiveDraw(['battle'], 999);
    const line = text.split('\n').find((l) => l.startsWith('- 战斗：'))!;
    expect(line.replace('- 战斗：', '').split('、').length).toBe(CHANNEL_MOTIVES.battle!.length);
  });

  it('全开时只抽两个不同频道的备选话题，跳过系统公告', () => {
    const text = buildMotiveDraw(['world', 'trade', 'general', 'system', 'battle', 'team', 'intel'], 1);
    const topics = text.split('\n').filter(line => line.startsWith('- '));
    expect(topics).toHaveLength(2);
    expect(new Set(topics.map(line => line.split('：')[0])).size).toBe(2);
    expect(topics.join('')).not.toMatch(/系统：|、/);
  });
});

describe('刷新话题', () => {
  it('少于四条或只发系统公告时不硬拆话题', () => {
    expect(buildFeedTopicRule([], 12)).toBe('');
    expect(buildFeedTopicRule(['system'], 12)).toBe('');
    for (const count of [1, 2, 3]) expect(buildFeedTopicRule(['general', 'team'], count)).toBe('');
  });

  it('按整批条数分配，综合频道和多频道刷新共用同一上限', () => {
    for (const keys of [['general'], ['general', 'trade', 'battle', 'system']] as const) {
      const rule = buildFeedTopicRule([...keys], 12);
      expect(rule).toContain('至少聊 4 件');
      expect(rule).toContain('最多 4 条');
      expect(rule.includes('replyToName')).toBe(keys.length > 1);
      const suggestions = rule.split('- 综合：')[1].split('、');
      expect(new Set(suggestions).size).toBe(3);
      for (const item of suggestions) expect(CHANNEL_MOTIVES.general).toContain(item);
    }
    const small = buildFeedTopicRule(['team', 'system'], 4);
    expect(small).toContain('至少聊 2 件');
    expect(small).toContain('最多 2 条');
    expect(small).toContain('- 组队：');
    expect(small).not.toMatch(/- 综合：|- 系统：/);
    expect(small).not.toContain('replyToName');
  });
});
