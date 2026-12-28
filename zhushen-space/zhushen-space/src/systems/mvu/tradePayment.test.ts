import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useLedger } from '../ledger/ledgerStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { buildMvuSnapshot } from './snapshot';
import { partition } from './settlementGroups';
import { prepareMvuSettlement } from './narrative';
import { buildTrades } from './trades';
import { replayRules } from './replayRules';
import { locateMvuIssue } from './locate';

const sold: InventoryItem = { id: 'I_B1_03', name: '旧皮甲碎片', category: '材料', gradeDesc: '白色',
  quantity: 1, effect: '修补用', equipped: false, tags: [], addedAt: 1 };
const insert = (path: string, value: object) => ({ op: 'insert', path, value });
const trade = (value: object) => insert('/交易事件/-', value);
const sale = trade({ 类型: '出售', 交出: [{ 编号: sold.id, 数量: 1 }], 金额: 25, 货币: '当地货币' });
const pay = (金额: number, 类型: string, 用途?: string, 货币 = '当地货币') => trade({ 类型, 金额, 货币, 用途 });
const delta = (value: number) => ({ op: 'delta', path: '/世界/当地货币', value });
const drop = (名称: string, 获得途径: string) => insert('/物品/-', { 名称, 获得途径, 数量: 1, 类型: '重要物品', 效果: '凭证' });
const card = drop('白瓷级身份凭证', '边境小镇冒险者公会初次登记免费发放');
const trophy = drop('缺角哥布林左耳', '灰溪支沟背阴浅滩击杀哥布林后割取');
const story = '你卖掉旧皮甲碎片，收入25铜币。支付诊金24铜币、路费6铜币、住宿费4铜币。公会免费发放白瓷级身份凭证。击杀哥布林后割取左耳。';
const code = (ops: object[]) => '<UpdateVariable><Analysis>Check.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function plan(ops: object[], text = story, strict = false) {
  return prepareMvuSettlement(text, { update: code(ops) }, '', [], { strict });
}
function apply(mvu: ReturnType<typeof plan>, text = story) {
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('收支', () => new TurnSettlement(3).apply(text, 'narrative', { mvu }));
}
beforeEach(() => {
  useItems.setState({ items: [sold], recentlyDeleted: [], itemTurn: 3, panelEvents: [],
    currency: { 乐园币: 50, 灵魂钱币: 20, 技能点: 0, 黄金技能点: 0 } });
  useMisc.setState({ turnCount: 3, worldName: '四方世界', localCurrencyName: '铜币', localCurrency: 60 });
  useNpc.setState({ npcs: {} });
  useLedger.getState().clear();
  seedItemsIfEmpty(useItems.getState().items);
  seedWalletIfEmpty({ ...useItems.getState().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  localStorage.clear();
});

it.each([true, false])('出售与三笔服务合计 -9，兼容同额钱包声明 %s，只收付款一次', repeat => {
  const ops = [sale, pay(24, '服务支出', '诊金'), pay(6, '路费'), pay(4, '住宿'), card, trophy];
  const mvu = plan(repeat ? [delta(-9), ...ops] : ops);
  expect(mvu.issues).toBeUndefined();
  expect(mvu.trades).toHaveLength(4);
  expect(mvu.trades?.[1]).toContain('服务支出 · 诊金');
  apply(mvu);
  expect(useMisc.getState().localCurrency).toBe(51);
  expect(useItems.getState().items.map(it => it.name)).toEqual(['白瓷级身份凭证', '缺角哥布林左耳']);
  expect(useItems.getState().recentlyDeleted).toHaveLength(0);
});

it('实物购买、非实物收入和治疗费按币种分别汇总', () => {
  const mvu = plan([drop('银钥匙', '向商人购买'),
    trade({ 类型: '购买', 收到: [{ 编号: '/物品/0', 数量: 1 }], 金额: 5, 货币: '乐园币' }),
    pay(9, '非实物收入', '跑腿', '乐园币'), pay(3, '治疗', undefined, '魂币'), pay(6, '服务', '住宿', '铜币')],
    '买下银钥匙支付5乐园币，另赚9乐园币跑腿费。你支付治疗费3魂币、住宿费6铜币。');
  expect(mvu.issues).toBeUndefined();
  apply(mvu);
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 54, 灵魂钱币: 17 });
  expect(useMisc.getState().localCurrency).toBe(54);
  expect(useItems.getState().items.filter(it => it.name === '银钥匙')).toHaveLength(1);
});

