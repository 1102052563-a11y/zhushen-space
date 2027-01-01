import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { anchorHash } from './turnFingerprint';
import { narrativeCheckpoints } from './narrativeCheckpoint';
import { runNarrativeGeneration, type NarrativeRequest } from './narrativeGeneration';
import * as transport from './narrativeRequest';
import { useReadingChoices } from './readingChoices';
import { NarrativeTimer } from './narrativeTiming';
import { TurnManager } from './turnManager';
import * as chat from './chatDb';
import { apiDebugLog } from './apiDebugLog';
import { generationLog } from './generationDiagnostics';
import { insertMvuPrompt } from './mvu/narrative';
import { storyRefusalReason } from './mvu/refusal';
import { projectMvuContext } from './mvu/context';
import { splitMvuRequest } from './mvu/request';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';

afterEach(() => { vi.restoreAllMocks(); });

// 固定本地回放。只记录发往传输层的消息长度和耗时，不输出正文或配置。
it('同档回放 · 随正文和独立更新各自的请求与可读时刻', async () => {
  const { useItems } = await import('../store/itemStore');
  const { useMisc } = await import('../store/miscStore');
  const { prepareMvuSettlement } = await import('./mvu/narrative');
  const { TurnSettlement } = await import('./turnSettlement');
  const original = [useItems, useMisc, useSettings].map(store => {
    const state = store.getState();
    return () => store.setState(state as never, true);
  });
  const input = '向守卫问路', text = '守卫指了指北面的山路。';
  const code = '<UpdateVariable><Analysis>OK</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  try {
    useItems.setState({ items: Array.from({ length: 60 }, (_, i) => ({ id: 'I_B1_' + (i + 1), name: '旧材料' + i,
      gradeDesc: '白色', category: '材料', addedAt: i, equipped: false, effect: '从北港带回的锻造原料。'.repeat(22), quantity: 3, tags: [] })) });
    useMisc.setState({ worldName: '北港', turnCount: 4 });
    for (const fullTurns of [100, 3, 0, 5]) for (const separate of [false, true]) {
      useSettings.setState({ mvuContext: { ...useSettings.getState().mvuContext, fullTurns } });
      const { session, request, read, run } = setup();
      const ep = { ...useSettings.getState().api, baseUrl: 'variable', apiKey: 'mock' };
      const start = performance.now();
      const clock = () => +(performance.now() - start).toFixed(2);
      let ready: number | undefined, first: number | undefined, complete = 0, variable = 0, sent = 0;
      const chars: number[] = [];
      const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, separate);
      const split = splitMvuRequest(messages, input, separate ? [ep] : undefined);
      Object.assign(request, { mvu: true, mvuOriginal: split.mvuOriginal, mvuInput: input, outMessages: split.story, mvuUpdate: split.mvuUpdate, useStream: false });
      vi.mocked(transport.sendNarrativeRequest).mockImplementationOnce(async opts => {
        sent = clock(); opts.timing.request(); chars.push(JSON.stringify(opts.outMessages).length);
        return { response: new Response('data'), protocol: 'openai', model: 'test' };
      });
      read.mockImplementationOnce(async () => {
        complete = clock();
        const reply = text + (separate ? '' : code);
        return { raw: reply, reply, aborted: false, usage: undefined };
      });
      vi.spyOn(api, 'apiChatFallback').mockImplementationOnce(async (_, rows) => {
        chars.push(JSON.stringify(rows).length);
        expect(session.rows().at(-1)?.content).toBe(text);
        return { content: code, api: ep };
      });
      const update = session.setMessages;
      session.setMessages = fn => { update(fn); if (session.rows().at(-1)?.content === text) first ??= clock(); };
      session.publish.mockImplementationOnce((parsed, _target, done) => {
        const mvu = prepareMvuSettlement(parsed.text, parsed.mvu!, input);
        expect(mvu.plan.pending).toBeUndefined();
        new TurnSettlement(4).apply(text, 'narrative', { mvu });
        variable = clock(); first ??= clock(); done(text);
        return text;
      });
      await run();
      ready = clock();
      expect(chars).toHaveLength(separate ? 2 : 1);
      expect(useItems.getState().items).toHaveLength(60);
      console.info('REPLAY', JSON.stringify({ fullTurns, separate, chars, sent, first, complete, variable, ready }));
      vi.restoreAllMocks();
    }
  } finally { original.forEach(restore => restore()); }
}, 30000);

