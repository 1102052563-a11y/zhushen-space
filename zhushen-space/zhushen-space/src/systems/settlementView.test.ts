import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SourceLedger, WorldSettlement } from '../components/WorldSettlement';
import { actualLines, settlementPresentation, settlementView, type PostedSettlement } from './settlementView';

function sample(): PostedSettlement {
  return {
    world: '雾港', source: 125.6, careNeeded: true,
    actual: ['世界之源 125.6% → 0%', '乐园币 +1420（现有 1980）', '技能点 +3', '入包　雾灯 ×1', '生命 88/110　能量 2/3'],
    notes: ['未自动治疗。'],
    sourceJournal: [
      { visit: 'v', key: 'start', kind: '期初', turn: 0, label: '本次行程已有累计', amount: 100, total: 100 },
      { visit: 'v', key: 'end', kind: '终局', turn: 18, label: '重燃灯塔', amount: 25.6, total: 125.6 },
    ],
    plan: {
      worldName: '雾港', worldTier: '一阶', playerTier: '一阶', worldSource: 125.6,
      mainDone: 1, sideDone: 1, hiddenDone: 0, failed: 0, complete: true, forced: false, tasks: [],
      scores: { main: 100, source: 75, side: 10, special: null }, score: 71.3, grade: 'B',
      base: 1000, multiplier: 1.3, currency: '乐园币', amount: 1300, encounterAmount: 80,
      attrPoints: 0, realAttrPoints: 0, skillPoints: 3, goldSkillPoints: 0, potential: 0, levels: 0, brandLevels: 1,
      chest: '', crystal: null, medal: false,
      promises: [{ taskId: 'T_1', taskName: '守灯', ring: 3, reward: '乐园币 ×50' }],
      paidLines: ['守灯 · 乐园币 ×10'], dueLines: ['守灯 · 乐园币 ×40'],
    },
  };
}

it('新清单从正文单独折叠，HTML 以文本呈现，实收、核定和任务补差分开显示', () => {
  const receipt = sample();
  const record = '乐园币 +99999\n```html\n<img src=x>\n```';
  const original = '港口天亮了。\n<世界结算>' + record + '</世界结算>\n回到专属房间。';
  const shown = settlementPresentation(original, receipt);
  expect(shown.text).toBe('港口天亮了。\n\n回到专属房间。');
  expect(shown.record).toBe(record);
  expect(shown.receipt).toBe(receipt);
  const html = renderToStaticMarkup(createElement(WorldSettlement, { receipt, record: shown.record, latest: true }));
  const [report, story] = html.split('剧情记录');
  expect(report).not.toContain('99999');
  expect(story).toContain('99999');
  expect(story).toContain('&lt;img');
  expect(html).not.toContain('<img');
  const [net, basis] = report.split('评分与奖励明细');
  for (const line of ['综合评级 B', '雾港', '125.6%', '+25.6%', '重燃灯塔', '+1420', '现有 1980', '入包　雾灯 ×1',
    '生命 88/110', '询问治疗方案', '未自动治疗']) expect(net).toContain(line);
  for (const line of ['未计入', '1,000 × 1.3 = 1,300 乐园币', '战斗折算', '80 乐园币',
    '此前已领　守灯 · 乐园币 ×10', '本次应付　守灯 · 乐园币 ×40', '守灯 · 第3环　乐园币 ×50']) expect(basis).toContain(line);
});

it('历史楼层只显示该楼快照，不提供当前治疗入口，也不展开原始清单', () => {
  const receipt = sample();
  const html = renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest: false, record: '旧清单' }));
  expect(html).toContain('第 18 回合');
  expect(html).not.toContain('询问治疗方案');
  expect(html).not.toContain('<details open');
  expect(html).not.toContain('第 0 回合');
});

it('旧档和损坏的计划仍显示原有校对结果', () => {
  const old = { world: '雾港', actual: ['生命 1/2'], notes: [], recoveryUnconfirmed: true };
  const text = '<世界结算>**恢复完成**</世界结算>';
  const legacy = settlementView(text, old);
  expect(legacy).toContain('恢复待核对');
  expect(settlementPresentation(text, old)).toEqual({ text: legacy, record: '', receipt: undefined });
  expect(settlementPresentation(text, { ...old, plan: { ...sample().plan, amount: NaN } }).text).toBe(legacy);
  expect(settlementPresentation('普通对话').text).toBe('普通对话');
});

it('负向变化与余额完整保留，不从同伴或物品说明中抠出主角奖励', () => {
  const other = ['队友　属性点 +10、技能点 +3', '入包　铁片 ×1'];
  const lines = actualLines(['灵魂钱币 -10（现有 1,200）', '真实属性点 +2', ...other]);
  expect(lines.balances).toEqual([{ name: '灵魂钱币', change: '-10', balance: '1,200' }, { name: '真实属性点', change: '+2' }]);
  expect(lines.other).toEqual(other);
});

it('无流水保留实际总额，不构造空明细', () => {
  const html = renderToStaticMarkup(createElement(SourceLedger, { total: 146.5 }));
  expect(html).toContain('146.5%');
  expect(html).not.toContain('<details');
});
