import { beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { getResumeFlag, PENDING_REGEN_KEY, PENDING_REVAR_KEY } from './resumeFlag';
import { readRecalculation, readRegeneration, stageRecalculation, stageRegeneration } from './turnReplay';

const user: ChatMessage = {
  id: 7, role: 'user', raw: '攀登', content: '【攀登】', inputImages: ['data:image/png;base64,AA=='],
  dice: [{ actorName: '队长', action: '攀登', attrLabel: '力量', mode: 'd20', chosen: 15, modsTotal: 2,
    dc: 12, P: 55, level: '成功', success: true, multiplier: 1, usedAI: false }],
};
const data = { input: '攀登提示词\n<检定结果>成功</检定结果>', narrative: '抵达平台。', drops: [] };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

it('读档完成后才允许重发原行动与图，旧检定和展示文本都不进入输入', () => {
  const activate = stageRegeneration(4, user);
  expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
  activate();
  const saved = getResumeFlag(PENDING_REGEN_KEY)!;
  expect(readRegeneration(saved, 3)).toEqual({ input: user.raw, images: user.inputImages });
  expect(() => readRegeneration(saved, 2)).toThrow(/回合/);
});

it('重算还原原楼的展示、骰卡和附件，提示词单独保留，不能夹带旧楼编号或角色', () => {
  stageRecalculation(4, user, data)();
  const value = getResumeFlag(PENDING_REVAR_KEY)!;
  const payload = JSON.parse(value);
  Object.assign(payload.user, { id: 50, role: 'assistant', narrativeDraft: 'stale' });
  const fields = { raw: user.raw, content: user.content, dice: user.dice, inputImages: user.inputImages };
  expect(readRecalculation(JSON.stringify(payload), 3)).toEqual({ ...data, user: fields });
  expect(() => readRecalculation(value, 4)).toThrow(/回合/);
});

it('兼容旧版裸重发文本和无玩家楼的重算记录', () => {
  const text = JSON.stringify({ turn: 7, input: '这是用户输入的一段 JSON' });
  expect(readRegeneration(text, 1).input).toBe(text);
  expect(readRecalculation(JSON.stringify(data), 3)).toEqual(data);
});

it('重算仅携带本轮已核对的回退点，编号记录不符时拒绝继续', () => {
  const point = { id: 'current', before: 3 };
  stageRecalculation(4, user, { ...data, point })();
  const value = getResumeFlag(PENDING_REVAR_KEY)!;
  expect(readRecalculation(value, 3).point).toEqual(point);
  const other = { ...JSON.parse(value), point: { ...point, before: 2 } };
  expect(() => readRecalculation(JSON.stringify(other), 3)).toThrow(/回退点/);
});

it('损坏的附件、空输入或无效用户楼会在读档前阻止重放', () => {
  expect(() => stageRegeneration(4, { ...user, inputImages: [''] })).toThrow(/附件/);
  expect(() => stageRegeneration(4, { ...user, raw: '' })).toThrow(/输入/);
  expect(() => stageRecalculation(4, { ...user, role: 'assistant' }, data)).toThrow(/玩家/);
  expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
  expect(getResumeFlag(PENDING_REVAR_KEY)).toBeNull();
});

it('两种浏览器存储均无法容纳带图重放记录时在回退前报错', () => {
  const fail = () => { throw new Error('空间不足'); };
  const local = vi.spyOn(localStorage, 'setItem').mockImplementation(fail);
  const session = vi.spyOn(sessionStorage, 'setItem').mockImplementation(fail);
  try {
    expect(() => stageRegeneration(4, user)).toThrow(/已取消回退/);
    expect(() => stageRecalculation(4, user, data)).toThrow(/已取消回退/);
  } finally {
    local.mockRestore();
    session.mockRestore();
  }
});
