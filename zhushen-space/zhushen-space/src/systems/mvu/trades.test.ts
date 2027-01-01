import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks, lkItemField, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useLedger } from '../ledger/ledgerStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction, StateTransactionError } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { prepareMvuSettlement } from './narrative';
import { MvuValidationError } from './validation';

const bag = () => useItems.getState();
const count = (id: string) => bag().items.find(it => it.id === id)?.quantity;
const pill: InventoryItem = { id: 'I_B1_01', name: '止血药', category: '消耗品', gradeDesc: '白色',
  effect: '止血', quantity: 5, equipped: false, tags: [], addedAt: 1 };
const blade: InventoryItem = { ...pill, id: 'I_B1_02', name: '蚀刻短刀', category: '武器', effect: '锋利', quantity: 1 };
const sword: InventoryItem = { ...blade, id: 'I_B1_03', name: '雪纹长剑', equipped: true, equipSlot: 'weapon:main' };
const merchant = '商人收走蚀刻短刀，已经支付了100乐园币，交易完成。';
const purchase = '你支付20铜币，买下两株雪莲。';
const flower = { 名称: '雪莲', 类型: '材料', 数量: 2, 品级: '白色', 效果: '制药' };
const ref = (编号: string, 数量 = 1) => ({ 编号, 数量 });
const insert = (path: string, value: unknown) => ({ op: 'insert', path, value });
const event = (value: unknown) => insert('/交易事件/-', value);
const delta = (path: string, value: number) => ({ op: 'delta', path, value });
const coin = (n: number) => delta('/主角/乐园币', n);
const sold = delta('/装备/I_B1_02/数量', -1);
const sale = { 类型: '出售', 交出: [ref(blade.id)], 货币: '乐园币', 金额: 100 };
const buy = { 类型: '购买', 收到: [ref('/新增物品/0', 2)], 货币: '铜币', 金额: 20 };
const create = insert('/新增物品/-', flower);

function prepare(story: string, patch: object[], granted: string[] = []) {
  const code = '<UpdateVariable><Analysis>Trade</Analysis><JSONPatch>' + JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(story + code, {}, '', granted);
}
function settle(story: string, patch: object[]) {
  const mvu = prepare(story, patch);
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('交易', () => new TurnSettlement(7).apply(story, 'narrative', { mvu }));
  return mvu.trades;
}
beforeEach(() => {
  useLedger.getState().clear();
  useLocks.getState().clearLocks();
  useItems.setState({ items: [pill, blade, sword], recentlyDeleted: [], itemTurn: 7,
    currency: { 乐园币: 50, 灵魂钱币: 30, 技能点: 0, 黄金技能点: 0 } });
  useMisc.setState({ turnCount: 7, worldName: '北港', localCurrencyName: '铜币', localCurrency: 60 });
  useNpc.setState({ npcs: {} });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  itemCoreReset();
  walletReset();
  clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  usePlayer.setState(usePlayer.getInitialState(), true);
  localStorage.clear();
});

it('E6 交易事件兼容同笔旧钱货和额外服务费，拒绝尚未成交的实物', () => {
  const fee = event({ 类型: '服务支出', 货币: '乐园币', 金额: 5, 用途: '登记费' });
  const no = '你询问蚀刻短刀的价格，并没有卖出。';
  expect(prepare(no, [event(sale)]).plan.pending).toBeTruthy();
  expect(prepare(no, [sold, coin(100)]).plan.pending).toBeTruthy();
  settle(merchant + '你另付5乐园币登记费。', [event(sale), sold, coin(100), fee]);
  expect(bag().currency.乐园币).toBe(145);
  expect(count(blade.id)).toBeUndefined();
});

const offer = '门外，钱伯先接过公文。钱伯从怀里取出一只绣花钱袋和一张《行车证明》递到你面前，「里面是酬劳，送到货栈后再入库。」\n' +
  '钱伯望过来，静候你表态。';