function setup(retry = false) {
  let rows: ChatMessage[] = [{ id: 3, role: 'user', content: '向北' }];
  const anchor = { anchorId: 3, floorId: 4, turnCount: 2, presetName: '', draftKey: 'draft' };
  const request: NarrativeRequest = {
    ac: new AbortController(), apiChain: [], outMessages: [], useStream: true, prefilledOpenThink: false,
    narrateOnly: false, narrLogId: 10, timing: new NarrativeTimer(),
    checkpoint: retry ? {
      meta: { ...anchor, id: 'retry', revision: 2, updatedAt: 1 },
      snapshot: { ...anchor, schema: 1, userText: '向北', anchorHash: anchorHash(rows[0]),
        messages: [{ role: 'system', content: '规则' }], stream: true, prefilledOpenThink: false },
    } : undefined,
  };
  let pending = request.checkpoint?.meta.id;
  const session = {
    rows: () => rows, turn: () => 2, nextId: vi.fn(() => 4), pendingId: () => pending,
    pause: vi.fn(), beginCommit: vi.fn(), clearPending: vi.fn(() => { pending = undefined; }),
    setCanPauseNarrative: vi.fn(), setNarrativePhase: vi.fn(), setRawResponse: vi.fn(),
    setMessages: (fn: (value: ChatMessage[]) => ChatMessage[]) => { rows = fn(rows); },
    resetImages: vi.fn(), queueImages: vi.fn(), stopAutoAdvance: vi.fn(), filter: (text: string) => text,
    publish: vi.fn<Parameters<typeof runNarrativeGeneration>[1]['publish']>((parsed, _target, done) => {
      done(parsed.text);
      return parsed.text;
    }),
  };
  vi.spyOn(apiDebugLog, 'finish').mockImplementation(() => {});
  const flush = vi.spyOn(chat, 'flushChatWrites').mockResolvedValue(undefined);
  const finish = vi.spyOn(narrativeCheckpoints, 'finish').mockResolvedValue(undefined);
  const discard = vi.spyOn(narrativeCheckpoints, 'discard').mockResolvedValue(undefined);
  vi.spyOn(transport, 'sendNarrativeRequest').mockResolvedValue({
    response: new Response('data'), protocol: 'openai', model: 'test',
  });
  const read = vi.spyOn(transport, 'readNarrativeReply').mockImplementation(async (_, { preview }) => {
    preview?.('山路');
    preview?.('山路');
    return { raw: '山路尽头', reply: '山路尽头', aborted: false, usage: undefined };
  });
  return { request, session, flush, finish, discard, read, run: () => runNarrativeGeneration(request, session) };
}

