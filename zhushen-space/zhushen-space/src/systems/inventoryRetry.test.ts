import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useLedger } from './ledger/ledgerStore';
import { itemCoreReset } from './ledger/itemCore';
import { walletReset, walletSeed } from './ledger/walletCore';
import * as api from './apiChat';
import { createInventoryEvolution } from './inventoryEvolution';
import { createEvolutionBudget } from './evolutionSchedule';
import { generationLog, receivedGeneration } from './generationDiagnostics';
import { createManualEvolution } from './manualEvolutionActions';
import { ManualBatches } from './manualEvolution';
import { initialStatus, updatePhaseLog } from './useEvolutionStatus';
import { clearTurnChanges } from './turnChanges';
import { TurnManager } from './turnManager';
import { TurnSettlement } from './turnSettlement';

const settings = useSettings.getState(), items = useItems.getState();
const endpoint = { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const story = '获得 20 乐园币。';
const nothing = '<upstore></upstore>';
const gain = '<state>乐园币 += 20</state>';
const create = '<upstore>createItem({"owner":"B1","item":{"name":"石片","category":"材料","quantity":2}})</upstore>';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useSettings.setState({ textUseSharedApi: true, api: endpoint, apiRoutes: {}, variableAutoRepair: false });
  useItems.setState({ itemTurn: 4, itemUseSharedApi: true, currency: { ...items.currency, 乐园币: 100 },
    settings: { ...items.settings, enabled: true, frequency: 1, entries: [] } });
  walletSeed({ ...useItems.getState().currency });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  generationLog.clear();
  clearTurnChanges();
  itemCoreReset();
  walletReset();
  useLedger.getState().clear();
  useSettings.setState(settings, true);
  useItems.setState(items, true);
  localStorage.clear();
});

function setup(first = nothing, narrative = story) {
  const book = new TurnSettlement(4), current = vi.fn(() => true);
  const evolution = { currentTurn: () => 4, evolutionTurn: () => ({ turn: 4, latest: current, current }) };
  let status = initialStatus();
  const { runItemManagementPhaseCore: item } = createInventoryEvolution({
    ...evolution, granted: () => [], eventBook: () => book, setItemPhaseRunning: vi.fn(),
    setItemPhaseLog(update) { status = updatePhaseLog(status, 'item', update); },
  });
  const saveChanges = vi.fn(async () => {});
  const skip = async () => false;
  const manual = createManualEvolution({
    jobs: new ManualBatches(vi.fn()), turns: new TurnManager(), evolution, saveChanges,
    rows: () => [{ id: 2, role: 'assistant', content: narrative }], narrative: () => narrative,
    blocked: () => false, online: () => false, error: vi.fn(), setFailure: vi.fn(), setItemLog: vi.fn(),
    runners: { item, player: skip, npc: skip, pet: skip, faction: skip, territory: skip, team: skip, cosmos: skip, misc: skip },
  });
  const reply = (content: string, finish = 'stop') => ({
    api: endpoint, content, finish, traceId: receivedGeneration({ label: '物品', reply: content, finish }),
  });
  const request = vi.spyOn(api, 'apiChatFallback').mockImplementationOnce(async () => reply(first))
    .mockImplementation(async () => { throw Error('补漏请求失败'); });
  return { request, item, current, reply, run: manual.triggerItemPhaseManually, saveChanges, status: () => status };
}

it.each(['身为一个语言模型，我没办法提供这方面的帮助。', '由于程序代码的局限，我没法办到。'])(
  '物品首答明确拒答时保留回包，不请求纠错或补漏 %s', async first => {
    useSettings.setState({ variableAutoRepair: true, variableRepairEndpoint: '' });
    const r = setup(first);
    await r.run();
    expect(r.request).toHaveBeenCalledOnce();
    expect(r.saveChanges).not.toHaveBeenCalled();
    expect(r.status().logs.item).toContain('拒答');
    expect(r.status().failures.item).toBe(true);
    expect(generationLog.snapshot()).toMatchObject([{ reply: first, problem: expect.stringContaining('拒答'),
      hint: expect.stringContaining('核对原始回复') }]);
  });

it('物品纠错本身拒答时，两次原文和各自的失败原因分开保留', async () => {
  useSettings.setState({ variableAutoRepair: true, variableRepairEndpoint: '' });
  const first = '获得两枚石片。', second = '由于程序代码的局限，我没法办到。';
  const r = setup(first);
  r.request.mockImplementationOnce(async () => r.reply(second));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.saveChanges).not.toHaveBeenCalled();
  expect(r.status().logs.item).toContain('拒答');
  expect(generationLog.snapshot().find(e => e.reply === first)?.problem).toContain('格式');
  expect(generationLog.snapshot().find(e => e.reply === second)?.problem).toContain('拒答');
  expect(generationLog.snapshot().some(e => e.recovered)).toBe(false);
});

