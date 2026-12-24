import { describe, expect, it, vi } from 'vitest';
import type { STPromptEntry } from '../store/settingsStore';
import { assemblePresetMessages, type PresetBudget } from './presetMessages';

const entry = (identifier: string, options: Partial<STPromptEntry> = {}): STPromptEntry => ({
  identifier, name: '', role: 'system', enabled: true, content: identifier, system_prompt: false, marker: false, ...options,
});
const marker = (id: string, role = 'system') => entry(id, { role, marker: true, content: '' });
const history = marker('chatHistory');
const identity = (s: string) => s;
const assemble = (entries: STPromptEntry[], worldInfo = '') => assemblePresetMessages({
  preset: { id: 'example', entries }, worldInfo, expand: identity, rules: () => {},
});

describe('正文预设消息组装', () => {
  it('chatHistory 划分示例与尾部，深度消息按原顺序取出，prefill 只取第一项有效的助手块', () => {
    const result = assemble([
      entry('设定', { role: 'user', system_prompt: true, name: '基础' }),
      entry('问', { role: 'user' }), entry('答', { role: 'assistant' }),
      entry('深层', { injection_position: 1 }), history,
      entry('尾部', { role: 'assistant' }), entry('系统', { role: 'user', system_prompt: true }),
      entry('prefill', { role: 'user' }), entry('prefill', { role: 'assistant', content: '接续' }),
      entry('临近', { role: 'user', injection_position: 1, injection_depth: 0 }),
      entry('prefill', { role: 'assistant', content: '其他', injection_position: 1 }),
    ]);
    expect(result.sysPrompt).toBe('设定');
    expect(result.sysSegments).toEqual([{ label: '预设块 · 基础', content: '设定' }]);
    expect(result.examples).toEqual([{ role: 'user', content: '问' }, { role: 'assistant', content: '答' }]);
    expect(result.tail).toEqual([
      { label: '尾部', role: 'assistant', content: '尾部' },
      { label: '系统', role: 'system', content: '系统' },
    ]);
    expect(result.prefill).toBe('接续');
    expect(result.depthInjections).toEqual([
      { label: '深层', role: 'system', content: '深层', depth: 4 },
      { label: '临近', role: 'user', content: '临近', depth: 0 },
    ]);
    expect(result.worldbook).toBeNull();
  });

  it.each([
    { entries: [], post: true, role: 'system' },
    { entries: [marker('charDescription', 'user')], post: false, role: 'user' },
    { entries: [marker('charDescription'), history, marker('worldInfoBefore', 'assistant')], post: true, role: 'assistant' },
    { entries: [marker('worldInfoAfter', 'user'), history, marker('worldInfoBefore')], post: false, role: 'user' },
    { entries: [{ ...marker('worldInfoBefore', 'user'), system_prompt: true }], post: false, role: 'system' },
  ])('世界书独立放置，遵循标记优先级与实际相对位置 $role / post=$post', ({ entries, post, role }) => {
    const result = assemble(entries, '城镇档案');
    expect(result.worldbook).toEqual({ role, post, content: '<世界书信息>\n城镇档案\n</世界书信息>' });
    expect(result.sysPrompt).toBe('你是一个沉浸式文字RPG的故事叙述者。');
    expect(result.sysSegments.map(s => s.content)).toEqual([result.sysPrompt, '城镇档案']);
  });

  it('先筛选后展开，保留 marker，按原顺序求值，规则稳定分组并与开发面板一致', () => {
    const expand = vi.fn(identity);
    const budget: PresetBudget = {
      active: true,
      keepPreset: vi.fn((stock, id) => !stock || id !== '战斗'),
      rule: (tag, text, custom) => tag === '剔除' ? '' : custom ? text : text.slice(0, 1),
      ruleGroup: tag => tag === '资料' ? 'data' : tag === '场景' ? 'scene' : 'fixed',
    };
    const entries = [entry('正文'), entry('战斗'), history, entry('禁用', { enabled: false }), entry('结尾')];
    const result = assemblePresetMessages({
      preset: { id: 'builtin:副本', entries }, worldInfo: '', budget, expand,
      rules: add => {
        add('资料', '数据', '数字');
        add('场景', '场景', '地点');
        add('固定', '自定义', '保留全文', true);
        add('剔除', '空块', '省略');
        add('资料', '数据二', '人物');
      },
    });
    expect(budget.keepPreset).toHaveBeenCalledTimes(3);
    expect(expand.mock.calls.flat()).toEqual(['正文', '', '结尾']);
    expect(result.tail[0].content).toBe('结尾');
    expect(result.sysSegments.map(s => s.label)).toEqual(['预设块 · 正文', '自定义', '场景', '数据', '数据二']);
    expect(result.sysPrompt).toBe(result.sysSegments.map(s => s.content).join('\n\n'));
    expect(result.sysPrompt).toContain('<固定>\n保留全文\n</固定>\n\n<场景>\n地\n</场景>');
  });
});
