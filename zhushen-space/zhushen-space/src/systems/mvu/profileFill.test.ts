import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { lkCharSkill, lkCharTrait, lkItemField, lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import * as tx from '../stateTransaction';
import { previewLocalFill } from './localFill';
import { fillMvuProfiles } from './profileFill';

const settings = useSettings.getState();
const ep = { ...settings.api, apiKey: 'test-key', baseUrl: 'variable', modelId: 'test-model' };
const story = '你身披银色斗篷，亮出游侠徽记。向导沈姝性格沉稳。巡卫林川走到你面前说：“山路封了。”';
const input = '问起远方的乔风。';
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (name: string, extra = {}) => ({ op: 'insert', path: '/新增NPC/-', value: { 姓名: name, 身份: '巡卫', ...extra } });
const job = replace('/主角档案/职业', '游侠');
const steady = '说话沉稳，遇到突发的封路消息也不急于出发，而是先核对路线，再向同伴说明改道的风险。';
const quote = '山路封了，前面的巡逻队刚刚折返，请先在此处等候消息。';
const personality = replace('/在场NPC/C1/性格', steady);
const fill = (current = () => true, signal = new AbortController().signal) => fillMvuProfiles(input, story, 7, signal, current);
function reply(ops: object[] | string, change?: () => void) {
  const code = typeof ops === 'string' ? ops :
    '<UpdateVariable><Analysis>Profiles</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    change?.();
    return { content: code, api: ep };
  });
  return { code, send };
}

