import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useVariableMode } from '../store/variableMode';
import { itemCoreReset } from './ledger/itemCore';
import { useLedger } from './ledger/ledgerStore';
import { seedWalletIfEmpty, walletReset } from './ledger/walletCore';
import { isSettlementCard, settlementCommands } from './settlementCard';
import { TurnSettlement } from './turnSettlement';

const card = (panel: string, state: string, items = '') => '<世界结算>【最终清算】\n' + panel + '</世界结算>\n' +
  '<state>' + state + '</state>' + (items ? '\n<upstore>' + items + '</upstore>' : '');
const cash = '获得货币：1,000 乐园币';
const ap = 'character.B1.attrPoints += 5', real = 'character.B1.realAttrPoints += 5';
const transfer = 'transferCurrency({"to":"B1","amount":7000,"type":"乐园币"})';
it.each(['总计','合计'])('带 %s 的回包也要经过标准结算核对',suffix=>{
  const label='**获得货币'+suffix+'**：';
  const valid=card(label+'15,200 乐园币','');
  expect(isSettlementCard('【结算任务】',valid)).toBe(true);
  expect(settlementCommands('货单'+label+'5 乐园币\n'+valid)).toContain('货单'+label+'5 乐园币');
  expect(()=>isSettlementCard('【结算任务】',card(label+'-20 乐园币',''))).toThrow(/非负整数/);
  expect(()=>isSettlementCard('【结算任务】',card('综合评价：E\n'+label+'50 乐园币',''))).toThrow(/零收益/);
});
const moneyItem = 'createItem({"name":"乐园币","category":"材料","quantity":7000})';
const gift = 'createItem({"name":"雾港宝箱","category":"重要物品","quantity":1})';
const restore = [useItems, useMisc, usePlayer, useTurnChanges, useVariableMode].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
beforeEach(() => {
  useMisc.setState({ worldName: '雾港', turnCount: 3 });
  usePlayer.getState().setProfile({ tier: '一阶', level: 1, attrPoints: 2, realAttrPoints: 0 });
  useItems.setState({ currency: { ...useItems.getState().currency, 乐园币: 8, 技能点: 4, 黄金技能点: 1 } });
  seedWalletIfEmpty({ ...useItems.getState().currency });
});
afterEach(() => {
  useLedger.getState().clear();
  walletReset();
  itemCoreReset();
  restore.forEach(fn => fn());
  localStorage.clear();
});

function apply(raw: string) {
  expect(isSettlementCard('【结算任务】', raw)).toBe(true);
  const input = settlementCommands(raw);
  expect(settlementCommands(input)).toBe(input);
  new TurnSettlement(3).apply(input, 'narrative');
  return usePlayer.getState().profile;
}

it.each(['standard', 'mvu'] as const)('%s 正式结算声明 E 级零收益，正向指令不能发奖，不清空既有余额', mode => {
  useVariableMode.getState().setMode(mode);
  useItems.getState().addItem({ name: '旧装备', category: '重要物品', quantity: 1, gradeDesc: '白色', effect: '', equipped: false, tags: [] });
  const raw = card('综合评价：E，无奖励\n获得货币：0 乐园币',
    ['乐园币 += 7000', '技能点 += 3', '黄金技能点 += 2', 'pp.B1 += 6', ap, real, 'character.B1.level = 3',
      'character.B1.attrs.str = 2', 'character.B1.worldSource = 0'].join('\n'), transfer + '\n' + moneyItem);
  expect(apply(raw)).toMatchObject({ attrPoints: 2, realAttrPoints: 0, level: 1, attrs: { str: 2 } });
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 8, 技能点: 4, 黄金技能点: 1 });
  expect(useItems.getState().items.map(i => i.name)).toEqual(['旧装备']);
  expect(settlementCommands(raw)).not.toContain('pp.B1 +=');
  expect(raw).toContain('乐园币 += 7000');
});

it.each(['结算奖励：无', '本次无奖励', '评级：E', '无奖励'])('没有货币面板时仍核对零收益 %s', panel => {
  const raw = card(panel, 'currency.乐园币 += "7,000"\n自由属性点 += 5', transfer + '\n' + moneyItem);
  expect(apply(raw).attrPoints).toBe(2);
  expect(useItems.getState().currency.乐园币).toBe(8);
});

