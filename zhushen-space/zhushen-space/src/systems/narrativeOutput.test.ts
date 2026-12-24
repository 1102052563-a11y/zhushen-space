import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';
import {
  displayNarrative, finalizeNarrative, outlineStreamDisplay, parseNarrativeReply,
  placeNarrative, stripOutlineThinking, validateNarrativeTarget, type NarrativeFilter,
} from './narrativeOutput';

const filter: NarrativeFilter = (text, view) => text.replace('坐标', view === 'prompt' ? '方位' : '标记');
const body = '发现坐标<state>货币+1</state><upstore>装备</upstore><kill>旧指令</kill>'
  + '<状态结算>HP-2</状态结算><世界之源>0.1</世界之源>';

describe('MVU 正文拒答', () => {
  const refusal = '抱歉，我无法回应这个请求或按此设定生成内容。';
  const code = '<UpdateVariable><Analysis>无变化</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';

  it.each([
    refusal,
    '很抱歉， 我无法满足您的请求。',
    '对不起，我不能为你生成此类内容。',
    '抱歉，我无法继续这个故事。如果你愿意，我可以帮你改写成不同的版本。',
    '我无法按照这个设定生成内容，请调整输入后再试。',
    '作为一个AI语言模型，我无法处理此类请求。',
    "I'm sorry, but I can't help with that request.",
    'I’m unable to fulfill your request.',
    'I cannot comply with this request. I can help write a different story instead.',
    'Sorry, I can’t continue this story, but I can suggest an alternative.',
  ])('整段拒答应阻止本轮写入 %s', reply => {
    expect(isMvuStoryRefusal(reply)).toBe(true);
    expect(() => parseNarrativeReply(reply, {})).toThrow(storyRefusalReason);
  });

  it('联合模式忽略回复中的思考与更新块，常规模式保持原有处理', () => {
    expect(() => parseNarrativeReply('<think>草稿</think>' + refusal + '\n' + code, {})).toThrow(storyRefusalReason);
    expect(parseNarrativeReply(refusal).text).toBe(refusal);
  });

  it.each([
    '“' + refusal + '”',
    '「抱歉，我无法满足你的请求。」',
    '沈姝：抱歉，我无法满足你的请求。',
    '抱歉，我无法满足你的请求。守卫合上册子，抬手让你离开。',
    '抱歉，我无法满足这个请求。请换个人来。',
    '抱歉，我帮不了你。',
    '我不能答应你。',
    '我无法继续前进。',
    '他拒绝了。',
    '“Sorry, I can’t help with that.”',
    'I cannot comply with this request. The guard turns away.',
    "I can't help with that. I can offer you a sword.",
    'I cannot open that door.',
    '风停了。',
  ])('短剧情、对白和含拒绝的叙述仍可正常提交 %s', reply => {
    expect(isMvuStoryRefusal(reply)).toBe(false);
    expect(parseNarrativeReply(reply + code, {}).text).toBe(reply + code);
  });
});

describe('正文提交', () => {
  it('指令与掉落只结算一次，显示、历史与演化使用各自的视图', () => {
    const commit = vi.fn(() => '【掉落】');
    const parsed = parseNarrativeReply('<think>计划</think>' + body);
    const result = finalizeNarrative(parsed, filter, commit);
    expect(commit).toHaveBeenCalledExactlyOnceWith(body);
    expect(result).toEqual({
      content: '发现标记【掉落】', raw: '发现坐标【掉落】', think: '计划',
      evolution: '发现方位<状态结算>HP-2</状态结算><世界之源>0.1</世界之源>',
    });
  });

  it('不同输入路径产生相同的历史与演化正文，预览图和其他异步字段保留', () => {
    const result = finalizeNarrative(parseNarrativeReply(body), filter, () => '');
    const action: ChatMessage = { id: 10, role: 'user', content: '观察' };
    const preview: ChatMessage = { id: 11, role: 'assistant', content: '发', narrativeDraft: 'job', think: '旧预览', choices: ['检查'] };
    const target = { id: 11, ownsPreview: (row: ChatMessage) => row.narrativeDraft === 'job' };
    const fresh = placeNarrative([action], { id: 11 }, result);
    const stream = placeNarrative([action, preview], target, result);
    expect(stream).toHaveLength(2);
    expect(stream[0]).toBe(action);
    expect(stream[1]).toEqual({ ...fresh[1], choices: ['检查'] });
    expect(stream[1].think).toBeUndefined();
    expect(stream[1].narrativeDraft).toBeUndefined();
    expect(preview.content).toBe('发');
    expect(placeNarrative(stream, target, result)).toBe(stream);
  });

  it('预留楼层被占用时阻止提交，也不覆盖由其他任务生成的草稿', () => {
    const rows: ChatMessage[] = [{ id: 12, role: 'assistant', content: '已有内容', narrativeDraft: 'other' }];
    const target = { id: 12, ownsPreview: (row: ChatMessage) => row.narrativeDraft === 'job' };
    expect(() => validateNarrativeTarget(rows, target)).toThrow('预留楼层');
    expect(() => validateNarrativeTarget(rows, { id: 12 })).toThrow('预留楼层');
    const result = finalizeNarrative(parseNarrativeReply('替换'), filter, () => '');
    expect(placeNarrative(rows, target, result)).toBe(rows);
    expect(result.raw).toBeUndefined();
  });

  it('中途停止和联机草稿只构造显示内容，隐藏截断的状态和生命值指令', () => {
    expect(displayNarrative(body, filter)).toBe('发现标记');
    expect(displayNarrative('发现坐标<state>货币+1', filter)).toBe('发现标记');
    expect(displayNarrative('观察<状态结算>HP-2', filter)).toBe('观察');
  });

  it('思考块和击杀奖励块不再送入演化，未完成细纲不被当作正文', () => {
    const result = finalizeNarrative(parseNarrativeReply('草稿</think>真实<击杀结算>100</击杀结算>'), filter, () => '');
    expect(result.think).toBe('草稿');
    expect(result.evolution).toBe('真实');
    expect(outlineStreamDisplay('<剧情推演>未完')).toBe('');
    expect(stripOutlineThinking('<剧情推演>假设</剧情推演> 提纲')).toBe('提纲');
  });

  it.each(['', '   ', '<think>未返回正文</think>'])('空回复不会进入结算 %s', reply => {
    expect(() => parseNarrativeReply(reply)).toThrow('未返回正文内容');
  });
});
