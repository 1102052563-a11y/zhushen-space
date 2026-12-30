import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askStoryRecovery } from '../plugins/storyRecoveryDialog';
import { observeStoryStream } from '../plugins/storyStream';
import { joinStory, readRecoverableStory } from './narrativeRecovery';
import { NarrativeTimer } from './narrativeTiming';
import { stripMvuUpdates } from './mvu/protocol';
import { splitThinkStream } from './stateApply';

vi.mock('../plugins/storyRecoveryDialog', () => ({ askStoryRecovery: vi.fn() }));
const ask = vi.mocked(askStoryRecovery);
beforeEach(() => { ask.mockReset(); });

const frame = (text: string, finish: string | null = null) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish }] }) + '\n\n';
const done = 'data: [DONE]\n\n';
const model = { baseUrl: 'https://test.invalid/v1', apiKey: 'mock', modelId: 'selected', maxTokens: 1000, topP: 1, temperature: 1 };
type End = 'disconnect' | 'unconfirmed' | 'stop' | 'done' | 'untracked';

function setup() {
  const ac = new AbortController();
  const { signal } = ac;
  const timing = new NarrativeTimer();
  // Continuations use the real request builder and reader, with an in-memory endpoint.
  const port = { postMessage(_: unknown, [reply]: MessagePort[]) {
    reply.postMessage({ type: 'skip' });
    reply.close();
  } } as unknown as MessagePort;
  const options = {
    signal, timing, useStream: true, storyPort: vi.fn<() => MessagePort | undefined>(() => port),
    apiChain: [{ ...model, modelId: 'failed' }, model], promptProfile: 'off' as const, jointMvu: true,
    outMessages: [{ role: 'user', content: '推开大门' }, { role: 'assistant', content: '<think>' }],
  };
  const read = { signal, timing, useStream: true, capture: vi.fn(), finish: vi.fn(), preview: vi.fn() };
  const controls = {
    phase: vi.fn(), check: () => signal.throwIfAborted(),
    visible: (text: string) => splitThinkStream(stripMvuUpdates(text), false).visible ?? '',
  };
  const send = vi.fn(async (_url: string, _init?: RequestInit) => new Response(frame('一片寂静。', 'stop') + done));
  function run(text: string, end: End = 'disconnect') {
    const partial = frame(text, end === 'stop' ? 'stop' : null) + (end === 'done' ? done : '');
    let response = new Response(partial);
    if (end !== 'untracked') {
      const upstream = new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode(partial)); },
        pull(controller) {
          if (end === 'disconnect') controller.error(Error('上游断开'));
          else controller.close();
        },
      }, { highWaterMark: 0 });
      const watch = observeStoryStream(upstream, signal, true);
      response = new Response(watch.body);
      watch.attach(response);
    }
    return readRecoverableStory({ response, protocol: 'openai', model: model.modelId, routeIndex: 1 },
      options, read, controls, send);
  }
  return { ac, options, read, send, run };
}

