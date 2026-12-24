import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinMvuMessages } from './builtinBreak';
import { claudeHead, geminiHead } from './builtinHeads';
import { buildMvuPrompt } from './protocol';

const context = {
  prompt: buildMvuPrompt({ 主角: { 姓名: '阿月', 生命值: 45 } }, '变量更新规则:\n  主角: 只计算已发生的变化'),
  input: '取出“药剂”\n{{user}}',
  story: '阿月拿出药剂，没有服下。',
  world: '[mvu_update] 药剂使用规则',
  randomHeader: false,
};
const gemini = { protocol: 'gemini', modelId: 'native-alias' } as const;
const proxy = { protocol: 'openai', modelId: 'models/GEMINI-2.5-flash' } as const;
const other = { protocol: 'anthropic', modelId: 'claude' } as const;

afterEach(() => { vi.restoreAllMocks(); });

describe('MVU 额外模型的内置消息', () => {
  it.each([gemini, proxy, other, { modelId: 'gpt-4o' }])('识别协议和模型名，关闭随机头时直接从对应模板开始 $modelId', api => {
    const random = vi.spyOn(crypto, 'getRandomValues');
    const messages = builtinMvuMessages(context)(api);
    const google = api === gemini || api === proxy;
    expect(messages[0]).toEqual({ role: 'system', content: google ? geminiHead : claudeHead });
    expect(messages.at(-1)?.content).toMatch(google ? /仅提交/ : /Return only/);
    expect(random).not.toHaveBeenCalled();
  });

  it.each(['deepseek-chat', 'deepseek-reasoner', 'providers/DeepSeek-V3.2', 'proxy/deep_seek-r1', 'DEEP-SEEK-flash'])(
    'DeepSeek 只发一条系统协议与末条用户事实，保留世界书和原始观察边界 %s', modelId => {
      const random = vi.spyOn(crypto, 'getRandomValues');
      const messages = builtinMvuMessages({ ...context, randomHeader: true })({ protocol: 'openai', modelId });
      expect(messages.map(m => m.role)).toEqual(['system', 'user']);
      const [system, user] = messages.map(m => m.content);
      expect(system).toContain('MVU 变量记录员');
      expect(system).toContain('<additional_information>\n' + context.world + '\n</additional_information>\n' + context.prompt);
      expect(system).not.toContain(claudeHead);
      expect(system).not.toContain(geminiHead);
      for (const part of [context.world, context.prompt, '<UpdateVariable>', '<JSONPatch>', '变量输出格式:']) {
        expect(system.split(part)).toHaveLength(2);
      }
      expect(user).toContain('只提交一个完整的更新块');
      expect(JSON.parse(user.split('\n')[1])).toEqual({ 玩家行动: context.input, 本轮正文: context.story });
      expect(user.split('\n')[0]).toBe('<past_observe>');
      expect(user.split('\n')[2]).toBe('</past_observe>');
      expect(random).not.toHaveBeenCalled();
    });

  it('局部补录不混入通用协议，DeepSeek、Gemini 和其他路由分别缓存', () => {
    const prompt = '本次只补指定人物的文字档案，不修改数值。';
    const forApi = builtinMvuMessages({ ...context, world: '', prompt });
    const deep = forApi({ modelId: 'deepseek-chat' });
    expect(deep[0].content.endsWith(prompt)).toBe(true);
    expect(deep[0].content).not.toMatch(/additional_information|JSONPatch|UpdateVariable|新增NPC/);
    expect(forApi({ modelId: 'deepseek-reasoner' })).toBe(deep);
    expect(forApi({ modelId: 'notdeepseek-chat' })).toBe(forApi(other));
    expect(forApi({ protocol: 'gemini', modelId: 'deepseek-chat' })).toBe(forApi(gemini));
    expect(forApi(other)).not.toBe(deep);
    expect(forApi(gemini)).not.toBe(deep);
  });

  it('仅 Gemini 添加随机头，回退切换模型时复用本次请求的变体，下次请求重新生成', () => {
    const random = vi.spyOn(crypto, 'getRandomValues');
    const options = { ...context, randomHeader: true };
    const forApi = builtinMvuMessages(options);
    const first = forApi(other);
    expect(first[0].content).toBe(claudeHead);
    expect(random).not.toHaveBeenCalled();
    const fallback = forApi(proxy);
    expect(fallback[0]).toEqual({ role: 'system', content: expect.stringMatching(/^(?:[a-f0-9]{8}\n){3}[a-f0-9]{8}$/) });
    expect(fallback[1].content).toBe(geminiHead);
    expect(fallback.slice(2, -1)).toEqual(first.slice(1, -1));
    expect(forApi({ modelId: 'gpt-4o' })).toBe(first);
    expect(forApi(gemini)).toBe(fallback);
    expect(random).toHaveBeenCalledOnce();
    expect(builtinMvuMessages(options)(gemini)).not.toBe(fallback);
    expect(random).toHaveBeenCalledTimes(2);
  });

  it.each([gemini, other])('原样保留行动前变量、世界书、当轮事实与本地更新协议 $modelId', api => {
    const messages = builtinMvuMessages(context)(api);
    expect(messages.map(m => m.role)).toEqual(['system', 'system', 'user', 'system', 'user', 'system']);
    const complete = messages.map(m => m.content).join('\n');
    for (const text of [context.prompt, context.world, context.story]) expect(complete.split(text)).toHaveLength(2);
    expect(messages[1].content).toBe(['<additional_information>', context.world, context.prompt, '</additional_information>'].join('\n'));
    expect(messages[1].content).toContain('生命值: 45');
    expect(messages[1].content).toContain('变量输出格式');
    const observe = messages[2].content.split('\n');
    expect(observe).toHaveLength(3);
    expect(observe[0]).toBe('<past_observe>');
    expect(JSON.parse(observe[1])).toEqual({ 玩家行动: context.input, 本轮正文: context.story });
    expect(observe[2]).toBe('</past_observe>');
    expect(messages[3].content).toMatch(/^<must>[\s\S]*<\/must>$/);
    expect(messages[4].content).toContain('更新变量');
    expect(messages[5].content).toMatch(/<UpdateVariable>.*Analysis.*JSONPatch.*\[\]/);
  });

  it('未命中世界书时保留完整的变量表，不产生空消息或额外空行', () => {
    const messages = builtinMvuMessages({ ...context, world: '' })(other);
    expect(messages[1].content).toBe(['<additional_information>', context.prompt, '</additional_information>'].join('\n'));
    expect(messages.every(m => m.content.trim())).toBe(true);
  });
});
