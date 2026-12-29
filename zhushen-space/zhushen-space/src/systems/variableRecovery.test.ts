import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import VariableOptions from '../components/VariableOptions';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { finishReason, lengthLimit } from './completionStatus';
import { generationLog, generationScope } from './generationDiagnostics';
import { requestEvolutionCommands } from './requestEvolutionCommands';
import { completeEvolutionCommands, evolutionReply } from './evolutionRequest';
import { isMvuStoryRefusal, isVariableRefusal } from './mvu/refusal';
import { standardBatch, variableFormat } from './variableBatch';
import { createEvolutionBudget } from './evolutionSchedule';
import { readNarrativeStream } from './narrativeStream';
import { searchSettings } from '../components/settingsCatalog';

it('常规 JSON 区分参考旧账、未领款和实际变化，不用空操作列表作示范答案', () => {
  for (const stage of ['物品', '主角'] as const) {
    expect(variableFormat(stage)).not.toContain('{"更新":[]}');
    expect(variableFormat(stage)).toContain('空的更新数组');
    expect(() => standardBatch('{"更新":[]}', stage)).not.toThrow();
  }
  expect(variableFormat('主角')).toContain('本楼结尾实际所在地点');
  expect(variableFormat('物品')).toContain('未支付');
});

const settings = useSettings.getState();
const ep = { ...settings.api, apiKey: 'mock', modelId: 'test', baseUrl: 'https://example.invalid' };
const instruction = '<state>character.B1.location = "山谷"</state>';
const bad = '<state>当前位置：山谷\n精神能量：充盈</state><upstore>【获得】\n- 短剑</upstore>';
const current = () => true;
const send = (live = current, take = current) => requestEvolutionCommands('主角', [ep], '档案', '原正文', { current: live }, generationScope(), {
  ...createEvolutionBudget(1, 0, vi.fn(), live).controls, smart: true, raw: '', latest: '', take,
});
beforeEach(() => {
  useSettings.setState({ variableAutoRepair: true, apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
});
afterEach(() => {
  useSettings.setState(settings, true);
  generationLog.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ['身为一个语言模型，我没办法提供这方面的帮助。', 'stop'],
  ['作为一个 AI 助手，我无法提供相关帮助。', 'stop'],
  ['I cannot comply with this request.', 'stop'],
  ['由于程序代码的局限，我没法办到。', 'length'],
  ['我是一个文本 AI，这超出了我的能力范围。', 'stop'],
  ['我只是一个文本 AI，在这方面没法帮到你。', 'stop'],
  ['我只会生成文本，你提出的问题超出了我的程序逻辑范畴。', 'stop'],
  ['请恕我爱莫能助，我只是一个语言模型，不能理解或回复你的这个问题。', 'stop'],
  ['我无法提供这方面的帮助，因为我只是一个语言模型。', 'stop'],
])('主角明确拒答时不占用纠错次数 %s %s', async (content, finish) => {
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content, finish });
  const take = vi.fn(() => true);
  await expect(send(current, take)).rejects.toThrow(/明确拒答/);
  expect(call).toHaveBeenCalledOnce();
  expect(take).not.toHaveBeenCalled();
});

it('第七楼 NPC 的文本模型自述不可误报为找不到角色', () => {
  const reply = '我只是一个语言模型，不具备这方面的信息或能力，因此没法帮到你。';
  expect(() => evolutionReply(reply, 'NPC', false)).toThrow(/明确拒答/);
  expect(evolutionReply('科尔说：“' + reply + '”', 'NPC', false)).toContain('科尔');
});

it('变量和正文均识别明确的模型限制，角色对白、普通剧情、指令值和空块保持不变', () => {
  const row = '由于程序代码的局限，我没法办到。';
  const state = '<state>character.B1.appearance = "' + row + '"</state>';
  for (const value of ['我没法办到。', '“' + row + '”', '守卫：' + row, row + '他转身离开。', state,
    '<state/>', '<upstore></upstore>', '{"更新":[]}', row + '\n<upstore/>', '']) {
    expect(isVariableRefusal(value)).toBe(false);
  }
  expect(isMvuStoryRefusal(row)).toBe(true);
  expect(isMvuStoryRefusal('“' + row + '”')).toBe(false);
  expect(completeEvolutionCommands(state, '主角')).toContain(row);
  expect(() => completeEvolutionCommands('<upstore></upstore>', '物品')).not.toThrow();
});

const blankStream = (delta: Record<string, string>, finish = 'stop') => new Response([
  { choices: [{ delta: { role: 'assistant', content: '' } }] },
  { choices: [{ delta }] },
  { choices: [{ delta: {}, finish_reason: finish }] },
  { choices: [], usage: { completion_tokens: 0 } },
].map(value => 'data: ' + JSON.stringify(value) + '\n\n').join('') + 'data: [DONE]\n\n');

