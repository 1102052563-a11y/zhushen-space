import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setMetheusActive } from '../plugins/metheusRegex';
import { generateMetheusImage } from '../plugins/metheus';
import { applyMetheusImageServices, canSendReferences, effectiveEquipService, useImageGen } from '../store/imageGenStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { cancelBackground, captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import * as image from './imageGen';
import { createImageGeneration } from './imageGeneration';
import { generateEquipment, generatePortrait } from './imagePhases';
import * as tags from './imageTags';
import { displayNarrative, finalizeNarrative, parseNarrativeReply } from './narrativeOutput';
import { createNarrativeViews } from './narrativeViews';
import { pendingShots } from './storyImagePlan';

vi.mock('../plugins/metheus', () => ({ generateMetheusImage: vi.fn() }));
const draw = vi.mocked(generateMetheusImage);
const png = 'data:image/png;base64,AA==';
const original = [useImageGen, useNpc, useItems, useSettings].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const first = '风过长桥。<local_img> lake, sunrise </local_img>';
const text = first + '\n城门打开。地上落满晨露。' +
  '【local_img】open gate, morning【/local_img】<local_img>lake, sunrise</local_img>';
const identity = (s: string) => s;

function story(row: ChatMessage) {
  let rows = [row];
  const ui = { busy: vi.fn(), failed: vi.fn(), log: vi.fn(), manual: vi.fn(), editing: vi.fn(), submitting: vi.fn() };
  const jobs = createImageGeneration({ rows: () => rows, updateFloor(_id, change) { rows = change(rows); } }, ui);
  return { jobs, row: () => rows[0] };
}

beforeEach(() => {
  setMetheusActive(true);
  applyMetheusImageServices();
  vi.spyOn(api, 'apiChatFallback').mockRejectedValue(new Error('不应访问模型'));
  draw.mockReset().mockResolvedValue(png);
});
afterEach(() => {
  cancelBackground();
  setMetheusActive(false);
  vi.restoreAllMocks();
  original.forEach(reset => reset());
});

