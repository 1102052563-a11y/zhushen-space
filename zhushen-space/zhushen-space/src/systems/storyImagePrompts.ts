import { generationScope } from './generationDiagnostics';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { requireImageService, useImageGen } from '../store/imageGenStore';
import { useMisc } from '../store/miscStore';
import { isTagService } from './imageTags';
import { storyMessages } from './storyPromptTemplates';
import { buildStoryRoster } from './imageDna';
import { apiChatFallback } from './apiChat';
import { appendStoryImages, type StoryTarget } from './imagePhases';
import { localImageContext, localImageEntries, stripLocalImages } from '../plugins/metheusRegex';
import type { ChatMessage } from './chatMessage';
import { pendingShots, type StorySpec } from './storyImagePlan';

export interface ImageResult { ok: number; total: number; error?: string }

export function parseStoryPrompts(reply: string) {
  const get = (s: string, tag: string) => (s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] ?? '').trim();
  const clean = (reply || '').trim();
  const looksTags = (t: string) => t.includes(',') && /\b(\d+\s*girls?|\d+\s*boys?|1other|multiple girls|multiple boys|solo|no humans|masterpiece|monster|creature|feral)\b/i.test(t);
  // ① 标准 <image> 块
  let arr = (clean.match(/<image>[\s\S]*?<\/image>/gi) ?? [])
    .map((b) => ({ anchor: get(b, 'anchor'), nsfw: get(b, 'nsfw_rating') || 'sfw', prompt: get(b, 'prompt') })).filter((s) => s.prompt);
  if (arr.length) return arr;
  // ② 裸 <prompt> 块（漏了 <image> 外壳，带可选 <anchor>/<nsfw_rating>）
  // 裸块的 anchor 位于 prompt 标签之前。逐段前移，避免后面的图沿用前一张的锚点。
  let start = 0;
  for (const match of clean.matchAll(/<prompt>[\s\S]*?<\/prompt>/gi)) {
    const end = match.index + match[0].length;
    const part = clean.slice(start, end);
    start = end;
    const prompt = get(part, 'prompt');
    if (prompt) arr.push({ anchor: get(part, 'anchor'), nsfw: get(part, 'nsfw_rating') || 'sfw', prompt });
  }
  if (arr.length) return arr;
  // ③ 预设原生「(Character N )Prompt: xxx」行
  arr = [...clean.matchAll(/(?:character\s*\d*\s*)?prompt\s*[:：]\s*([^\n<]{6,})/gi)]
    .map((m) => ({ anchor: '', nsfw: 'sfw', prompt: m[1].trim() })).filter((s) => s.prompt);
  if (arr.length) return arr;
  // ④ ``` 代码块里像 danbooru tags 的
  arr = [...clean.matchAll(/```[a-z]*\s*([\s\S]*?)```/gi)].map((m) => m[1].trim())
    .filter(looksTags).map((p) => ({ anchor: '', nsfw: 'sfw', prompt: p }));
  if (arr.length) return arr;
  // ⑤ 兜底：逐行像 danbooru tags（含 1girl/solo…+逗号）→ 当 prompt（救"给了标签但完全没套格式"）
  arr = clean.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)、])\s+/, '').trim())   // 只剥真正的列表符(- / 1. / 1))，别把 "1girl" 的 1 剥掉
    .filter((l) => l.length < 600 && !/[<>]/.test(l) && looksTags(l))
    .map((p) => ({ anchor: '', nsfw: 'sfw', prompt: p }));
  return arr;
}

