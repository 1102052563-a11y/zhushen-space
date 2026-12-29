import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settledLocally } from './settledEvolution';
import { createEvolutionBudget } from './evolutionSchedule';
import { prepareAutomaticEvolution } from './automaticEvolution';
import type { EvolutionRunners } from './postNarrativePhases';
import { recentNarrative } from './recentNarrative';
import { useTurnInsight } from '../store/turnInsightStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { clearTurnChanges } from './turnChanges';
import { useGame } from '../store/gameStore';
import { useLedger } from './ledger/ledgerStore';
import { itemCoreReset, itemSeed, itemsToSigMap } from './ledger/itemCore';
import { walletReset, walletSeed } from './ledger/walletCore';
import { useItems } from '../store/itemStore';
import { extractPlayerPresetFromJson, usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { evolutionReply, evolutionRoute, evolutionSampling, parseEntryJson } from './evolutionRequest';
import { createInventoryEvolution } from './inventoryEvolution';
import { createPlayerEvolution } from './playerEvolution';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';

const game = useGame.getState();
const characters = useCharacters.getState();
const settings = useSettings.getState();
const items = useItems.getState();
const player = usePlayer.getState();
const misc = useMisc.getState();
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
  useCharacters.setState(characters, true);
  useSettings.setState(settings, true);
  useItems.setState(items, true);
  usePlayer.setState(player, true);
  useMisc.setState(misc, true);
  useTurnInsight.getState().clear();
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

it('主角演化分别提示解析的档案和角色指令，重复记忆不误报为新增技能', async () => {
  const ctx = context();
  const run = createPlayerEvolution(ctx);
  const content = '<state>character.B1.location = "渡口"\ncharacter.B1.appearance = "青衣"\n' +
    'character.B1.identity.role = "引路人"\ncharacter.B1.status = "正常"</state>' +
    '<upstore>addMemory("B1",{"content":"辨认出渡口的标记"})</upstore>';
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content });
  for (let i = 0; i < 2; i++) {
    expect(await run('在渡口辨认出标记')).toBe(true);
    expect(ctx.setPlayerPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('已解析 4 条档案指令、1 条角色指令'));
  }
  expect(useCharacters.getState().characters.B1.memory?.shortTerm).toHaveLength(1);
});

it('主角称号的变更记录使用角色指令作为原因', async () => {
  const ctx = context();
  const content = '<upstore>addTitle("B1",{"name":"引路人"})</upstore>';
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content });
  expect(await createPlayerEvolution(ctx)('获得称号引路人')).toBe(true);
  const title = useTurnChanges.getState().records.find(row => row.changes.some(c => c.label.includes('称号 引路人')));
  expect(title?.reason).toContain('角色指令');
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