it('只有明确的本币收入时也能登记币种', () => {
  useMisc.setState({ localCurrencyName: '', localCurrency: 0 });
  apply(plan([pay(6, '非实物收入', '向导报酬', '银铢')], '主角已收到向导报酬6银铢。'));
  expect(useMisc.getState()).toMatchObject({ localCurrencyName: '银铢', localCurrency: 6 });
});

it('登记费明确未付时，严格模式拦截，自动放行只跳过钱款组，原生宽松按指令记账', () => {
  useMisc.setState({ worldName: '锈潮港', localCurrencyName: '黑水先令', localCurrency: 5 });
  const text = '你递给克劳夜役回执。你尚未支付2枚黑水先令登记费。雨停了。';
  const ops = [pay(2, '服务支出', '登记费'), delta(-2), { op: 'replace', path: '/世界/天气', value: '放晴' }];
  const strict = plan(ops, text, true);
  expect(strict.plan.pending).toMatch(/交易核对失败.*第1条.*未支付/);
  expect(strict.apply).toBeUndefined();
  const reviewed = prepareMvuSettlement(text, { update: code(ops) }, '', [], { lenient: true });
  expect(reviewed.issues).toMatchObject([{ code: 'MVU-300', indices: [0, 1], level: '跳过' }]);
  apply(reviewed, text);
  expect(useMisc.getState()).toMatchObject({ localCurrency: 5, weather: '放晴' });
  const relaxed = prepareMvuSettlement(text, { update: code(ops) }, '', [], { relaxed: true });
  expect(relaxed.issues).toBeUndefined();
  apply(relaxed, text);
  expect(useMisc.getState().localCurrency).toBe(3);
});

it('费用须对应同一付款人、收款方、币种、金额与用途，不以他人欠费或先欠后付否定实际付款', () => {
  const lodging = pay(2, '服务支出', '住宿');
  const named = trade({ 类型: '住宿', 对方: '店主', 货币: '铜币', 金额: 2 });
  expect(plan([named], '你并未向店主缴纳两枚铜币的住宿费。', true).plan.pending).toContain('未支付');
  expect(plan([lodging], '你还没有支付住宿费２铜币。', true).plan.pending).toContain('未支付');
  for (const text of ['她尚未支付2铜币住宿费。', '你尚未支付12铜币住宿费。', '你尚未支付2乐园币住宿费。',
    '你尚未支付2铜币车费。', '你尚未支付2铜币住宿费吗？', '你尚未支付2铜币住宿费，随后结清了尾款。',
    '你尚未支付2铜币住宿费。随后递去两枚铜币。', '你尚未支付2铜币住宿费，后来补足了。',
    '你已经支付2铜币住宿费。你尚未支付2铜币住宿费。', '如果你尚未支付2铜币住宿费，请到前台。']) {
    expect(plan([lodging], text, true).plan.pending, text).toBeUndefined();
  }
  expect(plan([named], '你尚未向伙计支付2铜币住宿费。', true).plan.pending).toBeUndefined();
  expect(plan([named], '你尚未支付2铜币住宿费。', true).plan.pending).toBeUndefined();
  expect(useMisc.getState().localCurrency).toBe(60);
});