describe('正文断流恢复', () => {
  it('等待明确确认，沿用实际成功的路由，去除重叠段和半截变量，整回合只保留一次更新', async () => {
    const { run, send, options, read } = setup();
    const original = structuredClone(options.outMessages);
    const overlap = '拱门后面的小路通往河边。';
    const prefix = '入夜了。' + overlap;
    const update = '<UpdateVariable><Analysis>到达</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
    let confirm!: () => void;
    ask.mockImplementationOnce(() => new Promise(resolve => { confirm = () => resolve('continue'); }));
    send.mockResolvedValueOnce(new Response(frame('<think>第二次推理</think>' + overlap + '船来了。' + update, 'stop') + done));
    const result = run('<think>最初推理</think>' + prefix + '<UpdateVariable><Analysis>被截断的原始变量片段');
    await vi.waitFor(() => expect(ask).toHaveBeenCalledWith('disconnect', prefix, options.signal));
    expect(read.preview).toHaveBeenLastCalledWith(prefix);
    expect(send).not.toHaveBeenCalled();
    confirm();
    const merged = prefix + '船来了。' + update;
    await expect(result).resolves.toMatchObject({ raw: merged, reply: merged, aborted: false });
    expect(send).toHaveBeenCalledOnce();
    const { model, messages } = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(model).toBe('selected');
    expect(messages.at(-2)).toEqual({ role: 'assistant', content: prefix });
    expect(messages.at(-1).role).toBe('user');
    expect(messages.at(-1).content).toContain('续写');
    expect(JSON.stringify(messages)).not.toMatch(/最初推理|被截断的原始变量片段|<think>/);
    expect(options.outMessages).toEqual(original);
    expect(read.finish).toHaveBeenLastCalledWith('stop');
  });

  it.each([
    ['拒绝', 'disconnect', 'stop'], ['断开后不可直接结算', 'disconnect', 'keep'],
    ['缺失标记时拒绝', 'unconfirmed', 'stop'],
  ] as const)('%s，不请求第二次', async (_, end, choice) => {
    const { run, send } = setup();
    ask.mockResolvedValueOnce(choice);
    await expect(run('灯火渐远。', end)).rejects.toThrow(/未结算|暂停/);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['中止', '切换会话'] as const)('确认时发生%s，不再发送', async action => {
    const { ac, run, send, options } = setup();
    ask.mockImplementationOnce(async () => {
      if (action === '中止') ac.abort();
      else options.storyPort.mockReturnValue(undefined);
      return 'continue';
    });
    await expect(run('风吹开窗帘，')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('上游干净关闭而没有终态，确认完整后沿用原文和已写完的更新', async () => {
    const { run, send, read, options } = setup();
    const text = '天亮了。<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    ask.mockResolvedValueOnce('keep');
    await expect(run(text, 'unconfirmed')).resolves.toMatchObject({ reply: text });
    expect(ask).toHaveBeenCalledWith('unconfirmed', '天亮了。', options.signal);
    expect(send).not.toHaveBeenCalled();
    expect(read.finish).toHaveBeenLastCalledWith('no_marker');
  });

  it.each([['done', 'done'], ['stop', 'stop'], ['untracked', 'no_marker']] as const)(
    '%s 原始终态或未受插件接管时沿用原流程', async (end, finish) => {
      const { run, send, read } = setup();
      await expect(run('桥头的灯亮了。', end)).resolves.toMatchObject({ reply: '桥头的灯亮了。' });
      expect(read.finish).toHaveBeenLastCalledWith(finish);
      expect(ask).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

  it('只有推理或半段变量时不发起续写', async () => {
    const { run, send } = setup();
    await expect(run('<think>隐藏</think><UpdateVariable><JSONPatch>[')).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('续写只复述旧段时不允许结算', async () => {
    const { run, send } = setup();
    const text = '只有水声。';
    ask.mockResolvedValueOnce('continue');
    send.mockResolvedValueOnce(new Response(frame(text) + done));
    await expect(run(text)).rejects.toThrow(/新正文|未结算/);
    expect(send).toHaveBeenCalledOnce();
  });

  it('续写时再次断开，每次独立确认且不把半截标签带入下一次请求', async () => {
    const { run, send, options } = setup();
    const wire = observeStoryStream(new Response(frame('树影摇动。<Upda')).body!, options.signal, true);
    const second = new Response(wire.body);
    wire.attach(second);
    send.mockResolvedValueOnce(second);
    ask.mockResolvedValueOnce('continue').mockResolvedValueOnce('continue');
    const prefix = '门后无人。树影摇动。';
    await expect(run('门后无人。')).resolves.toMatchObject({ reply: prefix + '一片寂静。' });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenLastCalledWith('unconfirmed', prefix, options.signal);
    const { messages } = JSON.parse(String(send.mock.calls[1][1]?.body));
    expect(messages.at(-2)).toEqual({ role: 'assistant', content: prefix });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('玩家停止续写时仍保留之前已经收到的正文', async () => {
    const { run, send, read, ac } = setup();
    ask.mockResolvedValueOnce('continue');
    send.mockResolvedValueOnce(new Response(frame('廊里有人。')));
    read.capture.mockImplementation((text: string) => {
      if (text.endsWith('廊里有人。')) ac.abort();
    });
    await expect(run('门开了。')).resolves.toMatchObject({ reply: '门开了。廊里有人。', aborted: true });
    expect(send).toHaveBeenCalledOnce();
  });

  it('服务错误文本没有结束标记也不能作为正文确认结算', async () => {
    const { run, send } = setup();
    await expect(run('I encountered an error doing what you asked. Could you try again?', 'unconfirmed')).rejects.toThrow(/服务错误/);
    expect(ask).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('完整重放只保留一次，短词重复和自然分段保持原样', () => {
    expect(joinStory('窗外下雨。', ' 窗外下雨。灯灭了。')).toBe('窗外下雨。灯灭了。');
    expect(joinStory('他喊了声走，', '走，别停。')).toBe('他喊了声走，走，别停。');
    expect(joinStory('夜深了。', '\n\n天亮了。')).toBe('夜深了。\n\n天亮了。');
  });
});