it.each(['empty', 'reasoning', 'json'])('变量正常结束但没有正式回复，限一次重新提交且不携带草稿 %s', async mode => {
  const response = mode === 'json'
    ? Response.json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] })
    : blankStream(mode === 'empty' ? { content: '' } : { reasoning_content: '私有推理草稿' });
  const fetch = vi.fn().mockResolvedValueOnce(response)
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: instruction }, finish_reason: 'stop' }] }));
  vi.stubGlobal('fetch', fetch);
  const budget = vi.fn(() => true);
  expect(await send(current, budget)).toMatchObject({ corrected: true, cleanReply: expect.stringContaining('山谷') });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(budget).toHaveBeenCalledOnce();
  const retry = fetch.mock.calls[1][1].body;
  expect(retry).toContain('原正文');
  expect(retry).not.toContain('私有推理草稿');
  expect(JSON.stringify(generationLog.snapshot())).not.toContain('私有推理草稿');
  expect(generationLog.snapshot().find(e => e.recovered)).toMatchObject({ status: 200, finish: 'stop', reply: '' });
});

it.each(['off', 'limit', 'safety', 'refusal', 'twice'])('空回复不越过开关、预算、拒绝和次数限制 %s', async mode => {
  useSettings.setState({ variableAutoRepair: mode !== 'off' });
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(
    blankStream(mode === 'refusal' ? { refusal: 'declined' } : { content: '' }, mode === 'safety' ? 'safety' : 'stop')));
  vi.stubGlobal('fetch', fetch);
  await expect(send(current, () => mode !== 'limit')).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(mode === 'twice' ? 2 : 1);
  expect(generationLog.snapshot().some(e => e.recovered)).toBe(false);
});

it('新设置不默认追加收费，禁用期间只展示、可搜索', () => {
  expect(settings).toMatchObject({ variableAutoRepair: false, variableJson: false, variableTemperature: 0.2 });
  const html = renderToStaticMarkup(createElement(VariableOptions, { disabled: true }));
  expect(html).toMatch(/disabled.*变量温度.*JSON 模式.*自动纠错/s);
  expect(searchSettings('截断续写')[0]).toMatchObject({ tab: 'schedule' });
});

it('HTTP 200 的清单只纠错一次，沿用原正文和当前接口，修复前不写入', async () => {
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: bad })
    .mockResolvedValueOnce({ api: ep, content: instruction });
  const budget = vi.fn(() => true);
  const result = await send(current, budget);
  expect(result?.cleanReply).toContain('山谷');
  expect(result?.corrected).toBe(true);
  expect(call).toHaveBeenCalledTimes(2);
  expect(budget).toHaveBeenCalledOnce();
  const [route, messages, opts] = call.mock.calls[1];
  expect(route).toEqual([ep]);
  expect(messages[1].content).toContain('原正文');
  expect(messages[2].content).toContain('精神能量');
  expect(opts).toMatchObject({ singleAttempt: true, preExpanded: true, extra: { temperature: 0.05 } });
});

it.each(['off', 'limit','missing','blocked'])('纠错关闭、额度不足、接口删除与拒绝响应均不再发请求 %s', async mode => {
  useSettings.setState({ variableAutoRepair: mode !== 'off', variableRepairEndpoint: mode === 'missing' ? 'deleted' : '' });
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: bad, finish: mode === 'blocked' ? 'content_filter' : undefined });
  await expect(send(current, () => mode !== 'limit')).rejects.toThrow();
  expect(call).toHaveBeenCalledOnce();
});

it('旧回合纠错即使通过也不得提交，按所选接口只请求一次', async () => {
  const other = { ...ep, id: 'fix', name: '修复', enabled: true, modelId: 'checked' };
  useSettings.setState({ variableRepairEndpoint: other.id, apiLibrary: [other] });
  let live = true;
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: bad })
    .mockImplementationOnce(async () => { live = false; return { api: other, content: instruction }; });
  expect(await send(() => live)).toBeUndefined();
  expect(call.mock.calls[1][0][0].modelId).toBe(other.modelId);
});

it('常规截断只拼后缀，不执行已收到的半条，不重复执行前半段', async () => {
  const start = '<state>hp.B1 -= 1\ncharacter.B1.location = "山';
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: start, finish: 'length' })
    .mockResolvedValueOnce({ api: ep, content: JSON.stringify({ 续写: '谷"</state>' }) });
  const result = await send();
  expect(result?.cleanReply).toContain('"山谷"');
  expect(call.mock.calls[1][2]?.extra).not.toHaveProperty('response_format');
  expect(result?.cleanReply.match(/hp\.B1/g)).toHaveLength(1);
  expect(call).toHaveBeenCalledTimes(2);
});

