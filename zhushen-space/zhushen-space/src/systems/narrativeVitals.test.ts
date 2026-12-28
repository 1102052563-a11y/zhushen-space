import { afterEach, beforeEach, expect, it } from 'vitest';
import { useGame } from '../store/gameStore';
import { usePlayer } from '../store/playerStore';
import { settlePlayerReply } from './evolutionSettlement';
import { prepareEvolution, finishEvolution } from './narrativeSettlement';
import { applyNarrativeVitals, combatAftercare } from './narrativeVitals';
import { TurnSettlement } from './turnSettlement';

const recovery = '> 状态与收益：主角轮休调息恢复HP 6点（186/200 -> 192/200）、净恢复EP 16点（118/150 -> 134/150）';
const live = () => useGame.getState().player;

beforeEach(() => {
  usePlayer.getState().setProfile({ attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 0, luck: 0 } });
  useGame.getState().refillPlayer(200, 150);
});
afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useGame.setState(useGame.getInitialState());
  localStorage.clear();
});

it('擂台只包扎、重复写战损和其他人的治疗均不会改变离场数值', () => {
  const combat = { hp: { B1: 1, C2: 10 }, ep: { B1: 70 } };
  for (const n of ['状态与收益：主角仅包扎，未恢复生命。', '赛后回顾，主角当前 HP：0/200',
    '状态与收益：同伴战后恢复HP 199点（1/200→200/200）', '状态与收益：主角战后恢复HP 180点（20/200→200/200）',
    '状态与收益：主角战后恢复HP 200点（1/200→200/200）']) {
    expect(combatAftercare(combat, n)).toEqual(combat);
  }
  expect(combatAftercare(null, '赛后治疗')).toBeNull();
});

it('常规战后治疗核对明细，MVU 只保留实际写入的治疗，不影响能量和其他参战者', () => {
  const combat = { hp: { B1: 1, C2: 10 }, ep: { B1: 70 } };
  const n = '状态与收益：主角战后治疗恢复HP 199点（1/200→200/200）、恢复EP 80点（70/150→150/150）。';
  expect(combatAftercare(combat, n)).toEqual({ hp: { B1: 200, C2: 10 }, ep: { B1: 150 } });
  useGame.getState().setPlayerField('hp', 1);
  useGame.getState().setPlayerField('mp', 70);
  expect(combatAftercare(combat, n, {})).toEqual(combat);
  useGame.getState().setPlayerField('hp', 110);
  expect(combatAftercare(combat, n, { pending: '需核对' })).toBe(combat);
  expect(combatAftercare(combat, n, {})).toEqual({ hp: { B1: 110, C2: 10 }, ep: { B1: 70 } });
  expect(combat.hp.B1).toBe(1);
});

it('常规第十楼先受伤再轮休，收尾核对保留主角演化和末次恢复确认的数值', () => {
  const narrative = [
    '> 结算：主角承受 8 点抓击震荡伤害（HP 194/200 -> 186/200）',
    '> 消耗：EP 8（EP 136/150 -> 128/150）',
    '> 状态与收益：主角持续顶门发力消耗EP 10（当前EP 128/150 -> 118/150，当前HP 186/200）',
    recovery + '；马文·布拉纳加压换药恢复HP 8点（326/340 -> 334/340）；雷蒙·科尔休整恢复HP 6点（168/180 -> 174/180）、EP 114/120',
  ].join('\n');
  const book = new TurnSettlement(10);
  const ctx = { book, narrative, combat: null, facilityGranted: [], onTerritoryNotice() {}, onItemNotice() {} };
  book.apply(narrative, 'narrative');
  const prepared = prepareEvolution(ctx);
  settlePlayerReply(book, '<state>hp.B1 = 192\nmp.B1 = 134</state>', narrative, narrative);
  expect(live()).toMatchObject({ hp: 192, mp: 134 });
  finishEvolution(ctx, prepared);
  expect(live()).toMatchObject({ hp: 192, mp: 134 });
});

it('常规第十二楼先写物品交还，再按主角分句的已验算终值恢复血蓝', () => {
  const items = '> 状态与收益：消耗「普通医用绷带」×1（剩1卷）；交还「医务室药柜钥匙」×1（不再持有；实际收支0美元）；';
  const vitals = '恢复HP 6点（194/200 -> 200/200）、恢复EP 12点（138/150 -> 150/150），消除【轻度震荡擦痕】';
  useGame.getState().setPlayerField('hp', 194);
  useGame.getState().setPlayerField('mp', 138);
  applyNarrativeVitals(items + '主角预计' + vitals + '；队友' + vitals);
  expect(live()).toMatchObject({ hp: 194, mp: 138 });
  applyNarrativeVitals(items + '主角' + vitals + '；在场同伴当前HP：138/200 当前EP：79/150');
  expect(live()).toMatchObject({ hp: 200, mp: 150 });
});

it('分号后的同上限队友不串到主角，已扣过的形态维持费不回填', () => {
  useGame.getState().setPlayerField('mp', 127);
  applyNarrativeVitals(recovery + '；队友当前HP：60/200 当前EP：45/150', ['mp']);
  expect(live()).toMatchObject({ hp: 192, mp: 127 });
});

it('只写主角一个资源时，另一项不抄后面未建档角色的数值', () => {
  applyNarrativeVitals('状态与收益：主角消耗MP 4点（150/150 → 146/150）；新队员当前HP：61/200');
  expect(live()).toMatchObject({ hp: 200, mp: 146 });
  applyNarrativeVitals('状态与收益：主角恢复HP 6点（186/200 → 192/200）；当前EP：120/150');
  expect(live()).toMatchObject({ hp: 192, mp: 120 });
});

it('后续的正式结算与实战变动优先于较早的调息记录', () => {
  applyNarrativeVitals(recovery + '\n> 主角受伤（HP 192/200 → 176/200）');
  expect(live()).toMatchObject({ hp: 176, mp: 134 });
  applyNarrativeVitals(recovery + '\n<状态结算>\n主角 当前HP：170/200 当前EP：113/150\n守卫 当前HP：90/200 当前EP：33/150\n</状态结算>');
  expect(live()).toMatchObject({ hp: 170, mp: 113 });
});

it.each([
  '队友恢复HP 6点（186/200 -> 192/200）',
  '主角给队友恢复HP 6点（186/200 -> 192/200）',
  '主角预计明天恢复HP 6点（186/200 -> 192/200）',
  '主角恢复HP 6点（186/200 -> 196/200）',
  '主角恢复HP 6点（186/220 -> 192/220）',
  '主角恢复HP 6点（186/210 -> 192/200）',
  '主角恢复HP 6点（196/200 -> 202/200）',
  '主角恢复HP 6点（186/200 -> 192/200）尚未生效',
])('不采纳主语、时态、数值或上限不符的明细 %s', detail => {
  useGame.getState().setPlayerField('hp', 167);
  applyNarrativeVitals('> 状态与收益：' + detail);
  expect(live().hp).toBe(167);
});
