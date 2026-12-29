import { afterEach, expect, it, vi } from 'vitest';
import { connectPluginGame, fillPluginInput, pluginSnapshot, type PluginGameSnapshot } from '../platform/pluginGame';
import { useComposer } from '../store/composerStore';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { useSettings, type WorldBookEntry } from '../store/settingsStore';
import { useVariables } from '../store/variableStore';
import { useVariableMode } from '../store/variableMode';
import type { ChatMessage } from './chatMessage';
import * as platform from '../platform';
import { useApiDebugLog } from './apiDebugLog';
import { narrativeCheckpoints } from './narrativeCheckpoint';
import { createNarrativePipeline, pluginNarrativeMessages } from './narrativePipeline';
import { PLUGIN_CHAT_KEY, pluginChatId, restoredPluginChatId } from './pluginChatIdentity';
import { splitMvuRequest } from './mvu/request';
import { TurnManager } from './turnManager';

const host = vi.hoisted(() => ({
  hasEnabledPlugins: vi.fn(() => true), onPluginChange: vi.fn(() => () => {}),
  syncPluginGame: vi.fn<(game: PluginGameSnapshot) => void>(),
  processPluginPrompts: vi.fn(async (messages: { role: string; content: string }[], _signal: AbortSignal) =>
    messages.map(m => ({ ...m, content: m.content.replace('{{test}}', '通过') }))),
}));
vi.mock('../plugins/host', () => host);
vi.mock('./narrativeSources', () => ({
  loadNarrativeSources: async () => ({}), planNarrative: () => ({ budget: {} }),
}));
vi.mock('./narrativeRecall', () => ({
  recallNarrative: async () => ({ npcIds: [] }), previewRecall: () => () => '',
}));
vi.mock('./narrativeContext', async original => ({
  ...(await original<typeof import('./narrativeContext')>()),
  storyNotices: () => ({}), assembleStory: async () => ({
    system: '规则 {{test}}', history: [{ role: 'user', content: '出发' }], prefilledOpenThink: false,
  }),
}));
vi.mock('../platform/storageLifecycle', async original => ({
  ...await original<typeof import('../platform/storageLifecycle')>(), flushDesktopWrites: async () => {},
}));
const original = [useSettings, useComposer, useMp, useNpc, useVariables, useVariableMode, useApiDebugLog].map(store => {
  const initial = store.getState();
  return () => (store.setState as (s: typeof initial, replace: true) => void)(initial, true);
});
const messages = [{ role: 'system', content: '规则 {{test}}' }, { role: 'user', content: '出发' }];
const rows: ChatMessage[] = [
  { id: 1, role: 'user', content: '出发', inputImages: ['隐私'] },
  { id: 2, role: 'assistant', content: '抵达', raw: '隐私', think: '隐私' },
  { id: 3, role: 'assistant', content: '隐私', narrativeDraft: 'draft' },
];
let disconnect: (() => void) | undefined;

afterEach(() => {
  disconnect?.();
  disconnect = undefined;
  // 先结束桌面检查点模拟，再把各 store 恢复到测试环境的内存存储。
  vi.restoreAllMocks();
  original.forEach(restore => restore());
  localStorage.clear();
  vi.clearAllMocks();
  host.hasEnabledPlugins.mockReturnValue(true);
});

it('首次组装只调用一次插件，传入取消信号并保留原消息', async () => {
  const { signal } = new AbortController();
  const result = await pluginNarrativeMessages(messages, {}, signal);
  expect(result[0].content).toBe('规则 通过');
  expect(host.processPluginPrompts).toHaveBeenCalledExactlyOnceWith(messages, signal);
  expect(messages[0].content).toBe('规则 {{test}}');
});