beforeEach(() => {
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep, mvuBreak: { ...settings.mvuBreak, strategy: 'off' } });
  useMisc.setState({ turnCount: 2, worldName: '雪山' });
  usePlayer.setState({ profile: { ...usePlayer.getInitialState().profile, name: '陆遥', race: '人类', attrPoints: 4, background: '不应外发的既有资料' } });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {} });
  const { upsertNpc } = useNpc.getState();
  upsertNpc('C1', { name: '沈姝', profession: '向导', favor: 12, hp: 90, lastSeenTurn: 1, extra: { 化名: '青羽' } });
  upsertNpc('C2', { name: '乔风', onScene: false });
  upsertNpc('G1', { name: '黑狼', npcTag: '宠物', ownerId: 'B1' });
  upsertNpc('C5', { name: '青石', isCanonLocked: true });
  upsertNpc('C6', { name: '山鬼', isDead: true });
  useLocks.getState().lock(lkNpcField('C1', 'background'));
  useLocks.getState().lock(lkPlayerField('identity'));
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
  usePlayer.setState(usePlayer.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useMvuRollFailure.setState({ failure: undefined });
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('独立请求仅含档案空缺，主角与在场人物补全不重算数值、奖励和场景', async () => {
  const { code, send } = reply([job, replace('/主角/外观', '银色斗篷'), personality, add('林川', { 范例台词: quote })]);
  const items = useItems.getState(), chars = useCharacters.getState();
  await expect(fill()).resolves.toEqual({ count: 20, code, loadout: { generated: 0, local: 16, completed: 2, missing: [] } });
  expect(send).toHaveBeenCalledTimes(1);
  const [chain, messages] = send.mock.calls[0];
  expect(chain[0].modelId).toBe(ep.modelId);
  expect(messages[0].content).toContain('沈姝');
  expect(messages[0].content).not.toMatch(/乔风|黑狼|山鬼|青石|不应外发的既有资料|_技能点|生命值|背包|_已通关/);
  expect(messages.at(-1)?.content).toContain('巡卫林川');
  expect(usePlayer.getState().profile).toMatchObject({ profession: '游侠', appearance: '银色斗篷', attrPoints: 4, race: '人类' });
  const { C1, C3 } = useNpc.getState().npcs;
  expect(C1).toMatchObject({ personality: steady, hp: 90, favor: 12, lastSeenTurn: 1 });
  expect(C3).toMatchObject({ name: '林川', profession: '巡卫', sampleLines: quote, onScene: true, favor: 0 });
  expect([C3.attrs, C3.hp, C3.lastSeenTurn]).toEqual([undefined, undefined, undefined]);
  expect(useItems.getState()).toBe(items);
  expect(useCharacters.getState().characters.B1).toBe(chars.characters.B1);
  for (const npc of [C1, C3]) {
    expect(npc.items).toHaveLength(3);
    expect(useCharacters.getState().characters[npc.id].skills).toHaveLength(3);
    expect(useCharacters.getState().characters[npc.id].traits).toHaveLength(2);
  }
  for (const id of ['C2', 'G1', 'C5', 'C6']) {
    expect(useNpc.getState().npcs[id].items ?? []).toHaveLength(0);
    expect(useCharacters.getState().characters[id]).toBeUndefined();
  }
  await expect(fill()).rejects.toThrow();
  expect(Object.values(useNpc.getState().npcs).filter(n => n.name === '林川')).toHaveLength(1);
});

it('补档新建人物可写原著姓名关系，未登场的关系对象不另建档', async () => {
  const 关系 = 'B1:初识;林秋:妹妹;周远:恩师';
  const { send } = reply([add('林川', { 关系 })]);
  await fill();
  expect(send.mock.calls[0][1][0].content).toContain('未登场');
  expect(useNpc.getState().npcs.C3.relations).toBe(关系);
  expect(Object.values(useNpc.getState().npcs).map(n => n.name)).not.toContain('周远');
});

it('空补丁成功，不触发写入事务', async () => {
  useNpc.getState().upsertNpc('C1', { onScene: false });
  const transaction = vi.spyOn(tx, 'runStateTransaction');
  const { code } = reply([]);
  await expect(fill()).resolves.toMatchObject({ count: 0, code });
  expect(transaction).not.toHaveBeenCalled();
});

it('批量返回有完整数组但缺外层标签时自动补齐，保留模型的换行缩进与修复记录', async () => {
  const raw = '<JSONPatch>\n' + JSON.stringify([job, personality], null, 2) + '\n</JSONPatch>';
  const { send } = reply(raw);
  const result = await fill();
  expect(result).toMatchObject({ code: raw, repairs: expect.arrayContaining([expect.stringContaining('标签')]) });
  expect(result.repairedCode).toMatch(/^<UpdateVariable><Analysis>.+<\/Analysis><JSONPatch>\[[\s\S]*\]<\/JSONPatch><\/UpdateVariable>$/);
  expect(result.repairedCode).toContain(steady);
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('批量单操作缺数组时自动拒绝，本地预览不写入，确认只执行一次且不额外请求', async () => {
  const raw = JSON.stringify(job, null, 2), { send } = reply(raw);
  const before = usePlayer.getState(), npcs = useNpc.getState(), characters = useCharacters.getState();
  const transaction = vi.spyOn(tx, 'runStateTransaction');
  await expect(fill()).rejects.toThrow(/操作数组/);
  expect(useMvuRollFailure.getState().failure).toMatchObject({ id: 7, action: 'fill', code: raw });
  const local = { code: raw, fromFailure: true };
  expect(() => previewLocalFill(8, story, undefined, local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(7, story + '新正文', undefined, local)).toThrow(/不匹配/);
  expect(() => previewLocalFill(7, story, 'C1', local)).toThrow(/不匹配/);
  const action = previewLocalFill(7, story, undefined, local);
  expect(action.preview.fixes.join(' ')).toContain('方括号');
  expect(action.preview.updates.join(' ')).toMatch(/主角档案\/职业.*游侠/);
  expect(usePlayer.getState()).toBe(before);
  expect(useNpc.getState()).toBe(npcs);
  expect(useCharacters.getState()).toBe(characters);
  expect(transaction).not.toHaveBeenCalled();
  expect(action.commit()).toMatchObject({ code: raw, localRepair: true, count: 9,
    repairedCode: expect.stringContaining(JSON.stringify([job])), loadout: { local: 8, completed: 1 } });
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(useNpc.getState().npcs.C1.items).toHaveLength(3);
  expect(() => action.commit()).toThrow();
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

it('修改批量副本仅写入预览内容，锁定字段与越权操作仍拒绝，原文始终可核对', async () => {
  const raw = JSON.stringify(job), { send } = reply(raw);
  await expect(fill()).rejects.toThrow();
  const preview = (op: object) => previewLocalFill(7, story, undefined, { code: JSON.stringify(op), fromFailure: true });
  expect(() => preview(replace('/在场NPC/C1/背景', '锁定'))).toThrow(/锁定/);
  expect(() => preview(replace('/主角/乐园币', 100))).toThrow();
  const action = preview(personality);
  expect(action.preview.fixes.join(' ')).toContain('副本');
  expect(action.preview.updates.join(' ')).toContain(steady);
  expect(useMvuRollFailure.getState().failure?.code).toBe(raw);
  expect(action.commit()).toMatchObject({ code: raw, localRepair: true, repairedCode: expect.stringContaining(steady) });
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(send).toHaveBeenCalledTimes(1);
});

it('旧批量原文可离线粘贴，预览可取消，过期后不可写入，最终只接受有效的一次确认', () => {
  const send = vi.spyOn(api, 'apiChatFallback').mockRejectedValue(Error('禁止请求'));
  const raw = '补全结果：\n[' + JSON.stringify(job) + ',]';
  const preview = () => previewLocalFill(7, story, undefined, { code: raw, fromFailure: false });
  const stale = preview();
  expect(stale.preview.fixes.join(' ')).toContain('尾逗号');
  expect(usePlayer.getState().profile.profession).toBe('');
  useMisc.setState({ turnCount: 3 });
  expect(() => stale.commit()).toThrow(/变化/);
  expect(usePlayer.getState().profile.profession).toBe('');
  const action = preview();
  expect(action.commit()).toMatchObject({ code: raw, localRepair: true });
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(() => action.commit()).toThrow();
  expect(preview).toThrow(/空白/);
  expect(send).not.toHaveBeenCalled();
});

it.each(['关闭诊断', '玩家编辑', '新增锁'])('批量修复在%s后不可再预览或确认', async change => {
  const raw = JSON.stringify(job), { send } = reply(raw);
  await expect(fill()).rejects.toThrow();
  const preview = () => previewLocalFill(7, story, undefined, { code: raw, fromFailure: true });
  const action = preview();
  if (change === '关闭诊断') useMvuRollFailure.setState({ failure: undefined });
  else if (change === '玩家编辑') usePlayer.getState().setProfile({ profession: '剑士' });
  else useLocks.getState().lock(lkPlayerField('profession'));
  expect(preview).toThrow(/不匹配|变化/);
  expect(() => action.commit()).toThrow(/不匹配|变化/);
  expect(usePlayer.getState().profile.profession).toBe(change === '玩家编辑' ? '剑士' : '');
  expect(useNpc.getState().npcs.C1.items ?? []).toHaveLength(0);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  replace('/主角档案/种族', '精灵'), replace('/主角档案/身份', '队长'), replace('/主角档案/_属性点', 9),
  replace('/主角/姓名', '改名'), replace('/主角/乐园币', 123), replace('/主角档案/背景', ''),
  replace('/在场NPC/C1/背景', '档案'), replace('/在场NPC/C1/职业', '士兵'), replace('/在场NPC/C1/好感度', 30),
  replace('/在场NPC/C2/背景', '离场'), replace('/在场NPC/G1/性格', '宠物'), replace('/在场NPC/C5/性格', '被锁'),
  replace('/在场NPC/C6/性格', '已死'), replace('/在场NPC/C1/外观', '<state>'), replace('/主角档案/体型', '格式错误'),
  replace('/在场NPC/C1/外观', '未知'), replace('/在场NPC/C1/年龄', 30), replace('/在场NPC/C1/形态', '不合法'),
  job, { op: 'remove', path: '/主角/姓名' }, { op: 'delta', path: '/主角/生命值', value: 1 },
  add('未出场者'), add('沈姝'), add('青羽'), add('陆遥'), add('林川', { HP: 99 }), add('林川', { 新增物品: {} }),
])('拒绝整组越界操作并记录原始返回 $path', async op => {
  const { code } = reply([job, op]);
  const player = usePlayer.getState(), npcs = useNpc.getState();
  await expect(fill()).rejects.toThrow();
  expect(usePlayer.getState()).toBe(player);
  expect(useNpc.getState()).toBe(npcs);
  expect(useMvuRollFailure.getState().failure).toEqual({ action: 'fill', id: 7, code, reason: expect.any(String) });
});

it('提交途中 NPC 存储失败时撤销已经补入的主角资料', async () => {
  reply([job, personality]);
  const upsert = useNpc.getState().upsertNpc;
  useNpc.setState({ upsertNpc: (...args) => { upsert(...args); throw Error('模拟落盘异常'); } });
  await expect(fill()).rejects.toThrow('模拟落盘异常');
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(useNpc.getState().npcs.C1.personality).toBe('');
});

it('请求中途修改档案时保留玩家编辑并拒绝旧回复', async () => {
  reply([job, personality], () => usePlayer.getState().setProfile({ profession: '剑士' }));
  await expect(fill()).rejects.toThrow('请求期间');
  expect(usePlayer.getState().profile.profession).toBe('剑士');
  expect(useNpc.getState().npcs.C1.personality).toBe('');
});

it.each(['cancel', 'stale'])('取消或换楼不提交迟到回复，也不污染新楼层诊断 %s', async mode => {
  const ac = new AbortController();
  let current = true;
  reply([job, personality], () => { if (mode === 'cancel') ac.abort(); else current = false; });
  await expect(fill(() => current, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(useNpc.getState().npcs.C1.personality).toBe('');
});

const append = (group: string, value: object) => ({ op: 'insert', path: '/在场NPC/C1/' + group + '/-', value });
const shield = { 名称: '巡逻皮盾', 类型: '防具', 品级: '白色', 效果: '用前臂抵住皮盾内侧的衬垫，正面接下棍棒时能分散部分冲击。侧后方的攻击仍会绕过盾面。' };
const scout = { 名称: '侦查', 类型: '主动', 等级: 'Lv.2', 品级: '普通', 效果: '俯身观察泥地中的脚印与被踩折的草茎，判断经过者的行进方向，并提醒同伴调整路线。雨水冲散足迹后无法追踪。' };
const alert = { 名称: '警觉', 品级: 'C', 效果: '在安静的营地值守时，能从重复的环境声中捕捉异响并及时提醒同伴，嘈杂人群会干扰判断。' };

it('现有人物和本轮新人在一次请求中一起达标，已有装备、堆叠物资与模型条目均保留，重复操作不写入', async () => {
  const old = { id: 'I_C1_01', name: '旧猎弓', category: '武器', gradeDesc: '白色', effect: '狩猎', quantity: 1,
    equipped: true, equipSlot: 'weapon:main', addedAt: 1 };
  useNpc.getState().upsertNpc('C1', { items: [old, { ...old, id: 'I_C1_02', name: '草药', category: '材料',
    quantity: 10, equipped: false, equipSlot: undefined }] });
  const { send } = reply([
    append('新增物品', { ...shield, 名称: '旧猎弓' }), append('新增物品', shield),
    append('新增技能', scout), append('新增技能', scout), append('新增天赋', alert),
    add('林川', { 新增物品: [shield], 新增技能: [scout], 新增天赋: [alert] }),
  ]);
  await expect(fill()).resolves.toMatchObject({ count: 16, loadout: { generated: 6, local: 9, completed: 2, missing: [] } });
  expect(send).toHaveBeenCalledTimes(1);
  const system = send.mock.calls[0][1][0].content;
  expect(system).toContain('_尚缺');
  expect(system).toContain('旧猎弓');
  expect(system).not.toContain('草药');
  const { npcs } = useNpc.getState(), { characters } = useCharacters.getState();
  expect(npcs.C1.items).toHaveLength(4);
  expect(npcs.C1.items![0]).toEqual(old);
  expect(npcs.C1.items![1]).toMatchObject({ name: '草药', quantity: 10 });
  expect(npcs.C3.items).toHaveLength(3);
  for (const id of ['C1', 'C3']) {
    expect(npcs[id].items!.map(it => it.name)).toContain(shield.名称);
    expect(characters[id].skills).toHaveLength(3);
    expect(characters[id].skills[0]).toMatchObject({ name: scout.名称, level: 'Lv.2' });
    expect(characters[id].traits).toHaveLength(2);
    expect(characters[id].traits[0].name).toBe(alert.名称);
  }
  const transaction = vi.spyOn(tx, 'runStateTransaction');
  reply([]);
  await expect(fill()).resolves.toMatchObject({ count: 0, loadout: { generated: 0, local: 0, completed: 2 } });
  expect(transaction).not.toHaveBeenCalled();
  expect(useNpc.getState().npcs).toBe(npcs);
  expect(useCharacters.getState().characters).toBe(characters);
});

it('有效空数组也能补齐未锁定部分，解锁后只补剩余差额，过量回复不会增加第四件', async () => {
  useLocks.getState().lock(lkNpcField('C1', 'items'));
  reply([]);
  await expect(fill()).resolves.toMatchObject({ count: 5, loadout: { generated: 0, local: 5, completed: 0,
    missing: [expect.stringMatching(/沈姝.*装备缺3.*锁定/)] } });
  expect(useNpc.getState().npcs.C1.items).toHaveLength(0);
  const abilities = useCharacters.getState().characters.C1;
  useLocks.getState().clearLocks();
  reply(['皮甲', '皮靴', '护腕', '多余'].map(名称 => append('新增物品', { ...shield, 名称 })));
  await expect(fill()).resolves.toMatchObject({ count: 3, loadout: { generated: 3, local: 0, completed: 1, missing: [] } });
  expect(useNpc.getState().npcs.C1.items!.map(it => it.name)).toEqual(['皮甲', '皮靴', '护腕']);
  expect(useCharacters.getState().characters.C1).toBe(abilities);
});

it('后一个人物带非法装备时，已补好的前一人、新人、文字与主角档案整组撤回，保留原返回', async () => {
  const { code } = reply([job, personality, append('新增技能', scout), add('林川', { 新增物品: [{ ...shield, 类型: '材料' }] })]);
  await expect(fill()).rejects.toThrow(/第4条.*仅接受装备/);
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(useNpc.getState().npcs.C1.items).toHaveLength(0);
  expect(useNpc.getState().npcs.C1.personality).toBe('');
  expect(useNpc.getState().npcs.C3).toBeUndefined();
  expect(useCharacters.getState().characters.C1).toBeUndefined();
  expect(useMvuRollFailure.getState().failure).toMatchObject({ action: 'fill', id: 7, code });
});

const explain = (key: string, value: string) => replace('/在场NPC/C1/补充说明/' + key, value);

it('短句只逐条跳过，按有效字数报告，职业补足数量，不影响有依据的合格档案与主角', async () => {
  const { code, send } = reply([job, personality, add('林川', { 背景: '巡逻队员', 当前动机: '查证' }),
    replace('/在场NPC/C1/外貌详情', '红发！  ...？'),
    append('新增技能', { ...scout, 效果: '追踪足迹' }), append('新增天赋', alert),
    append('新增物品', { ...shield, 效果: '格挡。'.repeat(18) })]);
  const result = await fill();
  expect(result).toMatchObject({ code, count: 19, loadout: { completed: 2, generated: 1, local: 15 } });
  const issues = result.detail!.skipped;
  expect(issues).toHaveLength(5);
  expect(issues).toEqual(expect.arrayContaining(['沈姝 · 外貌详情 2/40 字', '林川 · 背景 4/60 字',
    '林川 · 当前动机 2/20 字', '沈姝 · 技能「侦查」效果 4/40 字', '沈姝 · 装备「巡逻皮盾」效果 2/30 字']));
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C3.background).toBeFalsy();
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(send).toHaveBeenCalledTimes(1);
  for (const rule of ['背景60–120字', '技能40–85字', '装备/天赋各30–65字']) expect(send.mock.calls[0][1][0].content).toContain(rule);
});

async function brief() {
  reply([]);
  await fill();
  const first = useNpc.getState().npcs.C1.items![0], char = useCharacters.getState().characters.C1;
  useNpc.getState().updateNpcItem('C1', first.id, { effect: '格挡，力量+1' });
  useCharacters.getState().updateSkill('C1', char.skills[0].id, { effect: '侦查' });
  useCharacters.getState().updateTrait('C1', char.traits[0].name, { effect: '警觉' });
  return { item: useNpc.getState().npcs.C1.items![0], ...useCharacters.getState().characters.C1 };
}

it('旧档按本次编号补充说明，三类原始效果、数值与其他条目不变，已补不可覆盖', async () => {
  const original = await brief();
  const { send } = reply([explain('E1', shield.效果), explain('E2', scout.效果), explain('E3', alert.效果)]);
  await expect(fill()).resolves.toMatchObject({ count: 3, detail: { expanded: 3, skipped: [], pending: [] } });
  expect(send.mock.calls.at(-1)![1][0].content).toContain('格挡，力量+1');
  expect(useNpc.getState().npcs.C1.items![0]).toEqual({ ...original.item, effectDetail: shield.效果 });
  const live = useCharacters.getState().characters.C1;
  expect(live.skills[0]).toEqual({ ...original.skills[0], effectDetail: scout.效果 });
  expect(live.traits[0]).toEqual({ ...original.traits[0], effectDetail: alert.效果 });
  expect(live.skills.slice(1)).toEqual(original.skills.slice(1));
  reply([explain('E1', '企图重写')]);
  await expect(fill()).rejects.toThrow('只能补全');
  expect(useCharacters.getState().characters.C1).toBe(live);
});

it('过短补充与旧档模型遗漏分别报告，已锁定效果不参与请求', async () => {
  const original = await brief();
  reply([explain('E1', '无效')]);
  const result = await fill();
  expect(result).toMatchObject({ count: 0, detail: { expanded: 0, skipped: [expect.stringContaining('2/30 字')] } });
  expect(result.detail!.pending).toHaveLength(2);
  useLocks.getState().lock(lkCharTrait('C1', original.traits[0].name, 'effectDetail'));
  useLocks.getState().lock(lkCharSkill('C1', original.skills[0].name, 'effect'));
  useLocks.getState().lock(lkItemField(original.item.id, 'effect'));
  const { send } = reply([explain('E1', shield.效果)]);
  await expect(fill()).rejects.toThrow('只能补全');
  expect(send.mock.calls.at(-1)![1][0].content).not.toContain('格挡，力量+1');
  expect(useNpc.getState().npcs.C1.items![0]).toEqual(original.item);
});

function localBatch(code: string) {
  return previewLocalFill(7, story, undefined, { code, fromFailure: true });
}

it('批量修复精确标记原序号和路径，排除经历、收支、已锁定和离场人物，只应用预览子集', async () => {
  const invalid = [
    append('新增经历', { 描述: '到达小镇' }), { op: 'delta', path: '/主角/乐园币', value: 900 },
    replace('/在场NPC/C1/背景', '已有锁'), replace('/在场NPC/C2/性格', steady),
  ];
  const { code, send } = reply([job, ...invalid, personality, append('新增技能', scout)]);
  const before = useNpc.getState(), items = useItems.getState();
  await expect(fill()).rejects.toThrow(/第2条.*\/NPC\/C1\/经历\/-/);
  const action = localBatch(code);
  expect(action.preview.skipped).toHaveLength(4);
  for (const op of invalid) expect(action.preview.skipped!.join()).toContain(op.path.replace('/在场NPC/', '/NPC/').replace('/新增', '/'));
  expect(action.preview.updates.join()).not.toContain('/经历/');
  expect(useNpc.getState()).toBe(before);
  expect(usePlayer.getState().profile.profession).toBe('');
  const receipt = action.commit();
  expect(receipt).toMatchObject({ code, skipped: action.preview.skipped, loadout: { generated: 1, local: 7 } });
  if (!('repairedCode' in receipt)) throw Error('未生成修复代码');
  expect(receipt.repairedCode).not.toMatch(/新增经历|乐园币|背景|C2/);
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C2).toEqual(before.npcs.C2);
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(useItems.getState()).toBe(items);
  expect(send).toHaveBeenCalledTimes(1);
});

it('按本次实际目标生成提示，自动兼容整组新增、stat_data、add 和不带追加标记的路径', async () => {
  const { code, send } = reply([
    { op: 'add', path: '/stat_data/在场NPC/C1/新增装备', value: shield },
    { op: 'replace', path: '/在场NPC/C1/新增技能', value: [scout] },
    { op: 'add', path: '/主角/职业', value: '游侠' },
  ]);
  const result = await fill();
  expect(result).toMatchObject({ code, count: 9, loadout: { generated: 2, local: 6 } });
  expect(result.repairedCode).toContain('/NPC/C1/物品/-');
  expect(send.mock.calls[0][1][0].content).toContain('/NPC/C1/技能/-');
  expect(send.mock.calls[0][1][0].content).not.toMatch(/\/(在场NPC|新增NPC)\//);
  expect(usePlayer.getState().profile.profession).toBe('游侠');
  expect(useCharacters.getState().characters.C1.skills[0].name).toBe(scout.名称);
});

it('统一 NPC 路径按姓名或编号补档，外貌写到当前外观，原始代码保持不变', async () => {
  const look = '停在山路边打量前方|穿灰色翻领长袍|靠近林边的路标|微微屈膝重心前移|黑色长发用布条束起';
  const { code } = reply([replace('/NPC/沈姝/性格', steady), replace('/NPC/C1/外貌', look)]);
  expect(await fill()).toMatchObject({ code, count: 10, loadout: { local: 8 } });
  expect(useNpc.getState().npcs.C1).toMatchObject({ name: '沈姝', personality: steady, appearance5: look });
});

it.each(['insert', 'add'])('批量按路径中文名 %s 补建新人并保留其装备、技能及天赋', async op => {
  const { code, send } = reply([{ op, path: '/NPC/林川', value: {
    身份: '巡卫', 装备: [shield], 技能: [scout], 天赋: [alert],
  } }]);
  expect(await fill()).toMatchObject({ code, loadout: { generated: 3, local: 13, completed: 2 } });
  expect(useNpc.getState().npcs.C3).toMatchObject({ name: '林川', profession: '巡卫' });
  expect(useNpc.getState().npcs.C3.items?.[0].name).toBe(shield.名称);
  expect(useCharacters.getState().characters.C3.skills[0].name).toBe(scout.名称);
  expect(useCharacters.getState().characters.C3.traits[0].name).toBe(alert.名称);
  expect(send).toHaveBeenCalledTimes(1);
});

it('同名按编号可用，姓名歧义整组拒绝，手动预览只跳过有歧义的那条', async () => {
  useNpc.getState().upsertNpc('C3', { name: '沈姝', onScene: true, mvuUid: 'char_3' });
  const { code } = reply([replace('/NPC/沈姝/性格', steady), replace('/NPC/C1', { 姓名: '沈姝', 性格: steady })]);
  await expect(fill()).rejects.toThrow(/姓名对应多个人物/);
  expect(useNpc.getState().npcs.C1.personality).toBe('');
  const action = localBatch(code);
  expect(action.preview.skipped).toHaveLength(1);
  action.commit();
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C3.personality).toBe('');
});

it.each([
  replace('/NPC/C1/背景', steady), replace('/NPC/沈姝/好感度', 90),
  replace('/NPC/C1', { 姓名: '乔风', 性格: steady }), replace('/NPC/乔风/性格', steady),
  ...['乔风', '青羽', 'C77', '山鬼', '不在场者'].map(name => ({ op: 'insert', path: '/NPC/' + name, value: { 身份: '巡卫' } })),
])('NPC 路径仍拒绝档案锁、越权、姓名冲突及缺少登场依据 %#', async op => {
  const old = useNpc.getState().npcs;
  reply([op]);
  await expect(fill()).rejects.toThrow();
  expect(useNpc.getState().npcs).toBe(old);
});

it('装备能力已达标的角色不再追加，合格文字仍然保留', async () => {
  reply([]);
  await fill();
  const before = useNpc.getState().npcs.C1.items, actor = useCharacters.getState().characters.C1;
  const { send } = reply([append('新增物品', shield), personality, append('新增技能', scout), append('新增天赋', alert)]);
  const result = await fill();
  expect(result.skipped).toHaveLength(3);
  expect(result.count).toBe(1);
  expect(send.mock.calls.at(-1)![1][0].content).toContain('没有可以追加');
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C1.items).toEqual(before);
  expect(useCharacters.getState().characters.C1).toBe(actor);
});

it('新人物只跳过坏装备和非法字段，保留同批合法装备与文字，提前校验，无额外请求', async () => {
  const { code, send } = reply([add('林川', {
    新增物品: [{ ...shield, 名称: '伪装备', 类型: '材料' }, shield],
    新增技能: [scout], 性格: steady, HP: 900,
  })]);
  await expect(fill()).rejects.toThrow(/第1条/);
  const action = localBatch(code);
  expect(action.preview.skipped?.join()).toMatch(/\/NPC\/-\/物品\/0.*HP/);
  expect(useNpc.getState().npcs.C3).toBeUndefined();
  const receipt = action.commit();
  if (!('repairedCode' in receipt)) throw Error('未生成修复代码');
  expect(receipt.repairedCode).not.toMatch(/伪装备|HP/);
  expect(useNpc.getState().npcs.C3).toMatchObject({ name: '林川', personality: steady });
  expect(useNpc.getState().npcs.C3.items?.[0].name).toBe(shield.名称);
  expect(useNpc.getState().npcs.C3.hp).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('纯本地补齐不依赖任何返回，按职业给在场人物补缺，不重复、不填文字、不动主角或锁定项', () => {
  const local = { minimumOnly: true, fromFailure: false, code: '' };
  const send = vi.spyOn(api, 'apiChatFallback').mockRejectedValue(Error('不允许联网'));
  const player = usePlayer.getState(), before = useNpc.getState();
  const preview = () => previewLocalFill(7, story, undefined, local);
  const stale = preview();
  useLocks.getState().lock(lkNpcField('C1', 'items'));
  expect(() => stale.commit()).toThrow(/变化/);
  const action = preview();
  expect(action.preview.updates.join()).toContain('沈姝');
  expect(useNpc.getState()).toBe(before);
  expect(action.commit()).toMatchObject({ code: '', minimumOnly: true, count: 5 });
  expect(() => action.commit()).toThrow();
  expect(preview).toThrow(/锁定/);
  useLocks.getState().clearLocks();
  expect(preview().commit()).toMatchObject({ count: 3 });
  expect(preview).toThrow(/达标/);
  expect(usePlayer.getState()).toBe(player);
  expect(useNpc.getState().npcs.C1.personality).toBe('');
  expect(useNpc.getState().npcs.C1.items).toHaveLength(3);
  expect(useNpc.getState().npcs.C2).toBe(before.npcs.C2);
  expect(useNpc.getState().npcs.C3).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it('异常对象和重复赋值不消耗其他说明的可写资格，坏条目不会抢用后续有效路径', async () => {
  const { code } = reply([replace(job.path, '未知'), job, replace(job.path, '无效重复'), { path: job.path, value: '非法' }]);
  await expect(fill()).rejects.toThrow();
  const preview = localBatch(code);
  expect(preview.preview.skipped).toHaveLength(3);
  preview.commit();
  expect(usePlayer.getState().profile.profession).toBe('游侠');
});

const automatic = () => fillMvuProfiles(input, story, 7, new AbortController().signal, () => true, 'automatic');

it('自动补档在后台刷新整个 store 时重建当前计划，同值副本与场外资料不拦截安全补档', async () => {
  const { send, code } = reply([job, personality], () => {
    useNpc.setState({ npcs: structuredClone(useNpc.getState().npcs) });
    useNpc.getState().upsertNpc('C2', { favor: 19 });
    usePlayer.getState().setProfile({ attrPoints: 18 });
    useCharacters.setState({ characters: { ...useCharacters.getState().characters } });
  });
  expect(await automatic()).toMatchObject({ code, count: 10, loadout: { local: 8 } });
  expect(send).toHaveBeenCalledTimes(1);
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(usePlayer.getState().profile).toMatchObject({ profession: '游侠', attrPoints: 18 });
  expect(useNpc.getState().npcs.C2.favor).toBe(19);
});

it('自动补档保留同时手填的职业与新锁，逐项跳过冲突，不覆盖尚可写的合法文字', async () => {
  const { code } = reply([job, replace('/NPC/C1/范例台词', quote), personality], () => {
    usePlayer.getState().setProfile({ profession: '剑士' });
    useLocks.getState().lock(lkNpcField('C1', 'sampleLines'));
  });
  expect(await automatic()).toMatchObject({ code, count: 9, localRepair: true });
  expect(usePlayer.getState().profile.profession).toBe('剑士');
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C1.sampleLines).toBeFalsy();
});

it('请求期间装备变化时不把 E1 说明写到其他装备，也不补发，继续写独立的空白文字', async () => {
  const old = await brief();
  reply([explain('E1', shield.效果), personality], () => {
    useNpc.getState().updateNpcItem('C1', old.item.id, { effect: '新效果' });
  });
  expect(await automatic()).toMatchObject({ count: 1, localRepair: true });
  expect(useNpc.getState().npcs.C1.items![0].effect).toBe('新效果');
  expect(useNpc.getState().npcs.C1.items![0].effectDetail).toBeFalsy();
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
});

it('过短字段与 E1 不占位，后续合格回复可写入且只计一次', async () => {
  await brief();
  reply([replace(personality.path, '谨慎'), personality, explain('E1', '格挡'), explain('E1', shield.效果)]);
  expect(await automatic()).toMatchObject({ count: 2, detail: { expanded: 1 } });
  expect(useNpc.getState().npcs.C1.personality).toBe(steady);
  expect(useNpc.getState().npcs.C1.items![0].effectDetail).toBe(shield.效果);
});

it.each(['', '[{"op":"replace","path":"/主角档案/职业","value":"剑士"},', '[{"op":"delta","path":"/主角/乐园币","value":99}]'])
('空返回、截断、全部越权均自动本地补缺，不能靠截取前缀改职业或重复结算 %#', async raw => {
  const { send } = reply(raw);
  const result = await automatic();
  expect(result).toMatchObject({ code: raw, count: 8, localRepair: true, fallbackReason: expect.any(String) });
  expect(send).toHaveBeenCalledTimes(1);
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(useNpc.getState().npcs.C1.items).toHaveLength(3);
  expect(useNpc.getState().npcs.C2.items ?? []).toHaveLength(0);
  expect(await automatic()).toMatchObject({ count: 0, loadout: { completed: 1 } });
  expect(send).toHaveBeenCalledTimes(2);
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
});

it('换世界后不套旧档案，截断返回也不触发本地发放', async () => {
  reply('[{', () => useMisc.setState({ worldName: '山脚' }));
  await expect(automatic()).rejects.toThrow(/世界/);
  expect(useNpc.getState().npcs.C1.items ?? []).toHaveLength(0);
});
