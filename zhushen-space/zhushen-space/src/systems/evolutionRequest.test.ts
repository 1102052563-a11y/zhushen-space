import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settledLocally } from './settledEvolution';
import { createEvolutionBudget } from './evolutionSchedule';
import { clearTurnChanges } from './turnChanges';
import { useGame } from '../store/gameStore';
import { useLedger } from './ledger/ledgerStore';
import { itemCoreReset, itemSeed, itemsToSigMap } from './ledger/itemCore';
import { walletReset, walletSeed } from './ledger/walletCore';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { evolutionReply, evolutionRoute, evolutionSampling, parseEntryJson } from './evolutionRequest';
import { createInventoryEvolution } from './inventoryEvolution';
import { createPlayerEvolution } from './playerEvolution';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';

const game = useGame.getState();
const settings = useSettings.getState();
const items = useItems.getState();
const player = usePlayer.getState();
const endpoint = { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ textUseSharedApi: true, api: endpoint, apiRoutes: {}, phaseSched: {} });
  useItems.setState({ itemUseSharedApi: true, settings: { ...items.settings, enabled: true, frequency: 1, entries: [] } });
  usePlayer.setState({ playerUseSharedApi: true, settings: { ...player.settings, enabled: true, frequency: 1,
    entries: [{ enabled: true, content: '更新主角', identifier: 'local', role: 'system', name: '测试' }] } });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearTurnChanges();
  itemCoreReset();
  walletReset();
  useLedger.getState().clear();
  useGame.setState(game, true);
  useSettings.setState(settings, true);
  useItems.setState(items, true);
  usePlayer.setState(player, true);
  localStorage.clear();
});

function context() {
  const book = new TurnSettlement(4);
  const current = vi.fn(() => true);
  return { current, book, currentTurn: () => 4, eventBook: () => book,
    evolutionTurn: () => ({ turn: 4, current, latest: current }),
    setPlayerPhaseRunning: vi.fn(), setPlayerPhaseLog: vi.fn(),
    granted: () => [],
    setItemPhaseRunning: vi.fn(), setItemPhaseLog: vi.fn() };
}

it.each(['think', 'thinking', 'thought', 'quest_cot', 'misc_cot', 'item_cot', 'player_cot',
  'npc_cot', 'pet_cot', 'faction_cot', 'entry_cot', 'analysis', 'reasoning'])(
  '推演标签 %s 内的示例不能成为结算指令', tag => {
    const draft = '<' + tag + '><upstore>示例</upstore>';
    const full = draft + '</' + tag + '>';
    expect(evolutionReply(full + '<upstore>正式指令</upstore>', '任务')).toBe('<upstore>正式指令</upstore>');
    expect(() => evolutionReply(draft, '任务', false)).toThrow('未收到完整');
    expect(() => evolutionReply(full, '任务')).toThrow('未收到完整');
  });

it('登场与装备回复只读取推演后的正式 JSON，缺闭合标记时不创建示例角色', () => {
  const draft = '<entry_cot>{"entries":[{"id":"C99"}]}';
  expect(parseEntryJson(draft)).toBeNull();
  expect(parseEntryJson(draft + '</entry_cot>\n```json\n{"entries":[]}\n```')).toEqual({ entries: [] });
  expect(parseEntryJson('示例 {"kits":[1]}</think>\n最终 {"kits":[]}')).toEqual({ kits: [] });
  expect(parseEntryJson('不是 JSON')).toBeNull();
});

it('预填思考结束后保留正式空指令，只有散文不能充当一次物品更新', () => {
  expect(evolutionReply('草案</think><state/>', '物品')).toBe('<state/>');
  expect(() => evolutionReply('没有变化', '物品')).toThrow('未收到完整');
});

it('物品创建的延后条件同时核对调度、独立频率和可用路由', () => {
  const runtime = createInventoryEvolution(context());
  expect(runtime.itemPhaseWillRunThisTurn()).toBe(true);
  useSettings.setState({ phaseSched: { item: { every: 3, read: 1 } } });
  expect(runtime.itemPhaseWillRunThisTurn()).toBe(false);
  useSettings.setState({ phaseSched: {} });
  useItems.setState({ settings: { ...items.settings, enabled: true, frequency: 3 } });
  expect(runtime.itemPhaseWillRunThisTurn()).toBe(false);
  useItems.setState({ settings: { ...items.settings, enabled: true, frequency: 1 },
    itemUseSharedApi: false, itemApi: { ...endpoint, apiKey: '' } });
  expect(runtime.itemPhaseWillRunThisTurn()).toBe(false);
  expect(evolutionRoute('player')[0]).toBe(endpoint);
});

