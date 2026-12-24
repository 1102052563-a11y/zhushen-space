import { afterEach, expect, it, vi } from 'vitest';
import { migrateImageTemplates, useImageGen } from '../store/imageGenStore';
import { useSettings } from '../store/settingsStore';
import { captureBackground } from './backgroundTasks';
import { generateStoryImages } from './storyImagePrompts';
import * as api from './apiChat';
import * as image from './imageGen';
import { buildImagePromptMessages, getImgPromptPreset } from './imagePromptPreset';
import { storyMessages, TAG_STORY_TEMPLATE, NATURAL_STORY_TEMPLATE } from './storyPromptTemplates';

const sample = { story: '霜钟越过长桥，乌鸦飞向远处的海面。', charsFull: '雪理 · 雪色长发', time: '', location: '', count: 4 };
const initial = useImageGen.getState();
const settings = useSettings.getState();
afterEach(() => {
  vi.restoreAllMocks();
  useImageGen.setState(initial, true);
  useSettings.setState(settings, true);
});

it('默认模板精简，完整预设与精简模式的正文、名单都只发送一次', () => {
  const entries = getImgPromptPreset().entries;
  const plain = storyMessages(TAG_STORY_TEMPLATE, sample, true);
  const natural = storyMessages(NATURAL_STORY_TEMPLATE, sample, false);
  const full = buildImagePromptMessages(entries, sample);
  for (const messages of [plain, natural, full]) {
    const text = messages.map(m => m.content).join('');
    expect(text.split(sample.story)).toHaveLength(2);
    expect(text.split(sample.charsFull)).toHaveLength(2);
    expect(text).toContain('4 个 <image>');
    expect(text).not.toContain('${image_count}');
    if (messages !== full) expect(text.length).toBeLessThan(500);
  }
});

it('自定义模板与正文中的 $& 和占位符按原文保留，重复引用不会重复注入', () => {
  const template = '只画剪影 ${story_text} ${story_text} ${onscreen_characters_full} ${onscreen_characters_full}';
  const ctx = { ...sample, story: '$& ${image_count} {{上下文}}', charsFull: '霜 ${story_text}' };
  const msgs = storyMessages(template, ctx, false);
  expect(msgs.map(m => m.content).join('').split(ctx.story)).toHaveLength(2);
  expect(msgs[0].content).toContain(ctx.charsFull);
  expect(migrateImageTemplates({ storyTemplate: template }).storyTemplate).toBe(template);
});

it.each([false, true])('解析失败只提词一次，完整预设 %s', async storyFullPreset => {
  const endpoint = { ...settings.api, apiKey: 'test', model: 'test', baseUrl: 'https://example.invalid' };
  useSettings.setState({ api: endpoint, textUseSharedApi: true });
  useImageGen.setState({ storyService: 'nai', storyFullPreset });
  const prompt = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '缺少提示词', api: endpoint });
  const generate = vi.spyOn(image, 'generateImage').mockRejectedValue(new Error('unexpected'));
  const result = await generateStoryImages(sample.story, 4, { id: 1, current: captureBackground(), updateFloor: vi.fn() });
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
  expect(result.error).toContain('未解析');
});
