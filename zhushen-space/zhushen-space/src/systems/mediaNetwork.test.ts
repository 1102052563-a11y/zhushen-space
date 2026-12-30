import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDesktop } from '../platform';
import { modelFetch } from '../platform/network';
import { DEFAULT_IMG_CORS_PROXY, imageProxyPatch, imageProxyValue, useImageGen } from '../store/imageGenStore';
import { useTts } from '../store/ttsStore';
import { generateImage } from './imageGen';
import { getDepthMap } from './depthMap';
import { isTtsSpeaking, speakLine, speakText, stopTts } from './tts';
import { generationLog } from './generationDiagnostics';

vi.mock('../platform', () => ({ isDesktop: vi.fn(() => true) }));
// 媒体测试不启动桌面数据库，使用测试环境独立的内存存储。
vi.mock('../platform/gameStorage', () => ({ gameStorage: localStorage }));
vi.mock('../platform/network', () => ({ modelFetch: vi.fn() }));
vi.mock('./apiChat', () => ({ gwProxyBase: () => 'https://gw.example/api/gw/proxy' }));
vi.mock('./depthLocal', () => ({ localDepth: vi.fn() }));

const request = vi.mocked(modelFetch);
const initialImage = useImageGen.getState();
const initialTts = useTts.getState();
const webProxy = 'https://zhushen-space.pages.dev/proxy';

