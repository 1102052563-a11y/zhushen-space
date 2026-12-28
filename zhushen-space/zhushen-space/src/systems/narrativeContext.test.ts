import { afterEach, expect, it, vi } from 'vitest';
import { useSettings, type WorldBookEntry } from '../store/settingsStore';
import { useApiDebugLog } from './apiDebugLog';
import { usePlayer } from '../store/playerStore';
import { useDm } from '../store/dmStore';
import { referenceMvuAppearance } from './narrativePipeline';
import { insertMvuPrompt } from './mvu/narrative';
import { splitMvuRequest } from './mvu/request';
import type { ChatMessage } from './chatMessage';
import { assembleStory, storyNotices } from './narrativeContext';
import * as injections from './promptInjections';
import * as economy from './economy';
import * as reputation from './reputation';
import * as fame from './paradiseFame';
import * as hints from './castHint';
import * as diplomacy from './diplomacy';
import { formatPrompt, prepareNarrativeMessages } from './narrativeDiagnostics';
import { recallNarrative, type NarrativeRecall } from './narrativeRecall';
import { loadNarrativeSources, planNarrative, scanRecentInput } from './narrativeSources';
import { retrieveNovel } from './novelVec';
import type { PresetMessages } from './presetMessages';
import { PromptHistoryCache } from './promptHistory';