it('领用物资只省略未修改的能力细则，保留状态规则、自定义条目和跨楼成长依据', async () => {
  const r = runDelta('在大厅领用两卷绷带，仍在原地休息。');
  const entries = extractPlayerPresetFromJson(readFileSync('public/presets/player.json', 'utf8'))!.entries;
  const ability = entries.find(e => e.identifier === 'player-skill-attribute-boundary')!;
  const status = entries.find(e => e.identifier === 'player-timed-status')!;
  const custom = { ...ability, content: '保留我修订的能力上限' };
  usePlayer.setState(s => ({ settings: { ...s.settings, entries: [status, ability, custom] } }));
  const { auto, player: run, request } = r;
  await run(auto.latest, false, auto);
  const summary = request.mock.calls[0][1][0].content;
  expect(summary).toContain(status.content);
  expect(summary).toContain(custom.content);
  expect(summary).not.toContain(ability.content);
  await run(auto.latest, true);
  await run('学会简易包扎。', false, { ...auto, raw: '学会简易包扎。' });
  await run(auto.latest, false, { ...auto, pending: [
    { turn: 4, content: auto.latest }, { turn: 3, content: '获得称号。' },
  ] });
  expect(request).toHaveBeenCalledTimes(4);
  for (const [, messages] of request.mock.calls.slice(1)) {
    expect(messages[0].content).toContain(ability.content);
    expect(messages[0].content.length).toBeGreaterThan(summary.length);
  }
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

function multiTurn(previous: string, latest: string, every = 1, lastApplied?: number, mvu = false) {
  const r = runDelta(latest);
  const config = { read: 3, every };
  useSettings.setState({ phaseSched: { item: config, player: config } });
  const rows = [
    { id: 4, role: 'assistant' as const, content: '获得 70 灵魂钱币。' },
    { id: 6, role: 'assistant' as const, content: previous, mvu: mvu ? { code: '已结算' } : undefined },
  ];
  if (lastApplied != null) {
    const { report } = createEvolutionBudget(3, 0, vi.fn(), () => true);
    report.lastAppliedTurn = { item: lastApplied, player: lastApplied };
    useTurnInsight.getState().pushSnapshot({ turn: 3, time: 1, worldName: '边境领', npcs: {}, factions: {}, player: {}, evolution: report });
  }
  const auto = prepareAutomaticEvolution(r.book, latest, {
    item: r.runItemManagementPhase, player: r.player,
  } as EvolutionRunners, () => true, false, false, 8, () => rows);
  const text = recentNarrative(rows, latest, config.read, 8);
  return { ...r, text, runItem: () => auto.runners.item(text), runPlayer: () => auto.runners.player(text) };
}

it.each([[1, 3, false], [1, undefined, false], [3, 1, true]] as const)(
  '保留三楼上下文，已结算或 MVU 旧楼不触发补登（间隔 %s，上次成功 %s，MVU %s）', async (every, last, mvu) => {
    const r = multiTurn('获得 30 乐园币。', '喝了一口水。', every, last, mvu);
    expect(await r.runItem()).toBe(true);
    expect(r.request).toHaveBeenCalledOnce();
    const prompt = r.request.mock.calls[0][1][1].content;
    expect(prompt).toContain(r.text);
    expect(prompt).toContain('仅核对【本回合正文】');
    expect(useItems.getState().currency.乐园币).toBe(100);
  });

it.each([[1, 2], [2, undefined]] as const)('失败追补或间隔内只核对未结算的前楼（间隔 %s，上次成功 %s）', async (every, last) => {
  const r = multiTurn('获得 30 乐园币。', '喝了一口水。', every, last);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<upstore></upstore>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<state>乐园币 += 30</state>' });
  expect(await r.runItem()).toBe(true);
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.request.mock.calls[1][1][3].content).toContain('前1回合正文');
  expect(r.request.mock.calls[1][1][3].content).not.toContain('灵魂钱币');
  expect(useItems.getState().currency.乐园币).toBe(130);
});

it('间隔内正文已用 state 入账，即使物品阶段尚未运行也不再补登', async () => {
  const r = multiTurn('获得 30 乐园币。', '喝了一口水。', 2, 2);
  new TurnSettlement(3).apply('<state>乐园币 += 30</state>', 'narrative');
  expect(await r.runItem()).toBe(true);
  expect(r.request).toHaveBeenCalledOnce();
  expect(useItems.getState().currency.乐园币).toBe(130);
});

it('读档后没有短流水，间隔内相邻快照已确认的收入也不补登', async () => {
  for (const [turn, parkCoin] of [[2, 70], [3, 100]]) {
    useTurnInsight.getState().pushSnapshot({ turn, time: 1, worldName: '边境领', npcs: {}, factions: {}, player: { parkCoin } });
  }
  const r = multiTurn('获得 30 乐园币。', '喝了一口水。', 2);
  expect(await r.runItem()).toBe(true);
  expect(r.request).toHaveBeenCalledOnce();
  expect(useItems.getState().currency.乐园币).toBe(100);
});

it('手动批量仍核对整个选区，不受自动演化的上次成功回合限制', async () => {
  const r = multiTurn('获得 30 乐园币。', '喝了一口水。', 1, 3);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<upstore></upstore>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<state>乐园币 += 30</state>' });
  expect(await r.runItemManagementPhaseCore('获得 30 乐园币。\n\n喝了一口水。')).toBe(true);
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(useItems.getState().currency.乐园币).toBe(130);
});

it('本楼再次获得同额货币仍要补登', async () => {
  const r = multiTurn('获得 30 乐园币。', '获得 30 乐园币。', 1, 3);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<upstore></upstore>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<state>乐园币 += 30</state>' });
  expect(await r.runItem()).toBe(true);
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(useItems.getState().currency.乐园币).toBe(130);
});

it('间隔内多楼都有变动，前楼的累计不能覆盖本回合世界之源', async () => {
  useMisc.setState({ worldName: '边境领' });
  usePlayer.getState().setProfile({ worldSource: 15.6 });
  const r = multiTurn('世界之源累计 15.6%。', '世界之源：本回合合计 15.3%。', 2, 2);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<state>character.B1.worldSource = 30.9</state>' });
  expect(await r.runPlayer()).toBe(true);
  expect(r.request.mock.calls[0][1][1].content).toContain(r.text);
  expect(usePlayer.getState().profile.worldSource).toBe(30.9);
});

it('主角演化不借用已结算楼的成长证据，不把本楼的累计世界之源回滚', async () => {
  useMisc.setState({ worldName: '边境领' });
  usePlayer.setState({ profile: { ...player.profile, attrs: { ...player.profile.attrs, str: 5 }, worldSource: 6 } });
  const r = multiTurn('力量提升1点。世界之源累计 2%。', '世界之源累计 6%。喝了一口水。', 1, 3);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<state>character.B1.worldSource = 6\ncharacter.B1.attrs.str += 1</state>' });
  expect(await r.runPlayer()).toBe(true);
  expect(r.request.mock.calls[0][1][1].content).toContain(r.text);
  expect(usePlayer.getState().profile).toMatchObject({ worldSource: 6, attrs: { str: 5 } });
});

it.each([false, true])('天赋漏项只复核一次，保留首答并隔离补漏混入的其它档案变化（JSON %s）', async variableJson => {
  useSettings.setState({ variableJson });
  const r = runDelta('你觉醒了新天赋「听潮」。');
  const data = { name: '听潮', rarity: 'B', effect: '辨认潮声' };
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<state>hp.B1 -= 3</state>' })
    .mockResolvedValueOnce({ api: endpoint, content: variableJson
      ? JSON.stringify({ 更新: [{ op: 'call', name: 'addTalent', args: ['B1', data] }] })
      : '<state>hp.B1 -= 3</state><upstore>addTalent("B1",' + JSON.stringify(data) + ')</upstore>' });
  expect(await r.player(r.auto.latest, false, r.auto)).toBe(true);
  expect(useGame.getState().player.hp).toBe(57);
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([data]);
  expect(r.report).toMatchObject({ calls: { player: 2 }, lastAppliedTurn: { player: 4 } });
  expect(r.request).toHaveBeenCalledTimes(2);
});

it('只在正式主角请求中核对正文隐藏的天赋指令，不直写、不带出其它角色和推理', async () => {
  const r = runDelta('印记发光。', '<upstore>addTalent("B1",{"name":"听潮"})\naddTalent("C1",{"name":"潜行"})</upstore>');
  await r.player(r.auto.latest, false, r.auto);
  const sent = r.request.mock.calls[0][1][1].content;
  expect(sent).toContain('听潮');
  expect(sent).not.toContain('潜行');
  expect(useCharacters.getState().characters.B1?.traits ?? []).toHaveLength(0);
  await r.player(r.auto.latest, false, { ...r.auto, raw: '<think>' + r.auto.raw + '</think>印记发光。' });
  expect(r.request.mock.calls[1][1][1].content).not.toContain('听潮');
});

it('自动关闭时仍可手动更新天赋，缺少预设也带上原档案', async () => {
  usePlayer.setState(s => ({ settings: { ...s.settings, enabled: false, entries: [] } }));
  const r = runDelta('你的「听潮」升至 Lv.2。');
  useCharacters.getState().addTrait('B1', { name: '听潮', level: 'Lv.1', effect: '听清脚步', desc: '', rarity: 'B' });
  expect(await r.player(r.auto.latest, false, r.auto)).toBe(false);
  r.request.mockResolvedValueOnce({ api: endpoint, content: '<upstore>addTalent("B1",{"name":"听潮","level":"Lv.2"})</upstore>' });
  expect(await r.player(r.auto.latest, true)).toBe(true);
  expect(r.request).toHaveBeenCalledOnce();
  expect(r.request.mock.calls[0][1][0].content).toContain('听清脚步');
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([{ name: '听潮', level: 'Lv.2', rarity: 'B' }]);
});

it.each(['额度用尽', '重复空块', '错误天赋'])('主角天赋漏登时不标记成功也不发放错误对象 %s', async mode => {
  const r = runDelta('你已觉醒天赋【听潮】。', '', mode === '额度用尽' ? 1 : 0);
  if (mode === '错误天赋') r.request.mockResolvedValueOnce({ api: endpoint, content: '<upstore/>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<upstore>addTalent("B1",{"name":"错名","effect":"伪造效果"})</upstore>' });
  expect(await r.player(r.auto.latest, false, r.auto)).toBe(false);
  expect(r.request).toHaveBeenCalledTimes(mode === '额度用尽' ? 1 : 2);
  expect(r.report.lastAppliedTurn.player).toBeUndefined();
  expect(useCharacters.getState().characters.B1?.traits ?? []).toHaveLength(0);
  expect(useTurnChanges.getState().records.some(r => r.status === 'pending' && r.reason?.includes('听潮'))).toBe(true);
});

it('补漏途中切换回合时，首答和迟到天赋都不写入', async () => {
  const ctx = context();
  const call = vi.spyOn(api, 'apiChatFallback')
    .mockResolvedValueOnce({ api: endpoint, content: '<state>character.B1.location = "渡口"</state>' })
    .mockImplementationOnce(async () => {
      ctx.current.mockReturnValue(false);
      return { api: endpoint, content: '<upstore>addTalent("B1",{"name":"听潮","effect":"听清脚步"})</upstore>' };
    });
  const apply = vi.spyOn(ctx.book, 'apply');
  expect(await createPlayerEvolution(ctx)('你觉醒了天赋「听潮」。')).toBe(false);
  expect(call).toHaveBeenCalledTimes(2);
  expect(apply).not.toHaveBeenCalled();
  expect(useCharacters.getState().characters.B1?.traits ?? []).toHaveLength(0);
});

it.each(['队友觉醒了天赋「听潮」。', '你用天赋「听潮」听见脚步。', '你即将觉醒天赋「听潮」。', '你获得了天赋「听潮」的线索。'])(
  '预告、线索和他人天赋不会误发起补漏 %s', async story => {
    const r = runDelta(story);
    expect(await r.player(story, false, r.auto)).toBe(true);
    expect(r.request).toHaveBeenCalledOnce();
  });

it('开局有名称但没有效果时，即使正文只报告已扣血，也要核对选定的天赋且不重复扣血', async () => {
  useGame.setState({ player: { ...game.player, hp: 60, maxHp: 100 } });
  const ctx = context();
  const book = new TurnSettlement(1);
  const latest = 'HP-5。';
  const raw = latest + '\n<state>\nevolve = 无\nhp -= 5\n</state>';
  useCharacters.getState().addTrait('B1', { name: '听潮', rarity: 'D', source: '开局自带', desc: '', effect: '' });
  book.apply(raw, 'narrative');
  expect(book.plan?.has('player')).toBe(true);
  const { controls } = createEvolutionBudget(1, 2, vi.fn(), ctx.current);
  const phase = createPlayerEvolution({ ...ctx, eventBook: () => book, currentTurn: () => 1,
    evolutionTurn: () => ({ turn: 1, current: ctx.current, latest: ctx.current }) });
  const request = vi.spyOn(api, 'apiChatFallback')
    .mockResolvedValueOnce({ api: endpoint, content: '<upstore></upstore>' })
    .mockResolvedValueOnce({ api: endpoint, content: '<upstore>addTalent("B1",{"name":"听潮","effect":"辨认潮声"})</upstore>' });
  expect(await phase(latest, false, { ...controls, raw, latest, smart: true, plan: book.plan })).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([{ name: '听潮', rarity: 'D', effect: '辨认潮声' }]);
  expect(useGame.getState().player.hp).toBe(55);
});

it('开局未选择天赋或效果已填写时不因创角额外发起请求', () => {
  const raw = '晨光亮起。\n<state>\nevolve = 无\n</state>';
  for (const filled of [false, true]) {
    if (filled) useCharacters.getState().addTrait('B1', { name: '听潮', rarity: 'D', source: '开局自带', desc: '', effect: '辨认潮声' });
    const book = new TurnSettlement(1);
    book.apply(raw, 'narrative');
    expect(book.plan?.has('player')).toBe(false);
  }
});