it('三笔裸购买不能猜成服务或关联免费凭证。仅独立取得的物品保留，不能漏扣或漏给货款', () => {
  const ops = [delta(-9), { op: 'replace', path: '/物品/I_B1_03/数量', value: 0 }, card, trophy,
    sale, pay(24, '购买'), pay(6, '购买'), pay(4, '购买')];
  expect(plan(ops, story, true).apply).toBeUndefined();
  const mvu = plan(ops);
  expect(mvu.issues).toMatchObject([{ code: 'MVU-300', indices: [0, 1, 4, 5, 6, 7], level: '跳过',
    reason: expect.stringMatching(/第6、7、8条.*收到.*服务支出/) }]);
  expect(locateMvuIssue(code(ops), true, mvu.issues![0], 0)).toMatchObject({ operation: 5, path: '/交易事件/-' });
  apply(mvu);
  expect(useMisc.getState().localCurrency).toBe(60);
  expect(useItems.getState().items.map(it => it.name)).toEqual([sold.name, '白瓷级身份凭证', '缺角哥布林左耳']);
});

it('同轮 NPC 从自己背包消耗药品时，收支失败不连带独立战利品', () => {
  const snapshot = buildMvuSnapshot();
  snapshot.data.在场NPC = { C1: { 背包: { I_C1_04: { 名称: '拔毒膏' } } } };
  const medicine = { op: 'delta', path: '/NPC/C1/物品/I_C1_04/数量', value: -1 };
  const ops = [medicine, delta(-9), sale, pay(24, '购买'), card, trophy];
  expect(partition(ops, snapshot, '', story).groups.map(g => g.indices)).toEqual([[0, 1, 2, 3], [4], [5]]);
  snapshot.data.在场NPC = { C1: { 背包: { I_C1_04: { 名称: '白瓷级身份凭证' } } } };
  expect(partition(ops, snapshot, '', story).groups.map(g => g.indices)).toEqual([[0, 1, 2, 3, 4], [5]]);
});

it('仅金额的购买失败后保留已有武器杀敌数及普通离场、动机、目标，药材与收支一起保留原值', () => {
  const sword: InventoryItem = { ...sold, name: '短铁剑', category: '武器', id: 'I_B1_05', killCount: '0' };
  useItems.setState({ items: [sold, sword] });
  itemCoreReset();
  seedItemsIfEmpty(useItems.getState().items);
  useNpc.getState().upsertNpc('C1', { name: '玛尔塔', onScene: true, items: [{ ...sold, id: 'I_C1_04', name: '拔毒膏' }] });
  const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
  const ops = [delta(-9), replace('/装备/I_B1_05/杀敌数', '1'), replace('/NPC/C1/在场', false),
    replace('/NPC/C1/当前动机', '打烊后封炉歇息。'), replace('/NPC/C1/短期目标', '天亮后清点草药。'),
    { op: 'delta', path: '/NPC/C1/物品/I_C1_04/数量', value: -1 }, card, trophy, sale, pay(24, '购买')];
  const mvu = plan(ops);
  expect(mvu.issues).toMatchObject([{ indices: [0, 5, 8, 9], reason: expect.stringContaining('第10条') }]);
  apply(mvu);
  expect(useMisc.getState().localCurrency).toBe(60);
  expect(useItems.getState().items.find(x => x.id === sword.id)?.killCount).toBe('1');
  expect(useNpc.getState().npcs.C1).toMatchObject({ onScene: false, motiveNow: '打烊后封炉歇息。',
    shortGoal: '天亮后清点草药。', items: [{ name: '拔毒膏', quantity: 1 }] });
});