const offerOps = [
  insert('/物品/-', {名称:'行车证明',类型:'重要物品',数量:1,品级:'白色',效果:'通行'}),
  insert('/物品/-', {名称:'绣花钱袋',类型:'凡物',数量:1,品级:'白色',效果:'未点数'}),
  event({类型:'赠送',对方:'钱伯',收到:[ref('/物品/0'),ref('/物品/1')]}),
  {op:'replace',path:'/NPC/C4/在场',value:true},
];
function returningDonor() {
  const items = ['布衣','布鞋','斗笠'].map((name, i) =>
    ({...blade, id:'I_C4_0'+(i+1), category:'防具' as const, name, effect:'防护',
      combatStat:'物理防御力+6', durability:'15/15', score:'6', numeric:{grade:1}}));
  useNpc.getState().upsertNpc('C4', {name:'钱伯', onScene:false, items:[...items, {...pill,id:'I_C4_04'}]});
}
it.each(['你','小周'])('返场人把赠礼递到%s面前仍在等答复，不从旁人的交接或候选行动推断接收，保留返场', who => {
  returningDonor();
  usePlayer.setState({profile:{...usePlayer.getState().profile, name:'小周'}});
  const originalBag = structuredClone(useNpc.getState().npcs.C4.items);
  const story = offer.replace('你面前',who+'面前') + '\n> **任务奖励已入账**\n**【候选行动】**\n1. 接过钱袋。';
  const original = JSON.stringify(offerOps);
  const mvu = prepare(story,offerOps);
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.panelSkips?.join('')).toContain('仍在等候答复');
  expect(mvu.trades).toEqual([]);
  runStateTransaction('等候答复', () => new TurnSettlement(7).apply(story,'narrative',{mvu}));
  expect(bag().items.map(i=>i.name)).toEqual([pill.name,blade.name,sword.name]);
  expect(useNpc.getState().npcs.C4.onScene).toBe(true);
  expect(useNpc.getState().npcs.C4.items).toEqual(originalBag);
  expect(bag().currency.乐园币).toBe(50);
  expect(useMisc.getState().localCurrency).toBe(60);
  expect(JSON.stringify(offerOps)).toBe(original);
});
it.each([offer+'你接过行车证明和钱袋。', offer.replace('面前','手中'), offer.replace('钱伯从','旁人从'),
  offer.replace('行车证明','路引'), offer.replace('静候你表态','骑马离开')])('返场赠礼已接收或交接不明，仍需核实档案 %#', story => {
  returningDonor();
  expect(prepare(story,offerOps).plan.pending).toBeTruthy();
});
it('赠礼混有钱款、数量不符、重复引用或缺返场指令时维持原校验', () => {
  returningDonor();
  expect(prepare(offer,[...offerOps,coin(50)]).plan.pending).toBeTruthy();
  expect(prepare(offer,offerOps.slice(0,-1)).plan.pending).toBeTruthy();
  for (const line of [ref('/物品/0'),ref('/物品/1',2)]) {
    expect(prepare(offer,[...offerOps.slice(0,2), event({类型:'赠送',对方:'钱伯',收到:[ref('/物品/0'),line]}),
      offerOps[3]]).plan.pending).toBeTruthy();
  }
});

const evidence = { ...pill, id:'I_B1_09', name:'封签铜片', category:'材料' as const,
  quantity:2, effect:'两块同匣出土的铜片。', tags:['证据'] };
const handin = '全套证物已向关署逐项点交。书吏把印信、封签铜片与纸条收入匣中加封，盖上关署大印，当场给你《证物收执》。';
const handinOps = [
  { op:'remove',path:'/物品/'+evidence.id },
  insert('/物品/-',{名称:'证物收执',类型:'重要物品',数量:1,品级:'白色',效果:'关署盖印的凭据'}),
  event({类型:'转移',对方:'关署',交出:[ref(evidence.id)]}),
];
function putEvidence() {
  itemCoreReset();
  useItems.setState({ items:[evidence] });
  seedItemsIfEmpty(bag().items);
}

