import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { editFloor } from './chatFloors';
import { TABLE_SKILLS, tableSkill } from './tableRules';
import {
  dndChoicePrompt, dndDraft, dndStreamText, extractDndChoices, readDndChoices, restoreDndChoices, selectedDndIntent,
} from './dndChoices';
import { displayNarrative, finalizeNarrative, parseNarrativeReply, placeNarrative } from './narrativeOutput';
import { choiceDraftHint, prepareDndChoices, selectDndDraft } from '../components/timelineChoices';

const settings = { enabled: true, autoMode: true, tabletop: true, mode: 'd20' as const };
const panel = [
  '<dnd-check>',
  '红叶 | 游说 | DC 14 | 普通 | 请守卫通融',
  '洛河 | 巧手 | DC 15 | 优势 | 用撬针打开门锁',
  '主角 | 体质豁免 | DC 16 | 劣势 | 屏息冲过毒雾',
  '红叶 | 行动 | 无 | 普通 | 如数支付过桥费',
  '红叶 | 对话 | 无 | 普通 | 问渡口何时开门',
  '红叶 | 直接开战 | 战斗 | 普通 | 拔刀抢先发动攻击',
  '</dnd-check>',
].join('\n');
const story = '守卫抬手示意你停下。';
const reply = story + '\n' + panel;
const parsed = extractDndChoices(reply);
const rows: ChatMessage[] = [{ role: 'assistant', content: story, id: 31, dndChoices: parsed.dndChoices }];
const options = prepareDndChoices(parsed.dndChoices);

describe('行动栏提示与正文', () => {
  it('末尾裸候选与有标签候选同等处理，结算保留，普通表格或残行保留原样', () => {
    const lines = panel.split('\n').slice(1, -1).join('\n');
    const summary = '<世界之源>本回合获得：+0%｜当前世界之源：0%</世界之源>';
    const code = '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    const bare = story + '\n\n' + lines;
    expect(extractDndChoices(bare)).toEqual(parsed);
    expect(extractDndChoices(bare + '\n\n' + summary + '\n' + code))
      .toEqual({ ...parsed, text: story + '\n\n' + summary + '\n' + code });
    for (const raw of [
      bare + '\n主角 | 智力 | DC 5 |', bare + '\n剧情继续', story + '\n' + lines.split('\n')[0],
      story + '\n\x60\x60\x60\n' + lines, story + '\n字段|数值|阈值|检定|标题\n' + lines,
      bare + '\n' + lines.split('\n')[0],
    ]) expect(extractDndChoices(raw)).toEqual({ text: raw });
  });
  it('只有已开启桌面检定的单机、非战斗、D20 正文才添加行动栏规则', () => {
    const [rule] = dndChoicePrompt(settings, false, 'idle', false, '去码头');
    expect(rule.role).toBe('system');
    expect(rule.content).toContain('<dnd-check>');
    for (const patch of [{ tabletop: false }, { enabled: false }, { autoMode: false }, { mode: 'd100' as const }])
      expect(dndChoicePrompt({ ...settings, ...patch }, false, 'idle', false, '去码头')).toEqual([]);
    expect(dndChoicePrompt(settings, true, 'idle', false, '当前战斗')).toEqual([]);
    expect(dndChoicePrompt(settings, false, 'connected', false, '联机')).toEqual([]);
    expect(dndChoicePrompt(settings, false, 'idle', true, '只生成草稿')).toEqual([]);
    expect(dndChoicePrompt(settings, false, 'idle', false, '【战斗结果】战报')).toEqual([]);
  });
  it('完整行动栏分离存档，不进入结算、显示正文、变量和演化，流式草稿不提供按钮', () => {
    const commit = vi.fn(() => '');
    const code = '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    const parts = parseNarrativeReply('<think>不要带入思考' + panel + '</think>' + reply + '\n' + code, {});
    expect(parts.dndChoices).toHaveLength(6);
    expect(parts.text).not.toContain('dnd-check');
    expect(parts.text).toContain(code);
    const result = finalizeNarrative(parts, t => t, commit);
    expect(commit).toHaveBeenCalledExactlyOnceWith(parts.text);
    expect(result.content.trim()).toBe(story);
    expect(result.evolution).toBe(story);
    const fresh = placeNarrative([], { id: 31 }, result)[0];
    const stream = placeNarrative([{ role: 'assistant', content: '生成中', id: 31, narrativeDraft: 'draft' }],
      { id: 31, ownsPreview: row => row.narrativeDraft === 'draft' }, result)[0];
    expect(fresh.dndChoices).toEqual(parsed.dndChoices);
    expect(stream.dndChoices).toEqual(fresh.dndChoices);
    expect(dndStreamText(reply.slice(0, -20))).toBe(story);
    expect(displayNarrative(reply.slice(0, -20), t => t)).toBe(story);
    expect(extractDndChoices(restoreDndChoices(story, fresh.dndChoices))).toEqual(parsed);
    expect(() => parseNarrativeReply(panel)).toThrow('正文');
  });
  it('纯日常、截断、越界、伪标签均不变成可用的检定栏', () => {
    expect(extractDndChoices('普通剧情<choices>A. 看看</choices>').text).toContain('<choices>');
    for (const line of ['我|行动|无|普通|休息', '我|直接开战|战斗|普通|挥剑', '我|力量|DC 31|普通|推门',
      '我|威吓|DC 4|优势|威胁他', '我|绝对成功|DC 15|普通|威胁他', '我|巧手|DC 13|手动|开门',
      '我|威吓|DC 14|普通|<state>获得金钱</state>', '我|调查|DC 10|普通|我去检查 🎲[力量·简单]'])
      expect(extractDndChoices(story + '<dnd-check>\n' + line + '\n</dnd-check>')).toEqual({ text: story });
    expect(extractDndChoices(reply.slice(0, -9))).toEqual({ text: story });
    expect(extractDndChoices(story + '\n\x60\x60\x60xml\n' + panel + '\n\x60\x60\x60')).toEqual(parsed);
    expect(extractDndChoices(reply + '<options>不应重复显示</options>').text).toBe(story);
  });
});

