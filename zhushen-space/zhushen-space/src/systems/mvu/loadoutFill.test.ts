import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { lkCharSkill, lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import * as tx from '../stateTransaction';
import { fillMvuLoadout } from './loadoutFill';
import { previewLocalFill } from './localFill';

const settings = useSettings.getState();
const ep = { ...settings.api, apiKey: 'test-key', baseUrl: 'variable', modelId: 'test-model' };
const story = '向导沈姝抬起短弓观察山路。';
const input = '请沈姝带路。';
const add = (key: string, value: object, npc = 'C1') => ({ op: 'insert', path: '/在场NPC/' + npc + '/' + key + '/-', value });
const bow = { 名称: '桦木短弓', 类型: '武器', 品级: '白色', 槽位: 'weapon:main', 攻防: '攻击力+8',
  效果: '短弓便于在密林中转身搭箭，弓梢不易勾住枝条。隔着山谷射向远处的目标时，箭矢容易偏离落点。' };
const shot = { 名称: '速射', 类型: '主动', 等级: 'Lv.2', 品级: '精良',
  效果: '猎物穿过林间空地时，取出两支箭接连开弓，观察首箭落点后微调第二箭的方向。若目标已经躲入密林，便很难追上它的踪迹。' };
const item = add('新增物品', bow);
const skill = add('新增技能', shot);
const talent = add('新增天赋', { 名称: '山地行者', 品级: 'C',
  效果: '负重爬坡时自然会顺着山势调整步幅，走长坡也容易保持呼吸平稳。遇到冰封的陡崖仍要借助绳索。' });
const title = add('新增称号', { 名称: '巡山人', 品级: '白色', 效果: '警觉', 已佩戴: true });
const fill = (npc = 'C1', current = () => true, signal = new AbortController().signal) =>
  fillMvuLoadout(input, story, 7, signal, current, npc);
const npc = () => useNpc.getState().npcs.C1;
const char = () => useCharacters.getState().characters.C1;
function reply(ops: object[] | string, change?: () => void) {
  const code = typeof ops === 'string' ? ops :
    '<UpdateVariable><Analysis>补录</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    change?.();
    return { content: code, api: ep };
  });
  return { code, send };
}