it('同一套证物整叠点交，按原物件数和收执核实转移一次，不重复扣，也不进回收站', () => {
  putEvidence();
  const before = JSON.stringify(handinOps);
  const planned = prepare(handin,handinOps);
  expect(planned.plan.pending).toBeUndefined();
  expect(planned.repairs?.join('')).toContain('封签铜片 ×2');
  expect(planned.trades?.join('')).toContain('交出封签铜片×2');
  expect(count(evidence.id)).toBe(2);
  runStateTransaction('交证物', () => new TurnSettlement(7).apply(handin,'narrative',{mvu:planned}));
  expect(bag().items.map(i=>[i.name,i.quantity])).toEqual([['证物收执',1]]);
  expect(bag().recentlyDeleted).toHaveLength(0);
  expect(bag().currency.乐园币).toBe(50);
  expect(JSON.stringify(handinOps)).toBe(before);
});

it.each([handin.replace('全套','部分'),handin.replace('封签铜片','一块封签铜片'),handin.replace('封签铜片','三块封签铜片'),
  handin.replace('加封','展示'),handin.replace('关署大印','另一方大印'),handin.replace('证物收执','凭条'),
  handin+'封签铜片由你取回一块。'])('证物交割不明确，库存冲突仍拦截 %#', story => {
  putEvidence();
  expect(prepare(story,handinOps).plan.pending).toBeTruthy();
  expect(count(evidence.id)).toBe(2);
});

it('没有同号整叠移除只交一份，锁定和重复事件不能用收执绕过', () => {
  putEvidence();
  useLocks.getState().lock(lkItemField(evidence.id,'effect'));
  expect(prepare(handin,handinOps).plan.pending).toBeTruthy();
  useLocks.getState().clearLocks();
  expect(prepare(handin,[...handinOps,handinOps[2]]).plan.pending).toBeTruthy();
  settle(handin,handinOps.slice(1));
  expect(count(evidence.id)).toBe(1);
});

it('E7 转移拒绝同名与锁定，接收中断撤回双方', () => {
  for (const id of ['C1','C2']) useNpc.getState().upsertNpc(id, { name: '林川', onScene: true, mvuUid: 'char_00' + id.slice(1) });
  expect(Object.keys(useNpc.getState().npcs)).toHaveLength(2);
  const story = '你将两瓶止血药交给林川。';
  const give = (对方: string) => event({ 类型: '转移', 对方, 交出: [ref(pill.id, 2)] });
  const ambiguous = prepare(story, [give('林川')]);
  expect(ambiguous.plan.pending).toBeTruthy();
  useLocks.getState().lock(lkNpcField('C1', 'items'));
  expect(prepare(story, [give('C1')]).plan.pending).toBeTruthy();
  useLocks.getState().clearLocks();
  const plan = prepare(story, [give('C1')]);
  expect(plan.plan.pending).toBeUndefined();
  let thrown = false;
  const stop = useNpc.subscribe(s => {
    if (!thrown && s.npcs.C1.items.length) { thrown = true; throw Error('模拟接收失败'); }
  });
  try { expect(() => new TurnSettlement(7).apply(story, 'narrative', { mvu: plan })).toThrow(); }
  finally { stop(); }
  expect(thrown).toBe(true);
  expect(count(pill.id)).toBe(5);
  expect(Object.values(useNpc.getState().npcs).map(n => n.items.length)).toEqual([0, 0]);
});

const radio: InventoryItem = { ...pill, id: 'I_C4_01', name: '警用对讲机', category: '工具', effect: '接收通报', quantity: 1 };
const seized = '你从山本拓海处夺下警用对讲机，背夹断裂，频道已切断。';
const take = (对方 = 'C4', 编号 = '/物品/0') => event({ 类型: '转移', 对方, 收到: [ref(编号)] });
const radioRow = { 名称: radio.name, 类型: '凡物', 品级: '白色', 数量: 1, 效果: '频道已切断', 备注: '背夹断裂' };

