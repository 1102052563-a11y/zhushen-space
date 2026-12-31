import { beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { clearReplay, getResumeFlag, PENDING_REGEN_KEY, PENDING_REVAR_KEY, type StartupIntent } from './resumeFlag';
import { startupRecovery } from './startupRecovery';
import { readRecalculation, readRegeneration, stageRecalculation, stageRegeneration } from './turnReplay';

const user: ChatMessage = {
  id: 7, role: 'user', raw: '攀登', content: '【攀登】', inputImages: ['data:image/png;base64,AA=='],
  dice: [{ actorName: '队长', action: '攀登', attrLabel: '力量', mode: 'd20', chosen: 15, modsTotal: 2,
    dc: 12, P: 55, level: '成功', success: true, multiplier: 1, usedAI: false }],
};
const data = { input: '攀登提示词\n<检定结果>成功</检定结果>', narrative: '抵达平台。', drops: [] };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

it('原页回退提交后才交接附件，重复领取或切换分支后不可重放', () => {
  const receive = vi.fn<(intent: StartupIntent) => void>();
  const activate = stageRegeneration(4, user, receive);
  expect(receive).not.toHaveBeenCalled();
  activate();
  expect(localStorage.getItem(PENDING_REGEN_KEY)).toBeNull();
  expect(sessionStorage.getItem(PENDING_REGEN_KEY)).toBeNull();
  const intent = receive.mock.calls[0][0];
  expect(startupRecovery(intent, 3, true)).toMatchObject({ kind: 'regen', action: { input: user.raw, images: user.inputImages } });
  expect(startupRecovery(intent, 3, true).kind).toBe('error');

  const restore = stageRecalculation(4, user, data, receive);
  clearReplay();
  restore();
  expect(startupRecovery(receive.mock.calls[1][0], 3, true).kind).toBe('error');
});

it('重放读取原行动、图片与独立保存的检定快照，旧展示文本不进入输入', () => {
  const block = '<检定结果>攀登掷出 15，成功。</检定结果>';
  const activate = stageRegeneration(4, { ...user, diceBlock: block });
  expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
  activate();
  const saved = getResumeFlag(PENDING_REGEN_KEY)!;
  expect(readRegeneration(saved, 3)).toEqual({ input: user.raw, images: user.inputImages, decision: { block, cards: user.dice } });
  expect(() => readRegeneration(saved, 2)).toThrow(/回合/);
});

it('旧骰卡按原点数和成败补回说明，免骰行动重放仍保留免骰状态', () => {
  stageRegeneration(4, user)();
  const saved = readRegeneration(getResumeFlag(PENDING_REGEN_KEY)!, 3);
  expect(saved.decision?.block).toContain('15，成功');
  expect(saved.decision?.cards).toEqual(user.dice);
  stageRegeneration(4, { ...user, dice: undefined, diceBlock: '' })();
  expect(readRegeneration(getResumeFlag(PENDING_REGEN_KEY)!, 3).decision).toEqual({ block: '', cards: [] });
  expect(() => stageRegeneration(4, { ...user, diceBlock: '' })).toThrow('检定');
});

it('重算还原原楼的展示、骰卡和附件，提示词单独保留，不能夹带旧楼编号或角色', () => {
  const diceBlock = '<检定结果>成功</检定结果>';
  stageRecalculation(4, { ...user, diceBlock }, data)();
  const value = getResumeFlag(PENDING_REVAR_KEY)!;
  const payload = JSON.parse(value);
  Object.assign(payload.user, { id: 50, role: 'assistant', narrativeDraft: 'stale' });
  const fields = { raw: user.raw, content: user.content, dice: user.dice, inputImages: user.inputImages, diceBlock };
  expect(readRecalculation(JSON.stringify(payload), 3)).toEqual({ ...data, user: fields });
  expect(() => readRecalculation(value, 4)).toThrow(/回合/);
});

it('重算只携带原楼的完整冒险团指令，缺字段的旧档仍可重放', () => {
  const teamReply = '<upstore>establishTeam({"name":"灰鹰"})</upstore>\n<state>team.exp += 5</state>';
  stageRecalculation(4, user, { ...data, mvu: { teamReply } })();
  const value = getResumeFlag(PENDING_REVAR_KEY)!;
  expect(readRecalculation(value, 3).mvu?.teamReply).toBe(teamReply);
  const saved = JSON.parse(value);
  for (const bad of [17, '<state>team.exp += 5', '<UpdateVariable/>']) {
    saved.mvu.teamReply = bad;
    expect(() => readRecalculation(JSON.stringify(saved), 3)).toThrow(/冒险团/);
  }
  delete saved.mvu.teamReply;
  expect(readRecalculation(JSON.stringify(saved), 3).mvu?.teamReply).toBeUndefined();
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
  expect(() => stageRecalculation(4, user, { ...data, mvu: { teamReply: '<state>team.exp += 5' } })).toThrow(/冒险团/);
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

it('入场卡经原页或跨页重放只恢复目标行程，清除未声明字段',()=>{
 const input='【进入世界：渡口】\n旧驿站';
 const entry={id:7,card:{name:'渡口',worldType:'原生世界'},from:'A1'};
 const row={...user,content:input,raw:input};
 const receive=vi.fn<(intent:StartupIntent)=>void>();
 stageRegeneration(4,row,receive,entry)();
 const regen=startupRecovery(receive.mock.calls[0][0],3,true);
 expect(()=>stageRegeneration(4,row,receive,{...entry,id:4})).toThrow();
 expect(()=>stageRecalculation(4,row,{...data,entry},receive)).toThrow();
 expect(regen).toMatchObject({kind:'regen',action:{entry}});
 clearReplay();
 stageRecalculation(4,row,{...data,input,entry},receive)();
 const revar=startupRecovery(receive.mock.calls[1][0],3,true);
 expect(revar).toMatchObject({kind:'revar',data:{entry}});
 expect(()=>readRecalculation(JSON.stringify({...data,entry,turn:4,input:'别的行动'}),3)).toThrow();
});