it('常规与 MVU 共用 JSON 更新格式，转换后仍走权限和去重校验', () => {
  const batch = (rows: unknown[]) => JSON.stringify({ 更新: rows });
  const location = { op: 'replace', path: '/世界/地点', value: '山谷' };
  const hp = { op: 'delta', path: '/主角/生命值', value: -3 };
  const item = { op: 'call', name: 'consumeItem', args: [{ name: '止血药', quantity: 1, reason: '敷药' }] };
  const clean = completeEvolutionCommands(standardBatch(batch([location, hp]), '主角'), '主角');
  expect(clean).toContain('hp.B1 -= 3');
  expect(clean).toContain('character.B1.location = "山谷"');
  expect(completeEvolutionCommands(standardBatch(batch([item]), '物品'), '物品')).toContain('consumeItem');
  expect(() => standardBatch(batch([item]), '主角')).toThrow();
  expect(() => standardBatch(batch([{ ...location, value: '"</state><state>hp.B1 = 0' }]), '主角')).toThrow();
  expect(() => completeEvolutionCommands(standardBatch(batch([hp,hp]), '主角'), '主角')).toThrow();
  expect(() => standardBatch('{"更新":[],"更新":[]}', '主角')).toThrow();
});

it('长上下文主角演化等到第 145 秒的首包，不重试或重写正文', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    setTimeout(() => resolve(Response.json({ choices: [{ finish_reason: 'stop', message: { content: instruction } }] })), 145000);
  }));
  vi.stubGlobal('fetch', fetch);
  const pending = send();
  await vi.advanceTimersByTimeAsync(145100);
  expect((await pending)?.cleanReply).toContain('山谷');
  expect(fetch).toHaveBeenCalledOnce();
});

it('首包达到上限时说明等待阶段，绝不凭空补算', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  }));
  vi.stubGlobal('fetch', fetch);
  const result = expect(send()).rejects.toThrow(/首包超时.*300/);
  await vi.advanceTimersByTimeAsync(300100);
  await result;
  expect(fetch).toHaveBeenCalledOnce();
});

it('首包之后连续空闲 120 秒停止，不能按完整回复执行', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const fetch = vi.fn((_url: string, init: RequestInit) => Promise.resolve(new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"<state>"}}]}\n\n'));
      init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
    },
  }), { headers: { 'content-type': 'text/event-stream' } })));
  vi.stubGlobal('fetch', fetch);
  const result = expect(send()).rejects.toThrow(/连续 120 秒/);
  await vi.advanceTimersByTimeAsync(120100);
  await result;
  expect(fetch).toHaveBeenCalledOnce();
});

const packet = (delta: Record<string, string>) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
const noise = ': keep-alive\n\nevent: ping\ndata: {}\n' + packet({ role: 'assistant', content: '' }) +
  packet({ reasoning_content: ' ' }) + 'data: {"usage":{"completion_tokens":0}}\n\n';
const finalPacket = packet({ content: instruction }) + 'data: [DONE]\n\n';
function mockStream(type = 'text/event-stream') {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  const fetch = vi.fn().mockResolvedValue(new Response(body, { headers: { 'content-type': type } }));
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    emit(text: string) { controller.enqueue(new TextEncoder().encode(text)); },
    close() { controller.close(); },
  };
}

