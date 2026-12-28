import { expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { resolveStory } from './storyEngine';
import { repeatsFailedCheck, storyContext } from './storyTurn';
import { editFloor } from './chatFloors';
import { getResumeFlag, PENDING_REGEN_KEY } from './resumeFlag';
import { readRegeneration, stageRegeneration } from './turnReplay';

const story = resolveStory({
  kind: 'check', skill: '开锁', action: '撬锁', difficulty: '普通', attr: 'agi',
  reason: '守卫即将返回', good: '门开了', bad: '守卫已至',
}, { attrs: { str: 10, con: 10, agi: 10, int: 10, cha: 10, luck: 10 }, tier: '一阶', features: [] }, { roll: () => 6 });
const card = { story, storyActorKey: 'original', actorName: '主角', action: '撬锁', attrLabel: '敏捷',
  mode: 'd20' as const, chosen: 6, modsTotal: 0, dc: 13, P: 40, level: '失败' as const,
  success: false, multiplier: 0, usedAI: false };
const user: ChatMessage = {
  id: 5, role: 'user', content: '【撬锁】', raw: '撬锁 🎲[敏捷·普通]', inputImages: ['门'],
  dice: [card], diceBlock: '<检定结果>撬锁 6 失败</检定结果>',
};
const reply: ChatMessage = { id: 6, role: 'assistant', content: '守卫已至' };

it('同一失败允许更换方法、条件、骰制或附件，其他行动不受限制', () => {
  const rows = [user, reply];
  const original = () => 'original';
  expect(repeatsFailedCheck(rows, '撬锁。', ['门'], 'd20', original)).toBe(true);
  expect(repeatsFailedCheck(rows, '撬锁 🎲[敏捷·简单]', ['门'], 'd20', original)).toBe(true);
  expect(repeatsFailedCheck(rows, '改用钥匙', ['门'], 'd20', original)).toBe(false);
  expect(repeatsFailedCheck(rows, '撬锁', ['门'], 'd20', () => 'new')).toBe(false);
  expect(repeatsFailedCheck(rows, '撬锁', ['门'], 'd100', original)).toBe(false);
  expect(repeatsFailedCheck(rows, '撬锁', [], 'd20', original)).toBe(false);
  expect(repeatsFailedCheck([...rows, { role: 'user', id: 7, content: '找钥匙' }], '撬锁', ['门'], 'd20', original)).toBe(false);
});

it('免骰、成功和旧档不触发连续失败保护', () => {
  const lookup = vi.fn(() => 'original');
  for (const record of [undefined, { ...story, dice: [] }, { ...story, success: true }]) {
    expect(repeatsFailedCheck([{ ...user, dice: [{ ...card, story: record }] }], '撬锁', ['门'], 'd20', lookup)).toBe(false);
  }
  expect(lookup).not.toHaveBeenCalled();
});

it('判定上下文只取最近两段显示正文，截短并排除草稿、思维链及变量块', () => {
  expect(storyContext([
    { ...reply, content: '旧内容' }, { ...reply, content: '<think>保密</think>靠近<检定结果>旧骰</检定结果>' },
    user, { ...reply, content: '<p>守卫已至</p><UpdateVariable>状态</UpdateVariable>' },
    { ...reply, content: '草稿', narrativeDraft: 'run' },
  ])).toBe('靠近\n守卫已至');
  expect(storyContext([{ ...reply, content: '长'.repeat(1000) }])).toHaveLength(650);
});

it('未改动原行动时锁定原判定，编辑后重新生成应走新判定', () => {
  for (const edited of [false, true]) {
    const row = edited ? editFloor([user], user.id, '用钥匙')[0] : user;
    stageRegeneration(4, row)();
    const action = readRegeneration(getResumeFlag(PENDING_REGEN_KEY)!, 3);
    if (edited) {
      expect(action.input).toBe('用钥匙');
      expect(action.decision).toBeUndefined();
    } else {
      expect(action.input).toBe(user.raw);
      expect(action.decision?.block).toBe(user.diceBlock);
      expect(action.decision?.cards[0].story?.dice).toEqual([6]);
    }
  }
});
