import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { NPC_COT_RULE } from '../../promptRules';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import { npcChatCompletion, petChatCompletion } from '../npcEvolutionHelpers';
import { cleanSocialInstructions as clean, socialPrompts } from './social';

let npcRules: string;
beforeAll(async () => {
  const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
  const preset = JSON.parse((await fs.readFile('public/presets/npc.json', 'utf8')).replace(/^\uFEFF/, ''));
  const combine = (rules: { content: string }[]) => rules.map(r => r.content).join('\n\n');
  npcRules = combine(preset.prompts.npc.rules).replace('${thinking_content}', '') + '\n' + NPC_COT_RULE;
});
afterEach(() => { vi.restoreAllMocks(); });

it.each(['npcEvolution', 'npcEvolutionGroup', 'petEvolution', 'petCultivation'])('%s 清理内置草稿，保留变更规则和按角色分段的空标签', task => {
  const group = '\n<npc id="C2"><state></state><upstore></upstore></npc>';
  const input = npcRules + group;
  const result = clean(task, input, 'system');
  expect(result).not.toMatch(/<\/?think(?:ing)?>|思维链|逐条作答/);
  expect(result).toContain('好感度审查');
  expect(result).toContain('标签分工');
  expect(result.endsWith(group)).toBe(true);
  expect(clean(task, result, 'system')).toBe(result);
  expect(clean(task, input, 'user')).toBe(input);
  expect(clean(task, input, 'assistant')).toBe(input);
});

it.each([
  ['npcEvolution', '按系统提示里的「NPC 演化思维链」对角色 C2 逐项自检', '只为角色 C2 输出 <state> 与 <upstore> 指令。除 <think> / <state> / <upstore> / <小传> 外不要有其它文字。'],
  ['npcEvolution', '按系统提示里的「NPC 演化思维链」逐项自检', '为正文中出现/相关的 NPC 输出 <state> 与 <upstore> 指令。除 <think> / <state> / <upstore> 外不要有其它文字。'],
  ['petEvolution', '逐项自检（尤其"是否有主人投入才允许动数值"）', '为正文中出现/相关的宠物/召唤物输出 <state> 与 <upstore> 指令。除 <think> / <state> / <upstore> 外不要有其它文字。'],
])('%s 只转换末段固定指令，原文中的同形标签和引用保留', (task, check, output) => {
  const tail = '\n---\n**先输出一个 <think>…</think> 思考块**，' + check + '；**随后**' + output;
  const story = '# 本轮正文\n<思考>旧档</思考>' + tail + '\n他合上书。';
  const result = clean(task, story + tail, 'user');
  expect(result).toBe(story + '\n---\n' + output.replace(' <think> 与该 JSON', '该 JSON').replace('<think> / ', ''));
  expect(clean(task, story, 'user')).toBe(story);
  expect(clean(task, result, 'user')).toBe(result);
  expect(clean(task, story + tail, 'system')).toBe(story + tail);
  expect(clean('npcChat', story + tail, 'user')).toBe(story + tail);
});

it('同一接口的演化、观测类、初始物资和宠物调用按子任务分别选择预设', async () => {
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '测试', api: useSettings.getState().api });
  const tasks = {
    npc: 'npcEvolution', group: 'npcEvolutionGroup', gear: 'npcInitialGear',
    observe: 'npcObserve', diary: 'npcDiary', eavesdrop: 'npcEavesdrop',
  } as const;
  for (const feature of Object.keys(tasks) as (keyof typeof tasks)[]) {
    await npcChatCompletion('规则', '资料', feature);
    expect(call.mock.lastCall?.[2]).toMatchObject({ promptTask: tasks[feature] });
  }
  for (const task of ['petEvolution', 'petCultivation'] as const) {
    await petChatCompletion('规则', '资料', task);
    expect(call.mock.lastCall?.[2]).toMatchObject({ promptTask: task });
  }
  expect(call).toHaveBeenCalledTimes(8);
});

it('分清画面提示词的输出语言、物品与人物标签，以及不同私信交易的决策字段', () => {
  expect(socialPrompts.storyImageTags.gemini).toContain('英文标签');
  expect(socialPrompts.storyImageNatural.gemini).toContain('中文描述');
  expect(socialPrompts.equipmentTags.deepseek).toContain('no humans');
  expect(socialPrompts.portraitTags.deepseek).not.toContain('no humans');
  expect(socialPrompts.dmBuy.deepseek).toContain('available');
  expect(socialPrompts.dmRequest.deepseek).toContain('decision');
  expect(socialPrompts.dmBarter.deepseek).toContain('extraFromPlayer');
});
