import { useFaction } from '../store/factionStore';
import { useMisc } from '../store/miscStore';
import { beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { panelEntries, panelSummary, recordPanelFact } from './panelHistory';
import { runStateTransaction } from './stateTransaction';
import { TurnSettlement } from './turnSettlement';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { storyNotices } from './narrativeContext';
import { panelGuard } from './panelGuard';

const bag = () => useItems.getState();
const potion: InventoryItem = {
  id: 'I_B1_1', name: '止血药', category: '消耗品', quantity: 2,
  gradeDesc: '白色', effect: '止血', tags: [], equipped: false, addedAt: 0,
};
const ore = { ...potion, id: 'I_B1_2', name: '铁矿', quantity: 6, category: '材料' as const };
function craft() {
  runStateTransaction('合成入库', () => {
    bag().consumeItem(ore.id, 2);
    bag().addItem({ ...potion, id: 'I_B1_3', quantity: 1 });
    bag().adjustCurrency('乐园币', -100, '合成费用');
  });
}
const reply = (ops: object[], story = '你收起刚合成的止血药，离开了工坊。') =>
  story + '<UpdateVariable><Analysis>Checking changes</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const verify = () => {
  expect(bag().items.map(it => it.quantity)).toEqual([3, 4]);
  expect(bag().currency.乐园币).toBe(400);
};
beforeEach(() => {
  useItems.setState({ panelEvents: [], items: [{ ...potion }, { ...ore }], recentlyDeleted: [],
    currency: { 乐园币: 500, 灵魂钱币: 0, 黄金技能点: 0, 技能点: 0 } });
});

it('只记录已提交的实际差额，事务失败时同步撤销，读档后复用收据', () => {
  expect(() => runStateTransaction('外层', () => { craft(); throw Error('未完成'); })).toThrow('未完成');
  expect(bag().panelEvents).toEqual([]);
  expect(bag().currency.乐园币).toBe(500);
  craft();
  verify();
  const saved = JSON.parse(JSON.stringify(bag().panelEvents));
  expect(panelEntries([null, ...saved, {}])).toEqual(saved);
  const summary = panelSummary(saved);
  for (const s of ['面板已结算', '止血药', '铁矿', '-2（余4）', '+1（余3）', '乐园币-100（余400）']) expect(summary).toContain(s);
  const request = { userText: '走吧', opts: {}, narrateOnly: false, npcIds: new Set(), lastNarrative: '',
    setGrants() {}, currentWorldRumors: () => [] } as Parameters<typeof storyNotices>[0];
  expect(JSON.stringify(storyNotices(request).preludeBlock)).toContain('面板已结算');
  expect(JSON.stringify(storyNotices({ ...request, mvu: true }).preludeBlock)).not.toContain('面板已结算');
  expect(bag().panelEvents).toEqual(saved);
});

it('常规正文、物品阶段重试都不会二次扣料、发奖或扣费，提交只清掉已送达的记录', () => {
  craft();
  const book = new TurnSettlement(1);
  book.stagePanelHistory('离开工坊');
  runStateTransaction('背包使用', () => bag().consumeItem(ore.id, 1));
  const commands = '<state>乐园币 -= 100</state>\n<upstore>consumeItem({"owner":"B1","itemId":"I_B1_2","quantity":2})</upstore>\n<upstore>' +
    'createItem({"owner":"B1","item":{"name":"止血药","category":"消耗品","quantity":1}})</upstore>';
  book.apply('你离开了工坊。' + commands, 'narrative');
  book.apply(commands, 'item-phase-retry');
  expect(book.brief()).toContain('合成入库');
  expect(bag().items.map(it => it.quantity)).toEqual([3, 3]);
  expect(bag().currency.乐园币).toBe(400);
  expect(bag().panelEvents.map(e => e.source)).toEqual(['背包使用']);
});

it('MVU 联合和分离都看到收据，待核对时保留记录，成功时只剔除重复变化', () => {
  craft();
  for (const split of [false, true]) {
    const list = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '走吧' }], '走吧', split);
    expect(list.some(m => m.content.includes('面板已结算'))).toBe(true);
  }
  new TurnSettlement(2).apply('不完整', 'narrative', { mvu: prepareMvuSettlement('不完整', {}) });
  expect(bag().panelEvents).toHaveLength(1);
  const text = reply([
    { op: 'delta', path: '/背包/I_B1_1/数量', value: 1 },
    { op: 'delta', path: '/背包/I_B1_2/数量', value: -2 },
    { op: 'delta', path: '/主角/乐园币', value: -100 },
    { op: 'delta', path: '/主角/生命值', value: -1 },
  ]);
  const mvu = prepareMvuSettlement(text, {});
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(3).apply(text, 'narrative', { mvu });
  expect(mvu.panelSkips).toHaveLength(3);
  expect(mvu.receipt?.checks.join()).toContain('面板已结算');
  expect(bag().panelEvents).toEqual([]);
  verify();
});

