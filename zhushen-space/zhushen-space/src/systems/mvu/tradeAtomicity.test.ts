import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGame } from '../../store/gameStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { useLedger } from '../ledger/ledgerStore';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { clearTurnChanges } from '../turnChanges';
import { TurnSettlement } from '../turnSettlement';
import { prepareMvuSettlement } from './narrative';

const pill: InventoryItem = { id: 'I_B1_01', name: '止血药', category: '消耗品', gradeDesc: '白色',
  effect: '止血', quantity: 5, equipped: false, tags: [], addedAt: 1 };
const blade: InventoryItem = { ...pill, id: 'I_B1_02', name: '蚀刻短刀', category: '武器', effect: '锋利', quantity: 1 };
const merchant = '商人收走蚀刻短刀，已经支付了100乐园币，交易完成。';
const purchase = '你支付20铜币，买下两株雪莲。';
const ref = (编号: string, 数量 = 1) => ({ 编号, 数量 });
const event = (value: object) => ({ op: 'insert', path: '/交易事件/-', value });
const coin = (value: number) => ({ op: 'delta', path: '/主角/乐园币', value });
const sold = { op: 'delta', path: '/装备/I_B1_02/数量', value: -1 };
const paid = { op: 'delta', path: '/世界/当地货币', value: -20 };
const sale = { 类型: '出售', 交出: [ref(blade.id)], 货币: '乐园币', 金额: 100 };
const buy = { 类型: '购买', 收到: [ref('/新增物品/0', 2)], 货币: '铜币', 金额: 20 };
const create = { op: 'insert', path: '/新增物品/-', value: { 名称: '雪莲', 类型: '材料', 数量: 2, 品级: '白色', 效果: '制药' } };

const invalid: [string, string, object[]][] = [
  ['出售只收款', merchant, [coin(100)]],
  ['出售只入账且金额不匹配', merchant, [coin(99)]],
  ['交易行已结算又只扣刀', '交易行已售出蚀刻短刀，收入100乐园币。', [sold]],
  ['出售只扣刀', merchant, [sold]],
  ['收款少于成交额', merchant, [sold, coin(99)]],
  ['重复出售', merchant, [event(sale), event(sale)]],
  ['币种不符', merchant, [event({ ...sale, 货币: '灵魂钱币' })]],
  ['超卖', merchant, [event({ ...sale, 交出: [ref(blade.id, 2)] })]],
  ['交出为空', merchant, [event({ ...sale, 交出: [] })]],
  ['价格为零', merchant, [event({ ...sale, 金额: 0 })]],
  ['价格为小数', merchant, [event({ ...sale, 金额: 1.5 })]],
  ['交出未知物品', merchant, [event({ ...sale, 交出: [ref('假编号')] })]],
  ['购买只收货', purchase, [create]],
  ['缺少对应新增物品', purchase, [event(buy)]],
  ['购买只扣款', purchase, [paid]],
  ['收货数量冲突', purchase, [create, event({ ...buy, 收到: [ref('/新增物品/0')] })]],
  ['余额不足', '你以99乐园币买下雪莲。', [create, event({ ...buy, 金额: 99, 货币: '乐园币' })]],
  ['出售意向', '你打算卖掉蚀刻短刀，预计获得100乐园币。', [sold, coin(100)]],
  ['还价未成交', '商人还价，愿意收购蚀刻短刀，出价100乐园币。', [event(sale)]],
  ['频道已结算', '交易频道已售出蚀刻短刀，收入100乐园币。', [sold, coin(100)]],
  ['交易行已结算', '交易行已售出蚀刻短刀，收入100乐园币。', [event(sale)]],
  ['对方不存在', '你把止血药交给陌生人。', [event({ 类型: '转移', 对方: 'C3', 交出: [ref(pill.id)] })]],
];