it('零货币不会抹掉点数、实物和原余额', () => {
  const raw = card('**获得货币**：**0** 乐园币', '乐园币 += 7000\n' + ap + '\n技能点 += 3', gift);
  expect(apply(raw).attrPoints).toBe(7);
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 8, 技能点: 7 });
  expect(useItems.getState().items.map(i => i.name)).toEqual(['雾港宝箱']);
});

it('属性点、技能点和潜能点明确为零时只保留黄金技能点与货币', () => {
  const raw = card(cash + '\n* **获得属性点**：**0**\n* **获得技能点**：**无** ｜ **黄金技能点**：**2**\n潜能点：0',
    ap + '\n' + real + '\n技能点 += 3\n黄金技能点 += 2\npp += 3');
  expect(apply(raw).attrPoints).toBe(2);
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 1008, 技能点: 4, 黄金技能点: 3 });
  expect(settlementCommands(raw)).not.toContain('pp +=');
});

it('黄金技能点为零不影响普通技能点，同类不同金额、不同种类的独立奖励均保留', () => {
  const raw = card(cash + '\n获得黄金技能点：无', [ap, 'character.B1.realAttrPoints += 2', '技能点 += 3', '黄金技能点 += 3'].join('\n'));
  expect(apply(raw).attrPoints).toBe(9);
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 1008, 技能点: 7, 黄金技能点: 1 });
});

it.each([[ap, real], [real, ap]])('四阶前同额普通与真实点只发一次 %s', (a, b) => {
  expect(apply(card(cash, a + '\n' + b))).toMatchObject({ attrPoints: 7, realAttrPoints: 0 });
});

it('四阶后两种点数即使金额相同也分开入账', () => {
  usePlayer.getState().setProfile({ tier: '四阶', level: 31 });
  expect(apply(card(cash, ap + '\n' + real))).toMatchObject({ attrPoints: 7, realAttrPoints: 5 });
});

it('面板和指令两处都不能在零收益时发点', () => {
  expect(apply(card('综合评价：E\n' + ap + '\n技能点 += 3', real + '\n技能点 += 2')).attrPoints).toBe(2);
  expect(useItems.getState().currency.技能点).toBe(4);
});

it('单环评级与分项为零不否定整场奖励，四阶中文的两种点数同时发放', () => {
  usePlayer.getState().setProfile({ tier: '四阶', level: 31 });
  const panel = '支线评级：E，结算明细｜技能点：0\n综合评级：B\n【最终清算】\n' + cash + '\n获得技能点：3';
  const raw = card(panel, '普通属性点 += 5\n真实属性点 += 5\n技能点 += 3');
  expect(apply(raw)).toMatchObject({ attrPoints: 7, realAttrPoints: 5 });
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 1008, 技能点: 7 });
});

it('不同余额在结算升级跨过四阶时也保持独立，升级奖励另算', () => {
  usePlayer.getState().setProfile({ tier: '三阶', level: 30 });
  expect(apply(card(cash, ap + '\n' + real + '\ncharacter.B1.level = 31'))).toMatchObject({ attrPoints: 7, realAttrPoints: 8 });
});

it('未确认的结算、普通演化和扣款不改写，矛盾的面板数字不能自动补发', () => {
  const state = '乐园币 -= 25\n技能点 -= 2\n' + ap + '\n' + real;
  const plain = '<state>' + state + '</state>';
  expect(settlementCommands(plain)).toBe(plain);
  const warning = '<system-warning>未完成</system-warning>' + card('本轮无奖励', state);
  expect(settlementCommands(warning)).toBe(warning);
  const debt = card('结算奖励：无', '乐园币 -= 25\n技能点 -= 2\n乐园币 += -10');
  expect(settlementCommands(debt)).toBe(debt);
  expect(() => isSettlementCard('【结算任务】', card('综合评价：E\n' + cash, ''))).toThrow(/零收益/);
});
