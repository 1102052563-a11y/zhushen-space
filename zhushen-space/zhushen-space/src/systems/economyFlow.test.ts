import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { useLocks, lkItemField, lkPlayerField } from '../store/lockStore';
import { buyShopItems, shopScope } from './shopSettlement';
import { reconcileItems, itemCoreReset, seedItemsIfEmpty } from './ledger/itemCore';
import { reconcileWallet, walletReset, seedWalletIfEmpty } from './ledger/walletCore';
import { prepareMvuSettlement } from './mvu/narrative';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';
import { playerMaxHp } from './playerVitals';
import { clearTurnChanges } from './turnChanges';

const pill: InventoryItem = { id: 'I_B1_01', name: '止血药', category: '消耗品', gradeDesc: '白色',
  effect: '回复30点生命值', quantity: 2, equipped: false, tags: [], addedAt: 1 };
const goods = { ...pill, price: 100, qty: 1 };
const bag = useItems.getState;
const read = () => [bag().currency.乐园币, bag().items[0]?.quantity, useGame.getState().player.hp];
const order = () => [{ ...goods }];
const story = '你在系统商店买下一瓶止血药。你喝下了一瓶止血药。';
function prepare(text: string, n = 1, hp?: number, input = '喝止血药') {
  const ops = [{ op: 'delta', path: '/物品/I_B1_01/数量', value: -n },
    ...(hp ? [{ op: 'replace', path: '/主角/生命值', value: hp }] : [])];
  return prepareMvuSettlement(text + '<UpdateVariable><Analysis>use</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', {}, input);
}
beforeEach(() => {
  useMisc.setState({ turnCount: 7, worldName: '北港', worldTime: '第1天 23:50' });
  useItems.setState({ items: [pill], itemTurn: 7, panelEvents: [],
    currency: { 乐园币: 500, 灵魂钱币: 10, 技能点: 0, 黄金技能点: 0 } });
  useGame.setState({ player: { ...useGame.getState().player, hp: 80, maxHp: 100 } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
  expect(playerMaxHp()).toBe(100);
});
afterEach(() => {
  vi.restoreAllMocks();
  useLocks.getState().clearLocks();
  useItems.setState(useItems.getInitialState(), true);
  useGame.setState(useGame.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  clearTurnChanges(); itemCoreReset(); walletReset();
});

it.each(['你没喝止血药。', '队友喝下了自己的止血药。', '你喝下了一瓶止血药。'])(
  'E4 即使只提出生命增加，没有对应的药剂消耗也不能结算药效 %s', text => {
    const mvu = prepareMvuSettlement(text + '<UpdateVariable><Analysis>use</Analysis><JSONPatch>' +
      '[{"op":"replace","path":"/主角/生命值","value":100}]</JSONPatch></UpdateVariable>', {}, '喝止血药');
    new TurnSettlement(7).apply(text, 'narrative', { mvu });
    const first = read();
    useGame.setState({ player: { ...useGame.getState().player, hp: 80 } });
    new TurnSettlement(7).apply(text + '<state>hp.B1 += 20</state>', 'narrative', { storyAction: true, playerAction: '喝止血药' });
    expect([first, read()]).toEqual([[500, 2, 80], [500, 2, 80]]);
  });

it('E4 保留与未喝药无关的独立治疗', () => {
  const text = '你没喝止血药。医师的治疗术让你恢复了十点生命。';
  new TurnSettlement(7).apply(text + '<state>hp.B1 += 10</state>', 'narrative', { storyAction: true, playerAction: '喝止血药' });
  expect(read()).toEqual([500, 2, 90]);
});

it('E1 重新载入已购检查点，即使影子账本与面板提示清空也不重复扣款', () => {
  buyShopItems(order(), shopScope(), '订单-7a');
  const saved = JSON.parse(JSON.stringify(bag()));
  useItems.getState().clearAll();
  itemCoreReset();
  useItems.setState({ ...saved, panelEvents: [] });
  seedItemsIfEmpty(bag().items);
  buyShopItems(order(), shopScope(), '订单-7a');
  expect(read()).toEqual([400, 3, 80]);
  buyShopItems(order(), shopScope(), '订单-7b');
  expect(read()).toEqual([300, 4, 80]);
});

it('E1 商店→喝药→提交中断→重试，保留购买检查点与两份流水', () => {
  const purchase = order(), current = shopScope();
  buyShopItems(purchase, current);
  expect(read()).toEqual([400, 3, 80]);
  const turn = new TurnSettlement(7);
  const settle = () => {
    const mvu = prepare(story);
    expect(mvu.plan.pending).toBeUndefined();
    return turn.apply(story, 'narrative', { mvu });
  };
  expect(() => runStateTransaction('中断', () => { settle(); throw Error('模拟故障'); })).toThrow();
  expect(read()).toEqual([400, 3, 80]);
  expect(bag().panelEvents[0].items[0]).toMatchObject({ left: 3, delta: 1 });
  settle();
  expect(read()).toEqual([400, 2, 100]);
  turn.apply(story, 'narrative', { mvu: prepare(story) });
  buyShopItems(purchase, current);
  expect(read()).toEqual([400, 2, 100]);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
});
it.each([true, false])('E1/E4 常规演化同一笔数量与生命建议只结算一次，实际使用=%s', used => {
  const text = used ? '你喝下了一瓶止血药。' : '队友喝下了自己的止血药。';
  const cmd = '<upstore>consumeItem({"itemId":"I_B1_01","name":"止血药","quantity":1})</upstore>';
  const turn = new TurnSettlement(7);
  turn.apply(text + cmd + '<state>hp.B1 += 8</state>', 'narrative', { storyAction: true, playerAction: '喝止血药' });
  turn.apply(cmd, 'item-phase-retry');
  expect(read()).toEqual(used ? [500, 1, 100] : [500, 2, 80]);
});
it('E5 补丁超扣，或预检之后锁定生命时保留旧库存', () => {
  const invalid = prepare('你喝下两瓶止血药。', 4);
  expect(invalid.plan.pending || invalid.issues?.length).toBeTruthy();
  const mvu = prepare(story);
  useLocks.getState().lock(lkPlayerField('hp'));
  expect(() => new TurnSettlement(7).apply(story, 'narrative', { mvu })).toThrow();
  expect(read()).toEqual([500, 2, 80]);
});
it('E6 旧版直写买入不能透支后收到商品，两种模式都不改钱货', () => {
  const text = '你支付600乐园币买下一瓶止血药。';
  const mvu = prepareMvuSettlement(text, { update: '<UpdateVariable><Analysis>Buy</Analysis><JSONPatch>' +
    JSON.stringify([{ op: 'delta', path: '/主角/乐园币', value: -600 }, { op: 'delta', path: '/物品/I_B1_01/数量', value: 1 }])
    + '</JSONPatch></UpdateVariable>' });
  expect(mvu.plan.pending || mvu.issues?.length).toBeTruthy();
  const turn = new TurnSettlement(7);
  turn.apply(text + '<state>乐园币 -= 600</state><upstore>createItem({"name":"止血药","quantity":1,"gradeDesc":"白色","category":"消耗品"})</upstore>',
    'narrative', { storyAction: true, playerAction: '购买止血药' });
  expect(turn.needsReview).toBe(true);
  expect(read()).toEqual([500, 2, 80]);
});

it('E4 不把具名 NPC 的服药或复述台词当成主角已用药', () => {
  const words = ['守卫陆明说：“你喝下一瓶止血药。”', '陆明喝下了一瓶止血药。', '队友刚才喝了自己的止血药。'];
  for (const text of words) expect(prepare(text).plan.pending, text).toBeTruthy();
  expect(read()).toEqual([500, 2, 80]);
});

it('E2 两笔独立同价订单，旧订单回调不能再次支付', () => {
  const a = order(), b = order(), current = shopScope();
  for (const batch of [a, b, a]) buyShopItems(batch, current);
  expect(read()).toEqual([300, 4, 80]);
  expect(bag().panelEvents).toHaveLength(2);
});
it('E3 指定药剂消歧，歧义保留库存', () => {
  useItems.setState({ items: [{ ...pill, quantity: 3 }, { ...pill, name: '解毒药', id: 'I_B1_02', quantity: 3 }] });
  const text = '你喝下一瓶药剂。';
  expect(prepare(text, 1, undefined, '喝药').plan.pending).toBeTruthy();
  new TurnSettlement(7).apply(text, 'narrative', { mvu: prepare(text) });
  expect(bag().items.map(x => x.quantity)).toEqual([2, 3]);
  expect(read()[2]).toBe(100);
});
it.each(['你没喝止血药。','准备喝下止血药。','队友喝下自己的止血药。','你想起昨天喝下止血药。','只拿出止血药。','你喝下一瓶止血药。'])(
  'E4/E5 不接受虚假或过量扣除及分离药效 %s', text => {
    const mvu = prepare(text, text.startsWith('你喝') ? 2 : 1, 99);
    expect(mvu.plan.pending || mvu.issues?.length).toBeTruthy();
    if (mvu.apply) new TurnSettlement(7).apply(text, 'narrative', { mvu });
    expect(read()).toEqual([500, 2, 80]);
  });
it.each(['你拿出止血药，喝下了一瓶。', '你喝了一口止血药。', '你喝了止血药。'])(
  'E5 分句或未说明数量时不能扣整叠或结算多份药效 %s', text => {
    const mvu = prepare(text, 2, 99);
    expect(mvu.plan.pending || mvu.issues?.length).toBeTruthy();
    if (mvu.apply) new TurnSettlement(7).apply(text, 'narrative', { mvu });
    expect(read()).toEqual([500, 2, 80]);
  });
it.each(['你拿出止血药，喝下了两瓶。', '你喝光了所有止血药。'])(
  'E5 分句的明确数量或整叠用尽仍可结算 %s', text => {
    const mvu = prepare(text, 2);
    expect(mvu.plan.pending).toBeUndefined();
    new TurnSettlement(7).apply(text, 'narrative', { mvu });
    expect(read()).toEqual([500, undefined, 100]);
  });
it('E5 入库异常回滚后可重试，已锁数量不能借堆叠变更', () => {
  const current = shopScope(), batch = order();
  const stub = vi.spyOn(bag(), 'addItem').mockImplementationOnce(() => { throw Error('仓库关闭'); });
  expect(() => buyShopItems(batch, current)).toThrow();
  stub.mockRestore();
  expect(read()).toEqual([500, 2, 80]);
  useLocks.getState().lock(lkItemField(pill.id, 'quantity'));
  expect(() => buyShopItems(batch, current)).toThrow();
  useLocks.getState().clearLocks();
  buyShopItems(batch, current);
  expect(read()).toEqual([400, 3, 80]);
});
