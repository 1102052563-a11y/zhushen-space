import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useTurnReport } from '../store/turnReportStore';
import { useVariables } from '../store/variableStore';
import { useLedger } from './ledger/ledgerStore';
import { detectUnregisteredCurrencyGains } from './ledger/itemLedger';
import { playerMaxHp } from './playerVitals';
import { checkpointNotices, peekSceneNotices } from './allocNotice';
import { getSettlementWhitelist, setSettlementWhitelist } from './settlementSelection';
import { applyItemCommands } from './stateParser';
import { completeEvolutionCommands } from './evolutionRequest';
import { applyAllUpdates } from './stateApply';
import { clearTurnChanges, correctTurnChange } from './turnChanges';
import { runStateTransaction } from './stateTransaction';
import { TurnSettlement } from './turnSettlement';

const state = (s: string) => '<state>\n' + s + '\n</state>';
const edit = (s: string) => '<edit>\n' + s + '\n</edit>';
const command = (name: string, data: Record<string, unknown>) =>
  '<upstore>' + name + '(' + JSON.stringify(data) + ')</upstore>';
const money = () => useItems.getState().currency;
const bag = () => useItems.getState().items;
const hp = () => useGame.getState().player.hp;
const records = () => useTurnChanges.getState().records;
const potion: InventoryItem = {
  id: 'I_B1_1', name: '止血药', category: '消耗品', quantity: 5,
  gradeDesc: '白色', effect: '止血', tags: [], equipped: false, addedAt: 0,
};

beforeEach(() => {
  useLedger.getState().clear();
  useItems.setState({
    items: [{ ...potion }], itemTurn: 7, recentlyDeleted: [],
    currency: { 乐园币: 0, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 },
  });
  useVariables.setState({ variables: [{ key: '好感度', label: '好感度', value: 2, type: 'number', showInStatusBar: false }] });
  useMisc.setState({ localCurrency: 0, localCurrencyName: '' });
  usePlayer.getState().setProfile({ location: '营地' });
  const max = playerMaxHp();
  useGame.setState({ player: { ...useGame.getState().player, hp: max, maxHp: max } });
});
afterEach(() => clearTurnChanges());

