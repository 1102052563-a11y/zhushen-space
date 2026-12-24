import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore';
import { useMisc } from '../store/miscStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { useFaction, defaultFaction } from '../store/factionStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import type { WorldOption } from '../components/WorldSelector';
import type { ChatMessage } from './chatMessage';
import { activateWorldCard, worldEntryText, buildWorldviewInjection } from './worldEntry';
import { readProfessionQuests } from './worldCards';
import { worldNarrative, generateWorldSummary } from './worldSummaries';
import { createWorldRequests } from './worldRequests';
import { cancelBackground, captureBackground } from './backgroundTasks';
import * as api from './apiChat';

const restore = [useMisc, usePlayer, useWorldRecord, useNpc, useFaction, useSettings].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const world = (name: string) => ({ name, tier: '二阶', identity: '侦察员' } as WorldOption);
const quest = (name: string) => ({ profTasks: [{ name }] });
const record = () => useWorldRecord.getState();
const misc = () => useMisc.getState();
beforeEach(() => {
  useMisc.setState({ worldName: '轮回乐园', turnCount: 5, tasks: [], frozenTasks: [], archivedTasks: [] });
  useWorldRecord.setState({ records: [], activeId: undefined });
  useNpc.setState({ npcs: {} });
  useFaction.setState({ factions: {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  restore.forEach(fn => fn());
});

it('职业任务先切世界再入库，直接切换也重设结算、货币和难度，回去不串编号', () => {
  const a = activateWorldCard(world('天城'), 11, quest('采矿'));
  const economy = misc().economy;
  useMisc.setState({ localCurrency: 500, localCurrencyName: '石币', lastWorldSettleAt: 2 });
  activateWorldCard(world('迷宫'), 20, quest('取火'));
  expect(misc()).toMatchObject({ worldName: '迷宫', localCurrency: 0, localCurrencyName: '', worldTier: '二阶' });
  expect(misc().lastWorldSettleAt).toBeGreaterThan(2);
  expect(misc().tasks).toMatchObject([{ id: 'T_2', worldName: '迷宫', name: '取火' }]);
  expect(misc().frozenTasks).toMatchObject([{ id: 'T_1', worldName: '天城', frozenByRecord: a }]);
  expect(record().priorLeftByName('天城')[0]?.id).toBe(a);
  activateWorldCard(world('天城'), 27, quest('看守'), a);
  expect(misc().tasks.map(t => t.id)).toEqual(['T_1', 'T_3']);
  expect(misc().economy).toEqual(economy);
  expect(record().getActive()).toMatchObject({ fromInstance: a, entryMessageId: 27 });
});

it('同名重置后继承第二趟，只恢复第二趟的任务、土著与势力，沿用手改世界观与新总结', () => {
  const first = activateWorldCard(world('北海'), 1, quest('旧任务'));
  useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), name: '旧人物', worldName: '北海', npcTag: '土著' } } });
  useFaction.setState({ factions: { F1: { ...defaultFaction('F1'), name: '旧势力', worldName: '北海' } } });
  activateWorldCard(world('绿洲'), 3);
  const second = activateWorldCard(world('北海'), 5, quest('新任务'));
  record().updateRecord(second, { worldviewText: '手改世界观', inheritAnchorsText: '陈旧锚点', summary: { 继承要点: { 遗留局势: '新局势' } } });
  useNpc.getState().upsertNpc('C2', { name: '新人物', worldName: '北海', npcTag: '土著' });
  useFaction.getState().upsertFaction('F2', { name: '新势力', worldName: '北海' });
  activateWorldCard(world('绿洲'), 8);
  activateWorldCard(world('北海'), 10, undefined, second);
  expect(misc().tasks.map(t => t.name)).toEqual(['新任务']);
  expect(misc().frozenTasks[0].frozenByRecord).toBe(first);
  expect(useNpc.getState().npcs.C1.frozenAt).toBe(5);
  expect(useNpc.getState().npcs.C2.frozenAt).toBeUndefined();
  expect(useFaction.getState().factions.F1.inCurrentWorld).toBe(false);
  expect(useFaction.getState().factions.F2.inCurrentWorld).toBe(true);
  const prompt = buildWorldviewInjection().map(x => x.content).join('');
  expect(prompt).toContain('手改世界观');
  expect(prompt).toContain('新局势');
  expect(prompt).not.toContain('陈旧锚点');
});

it('提交职业任务失败回滚此前身份、旧任务、世界记录及冻结操作', () => {
  activateWorldCard(world('白塔'), 2, quest('守塔'));
  useNpc.getState().upsertNpc('C1', { name: '塔主', worldName: '白塔', npcTag: '土著' });
  useMisc.setState({ addProfQuests: () => { throw Error('写任务失败'); } });
  const before = [misc(), record(), useNpc.getState(), usePlayer.getState()];
  expect(() => activateWorldCard({ ...world('外海'), identity: '水手' }, 7, quest('远航'))).toThrow();
  expect([misc(), record(), useNpc.getState(), usePlayer.getState()]).toEqual(before);
});