it('允许本轮喝掉刚入库的药剂及同额车费，重演强化则不扣费', () => {
  craft();
  const text = reply([{ op: 'delta', path: '/背包/I_B1_1/数量', value: -1 },
    { op: 'delta', path: '/主角/乐园币', value: -100 }], '你喝下止血药，支付100乐园币车费。');
  const mvu = prepareMvuSettlement(text, {}, '喝下止血药，再付100乐园币车费');
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(4).apply(text, 'narrative', { mvu });
  expect(bag().items[0].quantity).toBe(2);
  expect(bag().currency.乐园币).toBe(300);
  runStateTransaction('装备强化', () => {
    useItems.setState({ items: [{ ...potion, name: '长剑', enhanceLevel: 3 }, ore] });
    bag().adjustCurrency('乐园币', -50, '强化');
  });
  expect(panelSummary(bag().panelEvents)).toContain('强化+0→+3');
  expect(panelGuard(bag().panelEvents).blocked({ type: 'transferCurrency',
    data: { from: 'B1', amount: 50, reason: '强化' }, raw: '' })).toBe(true);
});

it('普通模式重提合成、同名 NPC 入库、交易只放行各自涉及的明细', () => {
  craft();
  const guard = panelGuard(bag().panelEvents, '去会场', '你之前获得止血药，消耗铁矿。你支付了1000乐园币门票。');
  expect(guard.blocked({ type: 'consumeItem', data: { itemId: '铁矿' }, raw: '' })).toBe(true);
  expect(guard.blocked({ type: 'createItem', data: { item: { '1': '止血药' } }, raw: '' })).toBe(true);
  expect(guard.blocked({ type: 'createItem', data: { item: { owner: 'N1', '1': '止血药' } }, raw: '' })).toBe(false);
  expect(guard.blocked({ type: 'transferCurrency', data: { from: 'B1', amount: 100 }, raw: '' })).toBe(true);
  const before = { 背包: { I_B1_2: { 名称: '铁矿', 数量: 4 } }, 主角: { 乐园币: 400 } };
  const next = { 背包: { I_B1_2: { 名称: '铁矿', 数量: 2 } }, 主角: { 乐园币: 300 },
    交易事件: [{ 类型: '购买', 货币: '灵魂钱币', 金额: 40, 收到: [{ 编号: 'I_B1_5', 数量: 1 }] }] };
  expect(guard.stripMvu(before, next)).toHaveLength(2);
  expect(next).toMatchObject(before);
});

it('开箱产物只进一次，同回合完整势力透过真实 MVU 入口写入并显示回执', () => {
  useMisc.setState({ worldName: '白城', worldTime: '第1天 12:00', turnCount: 4 });
  useFaction.getState().clearAll();
  runStateTransaction('开箱入库', () => bag().addItem({ ...potion, id: 'I_B1_4', quantity: 1 }));
  const sample = {
    名称: '白塔会', 类型: '法师公会', 规模: '中型', 实力等级: '一阶法师为主', 地盘: '西城白塔', 首领: '罗林',
    核心成员: '三名导师', 势力关系: '巡夜队：友好', 对主角态度: 0, 目标: '守住城门', 资源: '两队卫兵',
    状态: '备战', 背景: '由守塔人组建', 资产: '白塔与药铺',
  };
  const text = reply([
    { op: 'insert', path: '/新增物品/-', value: { 名称: '止血药', 类型: '消耗品', 数量: 1, 效果: '止血' } },
    { op: 'insert', path: '/新增势力/-', value: sample },
  ], '你把开箱得到的止血药收好，白塔会的两队卫兵正在守门。');
  const mvu = prepareMvuSettlement(text, {});
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(4).apply(text, 'narrative', { mvu });
  expect(bag().items[0].quantity).toBe(3);
  expect(useFaction.getState().factions.F1).toMatchObject({ name: '白塔会', goal: sample.目标, leader: sample.首领 });
  expect(mvu.receipt?.changes.join()).toContain('新建势力 · 白塔会');
  expect(mvu.receipt?.checks.join()).toContain('跳过重复更新 · 止血药');
});

