import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useImageGen } from '../store/imageGenStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { captureBackground, cancelBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import * as image from './imageGen';
import { createImageGeneration } from './imageGeneration';
import { createImageProgress } from './imageProgress';
import { equipmentJobs, portraitJobs } from './imageJobs';
import { generateEquipment, generatePortrait } from './imagePhases';
import { parseStoryPrompts } from './storyImagePrompts';
import * as outfit from './outfit';

const initial = [useNpc, usePlayer, useItems, useSettings, useImageGen].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const config = { ...useSettings.getState().api, apiKey: 'test', model: 'test', baseUrl: 'https://example.invalid' };
const original = { anchor: '风', prompt: '风车', nsfw: 'sfw', ts: 11, url: 'old' };
const reply = { content: '<image><anchor>风</anchor><prompt>风车</prompt></image>', api: config };
const gear: InventoryItem = { id: 'I1', category: '武器', name: '刀', gradeDesc: '白', effect: '锋利', equipped: true, quantity: 1, tags: [], addedAt: 3 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function setup() {
  let rows: ChatMessage[] = [
    { id: 1, role: 'assistant', content: '风吹过高原', images: [original] },
    { id: 3, role: 'assistant', content: '雨落在街头' },
  ];
  const ui = { busy: vi.fn(), failed: vi.fn(), log: vi.fn(), manual: vi.fn(), editing: vi.fn(), submitting: vi.fn() };
  const jobs = createImageGeneration({ rows: () => rows, updateFloor(_id, change) { rows = change(rows); } }, ui);
  return { jobs, ui, rows: () => rows };
}
beforeEach(() => {
  vi.useFakeTimers();
  useNpc.setState({ npcs: {} });
  useSettings.setState({ api: config, textUseSharedApi: true });
  useImageGen.setState({ storyService: 'openai', storyImageCount: 1, autoStory: true, storyProgressive: true });
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply);
  vi.spyOn(image, 'generateImage').mockResolvedValue('new');
  vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('small');
  vi.spyOn(outfit, 'outfitRefImages').mockResolvedValue([]);
});
afterEach(() => {
  cancelBackground();
  vi.useRealTimers();
  vi.restoreAllMocks();
  initial.forEach(fn => fn());
});

it('肖像与装备并行，首个任务完成和 45 秒后都不能提前解锁，部分失败不能被成功结果冲掉', async () => {
  const { ui } = setup();
  const jobs = createImageProgress(ui);
  const first = deferred<{ ok: number; total: number }>();
  const last = deferred<{ ok: number; total: number }>();
  const a = jobs.run('a', '肖像', () => first.promise);
  const b = jobs.run('b', '装备', () => last.promise);
  first.resolve({ ok: 1, total: 2 });
  await a;
  vi.advanceTimersByTime(50000);
  expect(ui.busy).toHaveBeenLastCalledWith(true);
  expect(jobs.has('b')).toBe(true);
  last.resolve({ ok: 2, total: 2 });
  await b;
  expect(ui.busy).toHaveBeenLastCalledWith(false);
  expect(ui.failed).toHaveBeenLastCalledWith(true);
  expect(ui.log).toHaveBeenLastCalledWith(expect.stringContaining('3/4'));
  vi.advanceTimersByTime(8000);
  expect(ui.log).toHaveBeenLastCalledWith('');
});

it('同时连点手动生图只请求一次，正文被编辑时回包失效，可再次生成', async () => {
  const { jobs, ui, rows } = setup();
  const pending = deferred<typeof reply>();
  vi.mocked(api.apiChatFallback).mockReturnValueOnce(pending.promise);
  const first = jobs.manualStoryImagesForMsg(1);
  await jobs.manualStoryImagesForMsg(1);
  expect(api.apiChatFallback).toHaveBeenCalledTimes(1);
  rows()[0].content = '海边的风';
  pending.resolve(reply);
  await first;
  expect(image.generateImage).not.toHaveBeenCalled();
  expect(ui.manual).toHaveBeenLastCalledWith(null);
  await jobs.manualStoryImagesForMsg(1);
  expect(rows()[0].images).toHaveLength(2);
  expect(rows()[0].content).toBe('海边的风');
});

it('换档后同号楼可立即重试，旧手动请求的 finally 不得释放新锁', async () => {
  const { jobs, ui, rows } = setup();
  const first = deferred<typeof reply>(), second = deferred<typeof reply>();
  vi.mocked(api.apiChatFallback).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const pending = jobs.manualStoryImagesForMsg(1);
  cancelBackground();
  jobs.resetImagePhases();
  const current = jobs.manualStoryImagesForMsg(1);
  first.resolve(reply);
  await pending;
  expect(ui.manual).toHaveBeenLastCalledWith(1);
  expect(ui.busy).toHaveBeenLastCalledWith(true);
  expect(rows()[0].images).toHaveLength(1);
  second.resolve(reply);
  await current;
  expect(rows()[0].images).toHaveLength(2);
});

