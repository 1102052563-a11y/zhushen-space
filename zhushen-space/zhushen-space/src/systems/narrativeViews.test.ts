import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings, type RegexScript, type TextGenPreset } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { createNarrativeViews } from './narrativeViews';
import type { ChatMessage } from './chatMessage';

const original = { profile: usePlayer.getState().profile, scripts: useSettings.getState().globalRegexScripts };
const script = (patch: Partial<RegexScript> = {}): RegexScript => ({
  id: 'rule', scriptName: '脚本', placement: [1], flags: 'g', disabled: false,
  findRegex: '标记', replaceString: '正文', trimStrings: [], ...patch,
});
const preset = (...regexScripts: RegexScript[]): TextGenPreset => ({ name: '测试', id: 'p1', entries: [], regexScripts });
const global = (...globalRegexScripts: RegexScript[]) => useSettings.setState({ globalRegexScripts });
const hero = (name: string, tier = '一阶') => usePlayer.setState({ profile: { ...original.profile, name, tier } });

function open() {
  const lastUserInputRef = { current: '旧行动' };
  const views = createNarrativeViews({ lastUserInputRef, lastNarrativeRef: { current: '' } });
  const rows: ChatMessage[] = [{ id: 201, role: 'assistant', raw: '标记', content: '美化正文' }];
  return { ...views, rows, lastUserInputRef };
}

describe('正文、显示与历史视图', () => {
  beforeEach(() => { global(); hero('甲'); });
  afterEach(() => {
    useSettings.setState({ globalRegexScripts: original.scripts });
    usePlayer.setState({ profile: original.profile });
    vi.restoreAllMocks();
  });

  it('输入正则只看正在发送的原文，全局和预设依次运行，不覆盖旧行动', () => {
    const { renderInput, lastUserInputRef } = open();
    global(script({ placement: [0], replaceString: '{{lastUserMessage}}+' }));
    const local = preset(
      script({ placement: [0], findRegex: '\\+', markdownOnly: true, replaceString: '显示' }),
      script({ placement: [0], findRegex: '\\+', promptOnly: true, replaceString: '提示' }),
    );
    expect(renderInput('标记', local)).toEqual({ userDisplayText: '标记显示', userPromptText: '标记提示' });
    expect(lastUserInputRef.current).toBe('旧行动');
    expect(renderInput('深渊<think>动作</think>', undefined).userPromptText).toBe('深渊<think>动作</think>');
  });

  it('更新全局设置对下一个请求生效，旧请求延迟读取不混入新规则或新阶位', () => {
    const { historyView, rows } = open();
    global(script({ replaceString: '深渊' }));
    const old = historyView(undefined, rows);
    global(script({ replaceString: '深渊入口' }));
    hero('乙', '五阶');
    const next = historyView(undefined, rows);
    expect(next.promptHistory.tail(1)[0].content).toBe('深渊入口');
    expect(old.promptHistory.tail(1)[0].content).toBe('幽冥');
    expect(next.promptHistory.tail(1)[0].content).toBe('深渊入口');
  });

  it('动态模板绑定打开历史时的输入和角色，跨请求不复用', () => {
    const { historyView, rows, lastUserInputRef } = open();
    global(script({ replaceString: '{{user}}|{{lastUserMessage}}' }));
    const old = historyView(undefined, rows);
    hero('乙');
    lastUserInputRef.current = '新行动';
    const next = historyView(undefined, rows);
    expect(old.promptHistory.tail(Infinity)[0].content).toBe('甲|旧行动');
    expect(next.promptHistory.tail(Infinity)[0].content).toBe('乙|新行动');
  });

  it('仅有 <user> 变量同样需要冻结历史，转义查找不会把玩家名当正则', () => {
    const { historyView, applyRegex } = open();
    hero('甲.乙');
    const local = preset(script({ findRegex: '<user>', substituteRegex: 2, replaceString: '本人' }));
    expect(historyView(local, []).dynamic).toBe(true);
    expect(applyRegex('甲.乙，甲X乙', local, 'prompt', { quiet: true })).toBe('本人，甲X乙');
    expect(historyView(preset(script({ replaceString: '{{match}}' })), []).dynamic).toBe(false);
    expect(historyView(preset(script({ replaceString: '<user>', markdownOnly: false })), []).dynamic).toBe(true);
  });

  it('无 raw 的旧楼只补跑提示规则，有原稿的楼按实际深度转换', () => {
    const { historyView, rows } = open();
    const local = preset(
      script({ replaceString: '通用' }),
      script({ promptOnly: true, findRegex: '标记|通用', replaceString: '最近', maxDepth: 0 }),
      script({ markdownOnly: true, findRegex: '通用', replaceString: '美化' }),
    );
    const view = historyView(local, [
      { id: 200, role: 'assistant', content: '标记' },
      ...rows,
      { id: 202, role: 'assistant', content: '标记' },
    ]);
    expect(view.promptHistory.tail(Infinity).map(r => r.content)).toEqual(['标记', '通用', '最近']);
  });

  it('损坏的脚本、贪婪剥离规则不应抹掉正文，支持多行匹配兜底', () => {
    const { applyRegex } = open();
    const local = preset(
      { ...script(), placement: undefined } as unknown as RegexScript,
      { ...script(), replaceString: null } as unknown as RegexScript,
      script({ findRegex: '[' }),
      script({ findRegex: '<think>.*', replaceString: '' }),
      script({ findRegex: '开(.+)合', replaceString: '$1' }),
    );
    expect(applyRegex('<think>推演</think>开雨\n雪合', local, 'display', { quiet: true })).toBe('雨\n雪');
  });
});
