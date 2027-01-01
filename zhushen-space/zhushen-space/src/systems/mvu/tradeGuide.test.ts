import { expect, it } from 'vitest';
import { load } from 'js-yaml';
import { buildTrades } from './trades';
import { replayRules } from './replayRules';
import { tradeGuide } from './tradeGuide';

const full = buildTrades().rules;

it('未接收的赠礼保留完整说明，旧楼反复重算不追加交接提示', () => {
  const guide = tradeGuide(full, '', '钱伯把钱袋递到小周面前，等待答复。', '');
  expect(guide).toContain('不写赠送、入库、入账或扣减');
  expect(replayRules(replayRules(guide))).toBe(guide);
});

it('夺取工具时保留交接规则，旧楼重算也只补一次工具类型和原物品说明', () => {
  const legacy = full.slice(0, full.lastIndexOf('\n'));
  expect(tradeGuide(full, '', '他从对方手里夺下了对讲机。', '')).toBe(full);
  expect(full).toContain('普通工具用 /物品/-');
  expect(replayRules(legacy)).toBe(full);
  expect(replayRules(full)).toBe(full);
  const old = '类型限消耗品、材料、凡物、重要物品、宝石、功法';
  const current = replayRules(old);
  expect(current).toContain('材料、工具、凡物');
  expect(replayRules(current)).toBe(current);
});

it('日常略去大段交易示例，保留付款、交割和防重复规则，规则可解析且重算不叠加', () => {
  const short = tradeGuide(full, '去山顶看日出。', '你登上了山顶。', '昨天在集市买了瓶水。');
  expect(short.length).toBeLessThan(full.length / 2);
  expect(load('变量更新规则:\n' + short)).toMatchObject({
    变量更新规则: { 交易事件: { type: 'array', check: expect.any(Array) } },
  });
  for (const word of ['insert /交易事件/-', '类型', '交出', '收到', '编号', '数量', '金额', '货币', '对方',
    '服务支出', '非实物收入', '用途', '已结算', '不重复']) expect(short).toContain(word);
  expect(short).not.toContain('出售示例');
  expect(short.endsWith('\n')).toBe(false);
  expect(tradeGuide(full, '转移视线，与同伴交换眼神。', '你喝下治疗药剂。', '')).toBe(short);
  expect(tradeGuide(full.replaceAll('\n', '\r\n'), '', '', '')).toBe(short);
  expect(tradeGuide(short, '', '', '')).toBe(short);
  expect(replayRules(short)).toBe(short);
});

it.each([
  '去市场问价', '购买药剂', '把战利品卖掉', '挂单拍卖', '花费乐园币', '以物换物', '把青剑交给守卫',
  '向同伴赠送补给', '转移一件装备', '旅店住宿', '给医生付诊金', '缴纳入城费', '领取劳务报酬', '货款到账',
])('行动或正文涉及「%s」时保留原交易说明', text => {
  expect(tradeGuide(full, text, '', '')).toBe(full);
  expect(tradeGuide(full, '走进大厅', text, '')).toBe(full);
});

it('固定结算标题本身不唤醒交易，混合正文里的实付和劳务收入仍保留详例', () => {
  const clock = '> **【时间结算块｜固定放开头】**\n> 时间结算：+25分钟｜任务世界时间 17:40 → 18:05\n';
  const idle = '海面上漂着浓雾。'.repeat(400);
  const short = tradeGuide(full, '去海边', '', '');
  for (const label of [clock, '状态结算：体力恢复。', '击杀结算：0。', '成长结算：无。']) {
    expect(tradeGuide(full, '去海边', label + idle, '')).toBe(short);
    expect(tradeGuide(full, '继续', '', label)).toBe(short);
  }
  for (const cash of ['工钱当面结清。', '他付我十枚灰铁芬尼。', '他付给林远两枚芬尼。', '按时间结算工资。', '结算账款。', '买下一份干粮。']) {
    expect(tradeGuide(full, cash, '', '')).toBe(full);
    expect(tradeGuide(full, '去海边', clock + idle + cash + idle, '')).toBe(full);
    expect(tradeGuide(full, '去海边', clock.trimEnd() + '｜' + cash, '')).toBe(full);
  }
});

it('只用近期报价补足省略的成交意图，不因久远的交易保留模板，也不替换未知的旧规则', () => {
  const quote = '商人报价，一份五枚银币。';
  expect(tradeGuide(full, '就要这个。', '', quote)).toBe(full);
  expect(tradeGuide(full, '好。', '', quote)).toBe(full);
  expect(tradeGuide(full, '继续', '', quote + '风停了。'.repeat(120))).not.toBe(full);
  const legacy = '  交易事件:\n    type: array\n    check:\n      - 旧规则';
  expect(tradeGuide(legacy, '', '', '')).toBe(legacy);
  const special = full + '\n      - 额外限制';
  expect(tradeGuide(special, '', '', '')).toBe(special);
});