it('重绘期间单击和双击不重复发出请求，旧图被替换则不覆盖，编辑弹窗不误关', async () => {
  const { jobs, ui, rows } = setup();
  const pending = deferred<string>();
  vi.mocked(image.generateImage).mockReturnValueOnce(pending.promise);
  jobs.openStoryPromptEdit(1, 0, '风车');
  const request = jobs.submitStoryPromptEdit('山');
  await jobs.regenerateStoryImage(1, 0);
  await jobs.submitStoryPromptEdit('河');
  expect(image.generateImage).toHaveBeenCalledTimes(1);
  rows()[0].images = [{ ...original, ts: 13, prompt: '日出' }];
  pending.resolve('迟到');
  await request;
  expect(rows()[0].images?.[0].prompt).toBe('日出');
  expect(ui.submitting).toHaveBeenLastCalledWith(false);
  expect(ui.editing).not.toHaveBeenCalledWith(null);
});

it('生成接口拒绝时允许重试，成功后保存新提示词并关闭编辑框', async () => {
  const { jobs, ui, rows } = setup();
  vi.mocked(image.generateImage).mockRejectedValueOnce(Error('网络中断'));
  jobs.openStoryPromptEdit(1, 0, '风车');
  await jobs.submitStoryPromptEdit('稻穗');
  expect(rows()[0].images?.[0]).toEqual(original);
  expect(ui.failed).toHaveBeenLastCalledWith(true);
  await jobs.submitStoryPromptEdit('稻田');
  expect(ui.editing).toHaveBeenLastCalledWith(null);
  expect(rows()[0].images?.[0]).toMatchObject({ prompt: '稻田', url: 'new' });
});

it('流式段落只发一次，不占用另一楼的生成额度', async () => {
  const { jobs, rows } = setup();
  const text = '风'.repeat(65) + '\n\n';
  jobs.maybeDispatchProgressiveImages(text, 1, captureBackground());
  jobs.maybeDispatchProgressiveImages(text + text, 1, captureBackground());
  await jobs.runStoryImagePhase('雨中', 3);
  await jobs.runStoryImagePhase(text, 1);
  expect(image.generateImage).toHaveBeenCalledTimes(2);
  expect(rows()[0].images).toHaveLength(2);
  expect(rows()[1].images).toHaveLength(1);
});

it('只停原流式输出时立即释放任务，迟到结果不阻挡原楼手动补图', async () => {
  const { jobs, rows, ui } = setup();
  const pending = deferred<typeof reply>();
  vi.mocked(api.apiChatFallback).mockReturnValueOnce(pending.promise);
  const controller = new AbortController();
  jobs.maybeDispatchProgressiveImages('风'.repeat(60) + '\n\n', 1, captureBackground(controller.signal));
  controller.abort();
  expect(ui.busy).toHaveBeenLastCalledWith(false);
  await jobs.manualStoryImagesForMsg(1);
  pending.resolve(reply);
  await jobs.runStoryImagePhase('旧正文', 1);
  expect(image.generateImage).toHaveBeenCalledTimes(1);
  expect(rows()[0].images).toHaveLength(2);
});

it('同名同编号新装备和已改外观、离场的角色不接收旧图', async () => {
  useNpc.getState().upsertNpc('C2', { name: '守卫', onScene: true, imageTags: 'guard' });
  usePlayer.getState().setProfile({ name: '旅人', appearance: '白发', imageTags: 'traveler' });
  useItems.setState({ items: [gear] });
  useImageGen.setState({ autoPortrait: true, autoEquipPlayer: true });
  const jobs = portraitJobs();
  const portraits = jobs.map(job => generatePortrait(job, 'openai', '', captureBackground()));
  const equipment = generateEquipment(equipmentJobs()[0], 'openai', '', captureBackground());
  useNpc.getState().upsertNpc('C2', { onScene: false });
  usePlayer.getState().setProfile({ appearance: '黑发' });
  useItems.setState({ items: [{ ...gear, addedAt: 5 }] });
  expect(await Promise.all(portraits)).toEqual([false, false]);
  expect(await equipment).toBe(false);
  expect(useItems.getState().items[0].image).toBeUndefined();
  expect(usePlayer.getState().profile.avatar).toBeFalsy();
  expect(useNpc.getState().npcs.C2.avatar).toBeUndefined();
});

it('裸提示词可保留前方段落锚点，每张图互不沿用', () => {
  expect(parseStoryPrompts('<anchor>晨</anchor><prompt>日出</prompt>\n<prompt>晚霞</prompt>'))
    .toEqual([{ anchor: '晨', prompt: '日出', nsfw: 'sfw' }, { anchor: '', prompt: '晚霞', nsfw: 'sfw' }]);
});
