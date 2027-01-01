import { afterEach, expect, it, vi } from 'vitest';
import type { WorldOption } from '../components/WorldSelector';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import { drainFacilityGranted, drainGrowthNotices, drainSceneNotices } from './allocNotice';
import * as api from './apiChat';
import type { ChatMessage } from './chatMessage';
import { clearFacilityLog } from './facilityBridge';
import { generationLog, generationScope, receivedGeneration } from './generationDiagnostics';
import { createInventoryEvolution } from './inventoryEvolution';
import { itemCoreReset } from './ledger/itemCore';
import { useLedger } from './ledger/ledgerStore';
import { seedWalletIfEmpty, walletReset } from './ledger/walletCore';
import { parseNarrativeReply } from './narrativeOutput';
import { createNarrativePublication } from './narrativePublication';
import { createNarrativeState } from './narrativeState';
import { confirmPlayerAllocation } from './playerAllocation';
import { createPlayerEvolution } from './playerEvolution';
import { settlementTasks } from './presetSettlement';
import { requestEvolutionCommands } from './requestEvolutionCommands';
import { buildSettlementPlan } from './settlementPlan';
import { settlementReturnPrompt } from './settlementReturns';
import { sellShopItems, shopScope, validSaleQuote } from './shopSettlement';
import { runStateTransaction } from './stateTransaction';
import { TurnManager } from './turnManager';
import { TurnSettlement } from './turnSettlement';
import { activateWorldCard } from './worldEntry';
import { createWorldEvolution } from './worldEvolution';

// 独立内存进度。只有输入、正文、各阶段模型回包及商店报价为模拟值，不连接客户端或外部接口。
const restore = [useSettings, useItems, usePlayer, useMisc, useVariableMode, useWorldRecord, useTurnChanges,
  useTurnInsight, useLedger].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  itemCoreReset();
  walletReset();
  drainGrowthNotices();
  drainSceneNotices();
  drainFacilityGranted();
  clearFacilityLog();
  generationLog.clear();
  restore.forEach(reset => reset());
  localStorage.clear();
});

const world = '浣熊市', expires = '1998年09月29日 08:40', began = '1998年09月29日 02:40';
const posted = '> 主线任务（第二环·已完成）：孤垒防线\n> 任务目标：守住正门大厅（已达成）。\n' +
  '> 主线任务（第三环·开启）：孤署寻路\n> 任务目标：协助警署守军筹措生路。\n' +
  '> 任务期限：' + expires + '截止（自' + began + '起算，剩余6小时）';
const stateBlock = (...lines: string[]) => '<state>\n' + lines.join('\n') + '\n</state>';
const commands = (...lines: string[]) => '<upstore>\n' + lines.join('\n') + '\n</upstore>';
const clock = (time: string) => 'timeLocation.worldTime = "1998年09月29日 ' + time + '"';
const rewardItem = 'createItem({"name":"守城纪念章","category":"重要物品","gradeDesc":"蓝色","quantity":1})';
const reward = '<世界结算>【传送完成，已回归专属房间】\n综合评级：A\n获得货币：6000 乐园币\n' +
  '自由属性点：3\n回收物品：警卫证×1，禁止带回乐园\n</世界结算>\n' +
  stateBlock('乐园币 += 6000', 'character.B1.attrPoints += 3') + '\n' + commands(rewardItem);
const misc = () => useMisc.getState();
const bag = () => useItems.getState();
const profile = () => usePlayer.getState().profile;
const points = 'character.B1.attrPoints += 3';

interface Replies { item?: string; player?: string; misc?: string }