it.each([radioRow, { ...radioRow, 类型: '工具', 效果: radio.effect, 备注: '背夹断裂，频道已切断' }])(
  '收到人物工具时保留来源效果与本轮状态，离场前仅移交一次 %#', row => {
    useNpc.getState().upsertNpc('C4', { name: '山本拓海', onScene: true, items: [radio] });
    settle(seized + '山本拓海随后离开了现场。', [insert('/物品/-', row), take(), { op: 'replace', path: '/NPC/C4/在场', value: false }]);
    const received = bag().items.filter(it => it.name === radio.name);
    expect(received).toMatchObject([{ category: '工具', gradeDesc: '白色', effect: radio.effect, quantity: 1 }]);
    expect(received[0].notes).toContain('频道已切断');
    expect(received[0].notes).toContain('背夹断裂');
    expect(useNpc.getState().npcs.C4).toMatchObject({ onScene: false, items: [] });
  });

it('转移新工具仍核对来源、锁定和双方物品，不可重扣或追加能力', () => {
  const source = (items: InventoryItem[]) => useNpc.getState().upsertNpc('C4', { name: '山本拓海', onScene: true, items });
  const add = insert('/物品/-', radioRow);
  const reject = (ops: object[]) => {
    const before = structuredClone(useNpc.getState().npcs.C4.items);
    expect(prepare(seized, ops).plan.pending, JSON.stringify(ops)).toBeTruthy();
    expect(useNpc.getState().npcs.C4.items).toEqual(before);
    expect(bag().items.some(it => it.name === radio.name)).toBe(false);
  };
  for (const items of [[{ ...radio, equipped: true }], [{ ...radio, locked: true }], [radio, { ...radio, id: 'I_C4_02' }]]) {
    source(items);
    reject([add, take()]);
  }
  source([radio]);
  useLocks.getState().lock(lkItemField(radio.id, 'effect'));
  reject([add, take()]);
  useLocks.getState().clearLocks();
  for (const patch of [{ 品级: '绿色' }, { 数值: { grade: 2 } }, { 主动效果: '隐身' }])
    reject([insert('/物品/-', { ...radioRow, ...patch }), take()]);
  reject([add, take('C5')]);
  reject([add, take(), take()]);
  reject([add, take(), delta('/NPC/C4/物品/' + radio.id + '/数量', -1)]);
  const old = { ...radio, id: 'I_B1_04', effect: '只能发射信号' };
  useItems.setState({ items: [...bag().items, old] });
  expect(prepare(seized, [take('C4', old.id)]).plan.pending).toBeTruthy();
  expect(count(old.id)).toBe(1);
  expect(useNpc.getState().npcs.C4.items).toEqual([radio]);
});

it('支付入城费并喝下药剂，服务费不应被识别为需要商品交付的购买', () => {
  settle('你支付入城费，又喝下一瓶止血药。', [delta('/主角/乐园币', -11), delta('/背包/I_B1_01/数量', -1)]);
  expect(bag().currency.乐园币).toBe(39);
  expect(count('I_B1_01')).toBe(4);
});

it('第 5 回合仅扣短刀被拒，第 6 回合长剑与货款成对提交并自动卸下', () => {
  expect(prepare(merchant, [sold]).plan.pending).toContain('到账');
  const summary = settle('商人收走雪纹长剑，已经支付了150乐园币，交易完成。', [
    { op: 'replace', path: '/装备/I_B1_03/数量', value: 0 }, coin(150),
  ]);
  expect(summary?.[0]).toContain('雪纹长剑');
  expect(count(blade.id)).toBe(1);
  expect(count(sword.id)).toBeUndefined();
  expect(bag().recentlyDeleted).toHaveLength(0);
  expect(bag().currency.乐园币).toBe(200);
});

