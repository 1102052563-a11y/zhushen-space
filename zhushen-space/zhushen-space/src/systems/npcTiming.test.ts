import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { useApiDebugLog } from './apiDebugLog';
import { acquireApiSlot } from './apiThrottle';
import { generationLog } from './generationDiagnostics';
import { npcChatCompletion, petChatCompletion } from './npcEvolutionHelpers';

const endpoint = { ...useSettings.getState().api, baseUrl: 'https://mock.invalid', apiKey: 'fake', modelId: 'gemini-4c' };
const packet = (delta: object) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
const heartbeat = ': keep-alive\n\nevent: ping\ndata: {}\n' + packet({ role: 'assistant', content: '' }) +
  packet({ reasoning_content: ' ' }) + 'data: {"usage":{"completion_tokens":0}}\n\n';
const complete = packet({ content: '<state/>' }) + 'data: [DONE]\n\n';

function stream() {
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
  const fetch = vi.fn().mockResolvedValue(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
  vi.stubGlobal('fetch', fetch);
  return { fetch, emit(text: string) { source.enqueue(new TextEncoder().encode(text)); } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(useSettings, 'getState').mockReturnValue({ ...useSettings.getState(), apiRoutes: {}, npcDiaryApi: endpoint,
    apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
  const npc = useNpcEvo.getState(), pet = usePetEvo.getState();
  vi.spyOn(useNpcEvo, 'getState').mockReturnValue({ ...npc, npcUseSharedApi: false, npcApi: endpoint,
    settings: { ...npc.settings, scheduling: { ...npc.settings.scheduling, requestTimeout: 300 } } });
  vi.spyOn(usePetEvo, 'getState').mockReturnValue({ ...pet, petUseSharedApi: false, petApi: endpoint,
    settings: { ...pet.settings, scheduling: { ...pet.settings.scheduling, requestTimeout: 75 } } });
});
afterEach(() => {
  api.abortAllApiCalls();
  useApiDebugLog.getState().clear();
  generationLog.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['npc', 'group', 'gear'] as const)('%s 专属接口 HTTP 200 后心跳、空角色和用量均不能延长 300 秒首包等待', async task => {
  const { fetch, emit } = stream();
  const pending = expect(npcChatCompletion('规则', '正文', task)).rejects.toThrow(/首包超时.*300/);
  for (let i = 0; i < 5; i++) {
    emit(heartbeat);
    await vi.advanceTimersByTimeAsync(60000);
  }
  await pending;
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(['npc', 'pet'] as const)('%s 收到首段后沿用各自配置，连续空闲上限 120 秒，半截指令不交付', async task => {
  const { fetch, emit } = stream();
  const wait = task === 'npc' ? 120 : 75;
  const call = task === 'npc' ? npcChatCompletion('规则', '正文') : petChatCompletion('规则', '正文');
  const pending = expect(call).rejects.toThrow('连续 ' + wait + ' 秒无有效增量');
  emit(packet({ content: '<state>' }));
  await vi.advanceTimersByTimeAsync(60000);
  emit(heartbeat);
  await vi.advanceTimersByTimeAsync((wait - 60) * 1000);
  await pending;
  expect(fetch).toHaveBeenCalledOnce();
});

it('重点演化排队 155 秒不占首包时间，有效推理可以延续等待，最终只交付正式指令', async () => {
  const { fetch, emit } = stream();
  const release = await acquireApiSlot(1, 0);
  const pending = npcChatCompletion('规则', '正文', 'npc', undefined, undefined, 'NPC C2 重点演化');
  try {
    await vi.advanceTimersByTimeAsync(155000);
    expect(fetch).not.toHaveBeenCalled();
  } finally { release(); }
  emit(heartbeat);
  await vi.advanceTimersByTimeAsync(245000);
  emit(packet({ reasoning_content: '进度一' }));
  await vi.advanceTimersByTimeAsync(100000);
  emit(packet({ reasoning_content: '进度二' }));
  await vi.advanceTimersByTimeAsync(100000);
  emit(complete);
  await expect(pending).resolves.toBe('<state/>');
  expect(fetch).toHaveBeenCalledOnce();
});

it('重点演化持续推理也沿用变量总时限，单次接口请求不自行重发', async () => {
  const { fetch, emit } = stream();
  const pending = expect(npcChatCompletion('规则', '正文')).rejects.toThrow(/总时限.*仅收到推理/);
  for (let i = 0; i < 6; i++) {
    emit(packet({ reasoning_content: '推理中' }));
    await vi.advanceTimersByTimeAsync(80000);
  }
  await pending;
  expect(fetch).toHaveBeenCalledOnce();
});

it('观察、日记、窃听和主动培养保留原接口超时策略', async () => {
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content: '完成' });
  for (const task of ['observe', 'diary', 'eavesdrop'] as const) await npcChatCompletion('规则', '正文', task);
  await petChatCompletion('规则', '正文', 'petCultivation');
  expect(send.mock.calls.map(([, , options]) => [options?.firstByteTimeoutMs, options?.timeoutMs])).toEqual([
    [undefined, 300000], [undefined, 300000], [undefined, 300000], [undefined, 75000],
  ]);
});
