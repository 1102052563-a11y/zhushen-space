import type { ImgService, OpenAIImgConfig } from '../store/imageGenStore';
import type { GenOpts } from './imageGen';

export const OPENAI_MODELS = [
  ['gpt-image-2.6-flare', '2.6 Flare · 日常配图'],
  ['gpt-image-2.6-sunburst', '2.6 Sunburst · 精细构图'],
  ['gpt-image-2.5-flare', '2.5 Flare'],
  ['gpt-image-2.5-sunburst', '2.5 Sunburst'],
  ['gpt-image-2', 'GPT Image 2'],
] as const;
export const GOOGLE_MODELS = [
  ['gemini-nano-banana-3', 'Nano Banana 3'],
  ['gemini-nano-banana-2.1', 'Nano Banana 2.1'],
  ['gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite · 1K'],
  ['gemini-3.1-flash-image', 'Nano Banana 2'],
  ['gemini-3-pro-image', 'Nano Banana Pro'],
  ['gemini-2.5-flash-image', 'Nano Banana'],
] as const;
export const NAI_MODELS = [
  ['nai-diffusion-5-full', 'V5 Full'], ['nai-diffusion-5-curated', 'V5 Curated'],
  ['nai-diffusion-4-5-full', 'V4.5 Full'], ['nai-diffusion-4-5-curated', 'V4.5 Curated'],
] as const;

export const advancedGptImage = (model: string) => /^gpt-image-2\.[56]-(flare|sunburst)(-|$)/i.test(model.trim());
export const geminiModel = (model: string) => model.trim().replace(/^models\//, '');
export function nativeGoogle(cfg: OpenAIImgConfig) {
  if (cfg.protocol === 'images') return false;
  if (cfg.protocol === 'google') return true;
  // 已保存的 Imagen 和第三方兼容地址继续走 Images API。
  return /^gemini-/i.test(geminiModel(cfg.model))
    && /^https:\/\/generativelanguage\.googleapis\.com(?:\/|$)/i.test(cfg.baseUrl.trim());
}
export function acceptsReferences(service: ImgService, cfg?: OpenAIImgConfig) {
  if (service === 'chatimg') return true;
  if (!cfg?.sendRefs) return false;
  if (service === 'gemini') return nativeGoogle(cfg);
  return service === 'openai' && /^gpt-image-/i.test(cfg.model.trim());
}

export const GOOGLE_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
export function googleSizes(model: string): string[] {
  if (/^gemini-2\.5-flash-image/i.test(geminiModel(model))) return [];
  if (/flash-lite-image/i.test(model)) return [];
  if (/nano-banana-3/i.test(model)) return ['1K', '2K', '4K', '8K'];
  return ['1K', '2K', '4K'];
}

export function googleRatios(model: string) {
  return /nano-banana-(3|2\.1)|3\.1-flash-image/i.test(model)
    ? [...GOOGLE_RATIOS, '1:4', '4:1', '1:8', '8:1'] : GOOGLE_RATIOS;
}

function googleRatio(size: string, model: string) {
  if (!size || size === 'auto') return undefined;
  const ratios = googleRatios(model);
  if (ratios.includes(size)) return size;
  // 正文和漫画以像素记录尺寸。转为最近的可用宽高比，不擅自增加分辨率。
  const dimensions = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(size);
  if (!dimensions || !+dimensions[1] || !+dimensions[2]) throw new Error('Gemini 尺寸请填写支持的宽高比或像素，如 3:4、832x1216。');
  const ratio = +dimensions[1] / +dimensions[2];
  const error = (value: string) => {
    const [w, h] = value.split(':').map(Number);
    return Math.abs(Math.log((w / h) / ratio));
  };
  return ratios.reduce((best, next) => error(next) < error(best) ? next : best);
}

function referenceParts(refs?: string[]) {
  return (refs ?? []).map(ref => {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(ref);
    if (!match || ref.length === match[0].length) throw new Error('参考图需为 PNG、JPEG 或 WebP，请更换参考图或关闭参考图发送。');
    return { inlineData: { mimeType: match[1], data: ref.slice(match[0].length) } };
  });
}

export function googleRequest(cfg: OpenAIImgConfig, opts: GenOpts) {
  const model = geminiModel(cfg.model);
  if (!/^[\w.-]+$/.test(model)) throw new Error('请填写 Gemini 模型 ID，例如 gemini-nano-banana-3。');
  let base = cfg.baseUrl.trim().replace(/\/+$/, '')
    .replace(/\/models(?:\/[^/]+:generateContent)?$/i, '').replace(/\/openai$/i, '');
  if (/^https:\/\/generativelanguage\.googleapis\.com$/i.test(base)) base += '/v1beta';
  const parts = referenceParts(cfg.sendRefs ? opts.refImages : undefined);
  const aspectRatio = googleRatio((opts.size || cfg.size || '').trim(), model);
  const sizes = googleSizes(model);
  const imageSize = sizes.includes(cfg.resolution ?? '') ? cfg.resolution : sizes[0];
  const generationConfig = {
    responseModalities: ['IMAGE'],
    ...((aspectRatio || imageSize) && { imageConfig: { aspectRatio, imageSize } }),
  };
  return {
    url: base + '/models/' + model + ':generateContent',
    body: { contents: [{ role: 'user', parts: [{ text: opts.prompt }, ...parts] }], generationConfig },
  };
}

type GooglePart = { thought?: boolean; inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } };
type GoogleReply = { candidates?: { finishReason?: string; content?: { parts?: GooglePart[] } }[]; promptFeedback?: { blockReason?: string } };
export function googleImage(data: GoogleReply): string {
  for (const candidate of data?.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (part.thought) continue;
      const bytes = part.inlineData?.data ?? part.inline_data?.data;
      const mime = part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? 'image/png';
      if (bytes && /^image\/(png|jpeg|webp)$/i.test(mime)) return 'data:' + mime + ';base64,' + bytes;
    }
  }
  const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
  throw new Error('Gemini 没有返回图片' + (reason ? '（' + reason + '）' : '，请确认当前模型支持出图。'));
}