beforeEach(() => {
  useLedger.getState().clear();
  useLocks.getState().clearLocks();
  useItems.setState({ items: structuredClone([pill, blade]), recentlyDeleted: [], itemTurn: 7,
    currency: { 乐园币: 50, 灵魂钱币: 30, 技能点: 0, 黄金技能点: 0 } });
  useMisc.setState({ turnCount: 7, worldName: '北港', worldTime: '第1天 10:00', localCurrencyName: '铜币', localCurrency: 60 });
  useNpc.setState({ npcs: {} });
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

function settle(story: string, ops: object[], strict: boolean, relaxed = false, input='', native=false) {
  const update = '<UpdateVariable><Analysis>Trade</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story, { update }, input, [], { strict, lenient: !strict, relaxed, native });
  if (!mvu.plan.pending) runStateTransaction('独立交易', () => new TurnSettlement(7).apply(story, 'narrative', { mvu }));
  const { items, currency } = useItems.getState();
  expect(reconcileItems(items)).toEqual([]);
  expect(reconcileWallet({ ...currency })).toEqual([]);
  return mvu;
}

function expectUnchanged() {
  expect(useItems.getState().items).toEqual([pill, blade]);
  expect(useItems.getState().currency).toEqual({ 乐园币: 50, 灵魂钱币: 30, 技能点: 0, 黄金技能点: 0 });
  expect(useMisc.getState().localCurrency).toBe(60);
}

describe('当地货币入账后购买实物', () => {
  const income = { ...paid, value: 325 };
  const gear = { op: 'insert', path: '/装备/-', value: { 名称: '铁制单手剑', 类型: '武器', 品级: '白色',
    评分: '16', 攻防: '攻击力+8', 耐久: '20/20', 需求: '力量999', 效果: '直刺', 槽位: 'weapon:main', 已装备: true } };
  const first = event({ 类型: '购买', 收到: [ref('/装备/0')], 金额: 66, 货币: '当地货币' });
  const second = event({ ...buy, 收到: [ref('/物品/0', 2)], 金额: 5 });
  const orders = [gear, { ...create, path: '/物品/-' }, first, second];
  const text = '你收到325枚铜币。你支付66铜币，买下铁制单手剑。又支付5铜币买下两株雪莲。';
  it.each([true, false])('旧余额为零，购买与明确入账按本币合计一次，收入在前=%s', ahead => {
    useMisc.setState({ localCurrency: 0 });
    const result = settle(text, ahead ? [income, ...orders] : [...orders, income], false, ahead);
    expect(result.plan.pending).toBeUndefined();
    expect(result.issues).toBeUndefined();
    expect(result.trades?.join()).toContain('单独入账 +325');
    expect(useMisc.getState().localCurrency).toBe(254);
    expect(useItems.getState().items.slice(2)).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '铁制单手剑', quantity: 1, equipped: false }),
      expect.objectContaining({ name: '雪莲', quantity: 2 }),
    ]));
  });
  it.each([
    ['缺款', [], '购买物资'],
    ['入账后仍不足', [{ ...income, value: 5 }], '购买物资'],
    ['疑似扣款反号', [{ ...income, value: 71 }], '购买物资'],
    ['余额直接覆盖', [{ ...income, op: 'replace' }], '购买物资'],
    ['收入带小数', [{ ...income, value: 325.4 }], '购买物资'],
    ['收入使余额溢出', [{ ...income, value: Number.MAX_SAFE_INTEGER }], '购买物资'],
    ['混写多笔', [income, paid], '购买物资'],
    ['另有同币种收入', [event({ 类型: '收入', 金额: 325, 货币: '铜币', 用途: '酬劳' }), income], '购买物资'],
    ['其他币种', [coin(325)], '购买物资'],
    ['超出预算', [income], '购买物资，预算70铜币'],
  ] as [string, object[], string][])('%s时不发货、不扣钱', (_, ops, action) => {
    const mvu = settle(text, [...orders, ...ops], false, true, action);
    expect(mvu.issues?.[0]?.code).toBe('MVU-300');
    expectUnchanged();
  });
  it.each(['你尚未收到325枚铜币。', '325铜币暂未到账。', '买完还剩325铜币。', '本轮净收入325枚铜币。'])(
    '未到账、余款和净增量不能充当独立收入 · %s', line => {
      const mvu = settle(line, [...orders, income], false, true);
      expect(mvu.issues?.[0]?.reason).toContain('与正文');
      expectUnchanged();
    });
  it('面板已入账时不能把同一笔收入用于再购买', () => {
    useItems.setState({ panelEvents: [{ id: 'p', source: '面板', items: [], coins: [{ name: '铜币', delta: 325, left: 60 }] }] });
    const mvu = settle('购买物资。', [...orders, income], false, true);
    expect(mvu.issues?.[0]?.reason).toContain('与面板已结算');
    expectUnchanged();
  });
  it('已装备标志不能覆盖冲突的装备类型、槽位或数量', () => {
    for (const change of [{ 已装备: false }, { 槽位: '' }, { 槽位: 'armor:arms' }, { 数量: 2 }]) {
      const invalid = { ...gear, value: { ...gear.value, ...change } };
      const mvu = settle(text, [invalid, first, income], false, true);
      expect(mvu.issues?.[0]?.code, JSON.stringify(change)).toBe('MVU-300');
      expectUnchanged();
    }
  });
});

