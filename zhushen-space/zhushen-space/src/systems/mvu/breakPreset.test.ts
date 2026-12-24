import { describe, expect, it } from 'vitest';
import type { STPromptEntry, TextGenPreset } from '../../store/settingsStore';
import { mvuPresetMessages, resolveMvuBreakPreset } from './breakPreset';

function entry(content: string, patch: Partial<STPromptEntry> & { injection_order?: number } = {}): STPromptEntry {
  return { identifier: 'text', name: '预设文字', enabled: true, system_prompt: false, marker: false,
    role: 'system', content, ...patch };
}
const marker = (identifier: string) => entry('', { identifier, marker: true });
function preset(entries: STPromptEntry[], patch: Partial<TextGenPreset> = {}): TextGenPreset {
  return { id: 'a', name: '剧情', entries, regexScripts: [], ...patch };
}
const context = {
  input: '进入山谷', story: '阿月抵达山谷。', world: '世界书 阿月', prompt: '【完整协议】\n---\n变量与规则',
  data: { 主角: { 姓名: '阿月', 生命值: 52 }, 世界: { 名称: '雪山' }, 主角档案: { 性格: '开朗' } },
};
const builtin = preset([entry('默认')], { builtin: true });
const edited = preset([entry('个人')]);
const other = preset([entry('变量')], { id: 'b', name: '变量' });
type Settings = Parameters<typeof resolveMvuBreakPreset>[0];
function settings(strategy: Settings['mvuBreak']['strategy'], presetId = ''): Settings {
  return {
    mvuBreak: { strategy, presetId, randomHeader: false }, textPresets: [builtin, edited, other],
    activeTextPresetId: 'a', activeTextPresetName: '剧情',
  };
}

describe('MVU 额外模型的预设选择', () => {
  it('内置和关闭均不解析预设，当前按编号、名字、首项顺序回退', () => {
    expect(resolveMvuBreakPreset(settings('off'))).toBeUndefined();
    expect(resolveMvuBreakPreset(settings('builtin'))).toBeUndefined();
    const ss = settings('current');
    expect(resolveMvuBreakPreset(ss)).toBe(edited);
    ss.activeTextPresetId = '原编号';
    expect(resolveMvuBreakPreset(ss)).toBe(edited);
    ss.activeTextPresetName = '已删除';
    expect(resolveMvuBreakPreset(ss)).toBe(builtin);
    ss.textPresets = [];
    expect(() => resolveMvuBreakPreset(ss)).toThrow(/正文预设/);
  });

  it('指定其他预设优先同号个人副本，绝不切换当前预设或默默回落到它', () => {
    const ss = settings('other', 'b');
    const saved = structuredClone(ss);
    expect(resolveMvuBreakPreset(ss)).toBe(other);
    expect(ss).toEqual(saved);
    expect(resolveMvuBreakPreset(settings('other', 'a'))).toBe(edited);
    expect(() => resolveMvuBreakPreset(settings('other'))).toThrow(/选择/);
    expect(() => resolveMvuBreakPreset(settings('other', '丢失'))).toThrow(/找不到/);
  });

  it('只有停用项、空占位符或非文本角色不能算有效提示词', () => {
    const ss = settings('other', 'a');
    ss.textPresets = [preset([entry('模板', { enabled: false }), marker('chatHistory'), entry('  '),
      entry('工具调用', { role: 'tool' })])];
    expect(() => resolveMvuBreakPreset(ss)).toThrow(/有效提示词/);
    expect(() => mvuPresetMessages(preset([entry('{{format_message_variable::stat_data.无}}')]), context)).toThrow(/有效提示词/);
  });
});

describe('MVU 额外模型的纯文本消息', () => {
  it('按启用顺序展开角色、历史、世界书和深度，同深度按 order 稳定排序，原始协议只放一次', () => {
    const depth = (content: string, n: number, order?: number) => entry(content, {
      injection_position: 1, injection_depth: n, injection_order: order,
    });
    const p = preset([
      entry('规则'), entry('不该发出', { enabled: false }), marker('charPersonality'), marker('scenario'),
      depth('末尾注入', 0), marker('worldInfoBefore'), marker('chatHistory'), depth('历史后', 1),
      depth('深度二', 2), depth('更深', 5), depth('优先', 2, 10), depth('同序', 2),
      marker('worldInfoAfter'), entry('历史尾', { role: 'assistant' }), marker('chatHistory'),
    ]);
    const copy = structuredClone(p);
    const messages = mvuPresetMessages(p, context);
    const lines = messages.map(m => m.content);
    expect(lines.slice(0, 8)).toEqual(['规则', '开朗', '雪山', '世界书 阿月', '更深', '优先', '深度二', '同序']);
    expect(messages[8]).toEqual({ role: 'user', content: '<past_observe>\n{"玩家行动":"进入山谷","本轮正文":"阿月抵达山谷。"}\n</past_observe>' });
    expect(messages[10].role).toBe('assistant');
    expect(lines.slice(9, -1)).toEqual(['历史后', '历史尾', '末尾注入', context.prompt]);
    expect(lines.at(-1)).toMatch(/只输出.*UpdateVariable/);
    expect(p).toEqual(copy);
  });

  it('没有历史标记时补齐观察，只有世界书后置标记时尊重其位置', () => {
    const noMarkers = mvuPresetMessages(edited, context);
    expect(noMarkers[1].content).toBe('世界书 阿月');
    expect(noMarkers[2].content).toContain('<past_observe>');
    const after = mvuPresetMessages(preset([marker('chatHistory'), marker('worldInfoAfter'), entry('后置')]), context);
    expect(after[0].content).toContain('<past_observe>');
    expect(after[1].content).toBe('世界书 阿月');
    expect(after[2].content).toBe('后置');
  });

  it('宏只替换一轮，不执行脚本、工具、正则或数据中嵌套的模板', () => {
    const p = preset([
      entry('{{USER}}|{{char}}|{{lastUserMessage}}|{{format_message_variable::stat_data.主角.生命值}}'),
      entry('{{format_message_variable::stat_data}}'), entry('{{format_message_variable::stat_data.toString}}'),
      entry('不应调用', { role: 'tool' }), entry('{{未知}}'),
    ]);
    Object.defineProperty(p, 'regexScripts', { get() { throw Error('不应读取预设脚本'); } });
    const messages = mvuPresetMessages(p, { ...context, input: '原样 {{user}} $&', world: '' });
    expect(messages[0].content).toBe('阿月|阿月|原样 {{user}} $&|52');
    expect(messages[1].content).toContain('生命值: 52');
    expect(messages[2].content).toBe('{{未知}}');
    expect(messages[3].content).toContain('原样 {{user}} $&');
  });
});
