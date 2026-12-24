import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useImageGen } from '../store/imageGenStore';
import { cancelBackground, captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import * as image from './imageGen';
import { createImageGeneration } from './imageGeneration';
import { appendStoryImages } from './imagePhases';
import * as prompts from './storyImagePrompts';
import { pendingShots, type StoryImageAction } from './storyImagePlan';

const before = useImageGen.getState();
const specs = ['河面', '木筏', '日落', '流星'].map(prompt => ({ anchor: prompt, prompt, nsfw: 'sfw' }));
const original = { ...specs[0], ts: 1, url: 'lunhui-img:v1:old' };
const base: ChatMessage = { id: 7, role: 'assistant', content: '河面漂来木筏，日落后有流星。', images: [original] };

function setup(initial = base) {
  let rows = [initial];
  const ui = {
    log: vi.fn(), busy: vi.fn(), failed: vi.fn(), stories: vi.fn(),
    manual: vi.fn(), editing: vi.fn(), submitting: vi.fn(),
  };
  const updateFloor = (_id: number, change: (rows: ChatMessage[]) => ChatMessage[]) => { rows = change(rows); };
  const jobs = createImageGeneration({ rows: () => rows, updateFloor }, ui);
  const target = { id: 7, updateFloor, current: captureBackground() };
  const retry = (...ids: string[]): StoryImageAction => ({ kind: 'retry', ids });
  const run = (action: StoryImageAction) => jobs.manualStoryImagesForMsg(7, action);
  return { target, jobs, ui, retry, run, row: () => rows[0] };
}

beforeEach(() => {
  vi.useFakeTimers();
  useImageGen.setState({ storyService: 'openai', storySize: '1024x1024' });
  vi.spyOn(prompts, 'generateStoryImages');
  vi.spyOn(image, 'generateImage').mockRejectedValue(new Error('模拟接口断开'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cancelBackground();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useImageGen.setState(before, true);
});

it('中间失败的两张图在读档后分别补回原位，双击、过时按钮和已完成的镜头都不重复请求', async () => {
  const source = setup();
  const generate = vi.mocked(image.generateImage);
  generate.mockRejectedValueOnce(Error('失败')).mockResolvedValueOnce('完成');
  expect(await appendStoryImages(source.target, specs.slice(1), 'openai')).toBe(1);
  expect(source.row().images).toEqual([original, expect.objectContaining({ prompt: '日落', url: '完成' })]);
  const { retry, row, run, ui } = setup(JSON.parse(JSON.stringify(source.row())));
  const [first, last] = pendingShots(row());
  expect([first.before, last.before]).toEqual([1, 2]);
  generate.mockResolvedValue('补好');
  await Promise.all([run(retry(last.id)), run(retry(last.id))]);
  expect(pendingShots(row())).toEqual([first]);
  await run(retry(last.id, first.id, first.id));
  await run(retry(first.id));
  expect(row().images?.map(p => p.prompt)).toEqual(specs.map(s => s.prompt));
  expect(row().images?.map(p => p.url)).toEqual([original.url, '补好', '完成', '补好']);
  expect(row().pendingImages).toBeUndefined();
  expect(generate.mock.calls.map(([, opts]) => opts.prompt)).toEqual(['木筏', '日落', '流星', '流星', '木筏']);
  expect(prompts.generateStoryImages).not.toHaveBeenCalled();
  expect(ui.stories).toHaveBeenCalledWith(new Set([7]));
  expect(ui.stories).toHaveBeenLastCalledWith(new Set());
});

it('补齐多张时单张仍失败，保留这一条提示词，手动移除不发请求', async () => {
  const { target, retry, run, row, ui } = setup();
  const generate = vi.mocked(image.generateImage);
  await appendStoryImages(target, specs, 'openai');
  const ids = pendingShots(row()).map(p => p.id);
  generate.mockResolvedValueOnce('一').mockRejectedValueOnce(Error('失败')).mockResolvedValue('三');
  await run(retry(...ids));
  expect(pendingShots(row())).toEqual([{ ...specs[1], id: ids[1], before: 2 }]);
  expect(ui.failed).toHaveBeenLastCalledWith(true);
  const existing = row().images;
  await run({ kind: 'dismiss', id: ids[1] });
  expect(row().pendingImages).toBeUndefined();
  expect(row().images).toBe(existing);
  expect(generate).toHaveBeenCalledTimes(8);
  expect(prompts.generateStoryImages).not.toHaveBeenCalled();
});

it('停止前已保存所有提示词，取消后忽略迟到结果，剩余镜头可补画', async () => {
  const { target, row } = setup();
  const generate = vi.mocked(image.generateImage);
  generate.mockResolvedValueOnce('一').mockImplementationOnce(async () => {
    cancelBackground();
    return '已取消';
  });
  const pending = appendStoryImages(target, specs, 'openai');
  expect(pendingShots(row())).toHaveLength(4);
  expect(await pending).toBe(1);
  expect(row().images?.length).toBe(2);
  const { run, retry, row: resumed } = setup(row());
  generate.mockResolvedValue('续画');
  await run(retry(...pendingShots(row()).map(p => p.id)));
  expect(resumed().images?.map(p => p.url)).toEqual([original.url, '一', '续画', '续画', '续画']);
  expect(generate).toHaveBeenCalledTimes(5);
});

it.each(['切档', '编辑正文', '移除计划'])('补图期间%s，迟到结果不覆盖同号楼层', async mode => {
  const { target, row, retry, run } = setup();
  await appendStoryImages(target, specs, 'openai');
  const ids = pendingShots(row()).map(p => p.id);
  vi.mocked(image.generateImage).mockImplementation(async () => {
    if (mode === '切档') cancelBackground();
    if (mode === '编辑正文') row().content = '改后的正文';
    if (mode === '移除计划') delete row().pendingImages;
    return '迟到';
  });
  await run(retry(...ids));
  expect(row().images).toEqual([original]);
  expect(image.generateImage).toHaveBeenCalledTimes(5);
  expect(prompts.generateStoryImages).not.toHaveBeenCalled();
});
