import { settlementUnavailable } from './settlementDraft';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorldOption } from '../components/WorldSelector';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import { detectUnregisteredCurrencyGains } from './ledger/itemLedger';
import { useLedger } from './ledger/ledgerStore';
import { seedWalletIfEmpty, walletLedger, walletReset } from './ledger/walletCore';
import { prepareMvuSettlement } from './mvu/narrative';
import { isSettlementCard, settlementCommands } from './settlementCard';
import { withoutReviewedGrant } from './settlementReplay';
import { TurnSettlement } from './turnSettlement';
import { activateWorldCard, returnFromWorld } from './worldEntry';

const money = () => useItems.getState().currency;
const story = '你查看了上次世界结算记录，6000乐园币和守城纪念章早已到账，本次没有新奖励。';
const gain = '你查看了上次世界结算奖励记录，6,000乐园币已经发放。';
const grant = (extra: object = {}) => 'transferCurrency(' + JSON.stringify({
  type:'乐园币', amount:6000, to:'B1', reason:'上次世界结算奖励（已发放）', ...extra,
}) + ')';
const commands = (...rows: string[]) => '<upstore>\n' + rows.join('\n') + '\n</upstore>';

afterEach(() => {
  vi.useRealTimers();
  walletReset();
  useLedger.getState().clear();
  useTurnChanges.getState().clear();
  useItems.setState(useItems.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useWorldRecord.setState(useWorldRecord.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  localStorage.clear();
});

function returnHome(type = '乐园币') {
  vi.useFakeTimers();
  useVariableMode.getState().setMode('standard');
  useItems.setState({ currency:{ 乐园币:80, 灵魂钱币:0, 黄金技能点:0, 技能点:0 }, panelEvents:[] });
  seedWalletIfEmpty({ ...money() });
  const id = activateWorldCard({ name:'雾港', tier:'一阶', identity:'守卫' } as WorldOption, 21);
  vi.advanceTimersByTime(5);
  useMisc.getState().setTurnCount(13);
  const text = '<世界结算>【最终清算】\n获得货币：6000 ' + type + '</世界结算>\n<state>' + type + ' += 6000</state>';
  expect(isSettlementCard('【结算任务】', text)).toBe(true);
  useMisc.getState().markWorldSettled();
  new TurnSettlement(13).apply(settlementCommands(text), 'narrative', { returning:true });
  returnFromWorld(13, 26);
  useItems.getState().adjustCurrency('乐园币', 130, '系统商店·出售 备用零件');
  vi.advanceTimersByTime(25);
  useMisc.getState().setTurnCount(15);
  return id;
}

it('查询已发放记录时跳过多次重复收入，独立新交易和支出保留', () => {
  returnHome();
  const book = new TurnSettlement(15);
  book.apply(story + commands(grant()), 'narrative');
  expect(money().乐园币).toBe(6210);
  book.apply(commands(grant(), grant({ reason:'出售补给' })), 'item-phase');
  book.apply(commands(grant(), grant({ reason:'购买补给', from:'B1', to:'C1', amount:20 })), 'item-phase-retry');
  expect(money().乐园币).toBe(12190);
  expect(walletLedger('乐园币').map(tx => tx.delta)).toEqual([-20, 6000, 130, 6000]);
  expect(useTurnChanges.getState().records.filter(row => row.status === 'skipped' &&
    row.reason?.includes('上次世界结算已到账'))).toHaveLength(3);
});

it('漏登追问只排除有对应流水的复述，仍然追问独立新收入', () => {
  returnHome();
  expect(detectUnregisteredCurrencyGains(gain, 15)).toContain('乐园币');
  expect(detectUnregisteredCurrencyGains(withoutReviewedGrant(gain, 15), 15)).toBe('');
  const more = withoutReviewedGrant(gain + '你获得6000乐园币委托报酬。', 15);
  expect(detectUnregisteredCurrencyGains(more, 15)).toContain('乐园币');
  expect(withoutReviewedGrant(gain, 14)).toBe(gain);
  expect(withoutReviewedGrant(gain.replace('6,000','6,001'), 15)).toContain('6,001');
});

it('灵魂钱币与魂币别名指向同一笔，乐园币同额收入独立入账', () => {
  returnHome('灵魂钱币');
  const book = new TurnSettlement(15);
  book.apply(story.replace('乐园币','魂币'), 'narrative');
  book.apply(commands(grant({ type:'灵魂钱币' }), grant()), 'item-phase');
  expect(money()).toMatchObject({ 灵魂钱币:6000, 乐园币:6210 });
});

it.each([
  ['没有明确历史理由', story, { reason:'本次委托奖励' }],
  ['有交易对手', story, { from:'C1' }],
  ['有独立编号', story, { eventId:'new-commission' }],
  ['当前正文是新收入', '本次完成委托获得6000乐园币。', {}],
  ['仅有指令提到回看', '打开面板。', { note:story }],
  ['复述金额与本次不符', story.replace('6000','16000'), {}],
  ['先前未到账', story.replace('早已到账','尚未到账'), {}],
  ['补发缘由', story, { reason:'补发上次世界结算奖励（已发放）' }],
] as const)('依据不足不拦截 · %s', (_, text, data) => {
  returnHome();
  const book = new TurnSettlement(15);
  book.apply(text,'narrative');
  book.apply(commands(grant(data)), 'item-phase');
  expect(money().乐园币).toBe(12210);
});

it.each(['离开乐园','再次进本','未正式离场','流水已失','结算边界变化','回合号不同'] as const)('无有效回归凭据不干预 · %s', cause => {
  const id = returnHome();
  if (cause === '离开乐园') useMisc.setState({ worldName:'海岛' });
  if (cause === '再次进本') useWorldRecord.setState({ activeId:id });
  if (cause === '未正式离场') useWorldRecord.getState().updateRecord(id, { departureMessageId:undefined });
  if (cause === '流水已失') walletReset();
  if (cause === '结算边界变化') useMisc.getState().markWorldSettled();
  if (cause === '回合号不同') useWorldRecord.getState().updateRecord(id, { leftAt:{ turn:12 } });
  const book = new TurnSettlement(15);
  book.apply(story, 'narrative');
  book.apply(commands(grant()), 'item-phase');
  expect(money().乐园币).toBe(12210);
});

it('MVU 原生直通按原有逻辑执行', () => {
  returnHome();
  useVariableMode.getState().setMode('mvu');
  const update = '<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/乐园币","value":6000}]</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story, { update }, '查看结算记录', [], { native:true });
  new TurnSettlement(15).apply(story, 'narrative', { mvu });
  expect(money().乐园币).toBe(12210);
});

it('回归后不为同一结算再发请求，仍允许查阅结算与进入下一世界', () => {
  const saved = useMisc.getState();
  try {
    for (const worldName of ['', '轮回乐园·专属房间', '主神空间']) {
      useMisc.setState({worldName});
      expect(settlementUnavailable()).toContain('没有待结算');
      for (const command of ['【结算任务】','【结算任务】【确认转化世界之种】','【结算任务】【领取世界钥匙】','确认回归','强行回归！'])
        expect(settlementUnavailable(command)).toContain('没有待结算');
      expect(settlementUnavailable('我打开上次结算的历史，查看【结算任务】的结果。')).toBeUndefined();
    }
    useMisc.setState({worldName:'原生世界-烽火渡口'});
    expect(settlementUnavailable('【结算任务】')).toBeUndefined();
    expect(settlementUnavailable('强行回归')).toBeUndefined();
  } finally { useMisc.setState(saved, true); }
});
