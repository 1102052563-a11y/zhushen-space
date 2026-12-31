import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { extractItemPresetFromJson, useItems } from '../store/itemStore';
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

function setup(first = nothing, narrative = story, granted: string[] = []) {
  const book = new TurnSettlement(4), current = vi.fn(() => true);
  const evolution = { currentTurn: () => 4, evolutionTurn: () => ({ turn: 4, latest: current, current }) };
  let status = initialStatus();
  const { runItemManagementPhaseCore: item } = createInventoryEvolution({
    ...evolution, granted: () => granted, eventBook: () => book, setItemPhaseRunning: vi.fn(),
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

it('智能筛选保留随包物品规则和旧版规则，停用不相关的导入内容', () => {
  const preset = extractItemPresetFromJson(readFileSync('public/presets/item.json', 'utf8'))!;
  const old = { ...preset.entries[0], identifier: 'legacy', name: '在场人物与物品清单' };
  const unrelated = { ...old, identifier: 'other', name: '天气' };
  useItems.getState().setPresetEntries([...preset.entries, old, unrelated], preset.name, preset.version);
  expect(useItems.getState().smartFilterEntries()).toBe(preset.entries.length + 1);
  expect(useItems.getState().settings.entries.filter(e => e.enabled)).toEqual([...preset.entries, old]);
});

it.each([false,true])('物品阶段只对模型隐藏已全部封存的发放物，保留同名随身物与原始正文 (spare=%s)',async spare=>{
  const pouch = { id:'I_B1_34', name:'粗麻补给袋', category:'凡物' as const, quantity:1, gradeDesc:'白色', equipped:false,
    intro:'内装备用麻布一卷。', appearance:'袋口露出一卷备用麻布。', effect:'装口粮。', tags:[], addedAt:1 };
  const cloth = { ...pouch, id:'I_B1_36', name:'备用麻布', intro:'', appearance:'', effect:'用来包扎。' };
  useItems.setState({ items: spare ? [pouch, { ...cloth, id:'I_B1_37' }] : [pouch], personalVault:[cloth] });
  const grants = [cloth.name, pouch.name];
  const r=setup(nothing,'你回想曾经使用备用麻布的情形。',grants);
  await r.run();
  const messages = r.request.mock.calls[0][1];
  expect(messages[0].content).toContain(pouch.name);
  expect(messages[0].content).not.toContain(cloth.id);
  expect(messages[0].content.includes(cloth.name)).toBe(spare);
  expect(messages.at(-1)?.content).toContain(cloth.name);
  expect(grants).toEqual([cloth.name,pouch.name]);
  expect(useItems.getState().items[0]).toEqual(pouch);
});

it('旧档已删除库存规则时仍可读取实时背包和钱包，并保留玩家自订内容', async () => {
  const entries = [{ identifier: 'im-scene', role: 'system' as const, name: '场景信息', content: '保留此自订场景', enabled: true }];
  useItems.getState().setPresetEntries(entries, '旧预设');
  const r = setup(create, '你捡到了两枚石片。');
  await r.run();
  r.request.mockImplementationOnce(async () => r.reply(nothing));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  const prompt = r.request.mock.calls[1][1][0].content;
  expect(prompt).toContain('石片');
  expect(prompt).toContain('乐园币:100');
  expect(prompt).toContain('保留此自订场景');
  expect(useItems.getState().settings.entries).toEqual(entries);
  expect(useItems.getState().items).toMatchObject([{ name: '石片', quantity: 2 }]);
});

it.each([false, true])('获得实物却返回空结果时沿用同一协议补漏，入库一次（JSON %s）', async variableJson => {
  useSettings.setState({ variableJson });
  const r = setup(variableJson ? '{"更新":[]}' : nothing, '你获得了【石片】×2。');
  const fixed = variableJson ? JSON.stringify({ 更新: [{ op: 'call', name: 'createItem',
    args: [{ owner: 'B1', item: { name: '石片', category: '材料', quantity: 2 } }] }] }) : create;
  r.request.mockImplementationOnce(async () => r.reply(fixed));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  const [, messages, options] = r.request.mock.calls[1];
  expect(messages.at(-1)?.content).toContain('「石片」');
  if (variableJson) {
    expect(messages.at(-1)?.content).not.toContain('<upstore>');
    expect(options?.extraForApi?.(endpoint)).toEqual({ response_format: { type: 'json_object' } });
  } else expect(messages.at(-1)?.content).toContain('<upstore>');
  expect(useItems.getState().items).toMatchObject([{ name: '石片', quantity: 2 }]);
  expect(r.saveChanges).toHaveBeenCalledOnce();
  expect(generationLog.snapshot().some(e => e.recovered)).toBe(true);
});

it('自动物品补漏仍返回空块时，不猜测发放也不记作已完成', async () => {
  const text = '你捡到了两枚石片。';
  const r = setup(nothing, text);
  r.request.mockImplementationOnce(async () => r.reply(nothing));
  const budget = createEvolutionBudget(4, 2, vi.fn(), r.current);
  expect(await r.item(text, { ...budget.controls, raw: text, latest: text, smart: false })).toBe(false);
  expect(budget.report.lastAppliedTurn.item).toBeUndefined();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(r.status().failures.item).toBe(true);
  expect(useItems.getState().items).toHaveLength(0);
});

it.each(['你获得了「石片」×2。你接过了【铜钥匙】。', '你获得了【石片】和【铜钥匙】。'])('只追补缺少的物品，保留已经生效的第一条 %s', async text => {
  const r = setup(create, text);
  r.request.mockImplementationOnce(async () => r.reply('<upstore>createItem({"name":"铜钥匙","category":"重要物品"})</upstore>'));
  await r.run();
  const feedback = r.request.mock.calls[1][1].at(-1)?.content;
  expect(feedback).toContain('铜钥匙');
  expect(feedback).not.toContain('石片');
  expect(useItems.getState().items).toMatchObject([{ name: '石片', quantity: 2 }, { name: '铜钥匙' }]);
  expect(r.saveChanges).toHaveBeenCalledOnce();
});

it.each(['你捡起了【铁片】。', '你拾得铁片。', '你领用了一枚铁片。'])('复核明确拾取和领用的物品 %s', async text => {
  const r = setup(nothing, text);
  r.request.mockImplementationOnce(async () => r.reply('<upstore>createItem({"name":"铁片","category":"材料"})</upstore>'));
  await r.run();
  expect(r.request).toHaveBeenCalledTimes(2);
  expect(useItems.getState().items).toMatchObject([{ name: '铁片', quantity: 1 }]);
});

it.each(['<state>乐园币 -= 20</state>', '<upstore>transferCurrency({"from":"B1","type":"乐园币","amount":20})</upstore>',
  '<upstore>createItem({"name":"金块"})</upstore>', '<upstore>createItem({"owner":"C1","name":"石片"})</upstore>'])(
  '只复核到手实物时拒绝混入的其他操作并保留原库存 %s', async extra => {
    const r = setup(nothing, '你捡起了【石片】。');
    r.request.mockImplementationOnce(async () => r.reply(create + extra));
    await r.run();
    expect(r.request).toHaveBeenCalledTimes(2);
    expect(r.status().failures.item).toBe(true);
    expect(useItems.getState().items).toHaveLength(0);
    expect(useItems.getState().currency.乐园币).toBe(100);
    expect(r.saveChanges).not.toHaveBeenCalled();
  });

it.each(['任务完成后可获得【铜钥匙】。', '你获得了【铜钥匙】的线索。', '你获得了天赋「寻宝」。', '卫兵获得了【铜钥匙】。', '你获得了【石片】×2。'])(
  '预告、能力、他人物品和已发放的设施产物不会引发补漏 %s', async text => {
    const r = setup(nothing, text, ['石片']);
    await r.run();
    expect(r.request).toHaveBeenCalledOnce();
    expect(r.status().logs.item).toContain('本轮无变化');
    expect(r.saveChanges).not.toHaveBeenCalled();
  });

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
