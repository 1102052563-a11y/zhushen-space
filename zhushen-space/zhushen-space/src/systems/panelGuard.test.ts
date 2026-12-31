import { expect, it } from 'vitest';
import { panelGuard } from './panelGuard';
import type { PanelEntry } from './panelHistory';

const bill = (id: string, source: string, delta: number, left: number): PanelEntry => ({
  id, source, items: [], coins: [{ name: '乐园币', delta, left }],
});
const records = [
  bill('P1-1', '系统商店购买', -40, 4960),
  bill('P1-2', '装备强化', -98, 4862),
  bill('P1-3', '装备强化', -297, 4565),
  bill('P1-4', '装备强化', -710, 3855),
  bill('P1-5', '系统商店出售', 60, 3915),
];
const balance = 3915;

it.each([false, true])('回顾技能树不改变技能目标，另行练习和无关技能照常写入，原生 %s', native => {
  const event: PanelEntry = { id: 'P72-16', source: '技能树学习', items: [], coins: [],
    facts: [{ text: '点亮万剑归宗', target: { owner: 'B1', kind: '技能', name: '万剑归宗' } }] };
  const before = { 技能: { S_B1_03: { 名称: '万剑归宗', 目标: '群体' }, S_B1_04: { 名称: '霜步', 目标: '自身' } } };
  const next = structuredClone(before);
  next.技能.S_B1_03.目标 = '群体（至多6个目标）';
  next.技能.S_B1_04.目标 = '自身与队友';
  const review = panelGuard([event], '回顾技能树', '你回想刚刚点亮的万剑归宗。');
  expect(review.stripMvu(before, next, [], native)).toEqual([expect.stringContaining('技能「万剑归宗」')]);
  expect(next.技能.S_B1_03.目标).toBe('群体');
  expect(next.技能.S_B1_04.目标).toBe('自身与队友');
  next.技能.S_B1_03.目标 = '单体';
  const practice = panelGuard([event], '我练习万剑归宗。', '你把剑势收拢成一线。');
  expect(practice.stripMvu(before, next, [], native)).toEqual([]);
  expect(next.技能.S_B1_03.目标).toBe('单体');
});

const payment = (amount: number, reason = '') => ({
  type: 'transferCurrency' as const, data: { from: 'B1', amount, reason }, raw: '',
});

it.each([1105, 395, 1007])('混合交易中重报连续装备强化的 %i 币，普通指令、绝对余额和两种 MVU 均不再扣费', amount => {
  const guard = panelGuard(records, '回房休息', '你摸了摸刚强化完的护腕。');
  expect(guard.blocked(payment(amount, '装备强化费用'))).toBe(true);
  expect(guard.state({ key: '乐园币', op: '-=', value: amount, raw: '' }, balance)).toBe(true);
  expect(guard.state({ key: '乐园币', op: '=', value: balance - amount, raw: '' }, balance)).toBe(true);
  const before = { 主角: { 乐园币: balance } };
  for (const native of [false, true]) {
    const next = { 主角: { 乐园币: balance - amount } };
    expect(guard.stripMvu(before, next, [], native)).toHaveLength(1);
    expect(next).toEqual(before);
  }
});

it('其他交易穿插时只累计强化单，不组合跳过中间一笔的数额、不跨来源或币种', () => {
  const interleaved = [records[1], records[0], ...records.slice(2)];
  const guard = panelGuard(interleaved);
  expect(guard.blocked(payment(1105))).toBe(true);
  expect(guard.blocked(payment(808))).toBe(false); // 98 + 710，中间还有 297
  expect(guard.blocked(payment(435))).toBe(false); // 98 + 40 + 297，混入购物
  expect(guard.state({ key: '灵魂钱币', op: '-=', value: 395, raw: '' }, balance)).toBe(false);
  expect(guard.state({ key: '乐园币', op: '+=', value: 395, raw: '' }, balance)).toBe(false);
  expect(guard.blocked(payment(297))).toBe(true);
  expect(guard.blocked(payment(1085))).toBe(true); // 原有整批净额保护
  expect(panelGuard(records.map(r => ({ ...r, source: '系统商店购买' }))).blocked(payment(395))).toBe(false);
});

it('高额尝试和中途退款都不能被跨过凑数，后续连续扣费仍受保护', () => {
  const prior = bill('P1-6', '装备强化', -900, 4060);
  const refund = bill('P1-7', '装备强化', 15, 4617);
  expect(panelGuard([...records, prior]).blocked(payment(395))).toBe(true);
  expect(panelGuard([prior, ...records]).blocked(payment(395))).toBe(true);
  expect(panelGuard([records[1], prior, records[2]]).blocked(payment(395))).toBe(false);
  expect(panelGuard([records[1], refund, records[2]]).blocked(payment(395))).toBe(false);
});

it('独立新消费、同额车费、重新购买以及本轮新交易保留', () => {
  expect(panelGuard(records, '再买入场券，支付395乐园币').blocked(payment(395))).toBe(false);
  const fresh = panelGuard(records, '去码头', '你向车夫支付395乐园币车费。');
  const ride = { 主角: { 乐园币: balance - 395 } };
  expect(fresh.stripMvu({ 主角: { 乐园币: balance } }, ride)).toEqual([]);
  expect(ride.主角.乐园币).toBe(balance - 395);
  expect(panelGuard(records, '我去码头', '他回顾了之前的强化，随后又支付了1,007乐园币车费。')
    .blocked(payment(1007))).toBe(false);
  expect(panelGuard(records).blocked(payment(1105, '支付1105乐园币住宿费'))).toBe(false);
  const guard = panelGuard(records, '去交易区', '你向商人买下一袋盐。');
  const trade = { 类型: '购买', 货币: '乐园币', 金额: 395, 收到: [{ 编号: '/新增物品/0', 数量: 1 }] };
  const next = { 主角: { 乐园币: balance - 395 }, 交易事件: [trade], 新增物品: [{ 名称: '粗盐', 数量: 1 }] };
  expect(guard.stripMvu({ 主角: { 乐园币: balance } }, next)).toEqual([]);
  expect(next.主角.乐园币).toBe(balance - 395);
  expect(next.交易事件).toEqual([trade]);
});