beforeEach(() => {
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep, mvuBreak: { ...settings.mvuBreak, strategy: 'off' }, allowAutoEquipNpc: true });
  useMisc.setState({ turnCount: 2, worldName: '雪山', worldTier: '一阶' });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  const { upsertNpc } = useNpc.getState();
  upsertNpc('C1', { name: '沈姝', profession: '向导', onScene: true, favor: 12, hp: 90, mp: 17,
    realm: '一阶·Lv.2|向导', appearance5: '背短弓', lastSeenTurn: 1, innerThought: '不可外发' });
  upsertNpc('C2', { name: '乔风', onScene: false });
  upsertNpc('G1', { name: '黑狼', npcTag: '宠物', ownerId: 'B1' });
  upsertNpc('C3', { name: '林川', onScene: true });
  upsertNpc('C5', { name: '青石', isCanonLocked: true });
  upsertNpc('C6', { name: '山鬼', isDead: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useMvuRollFailure.setState({ failure: undefined });
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('仅传选中人物的必要资料，四类条目一次落地，保留血蓝、属性和场景', async () => {
  const { code, send } = reply([skill, item, talent, title]);
  const hero = usePlayer.getState(), bag = useItems.getState(), other = useNpc.getState().npcs.C3;
  const old = npc();
  await expect(fill()).resolves.toStrictEqual({ count: 4, code });
  expect(send).toHaveBeenCalledTimes(1);
  const [chain, messages] = send.mock.calls[0];
  expect(chain[0].modelId).toBe(ep.modelId);
  const system = messages[0].content;
  for (const evidence of ['沈姝', '背短弓', '一阶·Lv.2|向导', '雪山', '/NPC/C1/技能/-']) expect(system).toContain(evidence);
  expect(system).not.toMatch(/\/(在场NPC|新增NPC)\//);
  expect(system).not.toMatch(/乔风|黑狼|林川|青石|山鬼|不可外发/);
  expect(messages.at(-1)?.content).toContain(story);
  expect(messages.at(-1)?.content).toContain(input);
  expect(npc()).toMatchObject({ hp: 90, mp: 17, favor: 12, lastSeenTurn: 1, kitDone: true });
  expect(npc().attrs).toBe(old.attrs);
  expect(npc().items).toMatchObject([{ name: bow.名称, equipped: true, equipSlot: bow.槽位, quantity: 1 }]);
  expect(char().skills).toMatchObject([{ name: shot.名称, level: shot.等级, rarity: shot.品级 }]);
  expect(char().traits).toMatchObject([{ name: '山地行者' }]);
  expect(char().titles).toMatchObject([{ name: '巡山人', equipped: true }]);
  expect(useNpc.getState().npcs.C3).toBe(other);
  expect(usePlayer.getState()).toBe(hero);
  expect(useItems.getState()).toBe(bag);
  expect(useMisc.getState().turnCount).toBe(2);
});

it('单人只可按所选 NPC 的编号或唯一姓名补录，组级姓名只作核对', async () => {
  const { code, send } = reply([
    { op: 'insert', path: '/NPC/沈姝/新增技能/-', value: shot },
    { op: 'add', path: '/stat_data/NPC/C1', value: { 姓名: '沈姝', 装备: [bow] } },
  ]);
  expect(await fill()).toMatchObject({ code, count: 2 });
  expect(npc().items?.[0].name).toBe(bow.名称);
  expect(char().skills[0].name).toBe(shot.名称);
  expect(send.mock.calls[0][1][0].content).not.toContain('林川');
});

it('单人重名不能靠选中状态猜人，明确编号仍可补录，其他同名者不写入', async () => {
  useNpc.getState().upsertNpc('C3', { name: '沈姝', mvuUid: 'char_3' });
  reply([{ ...skill, path: '/NPC/沈姝/新增技能/-' }]);
  await expect(fill()).rejects.toThrow(/姓名对应多个人物/);
  expect(char()).toBeUndefined();
  reply([{ ...skill, path: '/NPC/C1/新增技能/-' }]);
  expect(await fill()).toMatchObject({ count: 1 });
  expect(useCharacters.getState().characters.C3).toBeUndefined();
});

it.each(['C3', '林川', '沈', 'B1', 'C001', 'G1', '陌生人'])('单人不能跨人、猜编号或新增人物 %s', async key => {
  reply([{ op: 'insert', path: '/NPC/' + key + '/新增技能/-', value: shot }]);
  await expect(fill()).rejects.toThrow();
  expect(useCharacters.getState().characters).toEqual({});
});

it('跳过效果过短的技能并报告有效字数，同批其他技能、装备、天赋和称号正常写入', async () => {
  const short = add('新增技能', { ...shot, 效果: '连续发射两箭。' });
  const tracking = add('新增技能', { ...shot, 名称: '追踪',
    效果: '在松软的山道上沿足迹观察泥土翻起的方向，找出猎物离开岔口时走的路。若途中下过暴雨，残存的痕迹就不足以判断方向。' });
  const { code, send } = reply([short, item, tracking, talent, title]);
  await expect(fill()).resolves.toStrictEqual({
    count: 4, code, detail: { skipped: ['沈姝 · 技能「速射」效果 6/40 字'], expanded: 0, pending: [] },
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(char().skills.map(s => s.name)).toEqual(['追踪']);
  expect(npc().items).toMatchObject([{ name: bow.名称, equipped: true, equipSlot: bow.槽位 }]);
  expect(char().traits).toMatchObject([{ name: '山地行者' }]);
  expect(char().titles).toMatchObject([{ name: '巡山人', equipped: true }]);
});

it('装备和天赋效果过短时逐项报告，消耗品和称号不受字数下限影响', async () => {
  const { code } = reply([
    add('新增物品', { ...bow, 效果: '射击' }),
    add('新增天赋', { 名称: '山地行者', 品级: 'C', 效果: '爬坡省力' }),
    add('新增物品', { 名称: '止血粉', 类型: '消耗品', 品级: '绿色', 效果: '止血' }),
    title,
  ]);
  await expect(fill()).resolves.toStrictEqual({
    count: 2, code, detail: {
      skipped: ['沈姝 · 装备「桦木短弓」效果 2/30 字', '沈姝 · 天赋「山地行者」效果 4/30 字'],
      expanded: 0, pending: [],
    },
  });
  expect(npc().items).toMatchObject([{ name: '止血粉', equipped: false }]);
  expect(char().traits).toEqual([]);
  expect(char().titles).toMatchObject([{ name: '巡山人', equipped: true }]);
});

it('已有物品及占用槽位发给模型，空结果不提交事务，继续补录时不能顶替装备与称号', async () => {
  reply([skill, item, title]);
  await fill();
  const before = npc(), c = char();
  const run = vi.spyOn(tx, 'runStateTransaction');
  const { send } = reply([]);
  await expect(fill()).resolves.toMatchObject({ count: 0 });
  expect(run).not.toHaveBeenCalled();
  const system = send.mock.calls.at(-1)![1][0].content;
  for (const info of ['桦木短弓', '已占用槽位', '速射', '巡山人']) expect(system).toContain(info);
  for (const op of [skill, add('新增物品', { ...bow, 名称: '短刀' }), add('新增称号', { 名称: '弓手', 品级: '蓝色', 已佩戴: true })]) {
    reply([talent, op]);
    await expect(fill()).rejects.toThrow(/同名|占用|佩戴/);
    expect(npc()).toBe(before);
    expect(char()).toBe(c);
  }
});

it('关闭自动装备只进背包，遵守初始物资标记锁，已有物品不补标记', async () => {
  useSettings.setState({ allowAutoEquipNpc: false });
  useLocks.getState().lock(lkNpcField('C1', 'kitDone'));
  reply([item]);
  await fill();
  expect(npc().items).toMatchObject([{ name: bow.名称, equipped: false }]);
  expect(npc().kitDone).toBeFalsy();
  useLocks.getState().clearLocks();
  reply([add('新增物品', { 名称: '止血粉', 类型: '消耗品', 品级: '绿色', 数量: 3, 效果: '止血' })]);
  await fill();
  expect(npc().kitDone).toBeFalsy();
  expect(npc().items).toHaveLength(2);
});

it('数量区间是生成参考，技能超过五个可继续按需补录，不能发同名', async () => {
  reply(Array.from({ length: 6 }, (_, i) => add('新增技能', { ...shot, 名称: '招式' + i })));
  await fill();
  reply([skill]);
  await fill();
  expect(char().skills).toHaveLength(7);
  expect(npc().kitDone).toBeFalsy();
  reply([add('新增技能', { ...shot, 名称: '速·射' })]);
  await expect(fill()).rejects.toThrow(/同名/);
});

it.each(['C2', 'G1', 'C5', 'C6', 'C999', 'B1', '__proto__'])('不可编辑目标 %s 不发送', async id => {
  const { send } = reply([item]);
  await expect(fill(id)).rejects.toThrow(/在场/);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { op: 'replace', path: '/在场NPC/C1/HP', value: 100 },
  { op: 'insert', path: '/新增物品/-', value: bow },
  { op: 'delta', path: '/主角/乐园币', value: 100 },
  add('新增物品', bow, 'C3'), add('新增经历', { 描述: '获赠物品' }),
  add('新增技能', { ...shot, 等级: '乱写' }), add('新增物品', { ...bow, 品级: '无敌' }),
  add('新增物品', { ...bow, 名称: '乐园币' }), add('新增技能', { ...shot, 编号: 'S_1' }),
  add('新增物品', { ...bow, 槽位: 'armor:head' }), add('新增天赋', { 名称: '迟钝', 品级: 'F', 效果: '减速' }),
])('任意非法操作 %# 拦截整批并保留实际回包', async op => {
  const before = npc();
  const { code } = reply([talent, op]);
  await expect(fill()).rejects.toThrow();
  expect(npc()).toBe(before);
  expect(char()).toBeUndefined();
  expect(useMvuRollFailure.getState().failure).toMatchObject({ code, id: 7, reason: expect.any(String), action: 'fill' });
});

it('子表锁、条目锁、已锁定的空物品编号不可写', async () => {
  for (const key of [lkNpcField('C1', 'skills'), lkCharSkill('C1', '速射', 'effect'), lkItemField('I_C1_01', 'name')]) {
    useLocks.getState().lock(key);
    reply([skill, item]);
    await expect(fill()).rejects.toThrow(/锁定/);
    expect(char()).toBeUndefined();
    expect(npc().items ?? []).toEqual([]);
    useLocks.getState().clearLocks();
  }
});

it('等待期间目标、锁、回合、装备开关改变时拒绝迟到回复', async () => {
  for (const change of [
    () => useNpc.getState().upsertNpc('C1', { hp: 77 }),
    () => useLocks.getState().lock(lkNpcField('C1', 'items')),
    () => useMisc.setState({ turnCount: 3 }),
    () => useSettings.setState({ allowAutoEquipNpc: false }),
  ]) {
    reply([skill], change);
    await expect(fill()).rejects.toThrow(/请求期间/);
    expect(char()).toBeUndefined();
  }
  expect(npc().hp).toBe(77);
});

it('底层静默丢弃技能时，回滚已发物品和其他条目', async () => {
  useCharacters.setState({ addSkill: () => {} });
  reply([item, skill, talent]);
  await expect(fill()).rejects.toThrow(/未完整写入/);
  expect(npc().items ?? []).toEqual([]);
  expect(npc().kitDone).toBeFalsy();
  expect(char()).toBeUndefined();
});

it('取消后不落地、不污染后续错误记录', async () => {
  const controller = new AbortController();
  reply([item], () => controller.abort());
  await expect(fill('C1', () => true, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
  expect(npc().items ?? []).toEqual([]);
});

it('单人返回缺结束标签时只补齐完整的数组外框，原始代码不变', async () => {
  const raw = '<UpdateVariable><Analysis>补录</Analysis><JSONPatch>\n' + JSON.stringify([item, skill], null, 2);
  const { send } = reply(raw);
  const result = await fill();
  expect(result).toMatchObject({ code: raw, count: 2, repairs: expect.arrayContaining([expect.stringContaining('标签')]) });
  expect(result.repairedCode).toMatch(/\]<\/JSONPatch><\/UpdateVariable>$/);
  expect(npc().items).toMatchObject([{ name: bow.名称 }]);
  expect(char().skills).toMatchObject([{ name: shot.名称 }]);
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('单人单操作缺数组先拒绝，原人本地预览不写入，确认只给原人添加一次', async () => {
  const raw = JSON.stringify(skill, null, 2), { send } = reply(raw);
  const npcs = useNpc.getState(), characters = useCharacters.getState(), hero = usePlayer.getState();
  const transaction = vi.spyOn(tx, 'runStateTransaction');
  await expect(fill()).rejects.toThrow(/操作数组/);
  expect(useMvuRollFailure.getState().failure).toMatchObject({ action: 'fill', id: 7, code: raw, npcId: 'C1' });
  const local = { code: raw, fromFailure: true };
  expect(() => previewLocalFill(7, story, undefined, local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(7, story, 'C3', local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(8, story, 'C1', local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(7, story + '（已改）', 'C1', local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(7, story, 'C1', { code: raw, fromFailure: false })).toThrow(/对应人物/);
  const action = previewLocalFill(7, story, 'C1', local);
  expect(action.preview.fixes.join(' ')).toContain('方括号');
  expect(action.preview.updates.join(' ')).toMatch(/沈姝.*\/NPC\/C1\/技能\/-.*速射/);
  expect(useNpc.getState()).toBe(npcs);
  expect(useCharacters.getState()).toBe(characters);
  expect(transaction).not.toHaveBeenCalled();
  expect(action.commit()).toMatchObject({ code: raw, count: 1, localRepair: true, repairedCode: expect.stringContaining(JSON.stringify([{ ...skill, path: '/NPC/C1/技能/-' }])) });
  expect(() => action.commit()).toThrow();
  expect(char().skills).toMatchObject([{ name: shot.名称 }]);
  expect(npc().items ?? []).toHaveLength(0);
  expect(useCharacters.getState().characters.C3).toBeUndefined();
  expect(usePlayer.getState()).toBe(hero);
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

it('单人副本不能越过所选人物和档案锁，预览、确认均保留真实原文', async () => {
  useLocks.getState().lock(lkNpcField('C1', 'skills'));
  const raw = JSON.stringify(item), { send } = reply(raw);
  await expect(fill()).rejects.toThrow();
  const preview = (op: object) => previewLocalFill(7, story, 'C1', { code: JSON.stringify(op), fromFailure: true });
  expect(() => preview(skill)).toThrow(/锁定/);
  expect(() => preview(add('新增物品', bow, 'C3'))).toThrow(/选中/);
  const action = preview(talent);
  expect(action.preview.fixes.join(' ')).toContain('副本');
  expect(action.preview.updates.join(' ')).toContain('山地行者');
  expect(useMvuRollFailure.getState().failure?.code).toBe(raw);
  expect(action.commit()).toMatchObject({ code: raw, count: 1, localRepair: true, repairedCode: expect.stringContaining('山地行者') });
  expect(char().traits).toMatchObject([{ name: '山地行者' }]);
  expect(npc().items ?? []).toHaveLength(0);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(['关闭诊断', '切换楼层', '离场', '锁定装备', '更改穿戴开关'])('单人修复预览后%s使旧返回失效', async change => {
  const raw = JSON.stringify(item), { send } = reply(raw);
  await expect(fill()).rejects.toThrow();
  const preview = () => previewLocalFill(7, story, 'C1', { code: raw, fromFailure: true });
  const action = preview();
  if (change === '关闭诊断') useMvuRollFailure.setState({ failure: undefined });
  else if (change === '切换楼层') useMisc.setState({ turnCount: 3 });
  else if (change === '离场') useNpc.getState().upsertNpc('C1', { onScene: false });
  else if (change === '锁定装备') useLocks.getState().lock(lkNpcField('C1', 'items'));
  else useSettings.setState({ allowAutoEquipNpc: false });
  expect(preview).toThrow(/不匹配|变化/);
  expect(() => action.commit()).toThrow(/不匹配|变化/);
  expect(npc().items ?? []).toHaveLength(0);
  expect(npc().kitDone).toBeFalsy();
  expect(char()).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('单人修复只保留本人的有效装备技能，重复槽位、跨人和坏条目分列原因，试算不会占用槽位', async () => {
  const { code, send } = reply([item, add('新增物品', { ...bow, 名称: '另一张弓' }), skill,
    add('新增技能', shot, 'C3'), add('新增天赋', { 名称: '霜冻', 品级: 'F', 效果: '无' }), talent]);
  await expect(fill()).rejects.toThrow(/第2条.*\/NPC\/C1\/物品\/-/);
  const action = previewLocalFill(7, story, 'C1', { code, fromFailure: true });
  expect(action.preview.skipped).toHaveLength(3);
  expect(npc().items ?? []).toHaveLength(0);
  expect(action.commit()).toMatchObject({ count: 3, code, localRepair: true });
  expect(npc().items).toMatchObject([{ name: bow.名称, equipped: true, equipSlot: bow.槽位 }]);
  expect(char().skills).toHaveLength(1);
  expect(char().traits).toHaveLength(1);
  expect(useCharacters.getState().characters.C3).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

const automatic = () => fillMvuLoadout('继续', story, 7, new AbortController().signal, () => true, 'C1', 'automatic');
it('所选人物单独补录时自动恢复空数组和截断，不触及其他人，不重复', async () => {
  useNpc.getState().upsertNpc('C9', { name: '陈川' });
  reply([]);
  expect(await automatic()).toMatchObject({ count: 8, loadout: { local: 8 } });
  expect(npc().items).toHaveLength(3);
  expect(useNpc.getState().npcs.C9.items ?? []).toHaveLength(0);
  reply('[{');
  expect(await automatic()).toMatchObject({ count: 0, fallbackReason: expect.stringContaining('截断') });
  expect(npc().items).toHaveLength(3);
});
it('同一装备的短效果不占用名称或装备槽，后台刷新允许合法的长说明', async () => {
  reply([add('新增物品', { ...bow, 效果: '射箭' }), item], () => useNpc.setState({ npcs: { ...useNpc.getState().npcs } }));
  expect(await automatic()).toMatchObject({ count: 1 });
  expect(npc().items?.[0]).toMatchObject({ name: bow.名称, effect: bow.效果 });
});