it('单一出售事件与重复声明的同额旧补丁仅结算一次', () => {
  settle(merchant, [event(sale), sold, coin(100)]);
  expect(count(blade.id)).toBeUndefined();
  expect(bag().currency.乐园币).toBe(150);
  expect(bag().recentlyDeleted).toHaveLength(0);
});

it('同轮两笔成交按币种合计，不改其他货币', () => {
  const second = { 类型: '出售', 交出: [ref(pill.id, 2)], 金额: 10, 货币: '乐园币' };
  settle(merchant + '你又卖掉两瓶止血药，收入10乐园币。', [event(sale), event(second)]);
  expect(count(pill.id)).toBe(3);
  expect(bag().currency).toMatchObject({ 乐园币: 160, 灵魂钱币: 30 });
});

it('当地货币购买新物品及灵魂钱币购买已有堆叠', () => {
  settle(purchase + '你又花费3灵魂钱币买下止血药。', [create, event(buy),
    event({ 类型: '购买', 收到: [ref(pill.id)], 金额: 3, 货币: '灵魂钱币' })]);
  expect(bag().items.find(i => i.name === '雪莲')?.quantity).toBe(2);
  expect(useMisc.getState().localCurrency).toBe(40);
  expect(bag().currency.灵魂钱币).toBe(27);
  expect(count(pill.id)).toBe(6);
});

it('数字文本可按交易字段规范，引用编号不改写，互相冲突时整笔不入账', () => {
  const receive = (数量: string) => event({ ...buy, 金额: '20', 收到: [{ 编号: '/新增物品/0', 数量 }] });
  const add = insert('/新增物品/-', { ...flower, 类型: '药材', 数量: '2' });
  for (const amount of ['3', '2份', '1.9', '02', '1e2', '-1']) {
    expect(prepare(purchase, [add, receive(amount)]).plan.pending).toBeTruthy();
    expect(useMisc.getState().localCurrency).toBe(60);
    expect(bag().items.find(i => i.name === '雪莲')).toBeUndefined();
  }
  settle(purchase, [add, receive('2')]);
  expect(bag().items.find(i => i.name === '雪莲')).toMatchObject({ category: '材料', quantity: 2 });
  expect(useMisc.getState().localCurrency).toBe(40);
});

it('交换按新增装备下标领取，既不重复创建也不发钱', () => {
  const weapon = { 名称: '星弓', 类型: '武器', 品级: '绿色', 效果: '瞄准' };
  settle('你用蚀刻短刀换得星弓。', [insert('/新增装备/-', weapon),
    event({ 类型: '交换', 交出: [ref(blade.id)], 收到: [ref('/新增装备/0')] })]);
  expect(bag().items.filter(i => i.name === '星弓')).toHaveLength(1);
  expect(count(blade.id)).toBeUndefined();
  expect(bag().currency.乐园币).toBe(50);
});

it('宽松模式整件交给在场人物时保留原物资料，忽略空库存备注，不能顺手改效果或出售', () => {
  useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true });
  const give = event({ 类型: '转移', 对方: 'C1', 交出: [ref(pill.id, 5)] });
  const note = { op: 'replace', path: '/物品/I_B1_01/备注', value: '已交给林川保管，撤离时取回' };
  const empty = { op: 'replace', path: '/物品/I_B1_01/数量', value: 0 };
  const attempt = (ops: object[]) => {
    const code = '<UpdateVariable><Analysis>Transfer</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    return prepareMvuSettlement('你把五瓶止血药都交给林川。' + code, {}, '把五瓶止血药交给林川', [], { relaxed: true });
  };
  for (const invalid of [[empty, { ...note, path: '/物品/I_B1_01/效果' }, give],
    [note, event({ 类型: '转移', 对方: 'C1', 交出: [ref(pill.id, 2)] })],
    [empty, note, event({ ...sale, 交出: [ref(pill.id, 5)] })]]) {
    const mvu = attempt(invalid);
    expect(mvu.plan.pending || mvu.issues?.length, JSON.stringify(invalid)).toBeTruthy();
    if (mvu.apply) runStateTransaction('不完整交接', () => new TurnSettlement(7).apply('尚未交接。', 'narrative', { mvu }));
    expect(count(pill.id)).toBe(5);
    expect(useNpc.getState().npcs.C1.items).toHaveLength(0);
    expect(bag().currency.乐园币).toBe(50);
  }
  const mvu = attempt([empty, note, give]);
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('临时交接', () => new TurnSettlement(7).apply('你把五瓶止血药都交给林川。', 'narrative', { mvu }));
  expect(count(pill.id)).toBeUndefined();
  const pack = useNpc.getState().npcs.C1.items;
  expect(pack).toHaveLength(1);
  expect(pack[0]).toMatchObject({ name: '止血药', effect: '止血', quantity: 5 });
  expect(pack[0].notes).not.toBe(note.value);
  expect(bag().currency.乐园币).toBe(50);
});

