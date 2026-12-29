import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { abortAllApiCalls } from '../apiChat';
import { generationLog } from '../generationDiagnostics';
import { requestMvuUpdate, type MvuRequest } from './request';
import { failureIssue } from './settlementGroups';

const settings = useSettings.getState();
const ep = { ...settings.api, apiKey: 'mock', modelId: 'test', baseUrl: 'https://example.invalid' };
const req = { prompt: '只提交变量', input: '过桥', apiChain: [ep] };
const story = '雾从河上漫起。';
const update = '{"更新":[{"op":"replace","path":"/世界/天气","value":"大雾"}]}';
const event = (delta: object, finish_reason?: string) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] });
const thought = event({ reasoning_content: '草稿不应执行' }) + '\r\n\r\n';
const success = () => Response.json({ choices: [{ message: { content: update }, finish_reason: 'stop' }] });
const answer = (request: MvuRequest = req, signal = new AbortController().signal) => requestMvuUpdate(request, story, signal);
const fetch = vi.fn();
function broken(first: string) {
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!first) return controller.error(new TypeError('interrupted'));
      controller.enqueue(new TextEncoder().encode(first));
      first = '';
    },
  }));
}

beforeEach(() => {
  useSettings.setState({ variableAutoRepair: false, apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
  vi.stubGlobal('fetch', fetch);
});

afterEach(() => {
  fetch.mockReset();
  vi.unstubAllGlobals();
  useSettings.setState(settings, true);
  generationLog.clear();
});

it.each([
  ['仅推理，无结束标记', () => new Response(thought.repeat(180))],
  ['推理在 content 内', () => new Response(event({ content: '<think>未完' }))],
  ['流式空白', () => new Response(event({ content: ' \n' }))],
  ['纯空 200', () => new Response(null)],
  ['空白 200', () => new Response('  \r\n')],
  ['仅结束事件', () => new Response(': ping\n\ndata: [DONE]')],
  ['首包后断流', () => broken('')],
  ['推理后断流', () => broken(thought)],
  ['空选择', () => Response.json({ choices: [] })],
  ['一次性空白', () => Response.json({ choices: [{ message: { content: null }, finish_reason: 'stop' }] })],
  ['一次性仅推理', () => Response.json({ choices: [{ message: { reasoning: '草稿不应执行' } }] })],
] as const)('%s 时关闭纠错也只补一次变量，沿用快照且不传递推理', async (_, first) => {
  fetch.mockResolvedValueOnce(first()).mockResolvedValueOnce(success());
  const result = await answer();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
  expect(fetch.mock.calls[1][1].body).toContain(story);
  expect(fetch.mock.calls[1][1].body).not.toContain('草稿不应执行');
  expect(result.update).toBe(update);
  expect(result.pending).toBeUndefined();
  expect(generationLog.snapshot().some(row => row.label === 'MVU · 空回复重试')).toBe(true);
  expect(JSON.stringify(generationLog.snapshot())).not.toContain('草稿不应执行');
  expect(useSettings.getState().variableAutoRepair).toBe(false);
});

it.each([
  ['拒答', () => new Response(event({ refusal: '拒答', content: '' }, 'stop'))],
  ['内容拦截', () => new Response(thought + event({}, 'content_filter') + '\ndata: [DONE]')],
  ['长度限制', () => new Response(thought + event({}, 'length'))],
  ['工具调用', () => new Response(event({ content: null, tool_calls: [{}] }))],
  ['上游错误', () => new Response(thought + 'data: {"error":{"message":"error"}}')],
  ['200 内嵌错误', () => Response.json({ choices: [], code: 429, message: 'limited' })],
  ['上游限流', () => new Response('', { status: 429 })],
  ['非协议文本', () => new Response('raw text')],
  ['正式指令后断流', () => broken(event({ content: '{"更新":[' }) + '\n')],
] as const)('%s 不当空答补取', async (_, first) => {
  fetch.mockResolvedValueOnce(first());
  expect((await answer()).pending).toBeTruthy();
  expect(fetch).toHaveBeenCalledOnce();
});

it('正式但无效的文本交给预检，不当作接口空答', async () => {
  fetch.mockResolvedValueOnce(new Response(event({ content: '没有变量块' })));
  expect((await answer()).update).toBe('没有变量块');
  expect(fetch).toHaveBeenCalledOnce();
});

it('第二次仍空保留待处理状态和诊断，不申请第三次，也不合成空补丁', async () => {
  fetch.mockResolvedValueOnce(new Response(null)).mockResolvedValueOnce(new Response(thought));
  const result = await answer();
  expect(result.update).toBe('');
  expect(result.pending).toContain('仅返回推理');
  expect(failureIssue(result.pending!).code).toBe('MVU-101');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('优先切备用，备用收到完整变量时不再附加一轮', async () => {
  fetch.mockResolvedValueOnce(new Response(thought)).mockResolvedValueOnce(success());
  expect((await answer({ ...req, apiChain: [ep, { ...ep, baseUrl: 'https://backup.invalid' }] })).update).toBe(update);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][0]).toContain('backup.invalid');
});

it('重算沿用原反馈，自动纠错开启也仅补一次', async () => {
  useSettings.setState({ variableAutoRepair: true });
  fetch.mockResolvedValueOnce(new Response(thought)).mockResolvedValueOnce(success());
  expect((await answer({ ...req, reroll: true, feedback: '核对天气' })).update).toBe(update);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][1].body).toContain('核对天气');
});

it.each([event({ content: update }), 'data: ' + JSON.stringify({ choices: [{ delta: { content: '' }, message: { content: update } }] })])(
  '无换行的最后一帧保留正式变量 %#', async last => {
    fetch.mockResolvedValueOnce(new Response(thought + last));
    expect((await answer()).update).toBe(update);
    expect(fetch).toHaveBeenCalledOnce();
  });

it.each([false, true])('取消请求不切备、不重试，全局停止 %s', async global => {
  const ctrl = new AbortController();
  fetch.mockImplementationOnce(async () => {
    if (global) abortAllApiCalls(); else ctrl.abort();
    return new Response(thought);
  });
  await expect(answer({ ...req, apiChain: [ep, ep] }, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).toHaveBeenCalledOnce();
});
