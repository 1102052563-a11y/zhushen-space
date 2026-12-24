import { afterEach, expect, it, vi } from 'vitest';
import { useSettings, type WorldBookEntry } from '../store/settingsStore';
import { useApiDebugLog } from './apiDebugLog';
import type { ChatMessage } from './chatMessage';
import { assembleOutline, assembleStory } from './narrativeContext';
import { formatPrompt, prepareNarrativeMessages } from './narrativeDiagnostics';
import { recallNarrative, type NarrativeRecall } from './narrativeRecall';
import { loadNarrativeSources, planNarrative, scanRecentInput } from './narrativeSources';
import { retrieveNovel } from './novelVec';
import type { PresetMessages } from './presetMessages';
import { PromptHistoryCache } from './promptHistory';

vi.mock('./novelVec', () => ({ retrieveNovel: vi.fn(async () => []) }));
vi.mock('./worldDetail', () => ({
  ensureWorldDetailFor: vi.fn(),
  buildWorldDetailInjection: ({ mode }: { mode?: string }) =>
    [{ role: 'system', content: mode === 'full' ? '@完整世界' : '@当前世界' }],
}));

const userText = '@行动';
const system = (content: string) => ({ role: 'system' as const, content });
const rows: ChatMessage[] = [
  { id: 1, role: 'assistant', content: '@旧回合' },
  { id: 2, role: 'user', content: '@上次行动' },
  { id: 3, role: 'assistant', content: '@上回合' },
  { id: 4, role: 'system', content: '@通报' },
];
const initial = useSettings.getState();
afterEach(() => {
  useSettings.setState(initial);
  useApiDebugLog.getState().clear();
  useApiDebugLog.getState().setCapturing(true);
  vi.clearAllMocks();
});

it('世界书只匹配窗口末十楼，检索可以找到窗口内更早的最后一段正文', () => {
  const more = Array.from({ length: 10 }, (_, i) => ({ role: 'user' as const, content: String(i) }));
  expect(scanRecentInput([...rows, ...more], 0, 'LOOK')).toEqual({
    matchCtx: 'look 0 1 2 3 4 5 6 7 8 9', lastAssistant: '@上回合',
  });
  expect(scanRecentInput(rows, 1, userText)).toEqual({ matchCtx: '@行动 @通报', lastAssistant: '' });
  expect(scanRecentInput(rows, 2, userText).lastAssistant).toBe('@上回合');
});

function recallRequest() {
  const promptHistory = new PromptHistoryCache().open(rows, {
    global: [], preset: [], locked: false, depthSensitive: false, dynamic: false,
  }, text => text);
  return {
    userText, promptHistory, allHistory: rows, historyLimit: 2,
    signal: new AbortController().signal,
    notice: vi.fn(), recalling: vi.fn(),
  };
}

it('不开记忆只取所设楼数，0 取全部，取消后不启动召回', async () => {
  useSettings.getState().setStoryConfig({ mode: 'off' });
  const input = recallRequest();
  expect((await recallNarrative(input))?.recent.map(x => x.content)).toEqual(['@上回合', '@通报']);
  expect((await recallNarrative({ ...input, historyLimit: 0 }))?.recent).toHaveLength(rows.length);
  expect(await recallNarrative({ ...input, signal: AbortSignal.abort() })).toBeUndefined();
  expect(input.recalling).not.toHaveBeenCalled();
});

it('剧情索引取最近的行动和回复，跳过系统通报', async () => {
  const input = recallRequest();
  useSettings.getState().setStoryConfig({ mode: 'local' });
  const result = await recallNarrative(input);
  expect(result?.recent.map(row => row.content)).toEqual(['@上次行动', '@上回合']);
  expect(result?.structPlayer).toEqual([]);
  expect(input.recalling.mock.calls).toEqual([[true], [false]]);
});

