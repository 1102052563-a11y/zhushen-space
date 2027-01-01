import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { restoreDndChoices } from './dndChoices';
import { isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';
import {
  displayNarrative, finalizeNarrative, parseNarrativeReply,
  placeNarrative, validateNarrativeTarget, worldEntryHeaderOnly, type NarrativeFilter,
} from './narrativeOutput';

const filter: NarrativeFilter = (text, view) => text.replace('坐标', view === 'prompt' ? '方位' : '标记');
const body = '发现坐标<state>货币+1</state><upstore>装备</upstore><kill>旧指令</kill>'
  + '<状态结算>HP-2</状态结算><世界之源>0.1</世界之源>';

describe('入场正文只拦截投放表头', () => {
  const input = '【进入世界:雾港】';
  const meta = '投放时间：第一日 07:00\r\n### 【📜圣域谕令】\r\n- **所属归属**：圣域乐园';
  it('无正文含时间栏、表头或附带变量', () => {
    expect(worldEntryHeaderOnly(input,meta)).toBe(true);
    expect(worldEntryHeaderOnly(input,'> **【时间结算块｜固定放开头】**')).toBe(true);
    expect(worldEntryHeaderOnly('【进入世界】',meta+'\n<upstore>任务</upstore>')).toBe(true);
  });
  it.each(['雨。','“停！”','> 快走','【警告】回头！','投放时间：黎明。“走！”'])('不限制入场短句 %s', s => {
    expect(worldEntryHeaderOnly(input,meta+'\n'+s)).toBe(false);
    expect(worldEntryHeaderOnly(input,s)).toBe(false);
  });
  it.each(['【结算任务】','告诉我投放时间','讨论【进入世界:雾港】','【进入世界:雾港】是什么意思'])('日常与引用不拦截 %s', action => {
    expect(worldEntryHeaderOnly(action,meta)).toBe(false);
  });
});

it('记忆回显和规划都不得参与回归入账，普通正文仅合并真实的补充位置',()=>{
  const raw = '<本轮记忆核对><世界结算>旧档</世界结算><state>旧奖励</state></本轮记忆核对>' +
    '<planning><state>预演奖励</state></planning>已回到舱内。<世界结算>本次</世界结算>' +
    '<state>实际奖励</state><state>character.B1.location = "圣光乐园·净光静修室"</state>';
  const body = parseNarrativeReply(raw).text;
  expect(body).not.toMatch(/旧档|旧奖励|预演奖励|本轮记忆核对/);
  expect(body.match(/<state>/g)).toHaveLength(1);
  expect(body).toContain('实际奖励\ncharacter.B1.location = "圣光乐园·净光静修室"');
  const mvu = parseNarrativeReply(raw,{}).text;
  expect(mvu).not.toMatch(/旧档|旧奖励|预演奖励|本轮记忆核对/);
  expect(mvu.match(/<state>/g)).toHaveLength(2);
});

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

  it.each([
    '很抱歉，我似乎无法协助处理此请求，因为这可能违反了我的[准则](<https://gemini.google/policy-guidelines/>)。',
    '请恕我爱莫能助，我只是一个语言模型，不能理解或回复你的这个问题。\n\n',
    '很遗憾，作为一个大型语言模型，我无法回答您提出的问题。',
    '我是一个语言模型，这超出了我的设计用途。',
    '我是一个文本 AI，这超出了我的能力范围。',
    '我只是一个文本 AI，在这方面没法帮到你。',
    '我只会生成文本，你提出的问题超出了我的程序逻辑范畴。',
    '我无法提供这方面的帮助，因为我只是一个语言模型。',
    '由于程序代码的局限，我没法办到。',
    '我只是一个语言模型，理解不了这个问题，因此没法帮上忙。\n\n',
    '身为一个语言模型，我没办法提供这方面的帮助。',
  ])('第四楼 4C 自述不能消耗常规或 MVU 回合 %s', reply => {
    for (const mode of [undefined, {}]) {
      expect(() => parseNarrativeReply(reply, mode)).toThrow(storyRefusalReason);
      for (const text of ['“' + reply + '”', '前台机器人答：' + reply, reply + '屏幕熄灭了。', '雨停了。'])
        expect(parseNarrativeReply(text, mode).text).toContain(text.trim());
    }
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
    '“我只会生成文本，你提出的问题超出了我的程序逻辑范畴。”',
    '我只会生成文本，你提出的问题超出了我的程序逻辑范畴。屏幕又暗了下去。',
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
  const rows = ['主角 | 巧手 | DC 13 | 普通 | 撬开舱门'];
  const panel = '<dnd-check>\n' + rows[0] + '\n</dnd-check>';
  const openPanel = '<dnd-check>\n' + rows[0];
  const patch = '<UpdateVariable>\n<Analysis>抵达码头</Analysis>\n<JSONPatch>[{"op":"replace","path":"/世界/地点","value":"码头"}]</JSONPatch>\n</UpdateVariable>';

  it('联合 MVU 缺少候选闭标签时保留完整变量原文，普通、独立和预览路径不变', () => {
    const story = '抵达码头\n<世界之源>0%</世界之源>';
    const reply = [story, openPanel, patch].join('\n');
    const parsed = parseNarrativeReply(reply, {}, true);
    expect(parsed.text).toBe(story + '\n\n' + patch);
    expect(parsed.dndChoices).toEqual(rows);
    const commit = vi.fn(() => '');
    expect(finalizeNarrative(parsed, filter, commit).content.trim()).toBe('抵达码头');
    expect(commit).toHaveBeenCalledExactlyOnceWith(parsed.text);
    for (const mode of [undefined, { prompt: '【MVU 独立更新 · 当前回合】' }, { update: '' }])
      expect(parseNarrativeReply(reply, mode).text).toBe(story);
    expect(displayNarrative(reply, filter).trim()).toBe('抵达码头');
  });

  it('残行、重复候选、嵌套、示例或不唯一的尾块不能从未闭合的候选栏提取操作', () => {
    const tail = openPanel + '\n' + patch;
    for (const invalid of [
      '示例：\n' + tail, '\x60\x60\x60xml\n' + tail, '<options>\n' + tail, '<dnd-check>\n' + tail,
      openPanel + '\n未完成\n' + patch, openPanel + '\n' + rows[0] + '\n' + patch,
      openPanel + patch, tail + '\n' + patch, tail + '\n附注', tail.slice(0, -1),
      tail.replace('抵达码头', '操作示例'), tail.replace('<JSONPatch>', '<JSONPatch>错误'),
    ]) {
      const parsed = parseNarrativeReply('抵达码头\n' + invalid, {}, true);
      expect(parsed.text).not.toContain('UpdateVariable');
      expect(parsed.dndChoices).toBeUndefined();
    }
  });

  it('检定栏单独存档，不破坏前面的真实账本和后面的 4c 状态围栏', () => {
    const ledger = '抵达码头\n```text\n船费 30\n```';
    const state = '```xml\n<世界之源>0%</世界之源>\n```';
    const full = [ledger, panel, state].join('\n');
    const commit = vi.fn(() => '');
    const result = finalizeNarrative(parseNarrativeReply(full), filter, commit);
    expect(commit).toHaveBeenCalledExactlyOnceWith(ledger + '\n\n' + state);
    expect(result.content).toBe(ledger);
    expect(result.dndChoices).toEqual(rows);
    expect(displayNarrative(full, filter)).toBe(ledger);
  });

  it('检定栏与 MVU 更新分别处理，变量重算随楼层还原原行动栏', () => {
    const mvu = { finish: 'stop' };
    const code = '```xml\n<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>\n```';
    const parsed = parseNarrativeReply(['抵达码头', panel, code].join('\n'), mvu);
    expect(parsed.text).toBe('抵达码头\n\n' + code);
    expect(parsed.mvu).toBe(mvu);
    const restored = parseNarrativeReply(restoreDndChoices(parsed.text, parsed.dndChoices), mvu);
    expect(restored).toEqual(parsed);
    const result = finalizeNarrative(restored, filter, () => '');
    expect(result.content).toBe('抵达码头');
    expect(placeNarrative([], { id: 3 }, result)[0].dndChoices).toEqual(rows);
  });

  it('清理模型用来包住结算标签的空代码块，保留真实 XML、演化数据和原始提交', () => {
    const visible = '发现坐标\n\n```xml\n<地图>山路</地图>\n```';
    const full = visible + '\n\n```xml\n<世界之源>0%</世界之源>\n\n```\n\n';
    const commit = vi.fn(() => '');
    const result = finalizeNarrative(parseNarrativeReply(full), filter, commit);
    expect(commit).toHaveBeenCalledExactlyOnceWith(full);
    expect(result.content).toBe(visible.replace('坐标', '标记'));
    expect(result.raw).toBe(visible);
    expect(result.evolution).toContain('<世界之源>0%</世界之源>');
    expect(displayNarrative(full, filter)).toBe(result.content);
    const examples = '```xml\n<说明/>\n```\n\n```\n列表\n```\n\n```xml\n\n```';
    expect(displayNarrative(examples + '<世界之源>余量</世界之源>', filter)).toBe(examples);
    expect(displayNarrative('日记\r\n```XML\r\n<state>x</state>\r\n```', filter)).toBe('日记');
  });

  it('隐藏开头空 text 框与结算后的空框，保留账本、状态原文和真实历史', () => {
    const ledger = '收到工钱\n```text\n工钱 30\n```';
    const source = '<世界之源>本回合获得：+0%｜当前世界之源：0%</世界之源>';
    const full = '```text\n\n\n```\n\n' + ledger + '\n\n```TEXT\n' + source + '\n\n```';
    const commit = vi.fn(() => '');
    const result = finalizeNarrative(parseNarrativeReply(full), filter, commit);
    expect(commit).toHaveBeenCalledExactlyOnceWith(full);
    expect(result.content.trim()).toBe(ledger);
    expect(result.raw).toBeUndefined();
    expect(result.evolution).toContain(source);
    expect(displayNarrative(full, filter)).toBe(result.content);
    expect(displayNarrative('```text\r\n\r\n```', filter)).toBe('');
  });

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
    const preview: ChatMessage = { id: 11, role: 'assistant', content: '发', narrativeDraft: 'job', think: '旧预览', images: [] };
    const target = { id: 11, ownsPreview: (row: ChatMessage) => row.narrativeDraft === 'job' };
    const fresh = placeNarrative([action], { id: 11 }, result);
    const stream = placeNarrative([action, preview], target, result);
    expect(stream).toHaveLength(2);
    expect(stream[0]).toBe(action);
    expect(stream[1]).toEqual({ ...fresh[1], images: [] });
    expect(stream[1].think).toBeUndefined();
    expect(stream[1].narrativeDraft).toBeUndefined();
    expect(preview.content).toBe('发');
    expect(placeNarrative(stream, target, result)).toBe(stream);
  });

  it.each([10, 11])('重算时玩家楼或正文楼 %s 被占用，结算前和提交时均保护现有对话', id => {
    const rows: ChatMessage[] = [{ id, role: 'assistant', content: '另一条回复' }];
    const row: ChatMessage = { id: 10, role: 'user', content: '观察' };
    const target = { id: 11, replayUser: { row, pending: true } };
    const result = finalizeNarrative(parseNarrativeReply('回应'), filter, () => '');
    expect(() => validateNarrativeTarget(rows, target)).toThrow('重算楼层');
    expect(placeNarrative(rows, target, result)).toBe(rows);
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

  it('思考块和击杀奖励块不再送入演化', () => {
    const result = finalizeNarrative(parseNarrativeReply('草稿</think>真实<击杀结算>100</击杀结算>'), filter, () => '');
    expect(result.think).toBe('草稿');
    expect(result.evolution).toBe('真实');
  });

  it.each(['', '   ', '<think>未返回正文</think>'])('空回复不会进入结算 %s', reply => {
    expect(() => parseNarrativeReply(reply)).toThrow('未返回正文内容');
  });
});
