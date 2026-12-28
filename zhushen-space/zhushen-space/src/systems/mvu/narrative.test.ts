import { beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { usePlayer } from '../../store/playerStore';
import { insertMvuPrompt, isMvuPrompt, prepareMvuSettlement } from './narrative';

const inputs = [
  { role: 'system', content: '规则' }, { role: 'assistant', content: '上一回合' },
  { role: 'user', content: '现在出发' }, { role: 'assistant', content: '<think>' },
];
const reply = (ops: object[]) => '出发。<UpdateVariable><Analysis>Leaving the camp.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

beforeEach(() => {
  useItems.setState({ settings: { ...useItems.getState().settings, enabled: true } });
  usePlayer.setState({ settings: { ...usePlayer.getState().settings, enabled: false } });
});

it('动态变量靠近最终输入，不移动预填，列表与两份 YAML 规则均能解析', () => {
  const messages = insertMvuPrompt(inputs);
  expect(inputs).toHaveLength(4);
  expect(messages.slice(-2)).toEqual(inputs.slice(-2));
  const prompt = messages[2].content;
  expect(isMvuPrompt(prompt)).toBe(true);
  const [, list, rules, format] = prompt.split(/^---\n/m);
  expect(load(list.match(/<status_current_variable>\n([\s\S]*)\n<\/status_current_variable>/)![1]))
    .toMatchObject({ 主角: { 生命值: expect.any(Number) }, 装备: {}, 技能: {}, NPC: {}, 宠物: {}, 任务: {} });
  expect(load(rules)).toMatchObject({ 变量更新规则: { 装备: {}, 技能: {}, NPC: {}, 宠物: {}, 任务: {} } });
  expect(prompt).not.toMatch(/新增任务|新增势力|^ *(?:副职业|势力|_势力归档|世界声誉|成就|返场NPC):/m);
  expect(load(format)).toMatchObject({ 变量输出格式: { format: expect.stringContaining('<JSONPatch>') } });
  expect(prompt).not.toContain('{{format_message_variable');
});

it('仅替换内置系统说明里的旧指令，不能改写用户输入与历史正文', () => {
  const old = '<钦定穿搭>在 <state> 指令里写 outfit.B1 = 无。只能从该角色衣柜中选择。\n' +
    '【自定义能量条·剧情资源】用 <state> 写 res.B1.rage += 1\n- **记账指令**：进入本世界后先用「当地货币名 = 银币」';
  const messages = insertMvuPrompt(['system', 'assistant', 'user'].map(role => ({ role, content: old })));
  expect(messages[0].content).not.toMatch(/<state>|outfit.B1|当地货币名 =/);
  expect(messages[0].content).toContain('MVU 能量条');
  expect(messages[1].content).toBe(old);
  expect(messages.at(-1)?.content).toBe(old);
});

it('只有联合生成调整旧世界书的全文末尾和掉落指令，独立生成及原文不变', () => {
  const content = '[mvu_plot]模块-任务推进\n计入全文末尾隐藏 <世界之源> 块的累计\n' +
    '总量以全文末尾隐藏的 <世界之源> 块为准\n[mvu_plot]规则：击杀掉落\n掉落一律用 <upstore> 的 createItem 写进背包(装备/材料)';
  const original = [{ role: 'system', content }, ...inputs.slice(1)];
  const sent = insertMvuPrompt(original)[0].content;
  expect(sent).not.toMatch(/全文末尾|<upstore>/);
  expect(sent.match(/<世界之源>/g)).toHaveLength(2);
  expect(sent).toContain('/物品/-');
  expect(insertMvuPrompt(original, '', true)[0].content).toBe(content);
  expect(original[0].content).toBe(content);
});

it('模型不能自行开补充请求、篡改变量分组或跨组重复发放同一物品', () => {
  const prompt = insertMvuPrompt(inputs)[2].content;
  for (const ops of [
    [{ op: 'insert', path: '/补充演化', value: { 物品: true } }],
    [{ op: 'remove', path: '/技能' }],
    [{ op: 'insert', path: '/新增物品/-', value: { 名称: '青剑', 类型: '凡物', 数量: 1, 效果: '锋利' } },
      { op: 'insert', path: '/新增装备/-', value: { 名称: '青·剑', 类型: '武器', 品级: '白色', 效果: '锋利' } }],
  ]) {
    const mvu = prepareMvuSettlement(reply(ops), { prompt });
    expect(mvu.plan.pending).toBeTruthy();
    expect(mvu.apply).toBeUndefined();
  }
});

it('设施已发放的装备不再入库，其他变更依然生效', () => {
  const mvu = prepareMvuSettlement(reply([
    { op: 'insert', path: '/新增装备/-', value: { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利' } },
    { op: 'delta', path: '/主角/乐园币', value: 5 },
  ]), {}, '', ['青·剑']);
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.commands).toContain('5');
  mvu.apply!();
  expect(useItems.getState().items.some(i => i.name === '青剑')).toBe(false);
});