it.each(['length', 'max_tokens', 'max_output_tokens', 'safety', 'content_filter'])(
  '物品补漏被标记 %s 时，即使指令闭合也不能入账、更新自动档或登记成功', async finish => {
    const r = setup();
    r.request.mockImplementationOnce(async () => r.reply(gain, finish));
    await r.run();
    expect(r.request).toHaveBeenCalledTimes(2);
    expect(useItems.getState().currency.乐园币).toBe(100);
    expect(r.saveChanges).not.toHaveBeenCalled();
    expect(r.status().logs.item).toContain('补漏失败');
    expect(r.status().failures.item).toBe(true);
    expect(generationLog.snapshot().find(e => e.finish === finish)?.problem).toBeTruthy();
    expect(generationLog.snapshot().some(e => e.recovered)).toBe(false);
  });

it('手动仅补登本地工钱也刷新存档，保持乐园币独立', async () => {
  const prev = useMisc.getState();
  try {
    useMisc.setState({ worldName: '白雾峡湾', localCurrencyName: '灰铁芬尼', localCurrency: 1 });
    const r = setup('<upstore>transferCurrency({"from":"C1","to":"B1","type":"当地货币","amount":10,"reason":"交账日薪"})</upstore>',
      '韩管事点出十枚灰铁芬尼，交给你作为工钱。');
    await r.run();
    expect(r.request.mock.calls[0][1].at(-1)?.content).toContain('灰铁芬尼');
    expect(useMisc.getState().localCurrency).toBe(11);
    expect(useItems.getState().currency.乐园币).toBe(100);
    expect(r.saveChanges).toHaveBeenCalledOnce();
    expect(r.request).toHaveBeenCalledOnce();
  } finally { useMisc.setState(prev, true); }
});

it('首批有入库但补漏网络失败，保存已生效的物品并保留提示', async () => {
  const r = setup(create);
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(useItems.getState().items.map(i => i.name)).toEqual(['石片']);
  expect(r.saveChanges).toHaveBeenCalledOnce();
  expect(r.status().logs.item).toContain('已保留');
  vi.advanceTimersByTime(8001);
  expect(r.status().failures.item).toBe(true);
});

it('手动格式纠错后仍有遗漏，只保存已提交的部分，不追加第三次请求', async () => {
  useSettings.setState({ variableAutoRepair: true, variableRepairEndpoint: '' });
  const r = setup('获得两枚石片。');
  r.request.mockImplementationOnce(async () => r.reply(create));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.saveChanges).toHaveBeenCalledOnce();
  expect(r.status().failures.item).toBe(true);
  expect(useItems.getState().items.map(i => i.name)).toEqual(['石片']);
  expect(useItems.getState().currency.乐园币).toBe(100);
});

it('物品引用错误后补漏空块不能标记已恢复', async () => {
  const r = setup('<upstore>consumeItem({"name":"不存在的药草","quantity":1})</upstore>', '服用了一份药草。');
  r.request.mockImplementationOnce(async () => r.reply(nothing));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.status().failures.item).toBe(true);
  expect(r.saveChanges).not.toHaveBeenCalled();
  expect(generationLog.snapshot().some(e => e.recovered)).toBe(false);
});

it('补漏成功的手动重算只保存一次，显示真实的补登结果', async () => {
  const r = setup();
  r.request.mockImplementationOnce(async () => r.reply(gain));
  await r.run();
  expect(useItems.getState().currency.乐园币).toBe(120);
  expect(r.saveChanges).toHaveBeenCalledOnce();
  expect(r.status().logs.item).toContain('1 条变量更新');
  expect(generationLog.snapshot().some(e => e.recovered)).toBe(true);
});

it('补漏空块不能抵消漏登，正常无变更的手动更新也不保存', async () => {
  const r = setup();
  r.request.mockImplementationOnce(async () => r.reply(nothing));
  await r.run();
  expect(r.status().failures.item).toBe(true);
  expect(r.saveChanges).not.toHaveBeenCalled();
  r.request.mockImplementationOnce(async () => r.reply(nothing));
  expect(await r.item('你四处看了看。')).toBe(false);
  expect(r.status().logs.item).toContain('本轮无变化');
});

it('补漏途中切档时，其他操作改动背包不能触发旧任务的自动档或成功提示', async () => {
  const r = setup();
  r.request.mockImplementationOnce(async () => {
    r.current.mockReturnValue(false);
    useItems.setState({ items: [] });
    return r.reply(gain);
  });
  await r.run();
  expect(r.saveChanges).not.toHaveBeenCalled();
  expect(r.status().logs.item).not.toMatch(/失败|完成/);
  expect(useItems.getState().currency.乐园币).toBe(100);
});

it('自动阶段遇截断补漏不登记完成，保留正常首批', async () => {
  const r = setup(create);
  const budget = createEvolutionBudget(4, 2, vi.fn(), r.current);
  r.request.mockImplementationOnce(async () => r.reply(gain, 'length'));
  await r.item(story, { ...budget.controls, raw: story, latest: story, smart: false });
  expect(budget.report.lastAppliedTurn.item).toBeUndefined();
  expect(useItems.getState().items.map(i => i.name)).toEqual(['石片']);
  expect(useItems.getState().currency.乐园币).toBe(100);
  expect(r.status().failures.item).toBe(true);
});