/** 原文中的镜头直接交给本机。相同提示词的还原标记、已生成图与待补图共享一份计划。 */
function localStoryShots(text: string, count: number, row?: ChatMessage) {
  // 旧楼层的固化 HTML 可能也包含还原标记，只处理未固化的正文提示词。
  if (/ld-solidified|data-ld-hash/.test(text)) text = localImageContext(text);
  const entries = localImageEntries(text);
  if (!entries.length) return;
  const planned = new Set<string>();
  if (row) {
    for (const image of row.images ?? []) planned.add(image.prompt);
    for (const shot of pendingShots(row)) planned.add(shot.prompt);
  }
  const specs: StorySpec[] = [];
  const seen = new Set<string>();
  for (const { prompt, index } of entries) {
    const clean = prompt.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    if (seen.size > count) break;
    if (planned.has(clean)) continue;
    // 只取标签前的可见原文。相邻两个标签可以共用前一段锚点。
    const preceding = stripLocalImages(text.slice(0, index)).trimEnd();
    const anchor = preceding.slice(-50).split(/[\r\n<>]/).pop()?.trim() ?? '';
    specs.push({ prompt: clean, anchor, nsfw: 'sfw' });
  }
  return specs;
}

// 每个楼层、段落单独保存计数与诊断，交错返回时互不覆盖。
export async function generateStoryImages(narrative: string, count: number, target: StoryTarget,
  row?: ChatMessage, original = row?.raw): Promise<ImageResult> {
  const { current } = target;
  const empty = { ok: 0, total: count };
  if (!current()) return empty;
  const ig = useImageGen.getState();
  requireImageService(ig.storyService);
  if (ig.storyService === 'metheus') {
    const shots = localStoryShots(original ?? narrative, count, row);
    if (shots) {
      const ok = await appendStoryImages(target, shots, ig.storyService);
      return { ok, total: shots.length, error: ok < shots.length ? '已保留失败图片的提示词，可在本楼补图。' : undefined };
    }
  }
  narrative = stripLocalImages(narrative);
  const ss = useSettings.getState();
  const legacy = ss.textUseSharedApi ? ss.api : ss.textApi;
  const chain = resolveApiChain('image_story_llm', legacy);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
    return { ...empty, error: '请先在生图设置中配置正文提示词模型。' };
  }
  const M = useMisc.getState();
  const ctx = {
    story: narrative, count, charsFull: buildStoryRoster(narrative),
    time: M.worldTime || M.paradiseTime || '', location: M.worldName || '',
  };
  const tags = isTagService(ig.storyService);
  let msgs = storyMessages(tags ? ig.storyTemplate : ig.gptStoryTemplate, ctx, tags);
  if (tags && ig.storyFullPreset) {
    try {
      const mod = await import('./imagePromptPreset');
      if (!current()) return empty;
      const preset = mod.getImgPromptPreset();
      if (preset.entries.length) msgs = mod.buildImagePromptMessages(preset.entries, ctx);
    } catch (error) {
      // 在提词请求发出前才允许回到轻量模板，解析失败不自动再扣一次。
      console.warn('[StoryImg] 完整预设不可用，使用精简模板', error);
    }
  }
  if (!current()) return empty;
  let raw = '';
  const responseCheck = generationScope();
  try {
    const result = responseCheck.watch(await apiChatFallback(chain, msgs, { promptTask: tags ? 'storyImageTags' : 'storyImageNatural', rawLang: true, timeoutMs: 60000, signal: current.signal }));
    raw = result.content;
  } catch (error) {
    responseCheck.fail(error);
    if (current()) console.warn('[StoryImg] 提词请求失败', error);
  }
  if (!current()) return empty;
  const specs = ig.storyService === 'metheus'
    ? localStoryShots(raw, count) ?? parseStoryPrompts(raw) : parseStoryPrompts(raw);
  if (specs.length === 0) return { ...empty,
    error: raw ? '未解析到有效的配图提示词，请检查模型返回格式。' : '提示词模型未返回内容，请检查接口设置。',
  };
  const size = ig.storySize && ig.storySize !== 'inherit' ? ig.storySize : undefined;
  const ok = await appendStoryImages(target, specs.slice(0, count), ig.storyService, size);
  if (!current()) return empty;
  const reason = [];
  if (specs.length < count) reason.push(`${count - specs.length} 张未取得提示词，无法直接补图。`);
  if (ok < Math.min(count, specs.length)) reason.push('已保留失败图片的提示词，可在本楼补图。');
  return { ok, total: count, error: reason.join('') || undefined };
}