describe('先核对实际行动与钱货，再写入存档', () => {
  it.each(['strict','relaxed','native'])('已售只扣货，保留原刀与钱包 · %s', mode => {
    const mvu=settle(merchant, [sold], mode==='strict', mode==='relaxed', '出售蚀刻短刀',mode==='native');
    expectUnchanged();
    expect(!!(mvu.plan.pending||mvu.issues?.length)).toBe(true);
    if (mode!=='strict') expect(JSON.stringify([mvu.plan.pending,mvu.issues])).toContain('100 乐园币');
  });
  it.each([1,40,99])('实际仅增加 %s 币，整组留待核对', amount=>{
    settle(merchant,[sold,coin(amount)],false,true,'卖掉蚀刻短刀');
    expectUnchanged();
  });
  it.each([false,true])('余额足额则交易正常，无需操作，原生=%s', native=>{
    const mvu=settle(merchant,[sold,coin(100)],false,true,'卖掉蚀刻短刀',native);
    expect(mvu.plan.pending).toBeUndefined();
    expect(mvu.issues).toBeUndefined();
    expect(useItems.getState().currency.乐园币).toBe(150);
    expect(useItems.getState().items.some(i=>i.id===blade.id)).toBe(false);
  });
  it('同轮另付费用，货款足额时核对正向流水',()=>{
    const mvu=settle(merchant+'随后支付15乐园币服务费。',[sold,coin(100),coin(-15)],false,true,'卖掉蚀刻短刀，支付服务费');
    expect(mvu.issues).toBeUndefined();
    expect(useItems.getState().currency.乐园币).toBe(135);
  });
  it.each(['只问蚀刻短刀收购价，不卖。','询价','只听报价，不成交'])('拒绝售出，哪怕收款足额 · %s',input=>{
    settle(merchant,[sold,coin(100)],false,true,input);
    expectUnchanged();
  });
  it.each(['只问问价，不下单。','我不会购买','最多花15乐园币租船','不能超过15乐园币','最多支付15乐园币','预算是15乐园币','# 轮回乐园·开局'])('避免隐性扣款 · %s',input=>{
    const mvu=settle('你看了一眼码头。',[coin(-20)],false,true,input);
    expectUnchanged();
    expect(mvu.issues?.[0].reason).toContain('行动核对未通过');
  });
  it.each(['我支付20乐园币。','先问价，确认后当场买下并支付20乐园币。','支付上限20乐园币'])('已确认的开销不打断 · %s',input=>{
    settle('你付给船夫20乐园币。',[coin(-20)],false,true,input);
    expect(useItems.getState().currency.乐园币).toBe(30);
  });
  it.each([false,true])('只询价时，事件单独申报也不能带走货物 · 原生=%s',native=>{
    settle('对方在那里等着。',[event(sale)],false,true,'只问价，不卖。',native);
    expectUnchanged();
  });
  it.each([false,true])('授权出售，交易事件入账且只扣一次库存 · 原生=%s',native=>{
    settle(merchant,[event(sale)],false,true,'卖掉蚀刻短刀',native);
    expect(useItems.getState().currency.乐园币).toBe(150);
    expect(useItems.getState().items.some(i=>i.id===blade.id)).toBe(false);
  });
  it.each([false,true])('支出不能藏在收入里 · 原生=%s',native=>{
    settle('另得补贴。',[event({类型:'非实物收入',用途:'补贴',金额:30,货币:'乐园币'}),event({类型:'服务支出',用途:'车票',金额:20,货币:'乐园币'})],false,true,'我只问问，不付款',native);
    expectUnchanged();
  });
  it.each([false,true])('服务费不能替一把刀作收据 · 原生=%s',native=>{
    settle(merchant+'还另付修理费。',[sold,event({类型:'服务支出',用途:'修理费',金额:10,货币:'乐园币'})],false,true,'卖掉蚀刻短刀，另付修理费',native);
    expectUnchanged();
  });
  it('当地货币也遵守同一轮的支出上限',()=>{
    settle('你给了船夫20铜币。',[paid],false,true,'船费预算15铜币');
    expectUnchanged();
  });
  it.each([false,true])('开局提到天赋不代表授权消耗能量 · 原生=%s',native=>{
    const initial=useGame.getState().player.mp;
    try{
      useGame.getState().setPlayerField('mp',34);
      settle('你摸了摸铁器，能量消耗了2点。',[{op:'delta',path:'/主角/法力值',value:-2}],false,true,'# 轮回乐园·开局\n辨弦，消耗2点能量',native);
      expect(useGame.getState().player.mp).toBe(34);
    }finally{ useGame.getState().setPlayerField('mp',initial); }
  });
  it('强制处罚不免除',()=>{
    settle('逾期已强制扣除20乐园币。',[coin(-20)],false,true,'只问问');
    expect(useItems.getState().currency.乐园币).toBe(30);
  });
  it('交易组暂缓不影响独立时间',()=>{
    const mvu=settle(merchant,[sold,{op:'replace',path:'/世界/时间',value:'第1天 10:10'}],false,true,'卖掉蚀刻短刀');
    expectUnchanged();
    expect(mvu.issues?.[0].indices).toEqual([0]);
    expect(useMisc.getState().worldTime).toContain('10:10');
  });
});