it.each([false, true])('联合回合只发一次，正文请求带完整收尾要求，回包中的变化可结算，流式=%s', async useStream => {
  const { prepareMvuSettlement } = await import('./mvu/narrative');
  const { session, request, read, run } = setup();
  vi.mocked(transport.sendNarrativeRequest).mockRestore();
  read.mockRestore();
  const input = '走到北门';
  const story = '你走到了北门。';
  const code = '<UpdateVariable><Analysis>抵达北门。</Analysis><JSONPatch>' +
    '[{"op":"replace","path":"/世界/地点","value":"北门"}]</JSONPatch></UpdateVariable>';
  const messages = insertMvuPrompt([{ role: 'system', content: '按场景写作' }, { role: 'user', content: input }], input);
  const split = splitMvuRequest(messages, input);
  const ep = { ...useSettings.getState().api, baseUrl: 'https://example.invalid/v1', apiKey: 'mock', modelId: 'gemini-test' };
  Object.assign(request, { apiChain: [ep], mvu: true, mvuOriginal: split.mvuOriginal, mvuInput: input, outMessages: split.story, useStream });
  const send = vi.spyOn(api, 'fetchWithProxy').mockImplementation(async () => {
    if (!useStream) return Response.json({ choices: [{ message: { content: story + code } }] });
    const frames = [story, code.slice(0, 6), code.slice(6)].map(content =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n');
    return new Response(frames.join('') + 'data: [DONE]\n\n');
  });
  const update = vi.spyOn(api, 'apiChatFallback').mockRejectedValue(new Error('不能另发变量请求'));
  await run();
  expect(send).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  const sent = JSON.parse(String(send.mock.calls[0][1]?.body)).messages;
  expect(JSON.stringify(sent)).not.toContain('【生成前核对】');
  expect((await import('./generationDiagnostics')).generationLog.snapshot()[0].review?.join(' ')).toContain('随正文返回的 MVU');
  expect(sent.some((m: { content: string }) => m.content.includes('<status_current_variable>'))).toBe(true);
  expect(sent.at(-1).content).toContain('本轮待核对：');
  expect(sent.at(-1).content).toContain('insert /限时状态/-');
  expect(sent.at(-1).content).toContain('交易和转交按整笔记一次');
  expect(sent.at(-1).content).toMatch(/<\/task>[\s\S]*<UpdateVariable>[\s\S]*<Analysis>[\s\S]*<JSONPatch>[\s\S]*<\/JSONPatch>[\s\S]*<\/UpdateVariable>/);
  expect(split.story.at(-1)?.content).toBe(input);
  const parsed = session.publish.mock.calls[0][0];
  expect(parsed.text).toBe(story + code);
  const result = prepareMvuSettlement(parsed.text, parsed.mvu!, input);
  expect(result.plan.pending).toBeUndefined();
  expect(result.apply).toBeTypeOf('function');
});

it.each([
  ['推理期间断流', '', '', '', '仅收到推理'],
  ['正文期间断流', '山路尽头，', '', '山路尽头，', '连接中断'],
  ['行内思考期间断流', '<think>隐藏草稿', '', '', '连接中断'],
  ['行内思考后断流', '<think>隐藏草稿</think>山路', '', '山路', '连接中断'],
  ['仅推理后服务报错', '', '{"error":{"message":"服务暂不可用"}}', '', '服务暂不可用'],
  ['已有正文后服务报错', '山路', '{"error":"服务暂不可用"}', '山路', '服务暂不可用'],
  ['仅推理后正常结束', '', '[DONE]', '', '仅返回推理'],
  ['行内思考未闭合就结束', '<think>隐藏草稿', '[DONE]', '', '仅返回推理'],
  ['推理后收到服务错误原句', '', 'I encountered an error doing what you asked. Could you try again?',
    'I encountered an error doing what you asked. Could you try again?', '正文模型报告服务错误'],
])('%s，生成记录只保留正文，检查点可重试', async (_, content, end, reply, problem) => {
  const { run, read, session } = setup(true);
  read.mockRestore();
  const frame = (delta: object) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n';
  const frames = frame({ role: 'assistant' }) + frame({ reasoning_content: '隐藏草稿' })
    + ': heartbeat\nevent: message\ndata: {"内部字段"\n' + frame({ content: content || ' ' })
    + frame({ reasoning_content: '隐藏草稿' }) + (end ? 'data: ' + end + '\n' : '');
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode(frames)); },
    pull(controller) { controller.error(new Error('连接中断')); },
  });
  vi.mocked(transport.sendNarrativeRequest).mockResolvedValueOnce({
    response: new Response(body), protocol: 'openai', model: 'test',
  });
  await expect(run()).rejects.toThrow(problem);
  const event = generationLog.snapshot()[0];
  expect(event).toMatchObject({ status: 200, stage: '响应', reply, problem: expect.stringContaining(problem) });
  expect(JSON.stringify(event)).not.toMatch(/choices|reasoning_content|隐藏草稿|内部字段|heartbeat/);
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.pendingId()).toBe('retry');
});

