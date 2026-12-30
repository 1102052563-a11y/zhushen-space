import { describe, expect, it } from 'vitest';
import { profileMessages, promptCatalog, type PromptTask } from './index';
import { checkedMessages, reviewRules, reviewTask, type ReviewTask } from './checked';
import { reviewExtra } from './reviewCore';
import { reviewTopics, responseShape } from './reviewSummary';

const source = [{ role: 'system', content: '原规则' }, { role: 'user', content: '玩家提供的素材' }];
const keys = Object.keys(reviewRules) as ReviewTask[];
const native = ['worldEvolution', 'worldWithSummary', 'npcDiary'];

describe('专属核对', () => {
  it('覆盖每个非正文目录项和独立请求，每项都有不同的可展示核对范围', () => {
    const extra = Object.keys(reviewExtra);
    const tasks = Object.keys(promptCatalog).filter(k => !['narrative','branchNarrative'].includes(k));
    expect(keys.sort()).toEqual([...tasks, ...extra].sort());
    expect(Object.keys(reviewTopics).sort()).toEqual(keys);
    expect(new Set(Object.values(reviewTopics)).size).toBe(keys.length);
    for (const key of keys) {
      const task = extra.includes(key) ? undefined : key as PromptTask;
      for (const profile of ['off','deepseek','gemini'] as const) {
        const base = profileMessages(task, profile, source);
        const result = checkedMessages(task, profile, source, key);
        if (native.includes(key)) expect(result).toEqual(base);
        else {
          expect(result[0].content).toContain(reviewRules[key][1]);
          expect(result[0].content.split('【生成前核对】')).toHaveLength(2);
          expect(result.slice(1)).toEqual(base.slice(1));
        }
      }
    }
    expect(source[0].content).toBe('原规则');
  });
  it('正文、分支正文和连接测试原封不动，结算独立核对', () => {
    const preset = [...source, { role: 'assistant', content: '<think>' }];
    for (const task of ['narrative','branchNarrative',undefined] as const) {
      expect(reviewTask(task)).toBeUndefined();
      for (const p of ['off','deepseek','gemini'] as const) {
        expect(checkedMessages(task,p,preset)).toEqual(profileMessages(task,p,preset));
      }
    }
    expect(checkedMessages('settlement','off',preset)[0].content).toContain('回归前快照');
  });
  it('数量按前端给出的字段读取，不把玩家自定义文字复制到系统核对', () => {
    const card = (task: PromptTask, content: string) => checkedMessages(task, 'off',
      [{role:'user',content:content+'\n自定义内容'}])[0].content;
    expect(card('equipUpgrade','本次强化档数 N=1（每 3 级 1 档）')).toContain('总数只能是 1 条');
    expect(card('equipUpgrade','本次强化档数 N=1（每 3 级 1 档）\n现有词缀(affix): 【航向】')).not.toContain('本件没有旧词缀');
    expect(card('equipUpgrade','现有效果(effect): 风向；智力+6')).toContain('不要补写任何');
    expect(card('equipUpgrade','现有效果(effect): 风向【镶嵌加成：智力+6】')).not.toContain('不要补写任何');
    expect(card('craftSuit','【词缀预算】全套合计最多 0 条词缀')).toContain('全部部件合计最多 0 条');
    const skill = card('skillLevel','【升级方式】普通升级（技能点）·本次投入 1 技能点 → 等级 Lv.1 ⇒ Lv.2');
    expect(skill).toContain('目标为 Lv.2');
    expect(skill).not.toContain('自定义内容');
  });
  it('路由重试无叠加，不改 JSON 模式和输入消息', () => {
    const input = source.slice(1);
    const out = checkedMessages(undefined,'off',input,'itemEvolution');
    expect(out[0].content).toContain('物品编号');
    expect(out.slice(1)).toEqual(input);
    expect(checkedMessages(undefined,'off',out,'itemEvolution')).toEqual(out);
    expect(checkedMessages('chestOpen','off',[])).toEqual([]);
  });
  it('结构统计不复述返回中的内容，也不把收到指令等同于实际执行', () => {
    expect(responseShape('[{},{}]',false)).toContain('2 项');
    expect(responseShape('{"操作":[{"path":"隐藏"}]}',false)).toBe('回复中列出 1 项操作，实际变更以结算结果为准。');
    expect(responseShape('<upstore>\nupdateItem("I_0", {})\n</upstore>',false)).toContain('1 行指令');
    expect(responseShape('{"字段":',false)).toContain('文本');
    expect(responseShape('[]',true)).toContain('未统计');
  });
});