it('按在场编号向 NPC 转交物资再取回，双侧数量守恒', () => {
  useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true });
  settle('你把两瓶止血药交给林川。', [event({ 类型: '赠送', 对方: 'C1', 交出: [ref(pill.id, 2)] })]);
  expect(useNpc.getState().npcs.C1.items[0]).toMatchObject({ name: '止血药', quantity: 2, effect: '止血' });
  expect(count(pill.id)).toBe(3);
  settle('林川将一瓶止血药归还给你。', [event({ 类型: '转移', 对方: '林川', 收到: [ref(pill.id)] })]);
  expect(useNpc.getState().npcs.C1.items[0].quantity).toBe(1);
  expect(count(pill.id)).toBe(4);
});

it.each([
  [merchant, [coin(100)]], [merchant, [sold, coin(99)]], [merchant, [event(sale), event(sale)]],
  [merchant, [event({ ...sale, 货币: '灵魂钱币' })]], [merchant, [event({ ...sale, 交出: [ref(blade.id, 2)] })]],
  [merchant, [event({ ...sale, 交出: [] })]], [merchant, [event({ ...sale, 金额: 0 })]],
  [merchant, [event({ ...sale, 金额: 1.5 })]], [merchant, [event({ ...sale, 交出: [ref('假编号')] })]],
  [purchase, [create]], [purchase, [event(buy)]], [purchase, [delta('/世界/当地货币', -20)]],
  [purchase, [create, event({ ...buy, 收到: [ref('/新增物品/0')] })]],
  ['你以99乐园币买下雪莲。', [create, event({ ...buy, 金额: 99, 货币: '乐园币' })]],
  ['你打算卖掉蚀刻短刀，预计获得100乐园币。', [sold, coin(100)]],
  ['商人还价，愿意收购蚀刻短刀，出价100乐园币。', [event(sale)]],
  ['交易频道已售出蚀刻短刀，收入100乐园币。', [sold, coin(100)]],
  ['交易行已售出蚀刻短刀，收入100乐园币。', [event(sale)]],
  ['你把止血药交给陌生人。', [event({ 类型: '转移', 对方: 'C3', 交出: [ref(pill.id)] })]],
] as const)('丢弃缺边、超卖、未成交或已在渠道结算的交易 %s', (story, ops) => {
  expect(prepare(story, [...ops]).plan.pending).toBeTruthy();
  expect(bag().items).toEqual([pill, blade, sword]);
  expect(bag().currency.乐园币).toBe(50);
});

it('不改变锁定商品，也不重复领取设施已发放的同名商品', () => {
  useLocks.getState().lock(lkItemField(blade.id, 'quantity'));
  expect(prepare(merchant, [event(sale)]).plan.pending).toContain('锁定');
  expect(prepare(purchase, [create, event(buy)], ['雪莲']).plan.pending).toContain('已由设施发放');
});