it('MVU 中断重试沿用原提示词，流式半截和完整更新块均不进入气泡', async () => {
  const { run, session, read, request } = setup(true);
  const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '问路' }]);
  request.checkpoint!.snapshot.messages = messages;
  const raw = '越过山岭。<UpdateVariable><Analysis>No changes.</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  read.mockImplementationOnce(async (_, { preview }) => {
    for (const partial of ['越过山岭。<Upda', raw.slice(0, -31), raw]) {
      preview?.(partial);
      expect(session.rows().at(-1)?.content).toBe('越过山岭。');
    }
    return { raw, reply: raw, aborted: false, usage: undefined };
  });
  await run();
  expect(session.publish.mock.calls[0][0]).toMatchObject({ text: raw, mvu: { prompt: messages[1].content } });
});

it.each([true, false])('正文仅返回整句模型服务错误，保留回包和重试点，不发布或请求变量，独立 MVU=%s', async mvu => {
  const { run, session, read, request, finish, discard } = setup(true);
  if (mvu) {
    const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '向北' }], '向北', true);
    const ep = { ...useSettings.getState().api, baseUrl: 'variable', apiKey: 'mock' };
    const split = splitMvuRequest(messages, '向北', [ep]);
    request.checkpoint!.snapshot.messages = messages;
    request.outMessages = split.story;
    request.mvu = true;
    request.mvuUpdate = split.mvuUpdate;
  }
  const variable = vi.spyOn(api, 'apiChatFallback').mockRejectedValue(Error('意外的变量请求'));
  const reply = 'I encountered an error doing what you asked. Could you try again?';
  read.mockResolvedValueOnce({ raw: reply, reply, aborted: false, usage: undefined });
  await expect(run()).rejects.toThrow('正文模型报告服务错误');
  expect(generationLog.snapshot()[0]).toMatchObject({ label: '正文生成', stage: '响应', reply, status: 200 });
  expect(variable).not.toHaveBeenCalled();
  expect(session.beginCommit).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.pendingId()).toBe('retry');
  expect(finish).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});

it.each([true, false])('MVU 拒答保留原回复和重试点，成功重试后只结算一次，独立请求 %s', async separate => {
  const { run, session, read, request, finish, discard } = setup(true);
  const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '向北' }], '向北', separate);
  request.checkpoint!.snapshot.messages = messages;
  const ep = { ...useSettings.getState().api, baseUrl: 'variable', apiKey: 'test-only' };
  const split = splitMvuRequest(messages, '向北', separate ? [ep] : undefined);
  request.outMessages = split.story;
  request.mvu = true;
  request.mvuUpdate = split.mvuUpdate;
  const code = '<UpdateVariable><Analysis>OK</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  const variable = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code, api: ep });
  const refusal = '抱歉，我无法回应这个请求或按此设定生成内容。';
  read.mockImplementationOnce(async (_, { preview }) => {
    preview?.(refusal);
    return { raw: refusal, reply: refusal, aborted: false, usage: undefined };
  });
  await expect(run()).rejects.toThrow(storyRefusalReason);
  expect(generationLog.snapshot()[0]).toMatchObject({
    label: '正文生成', stage: '响应', reply: refusal, problem: expect.stringContaining('未另行请求变量'),
  });
  expect(variable).not.toHaveBeenCalled();
  expect(session.beginCommit).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.pendingId()).toBe('retry');
  expect(finish).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  const raw = '山路尽头。' + (separate ? '' : code);
  read.mockResolvedValueOnce({ raw, reply: raw, aborted: false, usage: undefined });
  await expect(run()).resolves.toBe(raw);
  expect(variable).toHaveBeenCalledTimes(separate ? 1 : 0);
  expect(session.publish).toHaveBeenCalledOnce();
  expect(session.pendingId()).toBeUndefined();
  expect(finish).toHaveBeenCalledOnce();
});

const entryOnly = [
  '> **【时间结算块｜固定放开头】**', '> 投放时间：小镇 第一日 10:00',
  '> 所属乐园：天启乐园', '> 任务期限（本世界绝对时刻）：第三日 10:00｜剩余两日',
  '> （临界：无）', '', '---', '', '### 【📜天启终端】', '', '- **所属归属**：天启乐园（契约者人数：2名）',
].join('\n');

