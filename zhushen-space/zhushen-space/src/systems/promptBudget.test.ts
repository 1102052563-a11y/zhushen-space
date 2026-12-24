import { describe, expect, it } from 'vitest';
import { canLean, classifyScene, estimatePromptTokens, NarrativeBudget, type PromptMode } from './promptBudget';

const daily = '我向旅店老板问路。';
const budget = (mode: PromptMode = 'balanced', input = daily) => new NarrativeBudget(classifyScene(mode, input));
const msg = (role: string, content: string) => ({ role, content });

describe('普通正文按场景精简', () => {
  it.each(['我不买装备，只向旅店老板问路。', '我先不买武器，去喝茶。', '和老板聊聊', '我走进酒馆，找个靠窗的位置坐下。', '问路', '观察河边的风景'])('%s', input => {
    expect(budget('balanced', input).active).toBe(true);
  });
  it.each(['继续', '跟上', '我不买装备，先修理装备再问路。', '我不买装备，问问宝石价格。', '我向她询问任务', '聊完后攻击敌人', '我去开箱', '我先查看背包', '看看技能和天赋', '我问老板如何治疗', '我走向交易所', '我向卫兵打听悬赏'])('按场景精简并保护人物档案 %s', input => {
    const b = budget('fast', input);
    expect(b.active).toBe(true);
    expect(canLean(b.scene)).toBe(false);
    expect(b.maxWorldScale).toBeUndefined();
    expect(b.rule('主角会死亡', '原文')).toContain('HP 归零');
  });
  it.each(['问路之后【结算任务】', '回归乐园', '切换世界'])('结算和换世界保留完整输入 %s', input => {
    const b = budget('fast', input);
    expect(b.active).toBe(false);
    expect(b.rule('主角会死亡', '原文')).toBe('原文');
    expect(b.target).toBe(0);
    expect(b.bookLimit).toBe(0);
    expect(b.ruleGroup('在场NPC当前HPEP')).toBe('fixed');
  });
  it('上一轮出现任务不再把跟随和问路当作接取任务', () => {
    for (const mode of ['fast', 'balanced', 'immersive'] as const) {
      for (const input of ['跟上去', '问路', '继续']) {
        const scene = classifyScene(mode, input, '上一份任务已结束。');
        expect(scene.quest).toBe(false);
        expect(new NarrativeBudget(scene).active).toBe(true);
      }
    }
    const scene = classifyScene('balanced', '跟上去', '', false, '接取委托');
    expect(scene.quest).toBe(true);
    expect(new NarrativeBudget(scene).rule('击杀阶位上限', '本世界任务限制')).toBe('本世界任务限制');
  });
  it.each([['fast', 10000, 4000, 18000, 5000], ['balanced', 18000, 5000, 30000, 8000], ['immersive', 36000, 10000, 46000, 15000]] as const)('档位 %s 选择独立预算，实战和装备保留专项规则', (mode, target, wb, fight, battleWb) => {
    const b = budget(mode, '我接下委托');
    expect([b.target, b.bookLimit]).toEqual([target, wb]);
    const battle = budget(mode, '拔刀迎战敌人');
    expect([battle.target, battle.bookLimit]).toEqual([fight, battleWb]);
    for (const tag of ['属性战力量化表', '战斗技能与数值']) expect(battle.rule(tag, '完整战斗规则')).toBe('完整战斗规则');
    expect(budget(mode, '打造装备').rule('装备生成总纲', '装备生成')).toBe('装备生成');
    expect(b.ruleGroup('主角状态输出')).toBe('fixed');
    expect(b.ruleGroup('剧情大总结')).toBe('data');
    expect(b.ruleGroup('在场NPC当前HPEP')).toBe('data');
  });
  it('统计世界书选用与超额，保留关键条目时不谎报达标', () => {
    const b = budget('fast');
    b.noteBook(8, 2, 6000, ['关键'.repeat(2300), '协议']);
    const report = b.report('', []);
    expect(report).toContain('命中 8 条，选用 2 条');
    expect(report).toContain('4602 / 4000');
    expect(report).toContain('超出目标');
  });
  it('战斗状态、上一段危险或本回合规划都能保护人物资料，忽略旧的机器字段', () => {
    expect(canLean(classifyScene('fast', daily, '', true))).toBe(false);
    expect(canLean(classifyScene('balanced', daily, '敌人突然扑向你。'))).toBe(false);
    expect(canLean(classifyScene('balanced', daily, '', false, '先聊两句，随后敌袭'))).toBe(false);
    expect(canLean(classifyScene('balanced', daily, '老板放下茶杯。<state>hp.B1 = 100</state>'))).toBe(true);
  });
  it('不修改自定义规则、正文字数、状态、结算与其他协议', () => {
    const b = budget('balanced', '我不买装备，只向旅店老板问路。');
    const text = '写到指定字数 <state>... </state>';
    for (const tag of ['主角状态输出', 'HP_EP结算输出', '编辑语言', '文风黑名单', '正文篇幅', '在场角色编号表']) {
      expect(b.rule(tag, text)).toBe(text);
    }
    expect(b.rule('配角独立人格反谄媚', text, true)).toBe(text);
    expect(b.rule('对主角态度四轴渐进', text, true)).toBe(text);
    expect(b.rule('对主角态度四轴渐进', text)).toBe(text); // 均衡档社交时保留关系详表
    expect(b.rule('装备生成总纲', text)).toBe('');
    expect(b.rule('装备生成总纲', text, true)).toBe(text);
    expect(b.rule('属性战力量化表', text, true)).toBe(text);
    expect(budget('immersive').rule('属性战力量化表', text)).toBe(text);
    expect(budget('original').rule('属性战力量化表', text)).toBe(text);
    expect(b.rule('击杀阶位上限', text)).toContain('optional:true');
    expect(b.rule('主角会死亡', text)).toContain('HP 归零');
  });
  it('极速保留所有状态字段、结算语法和编辑操作，玩家覆盖不缩写', () => {
    const b = budget('fast', '继续');
    const state = b.rule('主角状态输出', '默认');
    for (const key of ['location', 'appearance', 'status']) expect(state).toContain('character.B1.' + key);
    expect(b.rule('HP_EP结算输出', '默认')).toMatch(/<状态结算>\n主角 当前HP：.*当前EP：.*\n.*\n<\/状态结算>/);
    expect(b.rule('编辑语言', '默认')).toContain('item.move');
    expect(b.rule('编辑语言', '定制', true)).toBe('定制');
  });
  it.each(['claude', 'gemini', 'deepseek', 'alu'])('仅省略 %s 出厂预设里的独立战斗段', async key => {
    const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
    const raw = JSON.parse((await fs.readFile('public/presets/zhushen-' + key + '.json', 'utf8')).replace(/^\uFEFF/, ''));
    const blocks = raw.prompts.filter((p: { identifier: string; content?: string }) =>
      !budget().keepPreset(true, p.identifier, p.content || ''));
    expect(blocks).toHaveLength(1);
    const [{ identifier, content }] = blocks;
    expect(content).not.toMatch(/字数|{{/);
    expect(budget().keepPreset(true, identifier, content + '自定义内容')).toBe(true);
    expect(budget().keepPreset(false, identifier, content)).toBe(true);
    expect(budget('balanced', '战斗').keepPreset(true, identifier, content)).toBe(true);
    expect(budget('original').keepPreset(true, identifier, content)).toBe(true);
    expect(budget('immersive').keepPreset(true, identifier, content)).toBe(true);
  });
});

describe('正文软预算', () => {
  it('仅合并完整相同的记忆条目，保留不同标签、多行文本与原始档', () => {
    const lines = ['[长期事实] 约定\n\n续行', '[近期记忆] 约定\n\n续行', '[长期事实] 约定\n\n续行'];
    expect(budget().recall(lines)).toEqual(lines.slice(0, 2));
    expect(budget('original').recall(lines)).toBe(lines);
  });
  it.each([['fast', 4], ['balanced', 6], ['immersive', 10], ['original', 12]] as const)('超预算时 %s 只移除较早的完整回合', (mode, left) => {
    const recent = Array.from({ length: 12 }, (_, i) => msg(i % 2 ? 'assistant' : 'user', '第' + i + '条'));
    const player = [msg('system', '面板')];
    const end = [msg('user', '玩家本轮输入'), msg('assistant', '预填')];
    const assembled = [...recent, ...player, ...end];
    const b = budget(mode);
    const sys = '字'.repeat(40000);
    b.fit(sys, assembled, recent, { 主角档案: player, 玩家: end });
    expect(assembled).toEqual([...recent.slice(-left), ...player, ...end]);
    expect(recent).toHaveLength(12);
    expect(b.report(sys, assembled)).toContain('主角档案');
    if (mode !== 'original') expect(b.report(sys, assembled)).toContain('超过软预算');
  });
  it('不切开自定义注入、系统、孤立楼层，保护旧开场和近五楼', () => {
    const old = [msg('assistant', '开场'), msg('user', '请求'), msg('assistant', '回答'), msg('system', '不可删')];
    const recent = [...old, ...Array.from({ length: 5 }, () => msg('assistant', '近况'))];
    const history = [...recent];
    history.splice(2, 0, msg('system', '玩家自定义注入'));
    const original = [...history];
    budget().fit('满'.repeat(20000), history, recent, {});
    expect(history).toEqual(original);
  });
  it('统计仅覆盖实发文本，估算口径不计重复的调试副本', () => {
    const b = budget();
    const recent = Array.from({ length: 10 }, (_, i) => msg(i % 2 ? 'assistant' : 'user', '字'));
    const assembled = [...recent];
    b.fit('abcd', assembled, recent, {});
    expect(assembled).toEqual(recent);
    expect(estimatePromptTokens('abcd中文🌞')).toBe(4);
    const report = b.report('abcd', assembled);
    expect(report).toContain('输入 14 字符，约 11 Token');
    expect(report).toContain('历史原文  ≈ 10 Token  90.9%');
  });
});