it('即使上层漏写钱包，后置校验也会撤销物品变化', () => {
  const mvu = prepare(merchant, [event(sale)]);
  expect(mvu.plan.pending).toBeUndefined();
  try {
    runStateTransaction('漏写测试', () => mvu.apply!());
    throw Error('未触发保护');
  } catch (error) {
    expect(error).toBeInstanceOf(StateTransactionError);
    expect((error as StateTransactionError).cause).toBeInstanceOf(MvuValidationError);
  }
  expect(count(blade.id)).toBe(1);
  expect(bag().currency.乐园币).toBe(50);
});

it.each([
  '你卖了蚀刻短刀，收入100乐园币。', '你把蚀刻短刀以100乐园币卖给老板。',
  '买家伸手接过蚀刻短刀，支付100乐园币。', '蚀刻短刀的成交价为100乐园币。',
  '你与店主完成交易，交割蚀刻短刀，入账100乐园币。', '你卖出蚀刻短刀。货款100乐园币到账。',
])('中文成交句型要求双方齐全，空补丁不猜账，%s', story => {
  expect(prepare(story, []).plan.pending).toBeUndefined();
  expect(prepare(story, [sold]).plan.pending).toBeTruthy();
  expect(prepare(story, [coin(100)]).plan.pending).toBeTruthy();
  settle(story, [event(sale)]);
  expect(count(blade.id)).toBeUndefined();
  expect(bag().currency.乐园币).toBe(150);
});

it('同一句合并成交不能把同一笔总价套到两件货物上重复付款', () => {
  const story = '你卖掉蚀刻短刀和止血药，合计收入100乐园币。';
  expect(prepare(story, [event(sale), event({ ...sale, 交出: [ref(pill.id)] })]).plan.pending).toBeTruthy();
  settle(story, [event({ ...sale, 交出: [ref(blade.id), ref(pill.id)] })]);
  expect(bag().currency.乐园币).toBe(150);
  expect(count(pill.id)).toBe(4);
});

it('NPC 无货、未在场、锁定或同名冲突时，转移不会凭空交付', () => {
  const give = event({ 类型: '赠送', 对方: 'C1', 交出: [ref(pill.id)] });
  useNpc.getState().upsertNpc('C1', { name: '沈青', onScene: false });
  expect(prepare('止血药交给沈青。', [give]).plan.pending).toBeTruthy();
  useNpc.getState().upsertNpc('C1', { onScene: true });
  expect(prepare('沈青把止血药交给你。', [event({ 类型: '转移', 对方: 'C1', 收到: [ref(pill.id)] })]).plan.pending).toBeTruthy();
  for (const item of [{ ...pill, effect: '不同属性' }, { ...pill, locked: true }]) {
    useNpc.getState().upsertNpc('C1', { items: [{ ...item, id: 'I_C1_1' }] });
    expect(prepare('止血药交给沈青。', [give]).plan.pending).toBeTruthy();
  }
  expect(count(pill.id)).toBe(5);
});

it('入场首轮可卖出物品并收到当地货币，旧世界余额不计入成交金额', () => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '00:05' });
  const story = '衍生世界锚定完毕。\n任务区域：雾海世界·城镇\n公会委托你取回铜质徽章。\n' + merchant.replace('乐园币','银铢');
  const ops = [
    { op: 'replace', path: '/世界/时间', value: '雾海世界·第1天 09:00' },
    { op: 'replace', path: '/世界/地点', value: '雾海世界·广场' },
    insert('/任务/取回徽章', { 描述: '取回铜质徽章', 证据: '公会委托你取回铜质徽章。' }),
    { op: 'replace', path: '/世界/当地货币名', value: '银铢' },
    event({ ...sale, 货币: '银铢' }),
  ];
  const update = '<UpdateVariable><Analysis>Trade</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story, { update }, '进入雾海世界');
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('交易', () => new TurnSettlement(7).apply(story, 'narrative', { mvu }));
  expect(useMisc.getState()).toMatchObject({ localCurrencyName: '银铢', localCurrency: 100 });
  expect(mvu.receipt?.changes).toContain('银铢 +100');
  expect(count(blade.id)).toBeUndefined();
});
