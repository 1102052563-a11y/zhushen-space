import { describe, it, expect } from 'vitest';
import { parseNarrativeReply, displayNarrative, finalizeNarrative } from '../narrativeOutput';

const intro = '<本轮记忆核对>';
const outro = '</本轮记忆核对>';
const block = intro + '\n[往事 S001] 早年的旧约，已经核销。\n' + outro;
const update = '<UpdateVariable><Analysis>无变化</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
const unchanged = (s: string) => s;
describe('模型回显的记忆核对段不能再次写回', () => {
  it('正式发布、独立变量输入及历史中只留正文', () => {
    const parsed = parseNarrativeReply(block + '他核对了旧账。' + block, {});
    expect(parsed.text).toBe('他核对了旧账。');
    const result = finalizeNarrative(parsed, unchanged, () => '');
    expect(result.content).toBe('他核对了旧账。');
    expect(result.raw).toBeUndefined();
    expect(result.evolution).toBe(result.content);
  });
  it('有回显无正文时拒绝结算，即使带有变量指令', () => {
    expect(() => parseNarrativeReply(block + update, {}, true)).toThrow();
    expect(() => parseNarrativeReply(block)).toThrow();
  });
  it('回显中的伪指令丢弃，实际联合变量仍保留一次', () => {
    const parsed = parseNarrativeReply(intro + update + outro + '守在码头。' + update, {}, true);
    expect(parsed.text).toBe('守在码头。' + update);
  });
  it('流式分片停在标签任一位置均不显示核对文本', () => {
    for (let i=1; i<=block.length; i++) {
      expect(displayNarrative('水面' + block.slice(0,i), unchanged)).toBe('水面');
    }
    expect(displayNarrative('水面' + block + '起雾。', unchanged)).toBe('水面起雾。');
  });
  it('保留正常行文，嵌套及截断的资料不进入历史', () => {
    const escaped = block.replaceAll('<','&lt;').replaceAll('>','&gt;');
    for (let i=1; i<=escaped.length; i++) {
      expect(displayNarrative('水面' + escaped.slice(0,i), unchanged)).toBe('水面');
    }
    expect(parseNarrativeReply('门开了。' + intro + block + '内文' + outro + '风吹进来。').text).toBe('门开了。风吹进来。');
    expect(parseNarrativeReply('码头。' + intro + '\\n[往事] 截断').text).toBe('码头。');
    expect(parseNarrativeReply('码头。' + intro + '\n[往事] 截断').text).toBe('码头。');
    expect(parseNarrativeReply('算式写着 a < b。').text).toBe('算式写着 a < b。');
  });
  it('接口只提到开标签时保留后续正文和真正的变量更新', () => {
    for (const pos of [168,174,1540]) {
      const prose = '潮'.repeat(pos);
      const parsed = parseNarrativeReply(prose + intro + '里的约定已经兑现。' + update, {}, true);
      expect(parsed.text).toBe(prose + '里的约定已经兑现。' + update);
    }
  });
  it('正文重复引用两个未配对的开标签时不吞掉后续人物和线索，流式阶段仍隐藏可疑片段', () => {
    const raw = '旧账见' + intro + '里的记载。另看' + intro + '里的约定。\n\n岑砚秋收走凭条，后来又提起恢复舱。';
    expect(displayNarrative(raw, unchanged)).toBe('旧账见');
    expect(parseNarrativeReply(raw, {}).text).toBe('旧账见里的记载。另看里的约定。\n\n岑砚秋收走凭条，后来又提起恢复舱。');
    expect(parseNarrativeReply('纸上有' + intro + '和' + intro + '。\n' + update, {}, true).text)
      .toBe('纸上有和。\n' + update);
  });
  it('双开标签内的记忆资料和伪指令仍被遮蔽，完整嵌套块按原规则消除', () => {
    const data='[往事 S1] 绝不能回填。';
    expect(parseNarrativeReply('夜色。' + intro + '\n' + data + '\n' + intro + '\n' + data + '\n' + update, {}, true).text).toBe('夜色。');
    expect(parseNarrativeReply('夜色。' + intro + intro + update, {}, true).text).toBe('夜色。');
    expect(parseNarrativeReply('夜色。' + intro + intro + data + outro + '从属内容' + outro + '灯亮。', {}).text)
      .toBe('夜色。灯亮。');
  });
  it('残缺提示仅去掉资料行，下一段故事仍有效', () => {
    const story = '窗外天亮了。';
    const echo = intro + '\n回忆时直接采用下列已存经历。\n[往事 S0001] 十七号摊的旧事。\n[人物与核心 C8] 已经离场。';
    expect(parseNarrativeReply(echo + '\n\n' + story, {}).text.trim()).toBe(story);
    expect(() => parseNarrativeReply(echo, {})).toThrow();
  });
  it('兼容转义与全角符号，保留玩家正文提到记忆的普通句子', () => {
    for (const [l,r] of [['＜','＞'], ['&lt;','&gt;'], ['〈','〉']]) {
      expect(parseNarrativeReply(block.replaceAll('<',l).replaceAll('>',r) + '本轮记忆核对无误。').text).toBe('本轮记忆核对无误。');
    }
  });
});