vi.mock('./novelVec', () => ({ retrieveNovel: vi.fn(async () => []) }));
vi.mock('./worldDetail', () => ({
  ensureWorldDetailFor: vi.fn(),
  buildWorldDetailInjection: () => [{ role: 'system', content: '@当前世界' }],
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
  vi.restoreAllMocks();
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

async function fixture() {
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
    userText, signal, sources, narrateOnly: false, opts: {},
    settings: { ...initial, narrativePromptMode: 'original' },
    buildPresetMessages: vi.fn(() => blocks),
  };
  const recall: NarrativeRecall = {
    recent: [{ role: 'assistant', content: '@上回合' }], memory: [system('@记忆')],
    structPlayer: [system('@玩家')], structRest: [system('@同伴')], route: 'local', npcIds: new Set(['C1']),
  };
  const base = { signal, userText, recall, buildWorldviewInjection: () => [system('@世界观')] };
  return { request, control, base };
}

const notices = {
  langDirBlock: [], preludeBlock: [], circleBlock: [],
  diploBlock: [], rumorBlock: [], growthBlock: [],
};
const story = {
  notices, narrateOnly: false, turn: 3,
  settings: { skipNarrativeThinking: false, forceNarrativeThinking: false },
};

it.each([false, true])('开局和常规回合尊重决定、已通过的检定和结算。紧凑叙事=%s', async compactNarrative => {
  const { base, request } = await fixture();
  const content = '每回合小说正文目标 1500 至 2500 字，写足互动。请附带结算。';
  const entry = { name: '正文', identifier: 'pace', role: 'system', content, enabled: true, marker: false, system_prompt: true };
  request.preset = { id: 'test', name: '测试', entries: [entry, { ...entry, role: 'assistant' },
    { ...entry, content: 'NPC 背景至少 200 字。' }, { ...entry, enabled: false }], regexScripts: [] };
  request.settings.compactNarrative = compactNarrative;
  const plan = planNarrative(request);
  const actual = vi.mocked(request.buildPresetMessages).mock.calls[0][0]!.entries;
  expect(actual[0].content.includes('1500')).toBe(!compactNarrative);
  expect(actual[0].content).toContain('请附带结算。');
  expect(actual.slice(1)).toEqual(request.preset.entries.slice(1));
  expect(entry.content).toBe(content);
  for (const mvu of [false, true]) {
    for (const turn of [1, 27]) {
      const result = await assembleStory({ ...base, ...story, plan, turn, mvu });
      const texts = result.history.map(m => m.content);
      const rules = texts.find(t => t.includes('【行动边界】'))!;
      expect(rules).toContain('未经授权');
      expect(rules).toContain('省略队内记名');
      expect(rules).toContain('不能倒推主角曾主动提出新条件');
      expect(rules).toContain('已放行');
      expect(rules.includes('开局只演')).toBe(turn === 1);
      expect(rules.includes('800 至 1200 字')).toBe(compactNarrative);
      expect(texts.slice(-2)).toEqual(['@行动', '@预填']);
    }
  }
  const draft = planNarrative({ ...request, narrateOnly: true });
  expect(vi.mocked(request.buildPresetMessages).mock.calls[1][0]).toBe(request.preset);
  const partial = await assembleStory({ ...base, ...story, narrateOnly: true, plan: draft });
  expect(partial.history.some(m => m.content.includes('【行动边界】'))).toBe(false);
});

it('正文按顺序合并示例、历史、档案、深度注入和输入，调试预览与实发文本一致', async () => {
  const { base, request } = await fixture();
  const plan = planNarrative(request);
  expect(request.buildPresetMessages).toHaveBeenCalledTimes(1);
  expect(retrieveNovel).toHaveBeenCalledWith('@行动\n@上回合', base.signal);
  const context = await assembleStory({ ...base, ...story, plan });
  const details = { context, plan, presets: [], useStream: true };
  const { prepared } = prepareNarrativeMessages(details);
  const markers = prepared.map(x => x.content).filter(text => text.startsWith('@') || text.includes('@高'));
  expect(markers).toEqual(['@系统', '@示例', '@上回合', '@记忆', '@同伴', '@玩家', '@后置书',
    '@后置预设', '[深度]\n@高', '@低', '@世界观', '@当前世界', '@行动', '@预填']);
  expect(prepared.find(x => x.content.includes('@高'))?.role).toBe('user');
  expect(useApiDebugLog.getState().calls[0].messages).toEqual(prepared);
  expect(formatPrompt(prepared, true)).toContain('[user] @行动\n\n[assistant] @预填');
  useApiDebugLog.getState().setCapturing(false);
  expect(prepareNarrativeMessages(details)).toEqual({ prepared, narrLogId: -1 });
  expect(useApiDebugLog.getState().calls).toHaveLength(1);
});

it.each(['常规', 'MVU', '独立 MVU'])('%s 在剧情记忆与主动来讯关闭时仍按会话开关传递对话', async mode => {
  const { base, request } = await fixture();
  const plan = planNarrative(request);
  const dm = useDm.getState();
  const mvu = mode !== '常规';
  const separate = mode === '独立 MVU';
  useSettings.getState().setInlineComm({ on: false });
  useSettings.getState().setStoryConfig({ mode: 'off' });
  const recall = (await recallNarrative(recallRequest()))!;
  const send = async () => {
    const context = await assembleStory({ ...base, ...story, recall, plan, mvu });
    const { prepared } = prepareNarrativeMessages({ context, plan, presets: [], useStream: false });
    const sent = mvu ? splitMvuRequest(insertMvuPrompt(prepared, userText, separate), userText,
      separate ? [initial.api] : undefined).story : prepared;
    return sent.filter(m => m.role === 'system' && m.content.startsWith('<通讯记忆>')).map(m => m.content);
  };
  try {
    const id = dm.openThread({ targetName: '守夜人' });
    const replyTo = dm.addMsg(id, { from: 'player', text: '请在桥边接应', turn: 2 });
    dm.addMsg(id, { from: 'npc', replyTo, text: '我会带上提灯' });
    expect(await send()).toEqual([]);
    dm.patchThread(id, { storyLinked: true });
    expect(await send()).toEqual([expect.stringContaining('我会带上提灯')]);
    dm.patchThread(id, { storyLinked: false });
    expect(await send()).toEqual([]);
  } finally { useDm.setState(dm); }
});

it.each([false, true])('MVU 正文只引用确实在行动前表中的同一份即时外观，独立生成=%s', async separate => {
  const { base, request } = await fixture();
  const plan = planNarrative(request);
  const { profile } = usePlayer.getState();
  const appearance = '刚拧开侧门，肩披沾了雨水的黑色外衣，右外袋曾装着一块麦饼，右边裤袋还剩一枚灰铁芬尼。';
  try {
    usePlayer.setState({ profile: { ...profile, name: '林远', baseAppearance: '黑发灰眼', appearance } });
    const ordinary = await assembleStory({ ...base, ...story, plan });
    expect(ordinary.mvuCore).toBeUndefined();
    expect(ordinary.history.map(r => r.content).join('\n')).toContain('即时外观:' + appearance);
    expect(ordinary.history.map(r => r.content).join('\n')).not.toContain('行动前余额');

    const ctx = await assembleStory({ ...base, ...story, plan, mvu: true });
    const { prepared } = prepareNarrativeMessages({ context: ctx, plan, presets: [], useStream: false });
    const core = ctx.mvuCore!;
    expect(core.full).toContain('行动前余额和持有物以变量表');
    // 同内容的自定义注入、用户原文和保存在检查点里的原始块不能跟着改。
    prepared.push(system(core.full), { role: 'user', content: appearance });
    const checkpoint = insertMvuPrompt(prepared, appearance, separate);
    const original = JSON.stringify(checkpoint);
    const { story: raw, mvuUpdate } = splitMvuRequest(checkpoint, appearance, separate ? [initial.api] : undefined);
    const sent = referenceMvuAppearance(raw, core);
    expect(sent[core.index].content).toContain('外观:黑发灰眼');
    expect(sent[core.index].content).toContain('即时外观:见行动前变量表');
    expect(sent[core.index].content).not.toContain(appearance);
    expect(sent.filter(r => r.content === core.full)).toHaveLength(1);
    expect(sent.at(-1)?.content).toBe(appearance);
    expect(raw[core.index].content).toBe(core.full);
    expect(JSON.stringify(checkpoint)).toBe(original);
    if (separate) expect(mvuUpdate?.prompt).toContain(appearance);

    const line = '\n  外观: ' + appearance + '\n';
    expect(sent.some(r => r.content.includes(line))).toBe(true);
    for (const replacement of ['', '\n  外观: ' + appearance + '有补充\n', '\n  状态: ' + appearance + '\n']) {
      const changed = raw.map(row => ({ ...row, content: row.content.replace(line, replacement) }));
      expect(referenceMvuAppearance(changed, core)).toBe(changed);
    }
  } finally { usePlayer.setState({ profile }); }
});

it('精简 MVU 省去模块专用提示，保留世界书与玩家文本，常规演化仍使用原提示', async () => {
  const { base, request } = await fixture();
  const plan = planNarrative(request);
  const ownText = '我的世界书保留原著路线、穿搭和经济设定';
  plan.blocks.worldbook = { ...system(ownText), post: true };
  const shared = ['buildOutfitInjection', 'buildCosmosInjection', 'buildCanonWorldInjection', 'buildSuxiaoTrackInjection'] as const;
  const blocks = shared.map(name => vi.spyOn(injections, name).mockReturnValue([system(name)]));
  const contractorFame = vi.spyOn(fame, 'buildFameInjection');
  const storyOnly = [vi.spyOn(economy, 'buildEconomyInjection'),
    vi.spyOn(reputation, 'buildReputeInjection'),
    vi.spyOn(hints, 'buildCastHintInjection'), vi.spyOn(diplomacy, 'buildDiplomacyInjection')];
  const currentWorldRumors = vi.fn(() => []);
  const noticeRequest = { userText, narrateOnly: true, lastNarrative: '', npcIds: base.recall.npcIds,
    setGrants() {}, currentWorldRumors };
  const run = async (mvu: boolean) => {
    const context = await assembleStory({ ...base, ...story, plan, mvu, userText: '询问一则传闻',
      notices: storyNotices({ ...noticeRequest, mvu }) });
    const texts = context.history.map(row => row.content);
    expect(texts).toContain(ownText);
    expect(texts).toContain('询问一则传闻');
  };
  await run(true);
  expect(contractorFame).toHaveBeenCalledTimes(1);
  for (const spy of [...blocks, ...storyOnly, currentWorldRumors]) expect(spy).not.toHaveBeenCalled();
  await run(false);
  expect(contractorFame).toHaveBeenCalledTimes(2);
  for (const spy of [...blocks, ...storyOnly, currentWorldRumors]) expect(spy).toHaveBeenCalledTimes(1);
});

it('取消后不再组装本轮正文或重复召回世界书', async () => {
  const { control, base, request } = await fixture();
  const plan = planNarrative(request);
  const pending = assembleStory({ ...base, ...story, plan });
  control.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(() => planNarrative(request)).toThrow(expect.objectContaining({ name: 'AbortError' }));
  await expect(loadNarrativeSources(userText, rows, 0, [], base.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(retrieveNovel).toHaveBeenCalledTimes(1);
});
