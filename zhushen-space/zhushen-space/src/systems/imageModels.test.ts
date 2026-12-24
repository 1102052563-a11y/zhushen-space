import { afterEach, expect, it, vi } from 'vitest';
import * as network from '../platform/network';
import { useImageGen } from '../store/imageGenStore';
import { generateImage } from './imageGen';
import { googleImage, googleRequest, imagesRequest, nativeGoogle } from './imageModels';

const orig = useImageGen.getState();
const g = { ...orig.gemini, apiKey: 'sample', corsProxy: '' };
const a = { ...orig.openai, apiKey: 'sample', corsProxy: '' };
const opts = { prompt: '晴空', refImages: ['data:image/webp;base64,dGVzdA=='] };
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
afterEach(() => { vi.restoreAllMocks(); useImageGen.setState(orig, true); });

it('Gemini 原生支持旧版官方地址并跳过思考图，参考图需要单独开启', async () => {
  const cfg = { ...g, baseUrl: g.baseUrl + '/openai/', resolution: '2K' };
  expect(nativeGoogle(cfg)).toBe(true);
  expect(googleRequest(cfg, opts).body.contents[0].parts).toEqual([{ text: opts.prompt }]);
  useImageGen.setState({ gemini: { ...cfg, sendRefs: true } });
  const request = vi.spyOn(network, 'modelFetch').mockResolvedValue(response({
    candidates: [{ content: { parts: [
      { thought: true, inlineData: { data: 'ignore' } }, { text: 'done' },
      { inlineData: { mimeType: 'image/webp', data: 'Zm9v' } },
    ] } }],
  }));
  expect(await generateImage('gemini', { ...opts, size: '832x1216' })).toBe('data:image/webp;base64,Zm9v');
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent');
  expect(init?.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'sample' });
  expect(JSON.parse(String(init?.body))).toEqual({
    contents: [{ role: 'user', parts: [{ text: '晴空' }, { inlineData: { mimeType: 'image/webp', data: 'dGVzdA==' } }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '2:3', imageSize: '2K' } },
  });
});

it('Gemini 在切换模型时不会把高分辨率误发给 Lite，支持两种返回键名与无图提示', () => {
  const cfg = { ...g, model: 'models/gemini-3.1-flash-lite-image', size: '16:9', resolution: '8K' };
  const req = googleRequest(cfg, opts);
  expect(req.url).toContain('/models/gemini-3.1-flash-lite-image:generateContent');
  expect(JSON.parse(JSON.stringify(req.body.generationConfig.imageConfig))).toEqual({ aspectRatio: '16:9' });
  expect(googleImage({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/jpeg', data: 'abc' } }] } }] })).toBe('data:image/jpeg;base64,abc');
  expect(() => googleImage({ promptFeedback: { blockReason: 'OTHER' } })).toThrow('OTHER');
  expect(() => googleRequest({ ...g, size: 'xx' }, opts)).toThrow('尺寸');
  expect(googleRequest({ ...g, model: 'gemini-nano-banana-2.1', resolution: '4K', size: '1:4' }, opts).body.generationConfig.imageConfig).toEqual({ aspectRatio: '1:4', imageSize: '4K' });
});

it('老 Imagen 和自定义 Gemini 中转默认沿用兼容协议，不受原生协议影响', async () => {
  expect(nativeGoogle({ ...g, model: 'imagen-3.0-generate-002' })).toBe(false);
  const third = { ...g, baseUrl: 'https://gateway.invalid/v1' };
  expect(nativeGoogle(third)).toBe(false);
  expect(nativeGoogle({ ...third, protocol: 'google' })).toBe(true);
  useImageGen.setState({ gemini: third });
  const request = vi.spyOn(network, 'modelFetch').mockResolvedValue(response({ data: [{ b64_json: 'QQ==' }] }));
  await generateImage('gemini', opts);
  expect(request.mock.calls[0][0]).toBe(third.baseUrl + '/images/generations');
  expect(request.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer sample' });
});

it('GPT Image 2.6 生成与参考图编辑走不同路径，原配置不启用图片上传', async () => {
  const cfg = { ...a, baseUrl: a.baseUrl + '/images/generations/', quality: 'max', complexity: 'medium' as const };
  const req = imagesRequest(cfg, opts, 'openai');
  expect(req.url).toBe(a.baseUrl + '/images/generations');
  expect(req.body).toEqual({ prompt: opts.prompt, model: 'gpt-image-2.6-flare', n: 1, size: '1024x1024', quality: 'max', complexity: 'medium' });
  useImageGen.setState({ openai: { ...cfg, model: 'gpt-image-2.6-sunburst', sendRefs: true } });
  const request = vi.spyOn(network, 'modelFetch').mockResolvedValue(response({ data: [{ b64_json: 'QQ==' }] }));
  expect(await generateImage('openai', opts)).toBe('data:image/png;base64,QQ==');
  expect(request.mock.calls[0][0]).toBe(a.baseUrl + '/images/edits');
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).images).toEqual([{ image_url: opts.refImages[0] }]);
  expect(imagesRequest({ ...cfg, model: 'gpt-image-2' }, opts, 'openai').body).not.toHaveProperty('complexity');
});

it('不支持的 GPT 尺寸和参考图在发出请求前拦下', async () => {
  useImageGen.setState({ openai: { ...a, sendRefs: true } });
  const request = vi.spyOn(network, 'modelFetch').mockRejectedValue(new Error('unexpected'));
  for (const size of ['1:2', '1025x1024', '1024x4096', '3072x3072', '512x512', '3200x800']) {
    await expect(generateImage('openai', { prompt: '云', size })).rejects.toThrow('尺寸');
  }
  await expect(generateImage('openai', { prompt: '云', refImages: ['bad'] })).rejects.toThrow('参考图');
  expect(request).not.toHaveBeenCalled();
});

it.each(['nai-diffusion-5-full','nai-diffusion-5-curated','nai-diffusion-4-5-full'])('NAI %s 始终携带正负结构，保留队列外配置', async model => {
  useImageGen.setState({ nai: { ...orig.nai, model, queueEnabled: false, negativePrompt: '', corsProxy: '', apiToken: 'sample', artistTags: '' } });
  const request = vi.spyOn(network, 'modelFetch').mockResolvedValue(response({ images: [{ image: 'QQ==' }] }));
  expect(await generateImage('nai', opts)).toBe('data:image/png;base64,QQ==');
  const body = JSON.parse(String(request.mock.calls[0][1]?.body));
  expect(body.model).toBe(model);
  expect(body.parameters).toMatchObject({
    params_version: model.startsWith('nai-diffusion-5') ? 4 : 3,
    v4_prompt: { caption: { base_caption: opts.prompt } },
    v4_negative_prompt: { caption: { base_caption: '' } },
  });
});