it('物品和主角请求沿用预设，迟到的回复不能写入或清除新任务进度', async () => {
  const ctx = context();
  const request = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    ctx.current.mockReturnValue(false);
    return { api: endpoint, content: '<state>乐园币 += 350</state>' };
  });
  const apply = vi.spyOn(ctx.book, 'apply');
  const inventory = createInventoryEvolution(ctx);
  expect(await inventory.runItemManagementPhase('拾到物品')).toBe(false);
  ctx.current.mockReturnValue(true);
  expect(await createPlayerEvolution(ctx)('回到营地')).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
  for (const [chain, , options] of request.mock.calls) {
    expect(chain[0]).toBe(endpoint);
    expect(options).toMatchObject({ requireContent: true, extra: evolutionSampling() });
  }
  expect(apply).not.toHaveBeenCalled();
  expect(ctx.setPlayerPhaseRunning).not.toHaveBeenCalledWith(false);
  expect(ctx.setItemPhaseRunning).not.toHaveBeenCalledWith(false);
});

it('正文结算标识随事务回滚，失败后可以原地重试', () => {
  const book = new TurnSettlement(3);
  expect(() => runStateTransaction('测试', () => {
    book.apply('抵达营地', 'narrative');
    expect(book.narrativeCommitted).toBe(true);
    throw Error('故障');
  })).toThrow('故障');
  expect(book.narrativeCommitted).toBe(false);
  book.apply('抵达营地', 'narrative');
  expect(book.narrativeCommitted).toBe(true);
});

function runDelta(latest: string, operations = '', limit = 0, marker = 'evolve = 物品,主角') {
  const ctx = context();
  useGame.setState({ player: { ...game.player, hp: 60, maxHp: 100, mp: 50, maxMp: 100 } });
  useItems.setState({
    currency: { ...items.currency, 乐园币: 100 }, itemTurn: 4,
    items: [{ id: 'I_B1_1', name: '止血药', category: '消耗品', quantity: 3, gradeDesc: '白色',
      effect: '药效甲', tags: [], equipped: false, addedAt: 0 }],
  });
  itemSeed(itemsToSigMap(useItems.getState().items));
  walletSeed({ ...useItems.getState().currency });
  const raw = latest + '\n<state>\n' + marker + '\n</state>' + operations;
  const { book } = ctx;
  book.apply(raw, 'narrative', { deferItemCreate: true });
  const { controls, report } = createEvolutionBudget(4, limit, vi.fn(), ctx.current);
  const auto = { ...controls, raw, latest, plan: book.plan, smart: true };
  const request = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content: '<state></state>' });
  return { auto, report, request, book, player: createPlayerEvolution(ctx), ...createInventoryEvolution(ctx) };
}

it.each([
  ['主角 HP - 5。', '<state>hp -= 5</state>'],
  ['HP-5。', '<state>hp -= 5\npresence = 无</state>'],
  ['你恢复了 5 点 HP。', '<state>hp += 5</state>'],
  ['EP-3，获得 20 乐园币。', '<state>mp -= 3\n乐园币 += 20</state>'],
  ['支付 20 乐园币。', '<state>currency.乐园币 -= 20</state>'],
  ['消耗止血药×1。', '<edit>item.use #I_B1_1 x1 (包扎)</edit>'],
])('简单增减与实收、正文逐笔相符时零次辅助请求 %s', async (latest, operations) => {
  const r = runDelta(latest, operations);
  expect(await r.player(latest, false, r.auto)).toBe(false);
  expect(await r.runItemManagementPhase(latest, r.auto)).toBe(false);
  expect(r.request).not.toHaveBeenCalled();
  expect(r.report).toMatchObject({ skipped: ['player', 'item'], used: 0 });
});

it.each([
  ['HP-8。', '<state>hp -= 5</state>'],
  ['HP-5，学会剑术。', '<state>hp -= 5</state>'],
  ['HP-5。', '<state>hp -= 5\nunknown = 4</state>'],
  ['获得 20 乐园币，收到一把剑。', '<state>乐园币 += 20</state>'],
  ['你答应明天支付 20 乐园币。', '<state>乐园币 -= 20</state>'],
  ['消耗止血药×99。', '<edit>item.use #I_B1_1 x99 (包扎)</edit>'],
  ['获得 20 乐园币。', '<state>乐园币 += 20</state><upstore>createItem({"name":"短剑"})</upstore>'],
])('金额不符、缺失、复杂变化、拒绝或延后均保留演化 %s', async (latest, operations) => {
  const r = runDelta(latest, operations);
  await r.player(latest, false, r.auto);
  await r.runItemManagementPhase(latest, r.auto);
  expect(r.request).toHaveBeenCalledTimes(2);
});

it('无智能标记、明确关闭或手动重算均保留完整流程', async () => {
  const latest = 'HP-5。';
  const r = runDelta(latest, '<state>hp -= 5</state>', 0, '');
  await r.player(latest, false, r.auto);
  await r.runItemManagementPhase(latest, r.auto);
  await r.player(latest, false, { ...r.auto, smart: false, plan: new Set(['player']) });
  await r.runItemManagementPhaseCore(latest);
  await r.player(latest, true);
  expect(r.request).toHaveBeenCalledTimes(5);
  expect(r.report.used).toBe(3);
});

