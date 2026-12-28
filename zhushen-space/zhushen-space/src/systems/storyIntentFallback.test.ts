import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import { useSettings } from '../store/settingsStore';
import { runAutoDice } from './autoDice';
import { generationLog, needsGenerationAttention, reportGenerationFailure } from './generationDiagnostics';

const initialDice = useDice.getState();
const action = '我向霜白砍价';
const api = { modelId: 'mock', apiKey: 'test-only', baseUrl: 'https://mock.test/v1', maxTokens: 400, temperature: .1, topP: 1 };
const response = (content: string) => Response.json({ choices: [{ message: { content } }] });
const timeout = (_url: unknown, opts?: RequestInit) => new Promise<Response>((_, reject) => {
  opts?.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
});
const fetch = vi.fn<typeof globalThis.fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(useSettings, 'getState').mockReturnValue({
    ...useSettings.getState(), api, textUseSharedApi: true, apiLibrary: [], apiRoutes: {},
    apiThrottle: { maxConcurrent: 4, minGapMs: 0 },
  });
  initialDice.setSettings({ enabled: true, autoMode: true, tabletop: false, mode: 'd20', judgeMode: 'ai' });
  generationLog.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetch.mockReset();
  generationLog.clear();
  useDice.setState(initialDice, true);
  localStorage.clear();
  sessionStorage.clear();
});

it('8 秒超时后实际使用本地检定，所有通知帧都不闪出失败提示，原始诊断仍在', async () => {
  vi.useFakeTimers();
  fetch.mockImplementationOnce(timeout);
  const attention: number[] = [];
  const unsubscribe = generationLog.subscribe(() => {
    attention.push(...generationLog.snapshot().filter(needsGenerationAttention).map(e => e.id));
  });
  try {
    const start = Date.now();
    const game = runAutoDice(action);
    await vi.advanceTimersByTimeAsync(8000);
    expect((await game)?.cards[0]).toMatchObject({ source: 'fallback', usedAI: false });
    expect(Date.now() - start).toBe(8000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(attention).toEqual([]);
    expect(generationLog.snapshot()).toMatchObject([{
      label: '剧情行动分类', ms: 8000, problem: '模型响应超时', recovered: true, localFallback: 'applied',
    }]);
  } finally { unsubscribe(); }
});

it('损坏的分类回复仍能看到原文，本地无需检定亦属接管', async () => {
  fetch.mockResolvedValueOnce(response('不合格式的分类'));
  expect(await runAutoDice('我原地等候')).toBeNull();
  expect(generationLog.snapshot()).toMatchObject([{
    stage: '校验', status: 200, reply: '不合格式的分类', localFallback: 'applied',
  }]);
  expect(generationLog.snapshot().some(needsGenerationAttention)).toBe(false);
});

it('并行同名请求、正文和变量失败各自保留，过期行动没有使用本地结果', async () => {
  fetch.mockResolvedValueOnce(response('本次错误格式')).mockResolvedValueOnce(response('过期错误格式'));
  let active = true;
  const good = runAutoDice(action);
  const stale = runAutoDice(action, () => active);
  active = false;
  for (const label of ['正文生成', '主角演化']) reportGenerationFailure({ label, error: '模型响应超时', stage: '接口' });
  expect((await good)?.cards[0].source).toBe('fallback');
  expect(await stale).toBeNull();
  const logs = generationLog.snapshot();
  expect(logs.filter(needsGenerationAttention).map(e => e.label).sort()).toEqual(['正文生成', '主角演化', '剧情行动分类'].sort());
  expect(logs.filter(e => e.localFallback === 'applied').map(e => e.reply)).toEqual(['本次错误格式']);
  expect(logs.find(e => e.reply === '过期错误格式')).toBeDefined();
  expect(logs.some(e => e.localFallback === 'pending')).toBe(false);
});

it('同一请求的备用接口返回有效分类时，记录为重试成功，不能标成使用本地规则', async () => {
  const ids = ['primary', 'backup'];
  vi.mocked(useSettings.getState).mockReturnValue({
    ...useSettings.getState(),
    apiLibrary: ids.map(id => ({ ...api, id, name: id, modelId: id, enabled: true })),
    apiRoutes: { dice: ids },
  });
  fetch.mockResolvedValueOnce(response(''))
    .mockResolvedValueOnce(response('{"intents":[]}'));
  expect(await runAutoDice(action)).toBeNull();
  expect(generationLog.snapshot()).toMatchObject([
    { model: 'backup', problem: '' }, { model: 'primary', recovered: true },
  ]);
  expect(generationLog.snapshot().some(e => e.localFallback || needsGenerationAttention(e))).toBe(false);
});

it('鉴权报错仍提示，成功响应不会产生回退标记', async () => {
  fetch.mockResolvedValueOnce(Response.json({ error: 'bad key' }, {status:401}))
    .mockResolvedValueOnce(response('{"intents":[]}'));
  expect((await runAutoDice(action))?.cards[0].source).toBe('fallback');
  expect(await runAutoDice(action)).toBeNull();
  expect(generationLog.snapshot().filter(needsGenerationAttention)).toMatchObject([{status:401}]);
  expect(generationLog.snapshot().some(e => e.localFallback)).toBe(false);
});