describe('原生宽松收支', () => {
  it.each([true, false])('出售25、三次无商品支出24、6、4，净扣9且不误认免费物品，附余额变更=%s', direct => {
    const ops = [
      ...(direct ? [{ ...paid, value: -9 }] : []), sold,
      { ...create, value: { ...create.value, 名称: '白瓷级身份凭证', 数量: 1 } },
      event({ ...sale, 货币: '当地货币', 金额: 25 }),
      ...[24, 6, 4].map(金额 => event({ 类型: '购买', 金额, 货币: '当地货币' })),
    ];
    const mvu = settle('完成登记，诊疗后在旅店过夜。', ops, false, true);
    expect(mvu.issues).toBeUndefined();
    expect(mvu.plan.pending).toBeUndefined();
    expect(useMisc.getState().localCurrency).toBe(51);
    expect(useItems.getState().items.map(i => [i.name, i.quantity])).toEqual([['止血药', 5], ['白瓷级身份凭证', 1]]);
    expect(mvu.trades?.filter(s => s.includes('仅记收支'))).toHaveLength(3);
  });
  it('允许直接扣款，不根据正文价格补物品或改写金额', () => {
    const result = settle('商人标价21铜币，等候还价。', [paid], false, true);
    expect(result.issues).toBeUndefined();
    expect(useMisc.getState().localCurrency).toBe(40);
    expect(useItems.getState().items).toEqual([pill, blade]);
  });
  it('示意成交无需正文佐证，隐去对方不补写 NPC', () => {
    const result = settle('你走出山洞。', [event({ 类型: '转移', 交出: [ref(pill.id)] })], false, true);
    expect(result.issues).toBeUndefined();
    expect(useItems.getState().items[0].quantity).toBe(4);
    expect(useNpc.getState().npcs).toEqual({});
  });
  it('成交价与正文报价不一致按指令扣款，双写不多收一笔', () => {
    const result = settle('你支付21铜币，买下两株雪莲。', [create, event(buy), paid], false, true);
    expect(result.issues).toBeUndefined();
    expect(useMisc.getState().localCurrency).toBe(40);
    expect(useItems.getState().items.filter(it => it.name === '雪莲').map(it => it.quantity)).toEqual([2]);
  });
  it.each([
    ['重复扣费', [event({ 类型: '购买', 金额: 4, 货币: '铜币' }), event({ 类型: '购买', 金额: 4, 货币: '铜币' })]],
    ['钱包净额冲突', [paid, event({ 类型: '购买', 金额: 4, 货币: '铜币' })]],
    ['无效编号', [event(buy)]],
    ['余额不足', [event({ 类型: '购买', 金额: 80, 货币: '铜币' })]],
    ['重复售出', [event(sale), event(sale)]],
    ['额外币种', [event({ 类型: '购买', 金额: 1, 货币: '银票' })]],
  ] as [string, object[]][])('%s时原账不动，仍可更新时间', (_, ops) => {
    const mvu = settle('天色渐晚。', [...ops, { op: 'replace', path: '/世界/时间', value: '第1天 11:00' }], false, true);
    expect(mvu.issues?.[0].level).toBe('跳过');
    expect(useMisc.getState().worldTime).toBe('第1天 11:00');
    expectUnchanged();
  });
});

