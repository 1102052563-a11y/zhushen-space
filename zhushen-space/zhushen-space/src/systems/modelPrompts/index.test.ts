import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITEM_COT_RULE, PLAYER_COT_RULE, WORLD_SETTLEMENT_COT_RULE, WORLD_SETTLEMENT_RULE } from '../../promptRules';
import { type ApiConfig, useSettings } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import { apiChatObject } from '../apiObject';
import { useApiDebugLog } from '../apiDebugLog';
import { buildProtocolRequest } from '../apiUrl';
import { attachImagesToLastUser, sendNarrativeRequest } from '../narrativeRequest';
import { NarrativeTimer } from '../narrativeTiming';
import { assemblePresetMessages } from '../presetMessages';
import { expandPromptText, makePromptExpandCtx } from '../promptExpand';
import { corePrompts } from './core';
import { gamePrompts } from './game';
import { socialPrompts } from './social';
import { modelRequestParameters, profileMessages, promptCatalog, resolvePromptProfile, type PromptTask } from './index';

const gem: ApiConfig = {
  modelId: 'gemini-3.8-flash', protocol: 'gemini', baseUrl: 'https://example.invalid',
  apiKey: 'mock', maxTokens: 80000, temperature: 0.3, topP: 0.9,
};
const ds: ApiConfig = { ...gem, modelId: 'deepseek-flash', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1' };
const input = [{ role: 'system', content: '自定义系统指令' }, { role: 'user', content: '原文含 <state> 与 <think> 引用' }];
const prev = useSettings.getState();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSettings.setState(prev);
});