it('交接、死亡、归属变化与未建档对象保持关联，不能独立结算杀敌或离场', () => {
  const snapshot = buildMvuSnapshot();
  snapshot.data.装备 = { I_B1_05: { 名称: '短剑' } };
  snapshot.data.在场NPC = { C1: { 在场: true, 背包: { I_C1_04: { 名称: '拔毒膏' } } } };
  const count = { op: 'replace', path: '/装备/I_B1_05/杀敌数', value: '1' };
  const exit = { op: 'replace', path: '/NPC/C1/在场', value: false };
  const dose = { op: 'delta', path: '/NPC/C1/物品/I_C1_04/数量', value: -1 };
  const cases = [
    [count, { ...count, path: '/装备/I_B1_05/数量', value: 0 }, sale],
    [count, trade({ 类型: '出售', 交出: [{ 编号: 'I_B1_05', 数量: 1 }] })],
    [{ ...count, path: '/装备/未知装备/杀敌数' }, sale],
    [exit, dose, card, trade({ 类型: '转移', 对方: 'C1' })],
    [exit, dose, count, trade({ 类型: '赠送', 对方: 'C1' })],
    [exit, dose, { op: 'replace', path: '/NPC/C1/状态', value: '已死亡' }, { ...count, path: '/装备/I_B1_05/数量' }, sale],
  ];
  for (const ops of cases) expect(partition(ops, snapshot, '', story).groups).toHaveLength(1);
});

it('索引、同名、付费、赠送、来源不明和内容冲突的条目不能脱离原组', () => {
  const snapshot = buildMvuSnapshot();
  const purchase = pay(8, '购买');
  const sets = [
    [card, purchase, { op: 'replace', path: '/新增物品/0/数量', value: 3 }],
    [card, card, purchase], [drop('金丝', '免费领取后又支付了5枚铜币'), purchase],
    [drop('银丝', '商人'), purchase], [card, trade({ 类型: '赠送', 对方: '商人' })],
    ...['/物品/1', '/新增物品/1'].map(编号 => [card, trophy,
      trade({ 类型: '购买', 收到: [{ 编号, 数量: 2 }], 金额: 1, 货币: '当地货币' })]),
  ];
  for (const ops of sets) expect(partition(ops, snapshot, '', story).groups).toHaveLength(1);
  expect(partition([card, purchase], snapshot, '', '你买下白瓷级身份凭证。').groups).toHaveLength(1);
});

it('金额冲突、凭空改价、缺用途、重复记账、余额不足和夹带商品都不能放行', () => {
  const service = pay(24, '服务支出', '治疗');
  for (const ops of [[sale, delta(-9)], [service, delta(-23)], [service, service], [pay(13, '服务支出')],
    [pay(-6, '治疗')], [pay(0, '治疗')], [pay(1.2, '治疗')], [pay(61, '治疗')], [pay(6, '购买', '住宿')],
    [trade({ 类型: '服务支出', 用途: '诊金', 货币: '铜币', 金额: 24, 收到: [{ 编号: sold.id, 数量: 1 }] })]]) {
    expect(plan(ops).plan.pending).toBeTruthy();
  }
  expect(useMisc.getState().localCurrency).toBe(60);
});

it('面板已扣相同服务费时避免二次支付，同额且明确的新服务仍可结算', () => {
  useItems.setState({ panelEvents: [{ id: 'p', source: '产业门票', items: [], coins: [{ name: '乐园币', delta: -5, left: 50 }] }] });
  const ops = [pay(5, '服务支出', '入场费', '乐园币')];
  expect(plan(ops, '面板已经扣过5乐园币门票。').plan.pending).toContain('面板已结算');
  apply(plan(ops, '你又支付了5乐园币入场费。'));
  expect(useItems.getState().currency.乐园币).toBe(45);
});

it('本轮和旧回合重算都带可解析的收支模板，反复重算不叠加规则', () => {
  const rules = buildTrades().rules;
  const old = '  交易事件:\n    type: array\n    check:\n      - 旧规则';
  for (const text of [rules, replayRules(old)]) {
    expect(load('变量更新规则:\n' + text)).toBeTruthy();
    expect(text).toContain('"类型":"服务支出"');
    expect(text).toContain('"类型":"非实物收入"');
    expect(replayRules(text)).toBe(text);
  }
});