it.each(['常规','联合','独立'])('%s 入场仅投放栏，200 stop 也不触发变量或结算，原检查点补到短正文可重试一次', async mode => {
  const { run, session, read, request, finish, discard } = setup(true);
  const action = '【进入世界：小镇】\n主线任务：守住渡口。';
  const row = session.rows()[0];
  row.content = action;
  const snapshot = request.checkpoint!.snapshot;
  snapshot.userText = action;
  snapshot.anchorHash = anchorHash(row);
  const separate = mode === '独立';
  const ep = { ...useSettings.getState().api, baseUrl:'variable', apiKey:'mock' };
  if (mode !== '常规') {
    const messages = insertMvuPrompt([{role:'system',content:'规则'},{role:'user',content:action}],action,separate);
    const split = splitMvuRequest(messages,action,separate ? [ep] : undefined);
    snapshot.messages = messages;
    Object.assign(request,{mvu:true, mvuUpdate:split.mvuUpdate, outMessages:split.story});
  }
  request.useStream = !separate;
  const code = '<UpdateVariable><Analysis>无变化。</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  const variable = vi.spyOn(api,'apiChatFallback').mockResolvedValue({content:code,api:ep});
  const reply = entryOnly + (mode === '联合' ? '\n' + code : '');
  read.mockImplementationOnce(async (_, options) => {
    options.preview?.(reply);
    options.finish?.('stop');
    return {raw:reply,reply,aborted:false,usage:undefined};
  });
  await expect(run()).rejects.toThrow('入场正文未完成');
  expect(generationLog.snapshot()[0]).toMatchObject({stage:'响应',status:200,problem:expect.stringContaining('入场正文未完成')});
  expect(variable).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.pendingId()).toBe('retry');
  expect(finish).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  const raw = entryOnly + '\n雨停了。' + (mode === '联合' ? '\n'+code : '');
  read.mockResolvedValueOnce({raw,reply:raw,aborted:false,usage:undefined});
  await run();
  expect(variable).toHaveBeenCalledTimes(separate ? 1 : 0);
  expect(session.publish).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledOnce();
});

it('无检查点时入场失败收回临时楼层，普通问答仍能显示相同的表头',async() => {
  const {run, session, request, read} = setup();
  request.mvuInput = '【进入世界：小镇】';
  const reply = entryOnly + '\n<state>乐园币 += 1</state>';
  read.mockImplementationOnce(async (_, {preview}) => {
    preview?.(reply);
    return {raw:reply,reply,aborted:false,usage:undefined};
  });
  await expect(run()).rejects.toThrow('入场正文未完成');
  expect(session.rows().map(r=>r.role)).toEqual(['user']);
  request.mvuInput = '请展示上次【进入世界：小镇】的投放信息。';
  read.mockResolvedValueOnce({raw:entryOnly,reply:entryOnly,aborted:false,usage:undefined});
  await expect(run()).resolves.toBe(entryOnly);
});

