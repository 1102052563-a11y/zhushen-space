import { expect, it } from 'vitest';
import { load } from 'js-yaml';
import { replayRules } from './replayRules';
import { mvuQuestGuide } from './questGuide';
import { nextRingFieldsRule } from './questTime';
import { buildMvuSnapshot } from './snapshot';
import { projectMvuContext, captureContext } from './context';
import { renderMvu } from './narrative';

it('旧楼重算物品用尽改用 remove，装备规则不变', () => {
  const old = '消耗 1 份对 /物品/编号/数量 用 delta -1，用尽 replace 为 0，不移除键。装备仅破损时保留。';
  const rules = replayRules(old);
  expect(rules).toContain('remove /物品/原编号');
  expect(rules).not.toContain('不移除键');
  expect(rules).toContain('装备仅破损时保留');
  expect(replayRules(rules)).toBe(rules);
});

it('无新增任务段的旧楼也更新下一环的截止时间写法，保留自定义规则且可重复重算', () => {
  const current = mvuQuestGuide(false).join('\n') + '\n      - 自定义时限及奖惩。';
  expect(current).toContain('时限写在“截止时间”中');
  const legacy = current.replace(nextRingFieldsRule, '可附提示、时限及奖惩，沿用分环字段。');
  expect(legacy).not.toBe(current);
  expect(replayRules(legacy)).toBe(current);
  expect(replayRules(current)).toBe(current);
});

it('旧版重算沿用原回合限制，任务与势力按名称建档，规则仍是可解析的 YAML', () => {
  const legacy = [
    '变量更新规则:',
    '  世界:', '    type: object', '    check:',
    '      - 进入任务世界首次遇到当地货币时填当地货币名，最多 16 字。只按实际收支更新当地货币为非负整数。',
    '  势力:', '    type: object', '    check:', '      - 更新',
    '  _势力归档:', '    type: object', '    check:', '      - 归档只读',
    '  新增势力:', '    type: array', '    check:', '      - insert /新增势力/- 一次', '      - 示例',
    '  任务:', '    type: 以已有 T_编号 为键的对象', '    check:', '      - 核对进度',
    '  新增任务:', '    type: |-', '      {名称: string, 描述: string, 证据: string}[]', '    check:',
    '      - insert /新增任务/-，每轮上限 2。',
  ].join('\n');
  const rules = replayRules(legacy);
  expect(rules).not.toMatch(/新增任务|新增势力/);
  expect(load(rules)).toMatchObject({ 变量更新规则: {
    世界: { check: [expect.stringContaining('已有币名')] },
    势力: { check: ['更新','insert /势力/势力名 一次','示例'] },
    _势力归档: { check: ['归档只读'] },
    任务: { check: ['核对进度', expect.stringContaining('新任务 value 格式'), 'insert /任务/任务名，每轮上限 2。'] },
  } });
  expect(replayRules(rules)).toEqual(rules);
});

it('新回合及长档精简模式即使尚无势力也保留建档模板和货币规则', () => {
  const base = buildMvuSnapshot();
  expect(replayRules(base.rules)).toBe(base.rules);
  const policy = captureContext(base.data);
  const compact = projectMvuContext(base, '向前走', '', '重算',
    { ...policy, budget: 4000, options: { ...policy.options, dynamicRules: true, compactProtocol: true } });
  const separate = projectMvuContext(base, '上前交谈', '两名队员都隶属白塔小队。', '独立更新', policy, { json: true });
  expect(separate.data.势力).toBeUndefined();
  for (const prompt of [renderMvu(base), compact.prompt, separate.prompt]) {
    expect(prompt).toContain('/任务/任务名');
    expect(prompt).toContain('势力表虽已省略，仍可按名称建档');
    expect(prompt).toMatch(/NPC 的所属势力.*另写 insert \/势力\/势力名.*同一组织只建一次/);
    expect(prompt).toContain('旧档和归档禁止重建');
    expect(prompt).toContain('已有币名');
    expect(prompt).not.toMatch(/新增任务|新增势力/);
  }
});