it.each([
  ['standard', '出发', false],
  ['mvu', '出发', true],
  ['mvu', '【结算任务】', false],
] as const)('预览、桌面检查点和流式游戏接口共用一次处理的消息 %s %s', async (mode, input, mvu) => {
  useVariableMode.getState().setMode(mode);
  useApiDebugLog.setState({ capturing: false });
  useSettings.setState({ textUseSharedApi: true, apiLibrary: [], textStream: true,
    api: { ...useSettings.getState().api, baseUrl: 'test', apiKey: 'test' } });
  vi.spyOn(platform, 'isDesktop').mockReturnValue(true);
  const start = vi.spyOn(narrativeCheckpoints, 'start').mockImplementation(async snapshot => ({
    ...snapshot, id: 'ticket', revision: 1, updatedAt: 1,
  }));
  const session = {
    turns: new TurnManager(), msgId: { current: 1 }, messagesRef: { current: rows.slice(0, 1) },
    turnCountRef: { current: 1 }, lastNarrativeRef: { current: '' }, lastUserInputRef: { current: '' },
    paged: () => false, ensureBuiltins: async () => {},
    invalidateReplay: vi.fn(), advanceTurnCount: vi.fn(), prepareTurnState: vi.fn(),
    capturePublication: () => () => true, stopAutoAdvance: vi.fn(),
    resolveActivePreset: () => undefined, historyView: () => ({ promptHistory: [] }),
    setNarrativePreview: vi.fn(), setGenError: vi.fn(), setPendingTurn: vi.fn(),
    requestNarrative: vi.fn(async () => '完成'),
  };
  const pipeline = createNarrativePipeline(session as unknown as Parameters<typeof createNarrativePipeline>[0]);
  const answer = await pipeline.callApi(input, [], { anchorId: 1 });
  expect(session.setGenError).toHaveBeenLastCalledWith('');
  expect(answer).toBe('完成');
  expect(host.processPluginPrompts).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  const prepared = start.mock.calls[0][0].messages;
  expect(prepared[0].content).toBe('规则 通过');
  expect(prepared.filter(m => m.content.includes('<status_current_variable>'))).toHaveLength(mvu ? 1 : 0);
  if (mvu) {
    const prompt = prepared.find(m => m.content.includes('<status_current_variable>'))!.content;
    expect(prompt).toContain('NPC: {}');
    expect(prompt).not.toContain('新增NPC: []');
    for (const key of ['物品', '装备', '技能', '宠物', '任务']) expect(prompt).toContain(key + ': {}');
    expect(prompt).not.toMatch(/新增任务|新增势力|新增装备: \[\]|新增技能: \[\]|新增宠物: \[\]/);
    expect(prompt).not.toMatch(/^(?:万族|领地|冒险团|剧情弧|原著路线|经济|传闻|世界事件|世界历|穿搭|返场NPC|成就|世界声誉|副职业|势力|_势力归档):/m);
    expect(prompt).not.toContain('补充演化');
  }
  const preview = session.setNarrativePreview.mock.calls[0][0];
  if (mvu) {
    // 桌面检查点保留完整变量，重试时应能还原与首次请求相同的精简消息。
    const restored = splitMvuRequest(structuredClone(prepared), input);
    expect(preview).toEqual(restored.story);
    expect(preview[0].content).toBe('规则 通过');
    expect(JSON.stringify(preview).length).toBeLessThan(JSON.stringify(prepared).length);
  } else expect(preview).toBe(prepared);
  expect(session.requestNarrative).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    apiChain: [expect.objectContaining({ baseUrl: 'test' })], outMessages: preview, useStream: true, mvu,
  }));
});

it('关插件、联机、图片和分头草稿不进入插件', async () => {
  const { signal } = new AbortController();
  for (const options of [{ images: ['图'] }, { narrateOnly: true }]) {
    expect(await pluginNarrativeMessages(messages, options, signal)).toBe(messages);
  }
  useMp.setState({ status: 'connecting' });
  expect(await pluginNarrativeMessages(messages, {}, signal)).toBe(messages);
  useMp.setState({ status: 'idle' });
  host.hasEnabledPlugins.mockReturnValue(false);
  expect(await pluginNarrativeMessages(messages, {}, signal)).toBe(messages);
  expect(host.processPluginPrompts).not.toHaveBeenCalled();
});