it.each(['success', 'failed', 'cancel', 'nonstream'] as const)('独立 MVU 等正文完成才发变量请求，不带旧楼或正文里的代码 %s', async outcome => {
  const { run, session, read, request, finish } = setup(true);
  const messages = insertMvuPrompt([{ role: 'system', content: '旧楼' }, { role: 'user', content: '向北' }], '向北', true);
  request.checkpoint!.snapshot.messages = messages;
  const ep = { ...useSettings.getState().api, baseUrl: 'variable', apiKey: 'test-only' };
  const split = splitMvuRequest(messages, '向北', [ep]);
  request.outMessages = split.story;
  request.mvu = true;
  request.mvuUpdate = split.mvuUpdate;
  if (outcome === 'nonstream') request.useStream = false;
  expect(split.story[1].content).toContain('<status_current_variable>');
  expect(split.story[1].content).not.toContain('JSONPatch');
  const code = '<UpdateVariable><Analysis>OK</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  const raw = '<think>草稿</think>越过山岭。<UpdateVariable>误出</UpdateVariable>';
  read.mockImplementationOnce(async (_, { preview }) => {
    preview?.('越过');
    return { raw, reply: raw, aborted: false, usage: undefined };
  });
  let beforeVariable = '';
  const variable = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    beforeVariable = session.rows().at(-1)?.content ?? '';
    expect(finish).not.toHaveBeenCalled();
    if (outcome === 'failed') throw Error('HTTP 401 test-only');
    if (outcome === 'cancel') request.ac.abort();
    return { content: code, api: ep };
  });
  if (outcome === 'cancel') {
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(session.publish).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    return;
  }
  await run();
  // 结算保留完整快照，独立接口只接收结合已完成正文选出的变量和规则。
  expect(beforeVariable.trim()).toBe('越过山岭。');
  const baseline = split.mvuUpdate!.baseline!;
  const view = projectMvuContext(baseline, '向北', '越过山岭。', '独立更新', baseline.context);
  const header = messages[1].content.split('---\n<status_current_variable>')[0];
  expect(header).toContain('【MVU 独立更新');
  expect(view.prompt).toContain('<status_current_variable>');
  expect(view.prompt).toContain('变量更新规则:');
  expect(variable).toHaveBeenCalledExactlyOnceWith([ep], expect.arrayContaining([
    { role: 'system', content: '<additional_information>\n' + header + view.prompt + '\n</additional_information>' },
    { role: 'user', content: '<past_observe>\n' + JSON.stringify({ 玩家行动: '向北', 本轮正文: '越过山岭。' }) + '\n</past_observe>' },
  ]), expect.objectContaining({ requireContent: true, preExpanded: true, signal: request.ac.signal }));
  expect(transport.sendNarrativeRequest).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledOnce();
  const { mvu } = session.publish.mock.calls[0][0];
  expect(mvu?.prompt).toBe(messages[1].content);
  expect(variable.mock.calls[0][1].map(row => row.content).join('\n')).not.toMatch(/旧楼|草稿|误出/);
  expect(mvu?.update).toBe(outcome === 'failed' ? '' : code);
  expect(mvu?.pending).toBe(outcome === 'failed' ? '独立 MVU 接口未返回有效内容（HTTP 401）' : undefined);
});

it('候选栏闭合时可先读，结算前不进消息档案，完成后撤下预览',async()=>{
  const {run,session,read}=setup();
  const action='主角 | 调查 | DC 12 | 普通 | 寻找水源';
  const head='你到达了山顶。<dnd-check>'+action;
  const raw=head+'</dnd-check>';
  read.mockImplementationOnce(async(_, {preview})=>{
    preview?.(head);
    expect(useReadingChoices.getState().current).toBeUndefined();
    preview?.(raw);
    expect(useReadingChoices.getState().current?.choices).toEqual([action]);
    expect(session.rows().at(-1)?.dndChoices).toBeUndefined();
    expect(session.publish).not.toHaveBeenCalled();
    return {raw,reply:raw,aborted:false,usage:undefined};
  });
  await run();
  expect(session.publish).toHaveBeenCalledTimes(1);
  expect(useReadingChoices.getState().current).toBeUndefined();
});

it('C5 迟到的旧回复不能释放新任务的阶段和暂停锁', async () => {
  const { request, session, run, read } = setup(true);
  let active = true;
  request.current = () => active;
  read.mockImplementationOnce(async () => {
    active = false;
    session.setCanPauseNarrative.mockClear();
    session.setNarrativePhase.mockClear();
    return { raw: '旧行动结束。', reply: '旧行动结束。', aborted: false, usage: undefined };
  });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(session.setCanPauseNarrative).not.toHaveBeenCalled();
  expect(session.setNarrativePhase).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
});