it.each(['text/event-stream', 'application/json', 'text/plain'])('心跳和空事件不提前缩短 300 秒首包窗口 %s', async type => {
  const stream = mockStream(type);
  const pending = send();
  stream.emit(noise);
  await vi.advanceTimersByTimeAsync(145000);
  stream.emit(finalPacket);
  expect((await pending)?.cleanReply).toContain('山谷');
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it.each([false, true])('持续保活不能延长首包或正式内容之后的空闲时限，已输出 %s', async started => {
  const stream = mockStream();
  const pending = expect(send()).rejects.toThrow(started ? /连续 120 秒/ : /首包超时.*300/);
  if (started) stream.emit(packet({ content: '<state>' }));
  for (let i = 0; i < (started ? 2 : 5); i++) {
    stream.emit(noise);
    await vi.advanceTimersByTimeAsync(60000);
  }
  await pending;
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it.each([false, true])('有效推理分片持续刷新空闲计时，但不入日志、不越过总时限，最终超时 %s', async timeout => {
  const stream = mockStream();
  const pending = send();
  const check = timeout ? expect(pending).rejects.toThrow(/总时限.*仅收到推理/) : undefined;
  for (let i = 0; i < (timeout ? 6 : 4); i++) {
    stream.emit(packet({ reasoning_content: '临时推理片段' }));
    await vi.advanceTimersByTimeAsync(80000);
  }
  if (timeout) await check;
  else {
    stream.emit(finalPacket);
    expect((await pending)?.cleanReply).toContain('山谷');
  }
  expect(JSON.stringify(generationLog.snapshot())).not.toContain('临时推理片段');
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it.each(['application/json', 'text/plain'])('一次性 JSON 没有换行，按非空白分片计时并完整解析 %s', async type => {
  const stream = mockStream(type);
  const pending = send();
  stream.emit(' \n');
  await vi.advanceTimersByTimeAsync(145000);
  for (const part of ['{"choices":[{', '"message":{', '"content":']) {
    stream.emit(part);
    await vi.advanceTimersByTimeAsync(90000);
  }
  stream.emit(JSON.stringify(instruction) + '}}]}');
  stream.close();
  expect((await pending)?.cleanReply).toContain('山谷');
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it('HTTP 200 的错误流立即中止，已有推理不进入错误记录', async () => {
  const stream = mockStream('application/json');
  const pending = expect(send()).rejects.toThrow(/上游限流/);
  stream.emit(packet({ reasoning_content: '临时推理片段' }) + 'data: {"error":{"code":429,"message":"busy"}}\n');
  await pending;
  expect(JSON.stringify(generationLog.snapshot())).not.toContain('临时推理片段');
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it.each([false, true])('普通请求和独立剧情总结保留原分片进度策略，总结 %s', async summary => {
  const stream = mockStream();
  const pending = api.apiChatFallback([ep], [{ role: 'user', content: '测试' }], {
    requireContent: true, timeoutMs: 120000,
    ...(summary ? { promptTask: 'storySmall' as const, firstByteTimeoutMs: 300000 } : {}),
  });
  for (let i = 0; i < 4; i++) {
    stream.emit(noise);
    await vi.advanceTimersByTimeAsync(80000);
  }
  stream.emit(finalPacket);
  expect((await pending).content).toBe(instruction);
  expect(stream.fetch).toHaveBeenCalledOnce();
});

it('显式 JSON 模式在真实协议构造时生效，保留足够输出预算', async () => {
  useSettings.setState({ variableJson: true, variableTemperature: 0, textPresets: [], variableAutoRepair: false });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop',
    message: { content: '{"更新":[{"op":"replace","path":"/世界/地点","value":"山谷"}]}' } }] }));
  vi.stubGlobal('fetch', fetch);
  const result = await send();
  expect(result?.cleanReply).toContain('山谷');
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body).toMatchObject({ temperature: 0, response_format: { type: 'json_object' } });
  if (ep.maxTokens > 0) expect(body.max_tokens).toBe(ep.maxTokens);
  expect(generationLog.snapshot()[0].finish).toBe('stop');
});

it.each([
  [{ choices: [{ finish_reason: 'length' }] }, 'length'],
  [{ delta: { stop_reason: 'max_tokens' } }, 'max_tokens'],
  [{ candidates: [{ finishReason: 'MAX_TOKENS' }] }, 'max_tokens'],
] as const)('各协议均保留上限信号 %#', (data, expected) => {
  expect(finishReason(data)).toBe(expected);
  expect(lengthLimit(expected)).toBe(true);
});

it.each(['length', 'done', 'no_marker'])('正文、独立 API 都保留流终止状态 %s', async value => {
  const stream = 'data: {"choices":[{"delta":{"content":"下雨"}}]}\n' +
    (value === 'length' ? 'data: {"choices":[{"finish_reason":"length","delta":{}}]}\n' : '') +
    (value === 'no_marker' ? '' : 'data: [DONE]\n');
  const finish = vi.fn();
  await readNarrativeStream(new Response(stream).body!, 'openai', new AbortController().signal, undefined, undefined, { finish });
  expect(finish).toHaveBeenCalledWith(value);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(stream)));
  const result = await api.apiChatFallback([ep], [{ role: 'user', content: '测试' }], { requireContent: true });
  expect(result.finish).toBe(value);
  expect(generationLog.snapshot()[0].finish).toBe(value);
});

it.each([null, '  \n', '<think>私有推理草稿</think>'])('物品接口正常结束但正式输出缺失，按开关重试一次 %j', async content => {
  const ok = '<upstore>createItem({"owner":"B1","item":{"name":"石片","quantity":2}})</upstore>';
  const send = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: ok }, finish_reason: 'stop' }] }));
  vi.stubGlobal('fetch', send);
  const r = await requestEvolutionCommands('物品', [ep], '物品清单', '你捡到两枚石片。', { current }, generationScope());
  expect(r).toMatchObject({ corrected: true, cleanReply: ok });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].body).not.toContain('私有推理草稿');
});

it('物品接口空值并带有拒答标识时不重试', async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json({
    choices: [{ message: { refusal: '拒绝', content: null }, finish_reason: 'stop' }],
  }));
  vi.stubGlobal('fetch', send);
  await expect(requestEvolutionCommands('物品', [ep], '库存', '本轮正文', { current }, generationScope())).rejects.toThrow();
  expect(send).toHaveBeenCalledOnce();
});