beforeEach(() => {
  generationLog.clear();
  vi.mocked(isDesktop).mockReturnValue(true);
  request.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  stopTts();
  useImageGen.setState(initialImage);
  useTts.setState(initialTts);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('生图请求', () => {
  it('桌面导入网页设置不隐式启用 Pages 代理，用户仍可手动启用', () => {
    expect(DEFAULT_IMG_CORS_PROXY).toBe('');
    const imported = { ...initialImage.nai, corsProxy: webProxy };
    expect(imageProxyValue(imported)).toBe('');
    expect(imageProxyValue({ ...imported, ...imageProxyPatch(webProxy) })).toBe(webProxy);
    expect(imageProxyValue({ ...imported, corsProxy: 'https://custom.example' })).toBe('https://custom.example');
    vi.mocked(isDesktop).mockReturnValue(false);
    expect(imageProxyValue(imported)).toBe(webProxy);
  });

  it('下载图片时沿用取消信号，不转发接口密钥', async () => {
    useImageGen.getState().setOpenai({ baseUrl: 'https://api.example/v1', apiKey: 'test', corsProxy: webProxy });
    request.mockResolvedValueOnce(Response.json({ data: [{ url: 'https://img.example/file' }] }))
      .mockResolvedValueOnce(new Response('abc', { headers: { 'Content-Type': 'image/webp' } }));
    await expect(generateImage('openai', { prompt: '花' })).resolves.toBe('data:image/webp;base64,YWJj');
    const [[url, post], [downloadUrl, get]] = request.mock.calls;
    expect(url).toBe('https://api.example/v1/images/generations');
    expect(new Headers(post?.headers).get('authorization')).toBe('Bearer test');
    expect(downloadUrl).toBe('https://img.example/file');
    expect(get?.signal).toBe(post?.signal);
    expect(get?.headers).toBeUndefined();
    expect(generationLog.snapshot()).toMatchObject([{ label: '图片生成', media: true, reply: '', problem: '' }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/example|YWJj|花/);
  });

  it('读取实际 PNG 头尺寸，不保存提示词、调用标题、参考图和下载内容', async () => {
    useImageGen.getState().setChatImg({ baseUrl: 'https://api.example/v1', apiKey: '私密令牌' });
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    request.mockResolvedValueOnce(Response.json({ choices: [{ message: { images: [{ url: image }] } }] }));
    await generateImage('chatimg', { prompt: '私密要求', label: '私密称呼', size: '800x600', refImages: [image] });
    expect(generationLog.snapshot()[0].review?.join('')).toMatch(/参考图 1 张.*1 × 1 像素/);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/私密|example|iVBOR|800x600/);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body)).messages[0].content).toEqual([
      { type: 'text', text: '私密要求' }, { type: 'image_url', image_url: { url: image } },
    ]);
  });

  it('保留用户代理规则，报告下载端错误码', async () => {
    useImageGen.getState().setChatImg({ baseUrl: 'https://api.example/v1', apiKey: 'test', corsProxy: 'https://proxy.example' });
    request.mockResolvedValueOnce(Response.json({ choices: [{ message: { images: [{ url: 'https://img.example/file' }] } }] }))
      .mockResolvedValueOnce(Response.json({ message: '回显请求 https://img.example/abc' }, { status: 403 }));
    await expect(generateImage('chatimg', { prompt: '花' })).rejects.toThrow('403');
    expect(generationLog.snapshot()).toMatchObject([{ status: 403, reply: '', media: true }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/回显|example/);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      'https://proxy.example/api.example/v1/chat/completions', 'https://proxy.example/img.example/file',
    ]);
  });

  it('下载成功但图片为空时只在核对记录中标明失败，不改上层返回', async () => {
    useImageGen.getState().setOpenai({ baseUrl: 'https://api.example/v1', apiKey: 'private' });
    request.mockResolvedValueOnce(Response.json({ data: [{ url: 'https://img.example/file' }] }))
      .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'image/png' } }));
    await expect(generateImage('openai', { prompt: '蓝天' })).resolves.toBe('data:image/png;base64,');
    expect(generationLog.snapshot()).toMatchObject([{ stage: '校验', problem: '返回的图像数据为空。', media: true }]);
  });

  it('NAI 使用显式代理时保留 X-Upstream，拒绝时不自动重试', async () => {
    useImageGen.getState().setNai({ apiToken: 'test', corsProxy: 'https://proxy.example', queueEnabled: false });
    request.mockResolvedValueOnce(new Response('error', { status: 401 }));
    await expect(generateImage('nai', { prompt: '花' })).rejects.toThrow('401');
    expect(request).toHaveBeenCalledOnce();
    const [[url, init]] = request.mock.calls;
    expect(url).toBe('https://proxy.example');
    expect(new Headers(init?.headers).get('x-upstream')).toBe('https://image.novelai.net/ai/generate-image');
  });

  it('深度服务返回下载链接时，下载失败回退平面图', async () => {
    const depthUrl = 'http://localhost:8000/depth';
    useImageGen.setState({ depthProvider: 'gateway', depthUrl, depthKey: 'test' });
    request.mockResolvedValueOnce(Response.json({ url: 'https://img.example/depth' }))
      .mockResolvedValueOnce(new Response('', { status: 404 }));
    await expect(getDepthMap('data:image/png;base64,YWJj')).resolves.toBeNull();
    const [[url, post], [download, get]] = request.mock.calls;
    expect(url).toBe(depthUrl);
    expect(post?.body).toBe(JSON.stringify({ image: 'YWJj' }));
    expect(download).toBe('https://img.example/depth');
    expect(get?.headers).toBeUndefined();
    expect(generationLog.snapshot()).toMatchObject([{ label: '深度图 · 结果下载', media: true, status: 404 }]);
  });

  it('深度端点回显原图时保留原结果并在本地核对中标注', async () => {
    useImageGen.setState({ depthProvider: 'gateway', depthUrl: 'https://private.example/depth', depthKey: 'private' });
    const image = 'data:image/png;base64,YWJj';
    request.mockResolvedValueOnce(Response.json({ depth: image, model: 'private' }));
    await expect(getDepthMap(image)).resolves.toBe(image);
    expect(generationLog.snapshot()).toMatchObject([{ media: true, reply: '', review: expect.arrayContaining([expect.stringContaining('原图完全相同')]) }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/YWJj|private/);
  });

  it('ComfyUI 提交、轮询和取图统一直连', async () => {
    const base = 'http://127.0.0.1:8188';
    useImageGen.getState().setComfy({ apiUrl: base, workflowJson: '{}', pollIntervalMs: 250 });
    request.mockResolvedValueOnce(Response.json({ prompt_id: 'job' }))
      .mockResolvedValueOnce(Response.json({ job: { outputs: { node: { images: [{ filename: 'a b.png' }] } } } }))
      .mockResolvedValueOnce(new Response('abc', { headers: { 'Content-Type': 'image/png' } }));
    await expect(generateImage('comfy', { prompt: '花' })).resolves.toBe('data:image/png;base64,YWJj');
    expect(generationLog.snapshot()).toHaveLength(1);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      base + '/prompt', base + '/history/job', base + '/view?filename=a+b.png',
    ]);
  });
});