it('跨世界过场取上一世界的离世总结，同世界重入或尚无总结时不生成前尘提要', () => {
  const id = activateWorldCard(world('海港'), 3);
  expect(worldEntryText(world('山城'))).not.toContain('前尘提要');
  record().updateRecord(id, { summary: {
    状态: '已通关', 综合评价: 'A', 经历概述: ['抵达码头', '修复航标', '护送商队', '返回灯塔'],
  } });
  const next = worldEntryText(world('山城'));
  expect(next).toContain('【海港】已通关。评价 A。抵达码头；修复航标；护送商队');
  expect(next).not.toContain('返回灯塔');
  expect(worldEntryText(world('海港'))).not.toContain('前尘提要');
});

it('过期的继承选择不回写，空名称不能落档', () => {
  activateWorldCard(world('灯塔'), 3);
  expect(() => activateWorldCard(world('新岛'), 4, undefined, 'missing')).toThrow();
  expect(() => activateWorldCard(world('  '), 5)).toThrow();
  expect(record().records).toHaveLength(1);
  expect(misc().worldName).toBe('灯塔');
});

it('手改职业文本不带入隐藏旧任务，结构化任务可手动重填，正文无内部标签', () => {
  const entry = readProfessionQuests('守望<职业任务>[{"name":" 新任务 "},{"name":""},null]</职业任务>');
  expect(entry.profTasks).toMatchObject([{ name: '新任务' }]);
  const text = worldEntryText(world('灯塔'), entry);
  expect(text).toContain('守望');
  expect(text).not.toContain('<职业任务>');
  for (const raw of ['自定', '', '新版<职业任务>abc</职业任务>']) expect(readProfessionQuests(raw).profTasks).toEqual([]);
});

it('同名离世总结按入场楼号截取，不带入下一个世界或另一次同名访问', () => {
  const first = activateWorldCard(world('白塔'), 1);
  activateWorldCard(world('迷宫'), 3);
  const end = activateWorldCard(world('白塔'), 5);
  const rows: ChatMessage[] = ['【进入世界：白塔】', '初到', '【进入世界：迷宫】', '他乡', '【进入世界：白塔】', '重游']
    .map((content, i) => ({ content, role: i % 2 ? 'assistant' : 'user', id: i + 1 }));
  const old = record().getById(first)!;
  expect(worldNarrative(rows, old, record().records)).toBe('▶ 【进入世界：白塔】\n\n初到');
  expect(worldNarrative(rows.slice(2), old, record().records)).toBe('');
  expect(worldNarrative(rows, record().getById(end)!, record().records)).toContain('重游');
  const legacy: WorldRecord[] = record().records.map(r => ({ ...r, entryMessageId: undefined }));
  expect(worldNarrative(rows, legacy[0], legacy)).toContain('初到');
  expect(worldNarrative(rows.slice(2), legacy[0], legacy)).toBe('');
});

it('离世总结迟到不能覆盖手动编辑或派生混沌记录', async () => {
  const id = activateWorldCard(world('雾城'), 1);
  const config = { ...useSettings.getState().api, baseUrl: 'https://example.invalid', apiKey: 'test', model: 'test' };
  useSettings.setState({ api: config });
  const offset = vi.fn();
  vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    record().updateRecord(id, { summaryText: '亲手写的' });
    return { content: '{"综合评价":"迟到"}', api: config };
  });
  const source = { misc: misc(), history: [], profile: usePlayer.getState().profile };
  expect(await generateWorldSummary(id, captureBackground(), source, vi.fn(), offset)).toBe(false);
  expect(record().getById(id)?.summaryText).toBe('亲手写的');
  expect(record().getById(id)?.summary).toBeUndefined();
  expect(offset).not.toHaveBeenCalled();
});

it('替换、取消和换档都使迟到返回失效，前一次 finally 不得清掉下一次忙态', async () => {
  const changed = vi.fn();
  const jobs = createWorldRequests(changed);
  let finish!: () => void;
  const first = jobs.run('card', 0, async live => {
    await new Promise<void>(resolve => { finish = resolve; });
    expect(live()).toBe(false);
    return 'old';
  });
  let next!: () => void;
  const second = jobs.run('card', 1, () => new Promise<void>(resolve => { next = resolve; }));
  jobs.cancel('card', 0);
  finish();
  expect(await first).toBeUndefined();
  expect(changed).toHaveBeenLastCalledWith({ card: 1 });
  jobs.cancel('card', 1);
  next();
  await second;
  const value = await jobs.run('summary', '1', async () => { cancelBackground(); return 'late'; });
  expect(value).toBeUndefined();
  expect(changed).toHaveBeenLastCalledWith({});
});