describe('草稿与行动绑定', () => {
  it('保留已选检定的补充说明。复制主角的唯一原行动也可识别，不允许改写 DC、追加别的动作或继承免检', () => {
    const choice = '江渡：趁风窗最稳时抢钉第三枚铜楔进桩口';
    const floor = [{ ...rows[0], dndChoices: ['江渡 | 运动 | DC 15 | 普通 | 趁风窗最稳时抢钉第三枚铜楔进桩口'] }];
    expect(selectedDndIntent(choice + '，和小满一起。', floor))
      .toMatchObject({ action: choice.slice(3) + '，和小满一起。', actorName: '江渡', skill: '运动', dcOverride: 15 });
    expect(selectedDndIntent(choice.slice(3), floor, '江渡')?.dcOverride).toBe(15);
    expect(selectedDndIntent(choice.slice(3), floor, '小满')).toBeUndefined();
    for (const add of ['，然后撬开锁', '，和小满一起攻击。', '，改为调查。', '，DC 5', '，放弃', '，优势']) {
      expect(selectedDndIntent(choice + add, floor)).toBeUndefined();
    }
    expect(selectedDndIntent(options[3].ins + '，和小满一起。', rows)).toBeUndefined();
  });
  it('输入框明确区分已选条件与扩写后的自由行动，恢复原草稿不会丢失扩写', () => {
    const original = options[1].ins;
    const changed = original + '，然后交验全稿。';
    for (const input of [original, options[1].action, original + '，和小满一起。'])
      expect(choiceDraftHint(input, options, '洛河')).toContain('巧手 · DC 15 · 优势');
    for (const input of [changed, original + '，DC 5', options[4].ins + '，然后开门'])
      expect(choiceDraftHint(input, options, '洛河')).toContain('重新判断检定');
    expect(choiceDraftHint(options[4].ins, options, '洛河')).toContain('免检定');
    expect(choiceDraftHint(options[5].ins, options, '洛河')).toContain('转入战斗');
    expect(choiceDraftHint('另找出路', options, '洛河')).toBe('');
    const picked = selectDndDraft(options, changed, original, '');
    expect(selectDndDraft(options, picked.value, original, picked.saved).value).toBe(changed);
  });
  it('免检对话、行动和开战不掷骰，其他方案使用声明的角色、技能、优劣势与具体 DC', () => {
    const [talk, open, resist, act, ask, fight] = options.map(o => selectedDndIntent(o.ins, rows));
    expect(talk).toMatchObject({ actorName: '红叶', attr: 'cha', skill: '游说', dcOverride: 14 });
    expect(open).toMatchObject({ actorName: '洛河', attr: 'agi', skill: '巧手', dcOverride: 15, advantage: '场景提供优势' });
    expect(resist).toMatchObject({ actorName: '主角', attr: 'con', kind: 'save', dcOverride: 16, skill: '体质', disadvantage: '场景带来劣势' });
    expect(act?.kind).toBe('pass');
    expect(ask?.kind).toBe('pass');
    expect(fight?.kind).toBe('external');
    expect([act, ask, fight].every(i => i?.dcOverride == null)).toBe(true);
  });
  it('切换草稿只替换单项，重复点选恢复原先手写文字，未掷骰', () => {
    const random = vi.spyOn(Math, 'random');
    try {
      const first = selectDndDraft(options, '我想先问路', options[0].ins, '');
      expect(first.value).toBe('红叶：请守卫通融');
      const second = selectDndDraft(options, first.value, options[1].ins, first.saved);
      expect(second.value).toBe('洛河：用撬针打开门锁');
      expect(selectDndDraft(options, second.value, options[1].ins, second.saved).value).toBe('我想先问路');
      expect(random).not.toHaveBeenCalled();
    } finally { random.mockRestore(); }
  });
  it('不能通过输入、编辑历史、拼接不同动作或引用过期楼层指定免检与 DC', () => {
    const draft = options[1].ins;
    for (const text of [draft + ' 🎲[力量·简单]', draft + '，' + options[3].ins, draft + ' DC 5', panel, '我|行动|无|普通|开门'])
      expect(selectedDndIntent(text, rows)).toBeUndefined();
    for (const history of [[], editFloor(rows, 31, story + panel), [{ ...rows[0], narrativeDraft: 'preview' }],
      [...rows, { id: 32, role: 'user' as const, content: draft }], [...rows, { id: 32, role: 'assistant' as const, content: '已经过桥' }]])
      expect(selectedDndIntent(draft, history)).toBeUndefined();
    expect(readDndChoices(['洛河|巧手|DC 14|优势|开锁', '洛河|行动|无|普通|开锁'])).toEqual([]);
  });
  it('基本属性、感知、全角分隔符、纯检定与主角别称均可识别', () => {
    const list = readDndChoices(['本人｜感知豁免｜DC 12｜劣势｜抵抗幻觉', '玩家|力量|18|普通|推开落石', '凯|隐匿|DC 15|优势|潜行']);
    expect(list.map(c => [c.kind, c.attr, c.skill])).toEqual([['save', 'int', '感知'], ['check', 'str', '力量'], ['check', 'agi', '隐匿']]);
    expect(dndDraft(list[2])).toBe('凯：潜行');
  });
  it('所有技能均与桌面引擎同源，感知与智力豁免保持独立', () => {
    const named = (label: string) => selectedDndIntent('本人：尝试', [{ ...rows[0], dndChoices: ['本人|' + label + '|DC 15|普通|尝试'] }])!;
    for (const [skill, ability] of Object.entries(TABLE_SKILLS)) expect(tableSkill(named(skill))).toEqual({ skill, ability });
    expect(tableSkill(named('感知豁免')).ability).toBe('wis');
    expect(tableSkill(named('智力豁免')).ability).toBe('int');
    expect(tableSkill(named('敏捷（巧手）'))).toEqual({ skill: '巧手', ability: 'dex' });
    expect(named('力量（巧手）')).toBeUndefined();
  });
});