it.each([false,true])('回忆上游报告量与正文严重不符时，撤销异常预览、保留输入且不再发起 MVU，检查点=%s',async retry=>{
  const settings=useSettings.getState();
  const {request,session,read,run,finish,discard}=setup(retry);
  const ep={...settings.api,baseUrl:'variable',apiKey:'mock'};
  const action='只回忆，不发生交易。';
  const split=splitMvuRequest(insertMvuPrompt([{role:'system',content:'冒险'},{role:'user',content:action}],action,true),action,[ep]);
  Object.assign(request,{mvu:true,mvuInput:action,mvuOriginal:split.mvuOriginal,outMessages:split.story,mvuUpdate:split.mvuUpdate});
  const send=vi.mocked(transport.sendNarrativeRequest);
  send.mockResolvedValueOnce({response:new Response('data'),protocol:'openai',model:'[aistudio]gemini-4-hydrogen'});
  const rows=session.rows();
  const variable=vi.spyOn(api,'apiChatFallback');
  read.mockImplementationOnce(async (_t,{preview})=>{
    const reply='空'.repeat(28);preview?.(reply);
    return {raw:reply,reply,aborted:false,usage:{textOutput:3023,completion:8120,reasoning:5097}};
  });
  try {
    useSettings.setState({forceNarrativeThinking:false,skipNarrativeThinking:false,storyConfig:{...settings.storyConfig,mode:'local',continuity:true,lightRecall:true}});
    await expect(run()).rejects.toThrow('实际收到的短回复');
    expect(send).toHaveBeenCalledTimes(1);
    expect(session.rows()).toEqual(rows);
    expect(session.publish).not.toHaveBeenCalled();
    expect(variable).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();expect(discard).not.toHaveBeenCalled();
    expect(session.pendingId()).toBe(retry?'retry':undefined);
  } finally {useSettings.setState(settings,true);}
});

it('C5 非流式独立更新在正文可读后取消，丢弃未提交临时楼层', async () => {
  const { request, session, read, run } = setup();
  const ep = { ...useSettings.getState().api, baseUrl: 'variable', apiKey: 'mock' };
  const split = splitMvuRequest(insertMvuPrompt([{ role: 'system', content: '冒险' }, { role: 'user', content: '向北' }], '向北', true), '向北', [ep]);
  Object.assign(request, { mvu: true, mvuOriginal: split.mvuOriginal, outMessages: split.story, mvuUpdate: split.mvuUpdate, useStream: false });
  const raw = '<think>不显示</think>山脚下是村庄。<UpdateVariable>误出</UpdateVariable>';
  read.mockResolvedValueOnce({ raw, reply: raw, aborted: false, usage: undefined });
  const rows = session.rows();
  const variable = vi.spyOn(api, 'apiChatFallback').mockImplementationOnce(async () => {
    expect(session.rows().map(m => m.content)).toEqual(['向北', '山脚下是村庄。']);
    request.ac.abort();
    throw new DOMException('已停止', 'AbortError');
  });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(variable).toHaveBeenCalledOnce();
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.rows()).toEqual(rows);
});

it('同号回退后迟到的流式预览和正式结果均失效', async () => {
  const { run, session, read, request } = setup();
  let live = true;
  request.current = () => live;
  read.mockImplementationOnce(async (_, { preview }) => {
    live = false;
    preview?.('迟到的旧楼层');
    return { raw: '旧正文', reply: '旧正文', aborted: false, usage: undefined };
  });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(session.queueImages).not.toHaveBeenCalled();
  expect(session.rows().at(-1)?.content).not.toContain('旧楼层');
  expect(session.publish).not.toHaveBeenCalled();
});

it('检查点确认落盘期间切换进度，不会清除其他回合的检查点或发布旧正文', async () => {
  const { run, session, finish, request } = setup(true);
  let live = true;
  request.current = () => live;
  finish.mockImplementationOnce(async () => { live = false; });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(session.clearPending).not.toHaveBeenCalled();
  expect(session.stopAutoAdvance).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
});

it('普通流式只派发内容有变化的预览，成稿只结算一次', async () => {
  const { run, session } = setup();
  expect(await run()).toBe('山路尽头');
  expect(session.queueImages).toHaveBeenCalledOnce();
  expect(session.publish).toHaveBeenCalledOnce();
  expect(session.publish.mock.calls[0][1].ownsPreview?.(session.rows()[1])).toBe(true);
  expect(session.setNarrativePhase).toHaveBeenLastCalledWith('');
});