describe('朗读请求', () => {
  const decode = vi.fn(async () => ({}));
  beforeEach(() => {
    decode.mockClear();
    vi.stubGlobal('window', {
      AudioContext: class {
        decodeAudioData = decode;
        createBufferSource() {
          return { connect() {}, stop() {}, onended: () => {}, start() { this.onended(); } };
        }
      },
    });
  });

  it('云 TTS 仍走配置的统一入口', async () => {
    useTts.setState({ engine: 'cloud', cloudProvider: 'edge' });
    request.mockResolvedValue(new Response('audio'));
    await speakLine('你好');
    expect(generationLog.snapshot()).toMatchObject([{ label: '语音合成', media: true, problem: '', reply: '' }]);
    expect(request.mock.calls[0][0]).toBe('https://gw.example/api/gw/tts/speech');
    expect(decode).toHaveBeenCalledOnce();
  });

  it('多段语音合并为一条，按实际播放结束计数，异常不保存接口回显', async () => {
    useTts.setState({ engine: 'cloud', cloudProvider: 'edge', dialogueSplit: false });
    request.mockResolvedValueOnce(new Response('audio'))
      .mockResolvedValueOnce(Response.json({ error: '秘密台词 https://private.example/file' }, { status: 401 }))
      .mockResolvedValueOnce(new Response('audio'));
    await speakText('秘密台词'.repeat(100));
    expect(request).toHaveBeenCalledTimes(3);
    expect(generationLog.snapshot()).toMatchObject([{ label: '语音合成', media: true, status: 401, reply: '' }]);
    expect(generationLog.snapshot()[0].review?.join('')).toMatch(/共 3 段.*播放结束事件 2 段.*解码成功 2 段/);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/秘密台词|private|audio/);
  });

  it('本地 OpenAI 直连，停止后取消请求且不播放晚到的响应', async () => {
    useTts.setState({ engine: 'local', localProvider: 'openai', localOpenaiUrl: 'http://127.0.0.1:8000/v1' });
    request.mockResolvedValue(new Response('late'));
    const reading = speakLine('你好');
    const [[url, init]] = request.mock.calls;
    expect(url).toBe('http://127.0.0.1:8000/v1/audio/speech');
    stopTts();
    await reading;
    expect(init?.signal?.aborted).toBe(true);
    expect(isTtsSpeaking()).toBe(false);
    expect(decode).not.toHaveBeenCalled();
    expect(generationLog.snapshot()).toEqual([]);
  });

  it('GPT-SoVITS 切权重后从本地服务获取 WAV', async () => {
    useTts.setState({
      engine: 'local', localProvider: 'gptsovits', sovitsUrl: 'http://127.0.0.1:9880', sovitsStreaming: false,
      sovitsVoices: [{ id: 'v', label: 'v', refAudioPath: 'a.wav', promptLang: 'zh', promptText: '', gptWeights: 'a.ckpt' }],
    });
    request.mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(new Response('audio'));
    await speakLine('你好', 'v');
    expect(generationLog.snapshot()).toMatchObject([{ model: 'GPT-SoVITS', problem: '', reply: '' }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/你好|ckpt|wav|127\.0\.0/);
    expect(request.mock.calls[0][0]).toBe('http://127.0.0.1:9880/set_gpt_weights?weights_path=a.ckpt');
    expect(new URL(request.mock.calls[1][0]).searchParams.get('text')).toBe('你好');
    expect(decode).toHaveBeenCalledOnce();
  });
});