it('一键选择本机三类绘图，保留开关和其他接口配置，肖像和装备沿用英文标签', async () => {
  useImageGen.setState({ autoPortrait: false, autoStory: true, equipUsePortrait: false, equipService: 'openai' });
  const before = useImageGen.getState();
  applyMetheusImageServices();
  const s = useImageGen.getState();
  expect(s).toMatchObject({ storyService: 'metheus', portraitService: 'metheus', equipService: 'metheus',
    autoPortrait: false, autoStory: true, equipUsePortrait: false, openai: before.openai });
  expect(canSendReferences('metheus')).toBe(false);
  vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('压缩图');
  const fields: InventoryItem = { id: 'I1', category: '武器', name: '刀', gradeDesc: '白', effect: '锋利',
    equipped: true, quantity: 1, tags: [], addedAt: 3 };
  useNpc.getState().upsertNpc('C2', { name: '守卫', imageTags: 'gray hair', onScene: true });
  useItems.setState({ items: [fields] });
  vi.spyOn(tags, 'genEquipTags').mockResolvedValue('sword, still life');
  expect(await generatePortrait({ kind: 'npc', id: 'C2', name: '守卫', descForTags: '灰发', fields: {},
    imageTags: 'gray hair' }, s.portraitService, '', captureBackground())).toBe(true);
  expect(await generateEquipment({ id: fields.id, name: fields.name, descForTags: '刀', fields },
    effectiveEquipService(s), '', captureBackground())).toBe(true);
  expect(draw.mock.calls[0][0]).toContain('gray hair');
  expect(draw.mock.calls[1][0]).toBe('sword, still life');
  expect(useNpc.getState().npcs.C2.avatar).toBe('压缩图');
  expect(useItems.getState().items[0].image).toBe('压缩图');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it('流式结束后才读取完整原稿，按锚点直接画两张，重复标记、手动补图和自动重放均不重复请求', async () => {
  useImageGen.setState({ autoStory: true, storyProgressive: true, storyImageCount: 4 });
  const result = finalizeNarrative(parseNarrativeReply(text), identity, () => '');
  const { jobs, row } = story({ id: 3, role: 'assistant', content: result.content });
  jobs.maybeDispatchProgressiveImages('桥'.repeat(66) + '\n\n' + first, 3, captureBackground());
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  await jobs.runStoryImagePhase(result.evolution, 3, result.raw);
  row().raw = result.raw;
  await jobs.manualStoryImagesForMsg(3);
  await jobs.runStoryImagePhase(result.evolution, 3);
  expect(row().content).toBe('风过长桥。\n城门打开。地上落满晨露。');
  expect(row().images?.map(({ anchor, prompt }) => [anchor, prompt])).toEqual([
    ['风过长桥。', 'lake, sunrise'], ['城门打开。地上落满晨露。', 'open gate, morning'],
  ]);
  expect(draw.mock.calls.map(([prompt]) => prompt)).toEqual(['lake, sunrise', 'open gate, morning']);
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it('自动关闭时保留原稿，失败的镜头用原计划补回并遵守本楼张数上限', async () => {
  useImageGen.setState({ autoStory: false, storyImageCount: 1 });
  const { jobs, row } = story({ id: 3, role: 'assistant', content: '风过长桥。', raw: text });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  draw.mockRejectedValueOnce(new Error('未连接'));
  await jobs.runStoryImagePhase(text, 3);
  expect(draw).not.toHaveBeenCalled();
  await jobs.manualStoryImagesForMsg(3);
  await jobs.manualStoryImagesForMsg(3);
  expect(draw).toHaveBeenCalledTimes(1);
  const [shot] = pendingShots(row());
  await jobs.manualStoryImagesForMsg(3, { kind: 'retry', ids: [shot.id] });
  expect(draw).toHaveBeenCalledTimes(2);
  expect(row().images?.map(x => x.prompt)).toEqual(['lake, sunrise']);
  expect(row().pendingImages).toBeUndefined();
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it('旧楼层的固化 HTML 不会触发重画，未固化的还原标记仍可独立绘制', async () => {
  const content = '<div class="ld-solidified">【local_img】already drawn【/local_img】</div>' +
    '长桥旁。 【local_img】dawn【/local_img】';
  const { jobs, row } = story({ id: 4, role: 'assistant', content });
  await jobs.manualStoryImagesForMsg(4);
  expect(draw.mock.calls.map(([prompt]) => prompt)).toEqual(['dawn']);
  expect(row().images?.[0].anchor).toBe('长桥旁。');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it('正文无内嵌提示词时沿用提词模型，也能识别模型单独返回的本机标记', async () => {
  const { jobs, row } = story({ id: 5, role: 'assistant', content: '桥下有一条河。' });
  const config = { ...useSettings.getState().api, apiKey: 'test', model: 'test', baseUrl: 'https://example.invalid' };
  useSettings.setState({ api: config, textUseSharedApi: true });
  useImageGen.setState({ storyImageCount: 1 });
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce({ content: '<local_img>river</local_img>', api: config });
  await jobs.manualStoryImagesForMsg(5);
  expect(api.apiChatFallback).toHaveBeenCalledTimes(1);
  expect(draw.mock.calls.map(([prompt]) => prompt)).toEqual(['river']);
  expect(row().images?.[0].url).toBe(png);
});

it('正文与演化不混入提示词或旧插件 HTML，AI 历史按启用状态还原，原始输入不动', () => {
  const source = '城门打开。【local_img】gate【/local_img】' +
    '<div class="ld-solidified">旧图</div><img data-ld-hash="key" data-ld-prompt="old" />';
  const { content, evolution, raw } = finalizeNarrative(parseNarrativeReply(source), identity, () => '');
  expect(content).toBe('城门打开。');
  expect(evolution).toBe(content);
  expect(displayNarrative(source, identity)).toBe(content);
  expect(raw).toBe(source);
  const views = createNarrativeViews({ lastUserInputRef: { current: '' }, lastNarrativeRef: { current: '' } });
  const history = () => views.historyView(undefined, [
    { id: 1, role: 'user', content: source },
    { id: 2, role: 'assistant', content, raw },
  ]).promptHistory.tail(2).map(x => x.content);
  expect(history()).toEqual([source, '城门打开。<local_img>gate</local_img>']);
  setMetheusActive(false);
  expect(history()).toEqual([source, source]);
  expect(displayNarrative(source, identity)).toBe(source);
});

it('停止全部在本机绘制时传递取消信号，迟到图不会交回原楼', async () => {
  let late!: (value: string) => void;
  const started = new Promise<AbortSignal>(resolve => {
    draw.mockImplementationOnce((_prompt, signal) => new Promise<string>(finish => {
      late = finish;
      resolve(signal!);
    }));
  });
  const result = image.generateImage('metheus', { prompt: 'sunrise' });
  const signal = await started;
  image.abortAllImageGen();
  expect(signal.aborted).toBe(true);
  late(png);
  await expect(result).rejects.toThrow('取消');
});

it('停用插件后保留选择，绘图和收费提词都不发起，重新启用后同一楼可画', async () => {
  const { jobs, row } = story({ id: 9, role: 'assistant', content: '风过长桥。', raw: first });
  const settings = useSettings.getState();
  useSettings.setState({ textUseSharedApi: true,
    api: { ...settings.api, apiKey: 'test', baseUrl: 'https://example.invalid' } });
  setMetheusActive(false);
  await jobs.manualStoryImagesForMsg(9);
  await expect(tags.genPortraitTags('长发')).rejects.toThrow('连接 Metheus');
  await expect(tags.genEquipTags('刀')).rejects.toThrow('连接 Metheus');
  await expect(image.generateImage('metheus', { prompt: 'lake' })).rejects.toThrow('连接 Metheus');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
  expect(useImageGen.getState().storyService).toBe('metheus');
  setMetheusActive(true);
  await jobs.manualStoryImagesForMsg(9);
  expect(row().images?.[0].prompt).toBe('lake, sunrise');
});

it('未配置文本接口时，肖像可以直接使用外观资料', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('头像');
  useNpc.getState().upsertNpc('C7', { name: '守卫', onScene: true });
  const current = captureBackground();
  expect(await generatePortrait({ kind: 'npc', id: 'C7', name: '守卫', descForTags: '银发，蓝色制服',
    fields: { appearance: '银发，蓝色制服' } }, 'metheus', '', current)).toBe(true);
  expect(draw.mock.calls[0][0]).toContain('银发，蓝色制服');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});