describe('按回合记录正文与演化的落地结果', () => {
  it.each(['当地货币', '本地货币', '灰铁芬尼'])('正文收支、物品补录和重试共用当地货币收据 %s', type => {
    const turn = new TurnSettlement(7);
    const pay = command('transferCurrency', { from: 'C1', to: 'B1', type, amount: 30, reason: '工钱' });
    const spend = command('transferCurrency', { from: 'B1', to: 'C2', type, amount: 4, reason: '住宿' });
    turn.apply(state('当地货币名 = 灰铁芬尼\n当地货币 += 30\n本地货币 -= 4') + pay, 'narrative');
    expect(turn.brief()).toContain('当地货币 +30');
    expect(turn.brief()).toContain('当地货币 -4');
    const reply = completeEvolutionCommands(pay + '\n' + spend, '物品');
    turn.apply(reply, 'item-phase');
    turn.apply(reply, 'item-phase-retry');
    expect(useMisc.getState().localCurrency).toBe(26);
    expect(money()).toMatchObject({ 乐园币: 0, 灵魂钱币: 0 });
    expect(turn.paid('乐园币')).toBe(false);
  });

  it('独立物品转账按主角收付方向记入当地余额，乐园币同额入账互不影响', () => {
    const turn = new TurnSettlement(7);
    turn.apply(state('当地货币名 = 灰铁芬尼\n乐园币 += 30'), 'narrative');
    const pay = command('transferCurrency', { from: 'C1', to: 'B1', type: '灰铁芬尼', amount: 30 });
    turn.apply(completeEvolutionCommands(pay, '物品'), 'item-phase');
    turn.apply(edit('cur.add 当地货币 30\ncur.sub 灰铁芬尼 4'), 'item-phase-retry');
    expect(useMisc.getState().localCurrency).toBe(26);
    expect(money()).toMatchObject({ 乐园币: 30, 灵魂钱币: 0 });
  });

  it('正文同一块刚指定的实际币名立即生效，普通入口也不会双计', () => {
    const pay = command('transferCurrency', { from: 'C1', to: 'B1', type: '灰铁芬尼', amount: 30 });
    const turn = new TurnSettlement(7);
    turn.apply(state('当地货币名 = 灰铁芬尼') + pay, 'narrative');
    expect(useMisc.getState().localCurrency).toBe(30);
    applyAllUpdates(state('当地货币 += 30') + pay);
    expect(useMisc.getState().localCurrency).toBe(60);
    expect(money().乐园币).toBe(0);
  });

  it('明确的未知币种不默认换成乐园币，当地币无主角方向或余额不足不入账', () => {
    const turn = new TurnSettlement(7);
    const bad = command('transferCurrency', { from: 'C1', to: 'B1', type: '未知币', amount: 10 });
    expect(() => completeEvolutionCommands(bad, '物品')).toThrow('币种');
    turn.apply(bad + edit('cur.add 未知魂币 2'), 'narrative');
    turn.apply(command('transferCurrency', { type: '当地货币', amount: 30 }), 'item-phase');
    turn.apply(command('transferCurrency', { type: '当地货币', from: 'C1', to: 'C2', amount: 6 }), 'item-phase');
    turn.apply(edit('cur.sub 当地货币 2'), 'item-phase');
    expect(useMisc.getState().localCurrency).toBe(0);
    expect(turn.needsReview).toBe(true);
    expect(money()).toMatchObject({ 乐园币: 0, 灵魂钱币: 0 });
  });

  it('常规正文只修复正式块中的全角指令，行文中的示例不能触发扣款', () => {
    const turn = new TurnSettlement(4);
    const before = useItems.getState().currency.乐园币;
    turn.apply('示例引用：乐园币 -= 200\n＜state＞乐园币 ＋＝ 35＜／state＞', 'narrative');
    expect(useItems.getState().currency.乐园币).toBe(before + 35);
  });

  it('同一笔收入跨 edit、state、物品演化与重复回调只记一次，下一回合可以再次入账', () => {
    const raw = edit('cur.add 乐园币 120（任务2）') + state('乐园币 += 120\n好感度 += 1');
    const turn = new TurnSettlement(7);
    turn.apply(raw, 'narrative');
    turn.apply(raw, 'narrative');
    turn.apply(command('transferCurrency', { to: 'B1', amount: 120, reason: '任务2' }), 'item-phase');
    turn.apply(state('currency.乐园币 += 120'), 'item-phase-retry');
    expect(money().乐园币).toBe(120);
    expect(useVariables.getState().variables[0].value).toBe(3);
    expect(records().some(e => e.status === 'skipped' && e.turn === 7)).toBe(true);
    new TurnSettlement(8).apply(raw, 'narrative');
    expect(money().乐园币).toBe(240);
    expect(useVariables.getState().variables[0].value).toBe(4);
  });

  it('同额不同事由的两笔收入都生效，支出也不与收入相抵消去重', () => {
    const turn = new TurnSettlement(7);
    turn.apply(edit('cur.add 乐园币 300 (委托报酬)'), 'narrative');
    turn.apply(edit('cur.add 乐园币 300 (出售矿石)'), 'item-phase');
    expect(money().乐园币).toBe(600);
    turn.apply(edit('cur.add 乐园币 300 (出售矿石)\ncur.sub 乐园币 300 (委托报酬)'), 'item-phase-retry');
    expect(money().乐园币).toBe(300);
  });

  it('按物品 id 与名称识别同一笔消耗，重试不会重复扣除', () => {
    const turn = new TurnSettlement(7);
    turn.apply(edit('item.use #I_B1_1 x2 (包扎)'), 'narrative');
    const repeated = command('consumeItem', { name: '止血药', quantity: 2 });
    turn.apply(repeated, 'item-phase');
    turn.apply(repeated, 'item-phase-retry');
    expect(bag()[0].quantity).toBe(3);
  });

  it('拒绝超库存消耗，同一编号的修复指令可以重新提交一次', () => {
    const turn = new TurnSettlement(7);
    const use = (quantity: number) => command('consumeItem', { itemId: potion.id, quantity, eventId: 'heal-7' });
    turn.apply('用药包扎。', 'narrative');
    turn.apply(use(8), 'item-phase');
    expect(bag()[0].quantity).toBe(5);
    expect(turn.needsReview).toBe(true);
    expect(records().some(e => e.status === 'rejected')).toBe(true);
    turn.apply(use(2), 'item-phase-retry');
    turn.apply(use(1), 'item-phase-retry');
    expect(bag()[0].quantity).toBe(3);
  });

  it('正文已处理 HP 后，主角演化不能再扣血、改背包或收款，物品演化也不能改角色档案和当地货币', () => {
    const turn = new TurnSettlement(7);
    const initialHp = hp();
    turn.apply(state('hp.B1 -= 2'), 'narrative');
    turn.apply(state('hp -= 3\n乐园币 += 100\n当地货币 += 20\n好感度 += 1\ncharacter.B1.location = "村口"')
      + edit('cur.add 灵魂钱币 4\nitem.use 止血药 x1'), 'player-phase');
    expect(hp()).toBe(initialHp - 2);
    expect(usePlayer.getState().profile.location).toBe('村口');
    expect(bag()[0].quantity).toBe(5);
    expect(money()).toMatchObject({ 乐园币: 0, 灵魂钱币: 0 });
    turn.apply(state('hp.B1 -= 10\n好感度 += 2\n当地货币 += 40\ncharacter.B1.location = "山谷"\n魂币 += 8'), 'item-phase');
    expect(hp()).toBe(initialHp - 2);
    expect(usePlayer.getState().profile.location).toBe('村口');
    expect(useVariables.getState().variables[0].value).toBe(2);
    expect(useMisc.getState().localCurrency).toBe(0);
    expect(money().灵魂钱币).toBe(8);
  });

  it('正文无效的 HP 指令不阻止主角演化补写有效值', () => {
    const turn = new TurnSettlement(7);
    const initialHp = hp();
    turn.apply(state('hp.B1 = 未知'), 'narrative');
    turn.apply(state('hp.B1 -= 3'), 'player-phase');
    expect(hp()).toBe(initialHp - 3);
  });

  it('延后创建的物品不占用成功凭据，物品演化仍可补齐', () => {
    const turn = new TurnSettlement(7);
    const text = command('createItem', { name: '短剑', category: '武器', grade: '白色', quantity: 1 });
    turn.apply(text, 'narrative', { deferItemCreate: true });
    expect(turn.deferred).toHaveLength(1);
    expect(bag().some(item => item.name === '短剑')).toBe(false);
    turn.apply(text, 'item-phase');
    turn.apply(text, 'item-phase-retry');
    expect(bag().filter(item => item.name === '短剑')).toHaveLength(1);
  });
});

