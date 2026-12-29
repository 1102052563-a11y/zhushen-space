import { describe, expect, it } from 'vitest';
import { buildProtocolRequest } from './apiUrl';
import { formatPrompt } from './narrativeDiagnostics';
import { postProcessPrompt, readPromptPostProcessing, type PromptPostProcessing } from './promptPostProcessing';

const system = (content: string) => ({ role: 'system', content });
const user = (content: string) => ({ role: 'user', content });
const assistant = (content: string) => ({ role: 'assistant', content });
const source = [system('规则'), system('背景'), assistant('开场'), assistant('续写'), system('回忆'), user('行动')];
const endpoint = { baseUrl: 'https://model.invalid/v1', modelId: 'test' };

describe('每个接口的提示词后处理', () => {
  it('旧配置和无效选项回到自动，原始格式和自动沿用原有默认行为', () => {
    for (const value of [undefined, null, false, 'bogus', {}, 1]) expect(readPromptPostProcessing(value)).toBe('auto');
    const body = { messages: source };
    for (const mode of [undefined, 'auto', 'none'] as const) {
      const api = { ...endpoint, promptPostProcessing: mode };
      expect(buildProtocolRequest(api, 'k', body).body).toBe(body);
      for (const protocol of ['anthropic', 'gemini']) {
        const def = buildProtocolRequest({ ...endpoint, protocol }, 'k', body);
        expect(buildProtocolRequest({ ...api, protocol }, 'k', body)).toEqual(def);
      }
    }
  });

  it('合并仅处理相邻同角色，半严格保留开头系统区，严格模式再补首轮用户', () => {
    const original = structuredClone(source);
    const intro = system('规则\n\n背景');
    const start = assistant('开场\n\n续写');
    const action = user('回忆\n\n行动');
    expect(postProcessPrompt(source, 'merge')).toEqual([intro, start, system('回忆'), user('行动')]);
    expect(postProcessPrompt(source, 'semi')).toEqual([intro, start, action]);
    expect(postProcessPrompt(source, 'strict')).toEqual([intro, user('（继续）'), start, action]);
    expect(postProcessPrompt([intro, user('开始')], 'strict')).toEqual([intro, user('开始')]);
    expect(postProcessPrompt([start], 'strict')).toEqual([user('（继续）'), start]);
    expect(postProcessPrompt([intro], 'strict')).toEqual([intro, user('（继续）')]);
    expect(postProcessPrompt([], 'single')).toEqual([]);
    expect(postProcessPrompt(source, 'single')).toEqual([user('规则\n\n背景\n\n开场\n\n续写\n\n回忆\n\n行动')]);
    expect(source).toEqual(original);
  });

  it('单条用户消息在预览中不被标作系统提示，工具及结构化输出参数独立保留', () => {
    const body = { messages: source, tools: [{ google_search: {} }], response_format: { type: 'json_object' } };
    let preview = '';
    const result = buildProtocolRequest({ ...endpoint, promptPostProcessing: 'single' }, 'k', body,
      rows => { preview = formatPrompt(rows); });
    expect(preview).toBe('[user] ' + source.map(m => m.content).join('\n\n'));
    expect(result.body.tools).toBe(body.tools);
    expect(result.body.response_format).toBe(body.response_format);
    expect(result.body).not.toHaveProperty('promptPostProcessing');
  });

  it('协议中的工具调用及配对结果不会被合并或覆盖', () => {
    const history = [...source, { ...assistant(''), tool_calls: [{ id: 'search-1' }] },
      { role: 'tool', tool_call_id: 'search-1', content: '结果' }, user('继续')];
    for (const mode of ['merge', 'semi', 'strict', 'single'] as const) {
      expect(postProcessPrompt(history, mode)).toBe(history);
    }
  });

  it.each(['openai', 'anthropic', 'gemini'])('%s 合并保留图文顺序和图片，调试日志仅含文本', protocol => {
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,TWFyaw==' } };
    const messages = [system('规则'), { role: 'user', content: [{ type: 'text', text: '图前' }, image] },
      system('图后'), user('本轮')];
    const original = structuredClone(messages);
    for (const mode of ['semi', 'strict', 'single'] as PromptPostProcessing[]) {
      let preview = '';
      const { body } = buildProtocolRequest({ ...endpoint, protocol, promptPostProcessing: mode }, 'k',
        { messages }, rows => { preview = formatPrompt(rows); });
      const turns = (body.messages ?? body.contents) as { role: string; content?: unknown; parts?: unknown }[];
      const last = turns.at(-1)!;
      expect(last.role).toBe('user');
      if (mode === 'single') {
        expect(turns).toHaveLength(1);
        expect(body.system ?? body.systemInstruction).toBeUndefined();
      }
      expect(JSON.stringify(last.content ?? last.parts)).toMatch(/图前.*TWFyaw==.*图后.*本轮/);
      expect(preview).toMatch(/图前[\s\S]*图后[\s\S]*本轮/);
      expect(preview).not.toContain('TWFyaw==');
    }
    expect(messages).toEqual(original);
  });
});