export function imagesRequest(cfg: OpenAIImgConfig, opts: GenOpts, service: ImgService) {
  const model = cfg.model.trim();
  const modern = advancedGptImage(model);
  const requested = (opts.size || cfg.size || '1024x1024').trim().replace(/[×*X]/, 'x');
  // 切换到 Images 兼容地址时不把 Google 的比例当作像素尺寸发送。
  const size = service === 'gemini' && /^\d+:\d+$/.test(requested) ? '1024x1024' : requested;
  const quality = cfg.quality?.trim() || 'high';
  if (!model) throw new Error('请填写生图模型 ID。');
  if (modern) {
    if (size !== 'auto') {
      const [w, h] = size.split('x').map(Number);
      if (!/^\d+x\d+$/.test(size) || w % 16 || h % 16 || Math.max(w, h) > 3840 ||
          w * h < 655360 || w * h > 8294400 || Math.max(w, h) > 3 * Math.min(w, h)) {
        throw new Error('当前 GPT Image 尺寸无效。请用 auto、1024x1024、1024x1536 或 1536x1024。');
      }
    }
    if (!['low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(quality)) throw new Error('请检查 GPT Image 的质量选项。');
  }
  const edit = acceptsReferences(service, cfg) && !!opts.refImages?.length;
  const base = cfg.baseUrl.trim().replace(/\/+$/, '').replace(/\/images\/(generations|edits)$/i, '');
  const body: Record<string, unknown> = { model, prompt: opts.prompt, size, quality, n: 1 };
  if (modern && cfg.complexity) body.complexity = cfg.complexity;
  if (edit) {
    referenceParts(opts.refImages);
    body.images = opts.refImages!.map(image_url => ({ image_url }));
  }
  return { url: base + '/images/' + (edit ? 'edits' : 'generations'), body };
}