// Zustand 已替换状态才通知订阅者，模拟写入后失败。撤销订阅以免干扰恢复。
function expectWriteFailure(subscribe: (listener: () => void) => () => void, apply: () => void, when = () => true) {
  const stop = subscribe(() => {
    if (!when()) return;
    stop();
    throw new Error('模拟写入故障');
  });
  try { expect(apply).toThrow('模拟写入故障'); }
  finally { stop(); }
}

describe('结算事务', () => {
  it('正文最后写档案失败时撤销状态、面板奖励、记录、待补物品和去重依据，同一实例可以重试', () => {
    const turn = new TurnSettlement(7);
    const initialHp = hp();
    const report = useTurnReport.getState();
    const raw = '<世界结算>获得货币：**7,000** 灵魂钱币</世界结算>\n'
      + command('createItem', { name: '短剑', category: '武器' })
      + command('consumeItem', { itemId: potion.id, quantity: 99 })
      + state('hp.B1 -= 2\n好感度 += 1\ncharacter.B1.location = "村口"');
    expectWriteFailure(usePlayer.subscribe, () => turn.apply(raw, 'narrative', { deferItemCreate: true }));
    expect(hp()).toBe(initialHp);
    expect(money().灵魂钱币).toBe(0);
    expect(useVariables.getState().variables[0].value).toBe(2);
    expect(usePlayer.getState().profile.location).toBe('营地');
    expect(useTurnReport.getState()).toBe(report);
    expect(records()).toHaveLength(0);
    expect(turn.needsReview).toBe(false);
    expect(turn.paid('灵魂钱币')).toBe(false);
    expect(turn.deferred).toHaveLength(0);
    expect(turn.brief()).toBe('');
    turn.apply(state('hp.B1 -= 2'), 'player-phase');
    expect(hp()).toBe(initialHp - 2);
    expect(records()[0].eventId).toBe('7-001');
    turn.apply(state('灵魂钱币 += 8'), 'item-phase');
    expect(money().灵魂钱币).toBe(8);
    turn.apply(state('好感度 += 1'), 'narrative');
    expect(useVariables.getState().variables[0].value).toBe(3);
  });

  it('物品阶段后半条写入失败，连同前一笔收入和账本一起恢复，重试只结算一次', () => {
    const turn = new TurnSettlement(7);
    turn.apply(state('好感度 += 1'), 'narrative');
    const brief = turn.brief(), history = records();
    const raw = edit('cur.add 乐园币 60 (报酬)\nitem.use #I_B1_1 x2 (包扎)');
    expectWriteFailure(useItems.subscribe, () => turn.apply(raw, 'item-phase'), () => bag()[0]?.quantity === 3);
    expect(money().乐园币).toBe(0);
    expect(bag()[0].quantity).toBe(5);
    expect(useLedger.getState().events).toHaveLength(0);
    expect(turn.brief()).toBe(brief);
    expect(records()).toBe(history);
    turn.apply(raw, 'item-phase-retry');
    turn.apply(raw, 'item-phase-retry');
    expect(money().乐园币).toBe(60);
    expect(bag()[0].quantity).toBe(3);
  });

  it('补建物品中断后，字段清洗不会改写正文延后保存的原指令', () => {
    const turn = new TurnSettlement(7);
    const item = { name: '短剑', category: '武器', effect: { text: '护身' } };
    turn.apply(command('createItem', { item }), 'narrative', { deferItemCreate: true });
    expectWriteFailure(useItems.subscribe, () => runStateTransaction('补建', () => applyItemCommands(turn.deferred)));
    expect(turn.deferred[0].data.item).toEqual(item);
    expect(bag()).toHaveLength(1);
    runStateTransaction('重试', () => applyItemCommands(turn.deferred));
    expect(bag().find(it => it.name === '短剑')?.effect).toBe('护身');
  });

  it('主角升级发技能点失败时不留等级、属性点和扣血，前一阶段的收据仍有效', () => {
    const turn = new TurnSettlement(7);
    turn.apply(state('乐园币 += 18'), 'narrative');
    const old = usePlayer.getState().profile, initialHp = hp(), brief = turn.brief();
    const raw = state('hp -= 3\ncharacter.B1.level = ' + ((old.level ?? 1) + 1));
    expectWriteFailure(useItems.subscribe, () => turn.apply(raw, 'player-phase'));
    expect(hp()).toBe(initialHp);
    expect(usePlayer.getState().profile).toEqual(old);
    expect(money()).toMatchObject({ 技能点: 0, 乐园币: 18 });
    expect(turn.brief()).toBe(brief);
    turn.apply(raw, 'player-phase');
    expect(hp()).toBe(initialHp - 3);
    expect(money().技能点).toBe(1);
    usePlayer.setState({ profile: old });
  });

  it('世界结算发点或记录失败时，保留随从勾选并撤销队伍奖励与通报', () => {
    const turn = new TurnSettlement(7);
    const npcs = useNpc.getState().npcs, selection = getSettlementWhitelist();
    const notices = peekSceneNotices(), restoreNotices = checkpointNotices();
    const raw = '<世界结算>技能点 += 4</世界结算>';
    try {
      useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), name: '阿青', skillPoints: 1 } } });
      setSettlementWhitelist(['C1']);
      for (const subscribe of [useItems.subscribe, useNpc.subscribe, useTurnChanges.subscribe]) {
        expectWriteFailure(subscribe, () => turn.apply(raw, 'narrative'));
        expect(money().技能点).toBe(0);
        expect(useNpc.getState().npcs.C1.skillPoints).toBe(1);
        expect(getSettlementWhitelist()).toEqual(['C1']);
        expect(peekSceneNotices()).toEqual(notices);
      }
      turn.apply(raw, 'narrative');
      expect(money().技能点).toBe(4);
      expect(useNpc.getState().npcs.C1.skillPoints).toBe(3);
      expect(getSettlementWhitelist()).toBeNull();
      expect(peekSceneNotices()).toHaveLength(notices.length + 1);
    } finally {
      restoreNotices();
      setSettlementWhitelist(selection);
      useNpc.setState({ npcs });
    }
  });

  it('登场名单只用于调度，保留原始正文且不占用结算凭证，玩家定义同名变量时仍能正常更新', () => {
    const text = state('evolve = 无\npresence = C1:remote');
    const turn = new TurnSettlement(7);
    turn.apply(text, 'narrative');
    expect(turn.rawNarrative).toBe(text);
    expect(turn.narrativeReceipts).toEqual([]);
    expect(turn.needsReview).toBe(false);
    useVariables.getState().upsertDefinition({ key: 'presence', label: '能见度', type: 'number', value: 1, showInStatusBar: false });
    new TurnSettlement(8).apply(state('presence += 1'), 'narrative');
    expect(useVariables.getState().variables.find(v => v.key === 'presence')?.value).toBe(2);
  });

  it('多个阶段已经完成但外层失败时，回退演化计划、预告限制和全部新收据', () => {
    const turn = new TurnSettlement(7);
    expect(() => runStateTransaction('外层结算', () => {
      turn.apply('奖励预告：乐园币+1500\n' + state('evolve = 物品\n好感度 += 1'), 'narrative');
      turn.apply(edit('item.use #I_B1_1 x2 (包扎)'), 'item-phase');
      expect(turn.plan?.has('item')).toBe(true);
      expect(bag()[0].quantity).toBe(3);
      throw new Error('后续结算失败');
    })).toThrow('后续结算失败');
    expect(turn.plan).toBeUndefined();
    expect(turn.narrativeReceipts).toEqual([]);
    expect(turn.rawNarrative).toBe('');
    expect(turn.brief()).toBe('');
    expect(bag()[0].quantity).toBe(5);
    expect(useVariables.getState().variables[0].value).toBe(2);
    turn.apply(edit('cur.add 乐园币 1500'), 'item-phase');
    expect(money().乐园币).toBe(1500);
  });

  it.each([
    ['生命', state('hp -= 1')],
    ['余额', state('乐园币 += 3')],
    ['变量', state('好感度 += 2')],
    ['物品', command('consumeItem', { itemId: potion.id, quantity: 1 })],
  ])('后续事务回滚后，先前的%s变更仍可撤销', (_, raw) => {
    new TurnSettlement(7).apply(raw, 'narrative');
    const prior = records()[0];
    expect(prior.changes[0].target).toBeDefined();
    expectWriteFailure(useTurnReport.subscribe, () => new TurnSettlement(8).apply(raw, 'narrative'));
    expect(correctTurnChange(prior.id, 0).ok).toBe(true);
  });

  it('变量写入异常向外抛出，失败的批次可原样重试且只记录一次', () => {
    const turn = new TurnSettlement(7);
    const raw = state('好感度 += 1');
    const previous = useTurnReport.getState().seq;
    expectWriteFailure(useVariables.subscribe, () => turn.apply(raw, 'narrative'));
    expect(useVariables.getState().variables[0].value).toBe(2);
    expect(useTurnReport.getState().seq).toBe(previous);
    turn.apply(raw, 'narrative');
    expect(useVariables.getState().variables[0].value).toBe(3);
    expect(useTurnReport.getState().seq).toBe(previous + 1);
    expect(useTurnReport.getState().records.at(-1)?.stateApplied).toBe(1);
  });

  it('移交目标不存在、无效状态只拒绝该条，其他有效指令仍能落地', () => {
    const turn = new TurnSettlement(7);
    const raw = command('transferItem', { from: 'B1', to: 'C999', itemId: potion.id, quantity: 1 })
      + state('hp.B1 = 未知\n好感度 += 1');
    const result = turn.apply(raw, 'narrative');
    expect(result.itemResults[0]).toMatchObject({ ok: false, detail: '没有该移交角色，未改动背包' });
    expect(turn.needsReview).toBe(true);
    expect(bag()[0].quantity).toBe(5);
    expect(useVariables.getState().variables[0].value).toBe(3);
  });
});