async function fixture(isOutline: boolean) {
  const control = new AbortController();
  const signal = control.signal;
  const entry: WorldBookEntry = { uid: 1, key: [], keysecondary: [], enabled: true, order: 1, position: 0,
    comment: '背景', content: '@设定', constant: true, selective: false };
  const sources = await loadNarrativeSources(userText, rows, 3, [{
    id: 'book', name: '地理', enabled: true, createdAt: 1, entries: [
      entry, { ...entry, uid: 2, comment: '深度', position: 4, depth: 5, role: 1, content: '@高' },
    ],
  }], signal);
  const blocks: PresetMessages = {
    sysPrompt: '@系统', sysSegments: [{ label: '预设块', content: '@系统' }],
    examples: [{ role: 'assistant', content: '@示例' }], prefill: '@预填',
    depthInjections: [{ ...system('@低'), label: '补充', depth: 2 }],
    worldbook: { ...system('@后置书'), post: true },
    tail: [{ ...system('@后置预设'), label: '规范' }],
  };
  const request: Parameters<typeof planNarrative>[0] = {
    userText, signal, sources, isOutline, narrateOnly: isOutline, opts: {},
    settings: { ...initial, narrativePromptMode: 'original', plotGuidance: true },
    buildPresetMessages: vi.fn(() => blocks), runPlotGuidance: vi.fn(async () => '@指导'),
    guidanceLooksLikeNarrative: () => false,
  };
  const recall: NarrativeRecall = {
    recent: [{ role: 'assistant', content: '@上回合' }], memory: [system('@记忆')],
    structPlayer: [system('@玩家')], structRest: [system('@同伴')], route: 'local', npcIds: new Set(['C1']),
  };
  const base = { signal, userText, recall, buildWorldviewInjection: () => [system('@世界观')] };
  return { request, control, base };
}

const notices = {
  outlineBlock: [system('@已确认细纲')], langDirBlock: [], preludeBlock: [], circleBlock: [],
  diploBlock: [], rumorBlock: [], growthBlock: [],
};
const story = {
  notices, narrateOnly: false, turn: 3,
  settings: { skipNarrativeThinking: false, forceNarrativeThinking: false },
  takeMindflow: () => Promise.resolve('@推演'),
};

it('正文按顺序合并示例、历史、档案、深度注入和输入，调试预览与实发文本一致', async () => {
  const { base, request } = await fixture(false);
  const plan = await planNarrative(request);
  expect(request.buildPresetMessages).toHaveBeenCalledTimes(1);
  expect(retrieveNovel).toHaveBeenCalledWith('@行动\n@上回合', base.signal);
  const context = await assembleStory({ ...base, ...story, plan });
  const details = { context, plan, presets: [], isOutline: false, useStream: true };
  const { prepared } = prepareNarrativeMessages(details);
  const markers = prepared.map(x => x.content).filter(text => text.startsWith('@') || text.includes('@高'));
  expect(markers).toEqual(['@系统', '@示例', '@上回合', '@记忆', '@同伴', '@玩家', '@后置书',
    '@后置预设', '[深度]\n@高', '@低', '@世界观', '@当前世界', '@推演', '@已确认细纲', '@行动', '@预填']);
  expect(prepared.find(x => x.content.includes('@高'))?.role).toBe('user');
  expect(prepared.filter(x => x.content.includes('@指导'))).toHaveLength(1);
  expect(useApiDebugLog.getState().calls[0].messages).toEqual(prepared);
  expect(formatPrompt(prepared, true)).toContain('[user] @行动\n\n[assistant] @预填');
  useApiDebugLog.getState().setCapturing(false);
  expect(prepareNarrativeMessages(details)).toEqual({ prepared, narrLogId: -1 });
  expect(useApiDebugLog.getState().calls).toHaveLength(1);
});

it('细纲走独立规则与完整世界设定，跳过剧情指导、示例、后历史预设和预填', async () => {
  const { base, request } = await fixture(true);
  const plan = await planNarrative(request);
  const context = await assembleOutline({ ...base, plan, buildCastBlock: () => '@群像',
    settings: { outlineWordTarget: 800, outlinePrompt: '@细纲 {{wordTarget}}', outlineBias: '' } });
  const { prepared } = prepareNarrativeMessages({ context, plan, presets: [], isOutline: true, useStream: false });
  expect(prepared[0].content).toContain('@细纲 约 800 字');
  expect(prepared[0].content).toContain('@设定');
  expect(prepared.slice(1).map(x => x.content).filter(text => text.startsWith('@') || text.includes('@高')))
    .toEqual(['@上回合', '@记忆', '@同伴', '@群像', '@玩家', '[深度]\n@高', '@低', '@世界观', '@完整世界', '@行动']);
  expect(prepared.at(-1)).toEqual({ role: 'user', content: userText });
  expect(context.prefilledOpenThink).toBe(false);
  expect(request.runPlotGuidance).not.toHaveBeenCalled();
  expect(useApiDebugLog.getState().calls[0].messages).toEqual(prepared);
});

it('取消阻止后续规划，也能立刻结束未完成的角色推演等待', async () => {
  const { control, base, request } = await fixture(false);
  const plan = await planNarrative(request);
  const pending = assembleStory({ ...base, ...story, plan, takeMindflow() {
    queueMicrotask(() => control.abort());
    return new Promise<string>(() => {});
  } });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await expect(planNarrative(request)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(loadNarrativeSources(userText, rows, 0, [], base.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(request.runPlotGuidance).toHaveBeenCalledTimes(1);
  expect(retrieveNovel).toHaveBeenCalledTimes(1);
});
