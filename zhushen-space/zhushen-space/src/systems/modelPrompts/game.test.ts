import { CODEX_GLOBAL_RULE } from '../../worldCodexModules';
import {
  ARENA_LADDER_RULE, ARENA_OPPONENT_RULE, CHAOS_RECORD_PROMPT, CHAOS_WORLD_GEN_PROMPT,
  CHEST_OPEN_RULE, CRAFT_RULE, EQUIP_SET_RULE, EQUIP_ASCEND_RULE, EQUIP_CRAFT_RULE,
  SUBPROFTREE_STRUCT_PROMPT, SUBPROFTREE_RECIPE_PROMPT,
} from '../../promptRules';
import { WORLD_GEN_PROMPT } from '../../worldGenPrompt';

import { describe, expect, it } from 'vitest';
import { cleanGameInstructions, gamePrompts } from './game';

describe('按功能精简预设', () => {
  const builtins = {
    chestOpen: CHEST_OPEN_RULE, equipAscend: EQUIP_ASCEND_RULE, equipCraft: EQUIP_CRAFT_RULE,
    craftProduct: CRAFT_RULE, craftPet: CRAFT_RULE, craftSuit: EQUIP_SET_RULE,
    recipeTreePlan: SUBPROFTREE_STRUCT_PROMPT, recipeTreeFill: SUBPROFTREE_RECIPE_PROMPT,
    worldSelection: WORLD_GEN_PROMPT, chaosRecord: CHAOS_RECORD_PROMPT, chaosWorld: CHAOS_WORLD_GEN_PROMPT,
    arenaLadder: ARENA_LADDER_RULE, arenaOpponent: ARENA_OPPONENT_RULE,
  } satisfies Partial<Record<keyof typeof gamePrompts, string>>;

  it.each(Object.entries(builtins))('只改 %s 内置草稿要求，保留输出结构和追加内容', (task, rule) => {
    const suffix = '\n自定义条目 <think> <开箱推演> 示例';
    const result = cleanGameInstructions(task, rule + suffix, 'system');
    const body = result.slice(0, -suffix.length);
    expect(body).not.toMatch(/<think(?:ing)?>|<(?:进阶|开箱|合成|工艺|套装)推演>|思维链必须前置/);
    expect(body).toContain('JSON');
    const fields = (text: string) => text.match(/"[\w\u4e00-\u9fa5]+"\s*:/g);
    expect(fields(body)).toEqual(fields(rule));
    expect(result.endsWith(suffix)).toBe(true);
    expect(cleanGameInstructions(task, result, 'system')).toBe(result);
    expect(cleanGameInstructions(task, '自定义\n' + rule, 'system')).toBe('自定义\n' + rule);
    expect(cleanGameInstructions(task, rule, 'assistant')).toBe(rule);
    expect(cleanGameInstructions(task, rule, 'user')).toBe(rule);
  });

  it('百科不把联网当成每条路由都有的能力', () => {
    const result = cleanGameInstructions('worldCodex', CODEX_GLOBAL_RULE, 'system');
    expect(result).not.toContain('必须调用 Google');
    expect(result).toContain('无工具则注明未联网核实');
    expect(result).toContain('原著主线');
  });

  it('套装保留件数、档位和可生效的加成词', () => {
    const result = cleanGameInstructions('craftSuit', EQUIP_SET_RULE, 'system');
    for (const token of ['subType 互不重复', '暴击率+N%', 'need', 'pieces']) expect(result).toContain(token);
  });

  it.each([
    ['chestOpen', '请先在 <开箱推演> 里按六步推演（≥150 字，判断开出之物是否配得上这只宝箱、是否越级、是否契合主题），再紧接着输出', '长度为 5 的 JSON 数组（slot 从 1 起一一对应）。'],
    ['craftProduct', '请先在 <合成推演> 里按六步推演（≥200字），再紧接着输出', '长度为 2 的 JSON 数组（slot 从 1 起一一对应）。'],
    ['craftSuit', '请先在 <套装推演> 里按六步推演（≥200字），再紧接着输出', '**单个 JSON object**（set + pieces；pieces 长度=3、slot 从 1 起一一对应；tiers 恰好 2 档、need 照抄档位表）。'],
    ['equipAscend', '请先在 <进阶推演> 里按六步推演（≥180字），再紧接着输出', '**单个 JSON object**（name/combatStat/attrBonus/affix/effect/appearance/intro/notice）。'],
    ['equipCraft', '请先在 <工艺推演> 里推演（≥120字），再紧接着输出', '**单个 JSON object**（affix / notice）。'],
  ])('只改 %s 末行，保留动态槽位和字段约定', (task, prefix, payload) => {
    const player = '玩家原文\n' + prefix + payload + '\n';
    const input = player + prefix + payload;
    expect(cleanGameInstructions(task, input, 'user')).toBe(player + '请直接输出' + payload);
    expect(cleanGameInstructions(task, input, 'system')).toBe(input);
    expect(cleanGameInstructions('anotherTask', input, 'user')).toBe(input);
  });
});