describe('结算和预告', () => {
  it.each([
    ['只给面板', ''],
    ['面板和错误币种的指令', state('乐园币 += 6000\n灵魂钱币 += 6000')],
    ['面板和旧版转账', command('transferCurrency', { to: 'B1', amount: 6000, type: '乐园币' })],
    ['面板和货币伪物品', command('createItem', { name: '乐园币', quantity: 6000 })],
  ])('%s 时按最终清算的币种和金额入账一次', (_, extra) => {
    const turn = new TurnSettlement(7);
    turn.apply('<世界结算>获得货币：**7,000** 灵魂钱币</世界结算>\n' + extra, 'narrative');
    turn.apply(edit('cur.add 乐园币 6000'), 'item-phase');
    turn.apply(state('灵魂钱币 += 7000'), 'item-phase-retry');
    expect(money()).toMatchObject({ 乐园币: 0, 灵魂钱币: 7000 });
    expect(turn.paid('灵魂钱币')).toBe(true);
  });

  it('面板统一结算时货币不进入延后列表，后续演化也不能按伪物品补发', () => {
    const turn = new TurnSettlement(7);
    const coins = command('createItem', { item: { '1': '魂币', '5': '7,000' } });
    turn.apply('<世界结算>获得货币：7000 灵魂钱币</世界结算>' + coins +
      command('createItem', { name: '短剑', category: '武器' }), 'narrative', { deferItemCreate: true });
    expect(turn.deferred.map(c => c.data.name)).toEqual(['短剑']);
    turn.apply(coins, 'item-phase');
    turn.apply(coins, 'item-phase-retry');
    expect(money().灵魂钱币).toBe(7000);
  });

  it('货币伪物品与变量、同一笔转账和重试只写一笔，独立同额交易仍入账', () => {
    const turn = new TurnSettlement(7);
    const grant = command('createItem', { item: { name: '乐园币', quantity: '1,200' }, reason: '委托奖励' });
    const transfer = edit('cur.add 乐园币 1200 (委托奖励)');
    turn.apply(grant + transfer + state('乐园币 += 1200'), 'narrative');
    turn.apply(transfer, 'item-phase');
    turn.apply(grant, 'item-phase-retry');
    expect(money().乐园币).toBe(1200);
    expect(turn.paid('乐园币')).toBe(true);
    turn.apply(command('createItem', { name: '乐园币', quantity: 1200, reason: '出售矿石' }), 'item-phase');
    expect(money().乐园币).toBe(2400);
  });

  it('同批转账省略收款人时也核对货币伪物品，不同用途的同额收入仍保留', () => {
    const turn = new TurnSettlement(7);
    const reward = command('transferCurrency', { amount: 1200, type: '乐园币', reason: '委托奖励' });
    const item = command('createItem', { name: '乐园币', quantity: 1200 });
    const sale = command('createItem', { name: '乐园币', quantity: 1200, reason: '出售矿石' });
    turn.apply(reward + item + sale, 'narrative');
    expect(money().乐园币).toBe(2400);
  });

  it('按数字列的数量识别预告，名称以币种开头的普通物品仍可收到', () => {
    const turn = new TurnSettlement(7);
    turn.apply('奖励预告：乐园币+1500\n' + command('createItem', { '1': '乐园币', '4': '描述', '5': '1,500' }) +
      command('createItem', { name: '乐园币纪念章', quantity: 1500, category: '材料' }), 'narrative');
    expect(money().乐园币).toBe(0);
    expect(bag().some(i => i.name === '乐园币纪念章')).toBe(true);
  });

  it('NPC 货币、成长点数和非法数量不发钱也不占据玩家的凭据', () => {
    const turn = new TurnSettlement(7);
    const grant = (quantity: number | string) => command('createItem', { name: '乐园币', quantity });
    turn.apply(command('createItem', { item: { name: '乐园币', quantity: 60, owner: 'C1' } }) +
      command('createItem', { name: '黄金技能点', quantity: 60 }) + grant(-60) + grant('3.6') + grant('12个4'), 'narrative');
    expect(money()).toMatchObject({ 乐园币: 0, 黄金技能点: 0 });
    expect(turn.paid('乐园币')).toBe(false);
    turn.apply(grant(60), 'item-phase');
    expect(money().乐园币).toBe(60);
  });

  it('货币伪物品随外层事务撤销，原凭据可重试一次', () => {
    const turn = new TurnSettlement(7);
    const grant = command('createItem', { name: '魂钱币', quantity: 30, eventId: 'loot7' });
    expect(() => runStateTransaction('中途失败', () => {
      turn.apply(grant, 'narrative');
      throw Error('模拟失败');
    })).toThrow('模拟失败');
    expect(turn.paid('灵魂钱币')).toBe(false);
    expect(money().灵魂钱币).toBe(0);
    turn.apply(grant, 'narrative');
    turn.apply(state('灵魂钱币 += 30'), 'item-phase');
    expect(money().灵魂钱币).toBe(30);
  });

  it('只预告的奖励在正文、演化和重试阶段均不发放，真实交易仍可入账', () => {
    const turn = new TurnSettlement(7);
    turn.apply('奖励预告：乐园币+1500\n' + state('乐园币 += 1500'), 'narrative');
    turn.apply(edit('cur.add 乐园币 1500'), 'item-phase');
    turn.apply(state('乐园币 += 1500'), 'item-phase-retry');
    expect(money().乐园币).toBe(0);
    expect(turn.paid('乐园币')).toBe(false);
    turn.apply(edit('cur.add 乐园币 200 (交易)'), 'item-phase');
    expect(money().乐园币).toBe(200);
  });

  it('仅通过 state 入账的货币不会误触发补登，确实缺失的币种仍给出反馈', () => {
    const turn = new TurnSettlement(7);
    turn.apply(state('乐园币 += 200'), 'narrative');
    const feedback = (text: string) => detectUnregisteredCurrencyGains(text, 7, k => turn.paid(k));
    expect(feedback('获得 200 乐园币。')).toBe('');
    expect(feedback('获得 200 乐园币。获得 3 灵魂钱币。')).toContain('灵魂钱币');
  });
});