it('全局间隔和独立间隔只检查一次，已调度的第 4 回合不能再按模块间隔 3 跳过', async () => {
  const r = runDelta('修复短剑。');
  useSettings.setState({ phaseSched: { item: { every: 4, read: 1 } } });
  useItems.setState(s => ({ settings: { ...s.settings, frequency: 3 } }));
  usePlayer.setState(s => ({ settings: { ...s.settings, frequency: 3 } }));
  expect(r.itemPhaseWillRunThisTurn()).toBe(true);
  expect(await r.runItemManagementPhase(r.auto.latest, r.auto)).toBe(true);
  expect(await r.player(r.auto.latest, false, r.auto)).toBe(true);
  expect(r.report.lastAppliedTurn).toEqual({ item: 4, player: 4 });
});

it('一次物品请求本地修复全角函数，入库后不再请求纠错', async () => {
  const r = runDelta('在桌上拾得两枚石片。');
  r.request.mockResolvedValueOnce({ api: endpoint, content: 'createItem（{持有人：“B1”，名称：“石片”，分类：“材料”，数量：2，}）' });
  expect(await r.runItemManagementPhase(r.auto.latest, r.auto)).toBe(true);
  expect(useItems.getState().items.filter(i => i.name === '石片').map(i => i.quantity)).toEqual([2]);
  expect(r.request).toHaveBeenCalledTimes(1);
});

it('半笔交易不执行前面的扣款，返回失败也不登记完成', async () => {
  const r = runDelta('购买一把短剑。');
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<state>乐园币 -= 20</state><upstore>createItem({name:"短剑",quantity:})</upstore>' });
  expect(await r.runItemManagementPhase(r.auto.latest, r.auto)).toBe(false);
  expect(useItems.getState().currency.乐园币).toBe(100);
  expect(r.report.lastAppliedTurn.item).toBeUndefined();
});

it('补登货币后不再追加请求，真实流水仅入账一次', async () => {
  const r = runDelta('获得 20 乐园币。');
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<state></state>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<state>乐园币 += 20</state>' });
  expect(await r.runItemManagementPhase(r.auto.latest, r.auto)).toBe(true);
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.report).toMatchObject({ used: 2, calls: { item: 2 }, skipped: [] });
  expect(useItems.getState().currency.乐园币).toBe(120);
});

it('额度不足时不再发起补漏或主角请求，未完成的阶段不标记为已提交', async () => {
  const r = runDelta('获得 20 乐园币。', '', 1);
  expect(await r.runItemManagementPhase(r.auto.latest, r.auto)).toBe(false);
  expect(await r.player(r.auto.latest, false, r.auto)).toBe(false);
  expect(r.report).toMatchObject({ used: 1, blocked: ['item', 'player'], lastAppliedTurn: {} });
  expect(r.request).toHaveBeenCalledTimes(1);
});

it('复杂变化也只执行主角和物品两次请求，剩余额度留给其他阶段', async () => {
  for (const limit of [2, 3]) {
    const r = runDelta('取出短剑，强化了剑术。', '', limit);
    await r.player(r.auto.latest, false, r.auto);
    await r.runItemManagementPhase(r.auto.latest, r.auto);
    expect(r.request).toHaveBeenCalledTimes(2);
    expect(r.report).toMatchObject({ used: 2, calls: { player: 1, item: 1 }, blocked: [] });
  }
});

it('同回合重生成不能借旧分支收据，血量已满导致未入账时保留复核', () => {
  const r = runDelta('HP+5。', '<state>hp += 5</state>');
  expect(settledLocally(r.book, r.auto)).toBe(true);
  const other = new TurnSettlement(4);
  useGame.setState(s => ({ player: { ...s.player, hp: s.player.maxHp } }));
  other.apply(r.auto.raw, 'narrative');
  expect(settledLocally(other, r.auto)).toBe(false);
});

it('无关物品只发送索引，保留已提及物品及已装备物品的完整信息', async () => {
  const r = runDelta('发现止血药。');
  const [first] = useItems.getState().items;
  useItems.setState(s => ({
    settings: { ...s.settings, entries: [{ identifier: 'bag', role: 'system', name: '清单', content: '{{player_items}}', enabled: true }] },
    items: [first, { ...first, id: 'I_B1_2', name: '茶叶', effect: '隐去描述乙' },
      { ...first, id: 'I_B1_3', name: '长袍', effect: '保留描述丙', equipped: true }],
  }));
  await r.runItemManagementPhase(r.auto.latest, r.auto);
  const prompt = r.request.mock.calls[0][1][0].content;
  expect(prompt).toContain('药效甲');
  expect(prompt).toContain('[I_B1_2] 茶叶 ×3');
  expect(prompt).not.toContain('隐去描述乙');
  expect(prompt).toContain('保留描述丙');
  await r.runItemManagementPhaseCore(r.auto.latest);
  expect(r.request.mock.calls[1][1][0].content).toContain('隐去描述乙');
});

it('补漏返回空块且仍未入账时不推进上次成功回合', async () => {
  const r = runDelta('获得 20 乐园币。');
  await r.runItemManagementPhase(r.auto.latest, r.auto);
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.report.lastAppliedTurn.item).toBeUndefined();
  expect(useItems.getState().currency.乐园币).toBe(100);
});
