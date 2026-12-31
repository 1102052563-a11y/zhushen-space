import { afterEach, beforeEach, expect, it } from 'vitest';
import { CANON_STATIONS } from '../data/canonRoute';
import { useCanonRoute } from '../store/canonRouteStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { advanceCanonStation, captureCanonSettlement, ratingScore } from './canonRoute';
import { prepareSettlementAccount } from './settlementAccounting';
import { captureTurnValues } from './turnChanges';

const stationIndex = CANON_STATIONS.findIndex(s => s.suxiao.settle?.rating === 'S');
const station = CANON_STATIONS[stationIndex];
const restore = [useCanonRoute, useMisc, usePlayer].map(store => {
  const saved = store.getState();
  return () => store.setState(saved as never, true);
});
it('换站只允许已完成的当前站，不能重放或越过末站', () => {
  const get = useCanonRoute.getState;
  useCanonRoute.setState({ stationIndex: 0 });
  expect(advanceCanonStation(0)).toBe(false);
  get().markCleared(CANON_STATIONS[0].id, { rating: 'A' });
  expect(advanceCanonStation(0)).toBe(true);
  get().markCleared(CANON_STATIONS[1].id, {});
  expect(advanceCanonStation(0)).toBe(false);
  expect(get().stationIndex).toBe(1);
  const end = CANON_STATIONS.length - 1;
  useCanonRoute.setState({ stationIndex: end });
  get().markCleared(CANON_STATIONS[end].id, {});
  expect(advanceCanonStation(end)).toBe(false);
  expect(get().stationIndex).toBe(end);
});

const progress = () => useCanonRoute.getState().stations[station.id];
const card = (rating: string) => '<世界结算>【最终清算】\n获得世界之源：27.5％\n综合评价：**' + rating +
  '**\n获得货币：200 乐园币\n</世界结算>\n<state>乐园币 += 200</state>';

beforeEach(() => useCanonRoute.setState({enabled:true, stationIndex, stations:{}}));
afterEach(() => { restore.forEach(reset => reset()); });

it('原著比较沿用完整评级顺序，无法识别的等级不参与比较', () => {
  expect(ratingScore('S+')).toBeGreaterThan(ratingScore('S'));
  expect(ratingScore('SS')).toBeGreaterThan(ratingScore('S+'));
  expect(ratingScore('SSS')).toBeGreaterThan(ratingScore('SS'));
  expect(ratingScore('Ａ −')).toBe(ratingScore('A-'));
  expect(ratingScore('SSSS')).toBe(-1);
});

it.each(['S+', 'SS', 'SSS'])('旧结算卡完整保留 %s，超过原著 S 档', rating => {
  expect(captureCanonSettlement(card(rating))).toContain('评价 ' + rating);
  expect(progress()).toMatchObject({cleared:true, rating, sourcePct:27.5, beatCanon:true});
});

it('核定为 SSS 时，原著通关记录和横幅均沿用清算结果，不采用模型低报的 S', () => {
  const worldName = station.name;
  useMisc.setState({worldName, worldTier:'一阶', lastWorldSettleAt:1, tasks:[], archivedTasks:[{
    id:'T_1', name:'护航', kind:'主线', worldName, desc:'救回水手', status:'已完成', startTime:'', endTime:'',
    reward:'', penalty:'', addedAt:11, settledAt:100,
  }]});
  usePlayer.getState().setProfile({worldSource:150, level:3, tier:'一阶'});
  const reply = card('S');
  const account = prepareSettlementAccount(reply, [], captureTurnValues(), '【结算任务】');
  expect(captureCanonSettlement(reply, account.plan)).toContain('世界之源 150% · 评价 SSS');
  expect(progress()).toMatchObject({rating:'SSS', sourcePct:150, beatCanon:true});
});

it('卡面虚报 SSS 不会盖过核定低档或为其他世界盖章', () => {
  const result = {grade:'B' as const, worldSource:0};
  expect(captureCanonSettlement(card('SSS').replace('【最终清算】','衍生世界：无关世界'),result)).toBeNull();
  expect(progress()).toBeUndefined();
  captureCanonSettlement(card('SSS'),result);
  expect(progress()).toMatchObject({rating:'B', sourcePct:0, beatCanon:false});
});

it('首站确认中止保留清算但不盖通关章，不覆盖上一次成功或推动进站', () => {
  const result = {grade:'E' as const,worldSource:0,forced:true,complete:false};
  expect(captureCanonSettlement(card('SSS'),result)).toBeNull();
  expect(progress()).toBeUndefined();
  captureCanonSettlement(card('A'));
  const prior = structuredClone(progress());
  expect(captureCanonSettlement(card('E'),result)).toBeNull();
  expect(progress()).toEqual(prior);
  expect(captureCanonSettlement(card('S'),{...result,forced:false})).toBeNull();
});