it('插件结束时中止、切到联机或返回无效消息都不能继续发送', async () => {
  const aborted = new AbortController();
  host.processPluginPrompts.mockImplementationOnce(async rows => { aborted.abort(); return rows; });
  await expect(pluginNarrativeMessages(messages, {}, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' });
  const { signal } = new AbortController();
  host.processPluginPrompts.mockResolvedValueOnce([]);
  await expect(pluginNarrativeMessages(messages, {}, signal)).rejects.toThrow('消息格式');
  host.processPluginPrompts.mockImplementationOnce(async rows => { useMp.setState({ status: 'connected' }); return rows; });
  await expect(pluginNarrativeMessages(messages, {}, signal)).rejects.toThrow('联机');
});

it('插件只在单机 MVU 模式收到 game.stat_data 副本，修改副本不会影响游戏', () => {
  expect(pluginSnapshot(rows).variables.stat_data).toBeUndefined();
  useVariableMode.getState().setMode('mvu');
  const snapshot = pluginSnapshot(rows).variables.stat_data as { 主角: { 生命值: number } };
  expect(snapshot.主角.生命值).toEqual(expect.any(Number));
  expect(snapshot).toMatchObject({ 装备: {}, 技能: {}, NPC: {}, 宠物: {}, 任务: {}, 交易事件: [], 能量条: {} });
  for (const key of ['在场NPC', '万族', '领地', '冒险团', '剧情弧', '原著路线', '经济', '传闻', '世界事件', '世界历', '穿搭', '成就', '世界声誉', '返场NPC', '势力', '_势力归档', '副职业'])
    expect(snapshot).not.toHaveProperty(key);
  snapshot.主角.生命值 = -999;
  expect(pluginSnapshot(rows).variables.stat_data).not.toEqual(snapshot);
  useMp.setState({ status: 'connected' });
  expect(pluginSnapshot(rows).variables.stat_data).toBeUndefined();
});

it('只提供已显示的文字、在场人物、游戏变量和启用的正文世界书，副本修改不回写', () => {
  const entry: WorldBookEntry = { uid: 1, key: ['城'], keysecondary: [], comment: '城门', content: '入口',
    constant: false, selective: false, enabled: true, order: 0, position: 0 };
  const book = { id: 'one', name: '地图', enabled: true, createdAt: 1,
    entries: [entry, { ...entry, enabled: false, content: '隐私' }] };
  useSettings.setState({
    api: { ...useSettings.getState().api, apiKey: '隐私' },
    textWorldBooks: [book, { ...book, name: '隐私', enabled: false }],
  });
  useNpc.getState().upsertNpc('C1', { name: '守门人', onScene: true, innerThought: '隐私' });
  useNpc.getState().upsertNpc('C2', { name: '隐私', onScene: false });
  useVariables.setState({ variables: [{ key: '时间', label: '时间', type: 'number', value: 5, showInStatusBar: true }] });
  const snapshot = structuredClone(pluginSnapshot(rows));
  expect(snapshot.messages.map(m => m.content)).toEqual(['出发', '抵达']);
  expect(snapshot.characters.map(n => n.name)).toEqual(['守门人']);
  expect(snapshot.variables.时间).toBe(5);
  expect(JSON.stringify(snapshot)).not.toContain('隐私');
  snapshot.worldBooks[0].entries[0].key[0] = '改';
  snapshot.messages[0].content = '改';
  expect(entry.key).toEqual(['城']);
  expect(rows[0].content).toBe('出发');
});

it('仅允许单机空闲时填入一条草稿，断开、切档时拒绝，释放订阅后清空上下文', async () => {
  const turns = new TurnManager();
  disconnect = connectPluginGame({ rows: () => rows, turns });
  await Promise.resolve();
  expect(host.syncPluginGame.mock.calls[0][0].chatId).toBe(pluginChatId());
  expect(fillPluginInput('行动')).toBe(true);
  expect(fillPluginInput('替换')).toBe(false);
  expect(useComposer.getState().value).toBe('行动');
  useComposer.getState().clear();
  await turns.run('save', async () => { expect(fillPluginInput('存档时')).toBe(false); });
  await Promise.resolve();
  useMp.setState({ status: 'connected' });
  expect(fillPluginInput('联机时')).toBe(false);
  useMp.setState({ status: 'idle' });
  localStorage.removeItem(PLUGIN_CHAT_KEY);
  expect(fillPluginInput('切档时')).toBe(false);
  disconnect();
  disconnect = undefined;
  expect(host.syncPluginGame.mock.calls.at(-1)?.[0].chatId).toBe('');
  expect(fillPluginInput('断开后')).toBe(false);
});

it('新对话、旧档和回退点正确区分，不能直接把导入值当作标识', () => {
  const id = pluginChatId();
  expect(restoredPluginChatId(undefined, 'undo', true)).toBe(id);
  expect(restoredPluginChatId(id, '任意存档', false)).toBe(id);
  const legacy = restoredPluginChatId(undefined, '旧档', false);
  expect(legacy).toMatch(/^legacy-/);
  expect(restoredPluginChatId('非法标识', '旧档', false)).toBe(legacy);
  expect(restoredPluginChatId(undefined, '旧档二', false)).not.toBe(legacy);
});