function offlineSession() {
  vi.useFakeTimers();
  const net = vi.fn(async () => { throw Error('离线模拟禁止网络访问'); });
  vi.stubGlobal('fetch', net);
  const endpoint = { ...useSettings.getState().api, baseUrl: 'https://offline.invalid', apiKey: 'mock', modelId: 'offline' };
  useSettings.setState({ textUseSharedApi: true, api: endpoint, apiRoutes: {}, phaseSched: {}, smartEvolution: false,
    evolutionCallLimit: 0, variableJson: false });
  useVariableMode.getState().setMode('standard');
  useMisc.setState({ miscUseSharedApi: true, settings: { ...misc().settings, enabled: true, worldEnabled: true,
    questEnabled: true, questAdvanceGate: true }, turnCount: 10, paradiseTime: '第一日 10:30' });
  usePlayer.setState({ playerUseSharedApi: true, settings: { ...usePlayer.getState().settings, enabled: true, frequency: 1,
    entries: [{ enabled: true, content: '更新主角', identifier: 'offline', role: 'system', name: '测试' }] } });
  useItems.setState({ itemUseSharedApi: true, settings: { ...bag().settings, enabled: true, frequency: 1, entries: [] },
    items: [], panelEvents: [], currency: { ...bag().currency, 乐园币: 80 } });
  seedWalletIfEmpty({ ...bag().currency });
  const record = activateWorldCard({ name: world, tier: '一阶', identity: '临时守卫' } as WorldOption, 5);
  vi.advanceTimersByTime(10);
  usePlayer.getState().setProfile({ attrs: { ...profile().attrs, str: 5 }, attrPoints: 0, location: '警署', worldSource: 42 });
  useMisc.setState({ worldTime: began, localCurrency: 100, localCurrencyName: '美元', tasks: [{
    id: 'T_1', name: '死城立足', kind: '主线', status: '进行中', worldName: world, desc: '守住大厅',
    addedAt: Date.now(), currentRing: 2, miscAdvanceTurn: 10, startTime: '', endTime: began,
    reward: '统一结算', penalty: '任务失败', progress: '主线第三环「孤署寻路」已发布：协助警署守军筹措生路。期限' + expires,
    rings: [
      { idx: 1, status: 'done', goal: '在警署立足', summary: '赶到警署', rating: 'B' },
      { idx: 2, status: 'done', goal: '「孤垒防线」守住大厅', endTime: began, summary: '防线完好无平民折损', rating: 'A' },
    ],
  }] });
  const messagesRef = { current: [
    { id: 19, role: 'user', content: '与守军轮流值守' },
    { id: 20, role: 'assistant', content: posted },
  ] as ChatMessage[] };
  const turns = new TurnManager(), state = createNarrativeState();
  state.turnCountRef.current = 10;
  const currentTurn = () => state.turnCountRef.current;
  const facilityGrantedRef = { current: [] as string[] };
  const context = {
    currentTurn, eventBook: state.eventBook, granted: () => facilityGrantedRef.current,
    evolutionTurn: (turn = currentTurn()) => {
      const current = () => turn === currentTurn();
      return { turn, current, latest: current };
    },
    setItemPhaseRunning: vi.fn(), setItemPhaseLog: vi.fn(), setPlayerPhaseRunning: vi.fn(), setPlayerPhaseLog: vi.fn(),
    setMiscPhaseLog: vi.fn(), rows: () => messagesRef.current, updateFloor: vi.fn(), prevWorldNameRef: { current: world },
  };
  const inventory = createInventoryEvolution(context);
  const player = createPlayerEvolution(context);
  const { runMiscEvolutionPhase } = createWorldEvolution(context);
  let replies: Replies = {};
  const requests = vi.spyOn(api, 'apiChatFallback').mockImplementation(async (_chain, _messages, options) => {
    const label = options?.label;
    const content = label === '主角演化' ? replies.player ?? '<state/>' : label === '物品演化' ? replies.item ?? '<upstore/>'
      : label === '世界与杂项演化' ? replies.misc ?? '<upstore/>' : undefined;
    if (!content) throw Error('意外请求 ' + label);
    return { api: endpoint, content, traceId: receivedGeneration({ label, reply: content, status: 200 }) };
  });
  const saves = { waitForReply: vi.fn(), arm: vi.fn(), turnPoint: { current: undefined }, undoTurn: { current: 10 } };
  const error = vi.fn(), itemNotice = vi.fn();
  const { publishNarrative } = createNarrativePublication({
    state, turns, saves, messagesRef, combatSettledRef: { current: null }, facilityGrantedRef,
    narrativeFilter: () => text => text, itemPhaseWillRunThisTurn: inventory.itemPhaseWillRunThisTurn,
    runners: id => ({
      item: inventory.runItemManagementPhase, player, misc: async text => { await runMiscEvolutionPhase(text, id); },
      npc: vi.fn(), pet: vi.fn(), faction: vi.fn(), territory: vi.fn(), subprof: vi.fn(), team: vi.fn(), cosmos: vi.fn(),
      choices: vi.fn(), storyImg: vi.fn(), memory: vi.fn(), inlineComm: vi.fn(), portrait: vi.fn(), equipImg: vi.fn(),
    }),
    setMessages: update => { messagesRef.current = update(messagesRef.current); },
    setPhaseFail: vi.fn(), setCanonSettleNotice: vi.fn(), setItemRecoverNotice: itemNotice,
    setGenError: error, setTerritoryPhaseLog: vi.fn(), stopAutoAdvance: vi.fn(),
  });
  async function send(input: string, story: string, responses: Replies) {
    replies = responses;
    vi.advanceTimersByTime(25);
    const turn = state.advanceTurnCount(), id = 2 * turn;
    state.lastUserInputRef.current = input;
    facilityGrantedRef.current = drainFacilityGranted();
    messagesRef.current.push({ id: id - 1, role: 'user', content: input });
    turns.beginTurn(turn, id - 1);
    state.eventBook().stagePanelHistory(input);
    const first = requests.mock.calls.length;
    publishNarrative(parseNarrativeReply(story), undefined, { id });
    expect(await turns.waitForSettlement(null)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(saves.arm).toHaveBeenLastCalledWith(turn, id, expect.any(String));
    expect(net).not.toHaveBeenCalled();
    const calls = requests.mock.calls.slice(first);
    expect(calls.map(c => c[2]?.label).sort()).toEqual(['世界与杂项演化', '主角演化', '物品演化'].sort());
    for (const log of [context.setItemPhaseLog, context.setMiscPhaseLog, context.setPlayerPhaseLog])
      expect(log.mock.calls.flat().filter(row => /⚠|失败/.test(String(row)))).toEqual([]);
    return calls;
  }
  return { send, record, state, itemNotice, publishNarrative };
}

it.each([0, 25])('离线模拟常规后半程：续第三环、撤离验收、正式回归、禁带物、商店回收和加点复述（卖货间隔 %d 毫秒）', async delay => {
  const { send, record, state, itemNotice, publishNarrative } = offlineSession();
  const initial = await send('请守卫交给我警卫证，带上备用零件。', '守卫递来警卫证和两件备用零件，指出了下水道入口。', {
    player: stateBlock('character.B1.location = "警署·下水道入口"'),
    item: commands('createItem({"name":"警卫证","category":"重要物品","effect":"岗哨通行，禁止带回乐园。","quantity":1})',
      'createItem({"name":"备用零件","category":"材料","effect":"可用于修理机械","quantity":2})'),
    misc: commands(clock('06:05'), 'add("T_1",{"progress":"找到可用的下水道入口"})'),
  });
  expect(initial.find(c => c[2]?.label === '世界与杂项演化')?.[1][0].content).toContain('环3[active] 「孤署寻路」');
  expect(misc().tasks[0]).toMatchObject({ currentRing: 3, endTime: expires, progress: '找到可用的下水道入口' });
  expect(profile().location).toBe('警署·下水道入口');
  expect(settlementTasks(misc())?.summary).toContain('完成主线：0 条');
  expect(settlementReturnPrompt()).toContain('警卫证');
  expect(bag().items).toMatchObject([{ name: '警卫证', quantity: 1 }, { name: '备用零件', quantity: 2 }]);

  const proof = '警署守军和幸存者均已安全抵达撤离点，主线第三环及全部主线目标已达成。';
  await send('带领队伍沿安全路线撤离。', proof, {
    misc: commands(clock('08:12'), 'ringAdvance("T_1",{"summary":"带队成功撤离","rating":"A","evidence":"' + proof + '"})',
      'add("T_1",{"status":"已完成","rating":"A","evidence":"' + proof + '"})'),
  });
  expect(misc().tasks).toEqual([]);
  expect(misc().archivedTasks[0]?.rings?.map(r => r.status)).toEqual(['done', 'done', 'done']);
  expect(settlementTasks(misc())?.summary).toContain('完成主线：1 条');

  const plan = buildSettlementPlan();
  expect(plan).toMatchObject({ complete: true, grade: 'S', score: 95, mainStages: 3, mainStagesTotal: 3,
    mainRatingUnits: 4, effectiveCount: 4, amount: 26000, encounterAmount: 0,
    attrPoints: 20, levels: 3, skillPoints: 8, goldSkillPoints: 0, chest: '稀有级', crystal: { size: '小', qty: 1 } });
  const before = { level: profile().level, currency: bag().currency };
  const totalPoints = plan.attrPoints;
  const coins = before.currency.乐园币 + plan.amount;
  const rewards = [{ name: '守城纪念章', quantity: 1 }, { name: '灵魂结晶（小）', quantity: 1 },
    { name: '稀有级·浣熊市专属宝箱', quantity: 1 }];
  // 旧卡仍会报 6000 币和 3 点，实际入账由已验收主线的计划决定。演化同时复述计划点数及旧卡货币。
  const repeated = stateBlock('character.B1.attrPoints += ' + (plan.attrPoints - plan.levels * 3), 'character.B1.appearance = "换上干净的短衣"');
  await send('【结算任务】', reward, {
    player: repeated,
    item: commands('transferCurrency({"type":"乐园币","amount":6000,"to":"B1","reason":"世界结算"})', rewardItem,
      'createItem({"name":"灵魂结晶（小）","category":"材料","quantity":1,"effect":"任务结算奖励"})',
      'createItem({"name":"浣熊市专属宝箱","category":"重要物品","quantity":1,"effect":"完成主线所得"})'),
  });
  expect(itemNotice).toHaveBeenCalledWith(expect.stringContaining('已按世界结算卡回收警卫证×1'));
  expect(generationLog.snapshot().find(e => e.reply === repeated)?.repairs).toContainEqual(expect.stringContaining('世界结算已入账'));
  expect(misc()).toMatchObject({ worldName: '轮回乐园', localCurrency: 0, worldTime: '第一日 10:30', tasks: [], frozenTasks: [] });
  expect(useWorldRecord.getState().getById(record)).toMatchObject({ status: 'left', departureMessageId: 26 });
  expect(profile()).toMatchObject({ location: '轮回乐园·专属房间', worldSource: 0, attrPoints: totalPoints,
    level: before.level + plan.levels, appearance: '换上干净的短衣' });
  expect(bag().items).toMatchObject([{ name: '备用零件', quantity: 2 }, ...rewards]);
  expect(bag().currency).toMatchObject({ 乐园币: coins, 技能点: before.currency.技能点 + plan.skillPoints + plan.levels,
    黄金技能点: before.currency.黄金技能点 + plan.goldSkillPoints });
  expect(() => publishNarrative(parseNarrativeReply(reward), undefined, { id: 27 })).toThrow('重复发表');
  vi.advanceTimersByTime(delay);
  const item = bag().items.find(it => it.name === '备用零件')!;
  const quote = { item, qty: item.quantity, price: 130, currency: '乐园币', current: shopScope() };
  expect(validSaleQuote(quote)).toBe(true);
  sellShopItems([quote]);
  expect(() => sellShopItems([quote])).toThrow();
  expect(confirmPlayerAllocation({ str: { ap: 2, rap: 0 } })).toBeDefined();
  const afterSale = coins + 130;
  expect(bag().currency.乐园币).toBe(afterSale);
  expect(profile()).toMatchObject({ attrs: { str: 7 }, attrPoints: totalPoints - 2 });
  expect(bag().panelEvents.map(e => e.source)).toEqual(['系统商店出售', '主角属性分配']);
  await send('查看已有交易和加点记录。', '系统商店已回收备用零件两件，货款130乐园币已入账。你在属性面板确认加点，力量永久提升了2点。', {
    item: commands('consumeItem({"itemId":"' + item.id + '","name":"备用零件","quantity":2,"reason":"系统商店出售"})',
      'transferCurrency({"type":"乐园币","amount":130,"to":"B1","reason":"系统商店出售"})'),
    player: stateBlock('character.B1.attrs.str += 2', 'character.B1.location = "轮回乐园·交易大厅"'),
  });
  expect(state.eventBook().brief()).toContain('面板已结算');
  expect(bag().items).toMatchObject(rewards);
  expect(bag().currency.乐园币).toBe(afterSale);
  expect(profile()).toMatchObject({ attrs: { str: 7 }, attrPoints: totalPoints - 2, location: '轮回乐园·交易大厅' });
  expect(bag().panelEvents).toEqual([]);
  // 再隔一轮只查阅上次清算，不得把已有奖励作为新收入。
  await send('只查阅上次结算的已有记录。', '你查看了上次世界结算记录，26000乐园币和守城纪念章早已到账，本次没有新奖励。', {
    item: commands('transferCurrency({"type":"乐园币","amount":26000,"to":"B1","reason":"上次世界结算奖励（已发放）"})', rewardItem),
  });
  expect({ coins: bag().currency.乐园币, rewards: bag().items.map(i => [i.name, i.quantity]) })
    .toEqual({ coins: afterSale, rewards: rewards.map(i => [i.name, i.quantity]) });
  await send('另行交付一份独立委托。', '委托人确认交付，本次新任务报酬26000乐园币当场到账。', {
    item: commands('transferCurrency({"type":"乐园币","amount":26000,"to":"B1","reason":"新委托报酬"})'),
  });
  expect(bag().currency.乐园币).toBe(afterSale + plan.amount);
});

it.each(['普通剧情', '缺正式回归凭据', 'MVU', '实发字段不符', '冲突数额', '指令中夹带另一赋值', '重复两次', '跨楼', '已回滚'])(
  '离线模拟：%s 时主角阶段仍然拒绝属性点写入', async scenario => {
    const { state } = offlineSession();
    const mode = scenario === 'MVU' ? 'mvu' : 'standard';
    useVariableMode.getState().setMode(mode);
    const book = state.eventBook();
    const credited = scenario === '实发字段不符' ? 'character.B1.realAttrPoints += 3' : points;
    const text = (scenario === '普通剧情' ? '查看奖励预告。' : '<世界结算>已回归专属房间</世界结算>') + stateBlock(credited);
    const apply = () => book.apply(text, 'narrative', { returning: !['普通剧情', '缺正式回归凭据'].includes(scenario) });
    if (scenario === '已回滚') {
      expect(() => runStateTransaction('回归失败', () => { apply(); throw Error('撤销'); })).toThrow();
      expect(profile().attrPoints).toBe(0);
    } else apply();
    const current = scenario === '跨楼' ? new TurnSettlement(book.turn + 1) : book;
    const row = scenario === '冲突数额' ? points.replace('3', '4')
      : scenario === '指令中夹带另一赋值' ? points + '; character.B1.attrs.str += 10'
      : scenario === '重复两次' ? points + '\n' + points : credited;
    const endpoint = useSettings.getState().api;
    const before = profile();
    vi.mocked(api.apiChatFallback).mockResolvedValueOnce({ api: endpoint, content: stateBlock(row) });
    await expect(requestEvolutionCommands('主角', [endpoint], '主角演化', '查看面板',
      { current: () => true, settledPoints: current.settledPoints }, generationScope())).rejects.toThrow(/主角/);
    expect(profile()).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  });

it('离线模拟：升到四阶时升级赠点单独核算，只有明示的直接奖励可用于复述去重', async () => {
  const { state } = offlineSession();
  usePlayer.getState().setProfile({ tier: '三阶', level: 29, realAttrPoints: 1 });
  const book = state.eventBook();
  const real = 'character.B1.realAttrPoints += 5';
  book.apply('<世界结算>已回归专属房间</世界结算>' + stateBlock('character.B1.level = 31', points, real),
    'narrative', { returning: true });
  expect(profile()).toMatchObject({ level: 31, attrPoints: 3, realAttrPoints: 12 });
  expect(book.settledPoints).toEqual(['character.B1.attrPoints+=3', 'character.B1.realAttrPoints+=5']);
  const endpoint = useSettings.getState().api;
  const guard = { current: () => true, settledPoints: book.settledPoints };
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce({ api: endpoint, content: stateBlock(real, points) });
  const parsed = await requestEvolutionCommands('主角', [endpoint], '主角演化', '查看面板', guard, generationScope());
  expect(parsed?.cleanReply).not.toMatch(/attrPoints/i);
  for (const gain of [6, 11]) {
    vi.mocked(api.apiChatFallback).mockResolvedValueOnce({ api: endpoint, content: stateBlock('character.B1.realAttrPoints += ' + gain) });
    await expect(requestEvolutionCommands('主角', [endpoint], '主角演化', '查看面板', guard, generationScope())).rejects.toThrow(/主角/);
  }
  expect(profile()).toMatchObject({ attrPoints: 3, realAttrPoints: 12 });
  expect(fetch).not.toHaveBeenCalled();
});

it('离线模拟：四阶的两种同值奖励分别核对，不影响真实点数或新档案内容', async () => {
  const { state } = offlineSession();
  usePlayer.getState().setProfile({ tier: '四阶', level: 31, realAttrPoints: 1 });
  const book = state.eventBook();
  const real = 'character.B1.realAttrPoints += 3';
  book.apply('<世界结算>已回归专属房间</世界结算>' + stateBlock(points, real), 'narrative', { returning: true });
  expect(profile()).toMatchObject({ attrPoints: 3, realAttrPoints: 4 });
  const endpoint = useSettings.getState().api, location = 'character.B1.location = "专属房间"';
  const content = stateBlock(real, location, points);
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce({ api: endpoint, content });
  const parsed = await requestEvolutionCommands('主角', [endpoint], '主角演化', '查看面板',
    { current: () => true, settledPoints: book.settledPoints }, generationScope());
  expect(parsed?.cleanReply).toContain(location);
  expect(parsed?.cleanReply).not.toMatch(/attrPoints/i);
  expect(parsed?.reply).toBe(content);
  expect(profile()).toMatchObject({ attrPoints: 3, realAttrPoints: 4 });
  expect(fetch).not.toHaveBeenCalled();
});
