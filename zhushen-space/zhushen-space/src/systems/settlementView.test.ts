import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SourceLedger, WorldSettlement } from '../components/WorldSettlement';
import { gradeRewards } from './settlementGrade';
import { actualLines, rewardDetails, settlementPresentation, settlementView, type PostedSettlement } from './settlementView';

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

function rated(): PostedSettlement {
  const receipt = sample();
  receipt.source = 107;
  receipt.actual = ['乐园币 +35,900（现有 36,225）','普通属性点 +20（现有 28）','技能点 +14'];
  receipt.plan = {...receipt.plan, grade:'S+',baseGrade:'S',worldSource:107,amount:35000,encounterAmount:0,
    mainStages:4,mainStagesTotal:4,hiddenDone:1,effectiveCount:6,gradeReasons:['完美攻略，晋升 S+'],
    attrPoints:25,attrPaid:5,attrFromLevel:9,attrDue:11,skillPoints:10,levels:3,
    milestones:['首次获得 S+'],paidLines:['三夜日志 · 乐园币 ×200'],dueLines:['隐秘委托 · 技能点 ×1']};
  return receipt;
}

it('新版收据按当次评级过程显示，不使用旧百分制，展示有效项、里程碑和实收分解', () => {
  const receipt = rated();
  const shown = settlementPresentation('<世界结算>原清单</世界结算>', receipt);
  expect(shown.receipt).toBe(receipt);
  const html = renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest: false, record: '' }));
  for (const word of ['主线任务链', '主线环节','4 / 4', '有效任务', '6 项', '综合评级 S+', '基础 S → 综合 S+',
    '完美攻略', '还需 43% 世界之源','首次获得 S+','现有 36,225','属性点核定总额 25','已领 5 · 升级附加 9 · 本次补发 11'])
    expect(html).toContain(word);
  expect(html).not.toContain('71.3');
  expect(html).not.toContain('确认转化');
  expect(rewardDetails(receipt.plan,'乐园币')).toEqual(['通关奖励 +35,000','此前已领　三夜日志 · 乐园币 ×200']);
  expect(rewardDetails(receipt.plan,'技能点')).toEqual(['通关奖励 +10','升级附加 +3','任务补发　隐秘委托 · 技能点 ×1']);
});

it('旧收据保留原有高档，新收据支持正负档，损坏的计数或等级回退为纯文字', () => {
  for (const grade of ['SS','SSS'] as const) {
    const receipt = sample();
    receipt.plan.grade = grade;
    expect(settlementPresentation('',receipt).receipt).toBe(receipt);
    const html = renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest:false, record:'' }));
    expect(html).toContain('综合评级 ' + grade);
    expect(html).toContain('1,000 × 1.3 = 1,300 乐园币');
    expect(html).not.toContain('世界级宝箱');
  }
  for (const grade of ['S-','A+','E-','D+'] as const) {
    const receipt = rated();
    receipt.plan.grade = grade;
    expect(settlementPresentation('',receipt).receipt).toBe(receipt);
  }
  const receipt = rated();
  receipt.plan.mainStages = NaN;
  expect(settlementPresentation('',receipt).receipt).toBeUndefined();
});

it.each(['SS','SSS'] as const)('新版 %s 收据完整显示评级、通关奖励和实际宝箱，已达到的等级不再作为缺口', grade => {
  const receipt = rated();
  const reward = gradeRewards(grade,1,1);
  const amount = reward.amount.toLocaleString('zh-CN');
  const worldChest = grade === 'SSS';
  receipt.source = worldChest ? 150 : 149.5;
  receipt.actual = ['乐园币 +' + amount,...(worldChest ? ['入包　世界级宝箱 ×1'] : [])];
  receipt.plan = {...receipt.plan,...reward,grade,gradeReasons:['本次评价 ' + grade],
    worldSource:receipt.source,worldChest,paidLines:[],dueLines:[],milestones:[]};
  const render = () => renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest:true, record:'' }));
  expect(settlementPresentation('',receipt).receipt).toBe(receipt);
  const html = render();
  expect(html).toContain('data-length="' + grade.length + '">' + grade + '</span>');
  expect(html).toContain('基础 S → 综合 ' + grade);
  expect(html).toContain('通关奖励 +' + amount);
  expect(html).toContain(worldChest ? 'class="ws-world-chest">世界级宝箱 ×1' : '世界级宝箱 · 还需 0.5% 世界之源</p>');
  expect(html).not.toContain('需 S+');
});

it('未满足宝箱评级与世界之源门槛时分别标出差距', () => {
  const receipt = rated();
  receipt.plan.grade = 'S';
  const html = renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest:true, record:'' }));
  expect(html).toContain('还需 43% 世界之源 · 需 S+ 及以上评价');
});

it('改领钥匙和转化世界之种的收据不宣称收到额外世界级宝箱', () => {
  const receipt = rated();
  Object.assign(receipt.plan,{worldSource:154,worldKeys:true,worldChest:false,gradeReasons:['已选择世界钥匙 ×3，替代世界级宝箱']});
  const render = () => renderToStaticMarkup(createElement(WorldSettlement, { receipt, latest: true, record: '' }));
  expect(render()).toContain('已改领世界钥匙 ×3');
  expect(render()).not.toContain('世界级宝箱');
  Object.assign(receipt.plan, {worldKeys:false,seedExchange:true,amount:0});
  expect(render()).toContain('已转化世界之种');
  expect(render()).not.toContain('世界级宝箱');
});
