import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { recordMvuContext, useMvuContextStats, type MvuContextStats } from '../store/mvuContextStats';
import MvuContextSettings, { ContextUsage } from './MvuContextSettings';
import { searchSettings } from './settingsCatalog';

const stats: MvuContextStats = {
  turn: 101, phase: '独立更新', full: false, original: 50000, sent: 43001, budget: 42000,
  sections: { 主角: 4301, 人物: 36500, 规则: 2200 }, sleeping: 6, awakened: 1,
};
afterEach(() => useMvuContextStats.setState({ latest: undefined }));

it('最近一次实际请求仅记录统计值，预览不会覆盖；超出软上限时注明保护原因', () => {
  const request = { ...stats, prompt: '不应进入统计的数据' };
  recordMvuContext(request);
  const latest = useMvuContextStats.getState().latest;
  expect(latest).toEqual(stats);
  expect(latest?.sections).not.toBe(stats.sections);
  const actual = renderToStaticMarkup(createElement(ContextUsage, { stats }));
  for (const word of ['最近一次请求', '第 101 回合', '独立更新', '43,001', '节省 6,999', '超出 1,001 字符',
    '休眠 6 人', '唤醒 1 人', '主角', '4,301', '36,500', '2,200']) expect(actual).toContain(word);
  const preview = renderToStaticMarkup(createElement(ContextUsage, {
    stats: { ...stats, full: true, budget: 0, original: 43001 }, preview: true,
  }));
  expect(preview).toContain('本地预览');
  expect(preview).not.toMatch(/节省|超出|NaN|Infinity|tokens?/i);
  expect(useMvuContextStats.getState().latest).toBe(latest);
});

it('封面可配置但不读取存档；忙时禁用编辑，设置搜索能定位此页', () => {
  const render = (disabled: boolean) => renderToStaticMarkup(createElement(MvuContextSettings, { disabled, forNewGame: true }));
  const html = render(false);
  expect(html).not.toContain('生成预览');
  expect(html).not.toMatch(/<fieldset[^>]+disabled/);
  expect(render(true)).toMatch(/<fieldset[^>]+disabled/);
  for (const word of ['智能压缩', '经济', '均衡', '精细', '完整', '第 101 回合', '自定义软上限',
    'NPC 详情', '主角近期经历', '物品与装备详情', '技能详情', '支线任务', '保留存档原文']) expect(html).toContain(word);
  for (const query of ['MVU 上下文', '智能压缩', '变量预算']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
});