it('频道购买被 MVU 再报为完整交易时剔除同笔交易、物品及货款，本轮新购买照常放行', () => {
  runStateTransaction('频道购买', () => {
    bag().adjustCurrency('乐园币', -100, '频道购买');
    bag().addItem({ ...potion, id: 'I_B1_3', quantity: 1 });
  });
  const event = { 类型: '购买', 货币: '乐园币', 金额: 100, 收到: [{ 编号: potion.id, 数量: 1 }] };
  const text = reply([
    { op: 'insert', path: '/交易事件/-', value: event },
    { op: 'delta', path: '/背包/I_B1_1/数量', value: 1 },
    { op: 'delta', path: '/主角/乐园币', value: -100 },
  ], '你回想起刚才在交易频道买下止血药，支付了100乐园币。');
  const mvu = prepareMvuSettlement(text, {}, '去城门');
  expect(mvu.plan.pending).toBeUndefined();
  const records = bag().panelEvents;
  new TurnSettlement(7).apply(text, 'narrative', { mvu });
  expect(mvu.panelSkips?.join()).toContain('频道购买');
  expect(bag().items[0].quantity).toBe(3);
  expect(bag().currency.乐园币).toBe(400);
  const current = panelGuard(records, '再买一瓶止血药，支付100乐园币');
  expect(current.blocked({ type: 'createItem', data: { name: '止血药' }, raw: '' })).toBe(false);
  expect(current.blocked({ type: 'transferCurrency', data: { from: 'B1', amount: 100 }, raw: '' })).toBe(false);
  const next = { 交易事件: [event] };
  expect(current.stripMvu({}, next)).toEqual([]);
  expect(next.交易事件).toHaveLength(1);
});

it('纯技能变更也是可回滚的收据，只拦截同一角色、同名技能及同一副职业的配方', () => {
  const write = () => runStateTransaction('技能树学习', () =>
    recordPanelFact('技能树学习', '已经学会快斩', { kind: '技能', name: '快斩' }));
  expect(() => runStateTransaction('外层', () => { write(); throw Error('回滚'); })).toThrow('回滚');
  expect(bag().panelEvents).toEqual([]);
  write();
  runStateTransaction('配方升级', () => recordPanelFact('配方升级', '已进修', { kind: '配方', name: '熔炼', profession: '铁匠' }));
  runStateTransaction('天赋升级', () => recordPanelFact('天赋升级', '小青已升级', { kind: '天赋', name: '巧手', owner: 'C1' }));
  const saved = panelEntries(JSON.parse(JSON.stringify(bag().panelEvents)));
  expect(saved).toHaveLength(3);
  expect(panelSummary(saved)).toContain('已经学会快斩');
  const guard = panelGuard(saved);
  const skill = { type: 'addSkill' as const, charId: 'B1', raw: '', payload: { name: '快斩' } };
  expect(guard.character(skill)).toBe(true);
  expect(guard.character({ ...skill, charId: 'C1' })).toBe(false);
  expect(panelGuard(saved, '练习快斩').character(skill)).toBe(false);
  const recipe = { type: 'bumpRecipe' as const, charId: 'B1', raw: '', payload: { recipe: '熔炼', prof: '铁匠' } };
  expect(guard.character(recipe)).toBe(true);
  expect(guard.character({ ...recipe, payload: { ...recipe.payload, prof: '炼金师' } })).toBe(false);
  const npc = () => ({ 天赋: { 巧手: { 等级: 'Lv.2' } }, 新增天赋: [{ 名称: '巧手' }] });
  const next = { 技能: { s: { 名称: '快斩', 等级: 'Lv.3' } }, 新增技能: [{ 名称: '快斩' }, { 名称: '轻功' }],
    在场NPC: { C1: npc(), C2: npc() }, 副职业: { 铁匠: { 新增配方: [{ 名称: '熔炼' }] } } };
  const before = structuredClone(next);
  before.技能.s.等级 = 'Lv.2';
  before.在场NPC.C1.天赋.巧手.等级 = before.在场NPC.C2.天赋.巧手.等级 = 'Lv.1';
  expect(guard.stripMvu(before, next)).toHaveLength(3);
  expect(next.技能).toEqual(before.技能);
  expect(next.新增技能).toEqual([{ 名称: '轻功' }]);
  expect(next.副职业.铁匠.新增配方).toEqual([]);
  expect(next.在场NPC.C1.天赋).toEqual(before.在场NPC.C1.天赋);
  expect(next.在场NPC.C1.新增天赋).toEqual([]);
  expect(next.在场NPC.C2).toEqual(npc());
});