it('联机分支只返回正文，不落楼层也不触发图片或正式结算', async () => {
  const { run, session, request } = setup();
  request.narrateOnly = true;
  expect(await run()).toBe('山路尽头');
  expect(session.rows()).toHaveLength(1);
  expect(session.queueImages).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
});

it('检查点恢复先写对话再核销票据，复用原楼层，不派发逐段图片', async () => {
  const { run, session, flush, finish } = setup(true);
  await run();
  expect(flush).toHaveBeenCalledBefore(session.beginCommit);
  expect(session.beginCommit).toHaveBeenCalledBefore(finish);
  expect(finish).toHaveBeenCalledBefore(session.clearPending);
  expect(session.clearPending).toHaveBeenCalledBefore(session.publish);
  expect(session.nextId).not.toHaveBeenCalled();
  expect(session.queueImages).not.toHaveBeenCalled();
});

it('对话落盘期间原检查点被替换，不进入结算也不尝试核销旧票据', async () => {
  const { run, session, flush, finish } = setup(true);
  flush.mockImplementationOnce(async () => { session.pendingId = () => undefined; });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(session.beginCommit).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
});

it('检查点核销失败仍可重试，不触发正文与结算', async () => {
  const { run, session, finish } = setup(true);
  finish.mockRejectedValueOnce(Error('无法写入'));
  await expect(run()).rejects.toThrow('无法写入');
  expect(session.pendingId()).toBe('retry');
  expect(session.publish).not.toHaveBeenCalled();
  expect(session.stopAutoAdvance).toHaveBeenCalledOnce();
});

it.each([true, false])('核销中点停止或暂停不会把正文留在无票据、无成稿的状态，核销成功=%s', async ok => {
  const { run, request, session, finish, discard } = setup(true);
  const turns = new TurnManager();
  session.beginCommit.mockImplementation(() => turns.beginCommit());
  session.pause.mockImplementation(() => turns.stop('narrative-pause', request.ac));
  finish.mockImplementationOnce(async () => {
    session.pause();
    turns.stop();
    turns.stopAll();
    expect(turns.allStopped).toBe(false);
    expect(request.ac.signal.aborted).toBe(false);
    if (!ok) throw Error('核销失败');
  });
  const generate = () => turns.generate(ac => {
    turns.beginTurn(2, 3);
    request.ac = ac;
    return run();
  });
  try {
    if (ok) await generate();
    else {
      await expect(generate()).rejects.toThrow('核销失败');
      expect(session.pendingId()).toBe('retry');
      expect(session.publish).not.toHaveBeenCalled();
      await generate();
    }
    expect(session.pendingId()).toBeUndefined();
    expect(session.publish).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
    await turns.generate(async ac => {
      session.pause(); // 已经结束的任务中心回调，不能误停新请求
      expect(ac.signal.aborted).toBe(false);
      turns.stop('narrative-pause');
      expect(ac.signal.reason).toBe('narrative-pause');
    });
  } finally { turns.acknowledge(); }
});

it.each(['narrative-pause', 'stop'])('%s 在末帧到达时禁止正式结算，仅暂停保留草稿', async reason => {
  const { run, session, request, read, discard, finish } = setup(true);
  read.mockImplementation(async (_, { preview }) => {
    preview?.('前段');
    request.ac.abort(reason);
    preview?.('无效迟到帧');
    return { reply: '前段', raw: '前段', aborted: true, usage: undefined };
  });
  if (reason === 'narrative-pause') {
    await expect(run()).rejects.toThrow('暂停');
    expect(session.rows().at(-1)).toMatchObject({ narrativeDraft: 'draft', content: '前段' });
    expect(discard).not.toHaveBeenCalled();
  } else {
    await run();
    expect(session.pendingId()).toBeUndefined();
    expect(discard).toHaveBeenCalledOnce();
  }
  expect(finish).not.toHaveBeenCalled();
  expect(session.publish).not.toHaveBeenCalled();
});