describe('模型适配', () => {
  it('按单个实际模型识别直连、路由、旧别名和未匹配项', () => {
    for (const id of ['google/gemini-3.8-flash', 'models/Gemini-3.6-flash', 'Gemini']) expect(resolvePromptProfile('auto', id)).toBe('gemini');
    for (const id of ['deepseek-ai/DeepSeek-V4.1-Flash-1214', 'deepseek-flash', 'deepseek-v4-flash', 'deepseek-chat']) expect(resolvePromptProfile('auto', id)).toBe('deepseek');
    for (const id of ['flash', 'other', '', 'notgemini']) expect(resolvePromptProfile('auto', id)).toBe('off');
    expect(resolvePromptProfile('deepseek', gem.modelId)).toBe('deepseek');
    expect(resolvePromptProfile('off', ds.modelId)).toBe('off');
    expect(profileMessages('narrative', 'off', input)).toBe(input);
    expect(profileMessages(undefined, 'gemini', input)).toBe(input);
  });
  it('每项均有两份独立规则，适配不修改原件', () => {
    const keys = Object.keys(promptCatalog) as PromptTask[];
    expect(keys.length).toBe([corePrompts, socialPrompts, gamePrompts].flatMap(Object.keys).length);
    const saved = JSON.stringify(input);
    for (const task of keys) {
      const p = promptCatalog[task];
      expect(p.gemini, task).not.toBe(p.deepseek);
      const g = profileMessages(task, 'gemini', input);
      const d = profileMessages(task, 'deepseek', input);
      expect(g.at(-1)?.content, task).toBe(input[1].content + '\n\n<task>' + p.gemini + '</task>');
      expect(d[0].content, task).toContain(p.deepseek);
      expect(d[0].content.endsWith(input[0].content), task).toBe(true);
      expect(d.at(-1)?.content).toBe(input[1].content);
      expect(JSON.stringify(input)).toBe(saved);
    }
  });
  it.each(['gemini','deepseek'] as const)('内置正文 %s 真实宏展开保留篇幅、视角和结算', async model => {
    const fs = await import('node:' + 'fs/promises');
    const raw = await fs.readFile('public/presets/zhushen-' + model + '.json', 'utf8');
    const result = useSettings.getState().importTextPreset(raw, model, true, false);
    expect(result.ok).toBe(true);
    const preset = useSettings.getState().textPresets.at(-1)!;
    const ctx = makePromptExpandCtx();
    const built = assemblePresetMessages({ preset, worldInfo: '', expand: t => expandPromptText(t, ctx), rules() {} });
    const prompt = [built.sysPrompt, ...built.depthInjections.map(m => m.content)].join('\n');
    expect(prompt).toContain('1500 至 2500');
    expect(prompt).toMatch(/第三人称/);
    expect(prompt).toContain('<state>');
    expect(prompt).not.toMatch(/{{(?:get|set)var|<think>|<｜end|先输出思维链/);
    expect(built.prefill).toBe('');
  });

  it('跨模型回退从同份原始文本重新装配，图文顺序不变，原始检查点不带适配规则', async () => {
    const messages = attachImagesToLastUser([...input, { role: 'assistant', content: '<think>' }], ['data:image/png;base64,AA']);
    const copy = JSON.stringify(messages);
    const requests: any[] = [];
    const sent = await sendNarrativeRequest({
      apiChain: [{ ...gem, reasoningEffort: 'max' }, ds], outMessages: messages, useStream: true,
      signal: new AbortController().signal, timing: new NarrativeTimer(),
    }, async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response('mock', { status: requests.length === 1 ? 503 : 200 });
    });
    expect(sent.model).toBe(ds.modelId);
    expect(requests).toHaveLength(2);
    const [g, d] = requests;
    expect(g.generationConfig).toEqual({ maxOutputTokens: 65536, thinkingConfig: { thinkingLevel: 'HIGH' } });
    expect(g.contents.at(-1)).toMatchObject({ role: 'user', parts: [
      { text: input[1].content }, { inlineData: { data: 'AA' } }, { text: expect.stringContaining('<task>') },
    ] });
    expect(d.messages[0].content).toContain(corePrompts.narrative.deepseek);
    expect(d.messages.at(-1).role).toBe('user');
    expect(JSON.stringify(d)).not.toContain('<task>');
    expect(JSON.stringify(messages)).toBe(copy);
  });

  it('只对适配过的 DeepSeek V4 兼容路由转换用户选择的关闭思考，保留完整输出预算', () => {
    const relay = { ...ds, modelId: '[test]deepseek-v4.1-flash-1214', baseUrl:'https://proxy.invalid/v1' };
    const body = { model:relay.modelId, max_tokens:60000, reasoning_effort:'none' };
    modelRequestParameters(body, relay, 'narrative');
    expect(body).toEqual({ model:relay.modelId, max_tokens:60000, thinking:{type:'disabled'} });
    for (const effort of [undefined,'low','high']) {
      const data = { model:relay.modelId, reasoning_effort:effort };
      modelRequestParameters(data, relay, 'storyIndex');
      expect(data).not.toHaveProperty('response_format');
      expect(data).not.toHaveProperty('thinking');
      expect(data.reasoning_effort).toBe(effort);
    }
    for (const other of [{...relay,protocol:'anthropic' as const},{...relay,modelId:'deepseek-chat'}]) {
      const data = { model:other.modelId, reasoning_effort:'none' };
      modelRequestParameters(data, other, 'narrative');
      expect(data).not.toHaveProperty('thinking');
      expect(data.reasoning_effort).toBe('none');
    }
  });

  it('纯对象、混合标签和未适配接口各自保留正确的协议', () => {
    for (const task of ['storyIndex','storySmall','storyLarge'] as const) {
      const a = { model: gem.modelId, messages: input };
      modelRequestParameters(a, gem, task);
      const config: any = buildProtocolRequest(gem, 'mock', a).body.generationConfig;
      expect(config.responseMimeType).toBe('application/json');
      expect(config.responseJsonSchema.required).toContain(task === 'storyIndex' ? 'largeSummaries' : 'text');
      const b = { model: ds.modelId, messages: input, reasoning_effort: 'none' };
      modelRequestParameters(b, ds, task);
      expect(b).toMatchObject({ response_format: { type: 'json_object' }, thinking: { type: 'disabled' } });
      expect(b).not.toHaveProperty('reasoning_effort');
    }
    for (const task of ['worldWithSummary','narrative','localize','itemEvolution','chestOpen'] as const) {
      for (const api of [ds, gem]) {
        const b = { model: api.modelId, messages: input };
        modelRequestParameters(b, api, task);
        expect(b).not.toHaveProperty('response_format');
      }
    }
    const relay = { ...ds, baseUrl: 'https://proxy.invalid/v1' };
    const untouched = { model: relay.modelId, messages: input, temperature: 0.9 };
    modelRequestParameters(untouched, relay, 'storyIndex');
    expect(untouched).not.toHaveProperty('response_format');
    modelRequestParameters(untouched, gem, undefined);
    expect(untouched.temperature).toBe(0.9);
  });

  it('重试按备用接口选择 JSON 形式，调试日志显示最终请求', async () => {
    useSettings.setState({ promptProfile: 'auto', apiThrottle: { maxConcurrent: 2, minGapMs: 0 } });
    const bodies: any[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      if (bodies.length === 1) return new Response('mock', { status: 503 });
      return Response.json({ choices: [{ message: { content: '{"choice":"B"}' } }] });
    });
    const answer = await apiChatObject([gem, ds], input, {
      type: 'object', properties: { choice: { type: 'string', enum: ['A','B'] } }, required: ['choice'],
    }, { promptTask: 'enumPick', retries: 0 });
    expect(answer).toEqual({ choice: 'B' });
    expect(bodies).toHaveLength(2);
    expect(bodies[0].generationConfig.responseJsonSchema.properties.choice.enum).toEqual(['A','B']);
    expect(bodies[1].response_format).toEqual({ type: 'json_object' });
    expect(bodies[1].messages[0].content).toContain(corePrompts.enumPick.deepseek);
    expect(useApiDebugLog.getState().calls[0].messages).toEqual(bodies[1].messages);
  });

  it('只有推理字段时不提交也不额外请求剧情索引', async () => {
    const send = vi.fn(async () => Response.json({ choices: [{ message: { reasoning_content: '不可提交', content: '' } }] }));
    vi.stubGlobal('fetch', send);
    await expect(apiChatFallback([ds, gem], input, { promptTask: 'storyIndex', singleAttempt: true })).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['gemini','deepseek'] as const)('结算 %s 引用已有快照，换模型时不重写源数据或篇幅', model => {
    const saved = '正文可充分展开。\n<本世界结算快照>\n回归前已入账世界之源 17.5%。\n</本世界结算快照>';
    const source = [{ role:'system', content:saved }, { role:'user', content:'【结算任务】' }];
    const out = profileMessages('settlement', model, source);
    expect(out[0].content).toContain(saved);
    const rule = model === 'gemini' ? out.at(-1)!.content : out[0].content;
    expect(rule).toContain('按系统的「本世界结算快照」');
    expect(rule).toContain('0% 是有效累计值，禁止从评级或奖励倒推');
    expect(rule).toContain('按任务记录判定主线是否完成');
    expect(source[0].content).toBe(saved);
  });

  it('世界结算按系统规则识别，回归条件、卡片字段和玩家的字面引用保留', () => {
    const system = '<任务世界结算>\n' + WORLD_SETTLEMENT_RULE + '\n</任务世界结算>\n<世界结算思维链>\n' + WORLD_SETTLEMENT_COT_RULE + '\n</世界结算思维链>';
    const user = { role: 'user', content: '【结算任务】 <settle_cot>' };
    const out = profileMessages('narrative', 'deepseek', [{ role: 'system', content: system }, user]);
    expect(out[0].content).toContain(corePrompts.settlement.deepseek);
    expect(out[0].content).toContain('回归校验');
    expect(out[0].content).toContain('完成任务数量');
    expect(out[0].content).not.toContain('<settle_cot>');
    expect(out[1]).toEqual(user);
    expect(profileMessages('narrative', 'deepseek', [user])[0].content).toContain(corePrompts.narrative.deepseek);
  });
  it('演化只转换已知旧指令，保留正文原文及自定义标签', () => {
    for (const [task, body] of [['itemEvolution', ITEM_COT_RULE], ['playerEvolution', PLAYER_COT_RULE]] as const) {
      const messages = [{ role: 'system', content: body + '\n特有规则 <extra>' }, input[1]];
      const result = profileMessages(task, 'gemini', messages);
      expect(result[0].content).not.toContain('先输出一个 <think>');
      expect(result[0].content).toContain('特有规则 <extra>');
      expect(result[1].content).toContain(input[1].content);
    }
  });
});