describe.each(['manual', 'lenient'])('独立 MVU 交易（%s）', mode => {
  const strict = mode === 'manual';
  it.each(invalid)('%s时保持钱物不变，并给出核对原因', (_, story, ops) => {
    const mvu = settle(story, ops, strict);
    expectUnchanged();
    if (strict) expect(mvu.plan.pending).toBeTruthy();
    else expect(mvu.plan.pending).toBeUndefined();
    expect(mvu.issues?.some(item => item.reason.trim() && item.level === (strict ? '拦截' : '跳过'))).toBe(true);
  });

  it('购买事件和同额扣款一起提交只结算一次', () => {
    const mvu = settle(purchase, [create, event(buy), paid], strict);
    expect(mvu.plan.pending).toBeUndefined();
    expect(mvu.issues ?? []).toEqual([]);
    expect(useMisc.getState().localCurrency).toBe(40);
    expect(useItems.getState().items.filter(it => it.name === '雪莲').map(it => it.quantity)).toEqual([2]);
  });
});

it('自动放行保留同轮时间更新，单边出售不扣刀且可定位原始操作', () => {
  const time = { op: 'replace', path: '/世界/时间', value: '第1天 10:05' };
  const mvu = settle(merchant, [time, sold], false);
  expectUnchanged();
  expect(mvu.plan.pending).toBeUndefined();
  expect(useMisc.getState().worldTime).toBe(time.value);
  expect(mvu.issues).toContainEqual(expect.objectContaining({ code: 'MVU-300', level: '跳过', indices: [1] }));
});

it.each([
  '“老人家，雪莲怎么卖？”\n摊主报出价钱。你把钱放在案上，摊主清点后收进钱袋。\n你伸手接过两株雪莲。',
  '商人给雪莲开价30铜币。你还价，最后支付20铜币买下两株雪莲。',
  '你买下两株雪莲，每株10铜币。',
  '双方钱货两清，你收好东西离开。',
])('询价后实际交货、单价和省略商品名不误拦 %s', story => {
  const m = settle(story, [create, event(buy)], false);
  expect(m.issues).toBeUndefined();
  expect(useMisc.getState().localCurrency).toBe(40);
  expect(useItems.getState().items.find(v => v.name === '雪莲')?.quantity).toBe(2);
});

it('同轮两次卖出，旧格式只声明合计到账，不能将总额与每一笔比较', () => {
  const m = settle(merchant + '你又卖掉一瓶止血药，收入10乐园币。', [
    sold, { op: 'delta', path: '/物品/I_B1_01/数量', value: -1 }, coin(110),
  ], false);
  expect(m.issues).toBeUndefined();
  expect(useItems.getState().currency.乐园币).toBe(160);
  expect(useItems.getState().items).toMatchObject([{ name: '止血药', quantity: 4 }]);
});

it('同轮存在服务费不能掩盖只有扣物没有收款的出售', () => {
  const m = settle(merchant + '随后付了4铜币住宿费。', [
    sold, event({ 类型: '服务支出', 用途: '住宿', 金额: 4, 货币: '铜币' }),
  ], false);
  expectUnchanged();
  expect(m.issues?.[0]?.code).toBe('MVU-300');
});

it('不同币种的服务与旧格式出售各结一次', () => {
  const m = settle(merchant + '你付清4铜币住宿费。', [
    sold, coin(100), event({ 类型: '服务支出', 用途: '住宿', 金额: 4, 货币: '铜币' }),
  ], false);
  expect(m.issues).toBeUndefined();
  expect(useItems.getState().currency.乐园币).toBe(150);
  expect(useMisc.getState().localCurrency).toBe(56);
  expect(useItems.getState().items).toEqual([pill]);
});
