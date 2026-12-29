import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import * as api from '../apiChat';
import type { ChatMessage } from '../chatMessage';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { previewLocalRepair } from './localRepair';
import { mvuGuardOptions } from './guardMode';
import { retrySelection } from './moduleRetry';
import { issue } from './settlementGroups';
import { applyMvuPatch, type VerifiedPatch } from './protocol';
import { insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { rerollMvuUpdate, splitMvuRequest } from './request';
import { buildMvuSnapshot } from './snapshot';
import { inspectMvuData } from './snapshotGuard';

const reset = [useSettings, useMisc, useNpc, usePlayer, useItems, useLocks, useMvuRollFailure, useVariableMode].map(store => {
  const old = store.getState();
  return () => store.setState(old as never, true);
});
const input = '登山';
const story = '大雨落下。';
const weather = { op: 'replace', path: '/世界/天气', value: '大雨' };
const reply = (ops: object[]) => '<UpdateVariable><Analysis>Rain.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const ep = { ...useSettings.getState().api, apiKey: 'mock', baseUrl: 'mock', modelId: 'mock' };
const pill: InventoryItem = { id: 'I_B1_01', name: '止血药', category: '消耗品', quantity: 2, equipped: false,
  tags: [], gradeDesc: '白色', effect: '止血', addedAt: 1 };
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useSettings.setState({ mvuApi: ep, mvuUseSharedApi: false });
  useMisc.setState({ turnCount: 2, worldName: '雪山', weather: '晴', localCurrency: 30 });
  useNpc.getState().upsertNpc('C1', { name: '向导', onScene: true });
  useItems.setState({ items: [pill] });
});
afterEach(() => {
  vi.restoreAllMocks();
  reset.forEach(f => f());
});

function start(separate: boolean, restored = false) {
  const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, separate);
  const { mvuOriginal } = splitMvuRequest(restored ? structuredClone(messages) : messages, input, separate ? [ep] : undefined);
  expect(mvuOriginal?.actionData).toBeDefined();
  return (ops = [weather] as object[], strict = false, relaxed = false) =>
    prepareMvuSettlement(separate ? story : story + reply(ops),
      { ...mvuOriginal, ...(separate ? { update: reply(ops) } : {}) }, input, [], { strict, relaxed });
}

it.each([true, false])('原生宽松保留生成期间无关变动，只隔离同一钱包的旧增量，独立=%s', separate => {
  const verify = start(separate);
  useNpc.getState().upsertNpc('C1', { favor: 42 });
  useMisc.setState({ localCurrency: 45 });
  const independent = verify([weather], false, true);
  expect(independent.plan.pending).toBeUndefined();
  expect(independent.issues).toBeUndefined();
  const paid = { op: 'delta', path: '/世界/当地货币', value: -9 };
  const result = verify([paid, weather], false, true);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toMatchObject([{ indices: [0], level: '跳过', reason: expect.stringContaining('/世界/当地货币') }]);
  runStateTransaction('宽松快照', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState()).toMatchObject({ weather: '大雨', localCurrency: 45 });
  expect(useNpc.getState().npcs.C1.favor).toBe(42);
});

it('原生宽松按统一编号识别背包旧数量，保护同一组的收支', () => {
  const verify = start(true);
  useItems.setState({ items: [{ ...pill, quantity: 1 }] });
  const result = verify([weather, { op: 'delta', path: '/物品/I_B1_01/数量', value: -1 },
    { op: 'delta', path: '/主角/乐园币', value: 10 }], false, true);
  expect(result.issues).toMatchObject([{ indices: [1, 2], reason: expect.stringContaining('/物品/I_B1_01/数量') }]);
  const balance = useItems.getState().currency.乐园币;
  result.apply!();
  expect(useMisc.getState().weather).toBe('大雨');
  expect(useItems.getState().items[0].quantity).toBe(1);
  expect(useItems.getState().currency.乐园币).toBe(balance);
});

it.each([
  () => useMisc.setState({ worldName: '下一世界' }),
  () => useMisc.setState({ turnCount: 3 }),
  () => useMisc.setState({ worldTier: '三阶' }),
])('原生宽松也不能跨世界、跨回合或跨世界阶位套用旧请求 %#', change => {
  const verify = start(false);
  change();
  const result = verify([weather], false, true);
  expect(result.issues).toMatchObject([{ code: 'MVU-120' }]);
  expect(result.apply).toBeUndefined();
});

it('生成时改动无关锁或自动装备规则，宽松档继续更新天气并保留被锁字段', () => {
  const check = start(false);
  useLocks.getState().lock(lkPlayerField('status'));
  useSettings.setState({ allowAutoEquip: !useSettings.getState().allowAutoEquip });
  const result = check([weather, { op: 'replace', path: '/主角/状态', value: '中毒' }], false, true);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toMatchObject([{ indices: [1], reason: expect.stringContaining('_主角锁定') }]);
  result.apply!();
  expect(useMisc.getState().weather).toBe('大雨');
  expect(usePlayer.getState().profile.status).not.toBe('中毒');
});

it.each([true, false])('中断后先补图、改余额再重试，发出前重建同一份基线，独立=%s', separate => {
  const original = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, separate);
  const saved = JSON.parse(JSON.stringify(original));
  portrait();
  useMisc.setState({ localCurrency: 67, localCurrencyName: '铜币' });
  const { story: sent, mvuOriginal, mvuUpdate } = splitMvuRequest(saved, input, separate ? [ep] : undefined);
  expect(mvuOriginal?.actionData?.世界).toMatchObject({ 当地货币: 67 });
  expect(mvuOriginal?.actionRules).toBeTruthy();
  expect(mvuOriginal?.prompt).toContain('当地货币: 67');
  expect(sent.map(m => m.content).join(' ')).toContain('当地货币: 67');
  if (separate) expect(mvuUpdate?.baseline?.data).toBe(mvuOriginal?.actionData);
  expect(saved).toEqual(original);
  const code = reply([weather, { op: 'delta', path: '/世界/当地货币', value: -9 }]);
  const result = prepareMvuSettlement(separate ? story : story + code,
    { ...mvuOriginal, ...(separate ? { update: code } : {}) }, input, [], { relaxed: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  runStateTransaction('恢复重试', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState()).toMatchObject({ weather: '大雨', localCurrency: 58 });
});

it('重试也不能用其他世界的旧消息生成正文', () => {
  const original = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input);
  useMisc.setState({ worldName: '别处' });
  expect(() => splitMvuRequest(structuredClone(original), input)).toThrow('已切换世界或回合');
});

it('只有旧提示词时，忽略背景补图但保留同时被玩家修改的目标', () => {
  const messages = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input);
  const { prompt } = splitMvuRequest(messages, input).mvuOriginal!;
  portrait();
  const run = () => prepareMvuSettlement(story + reply([weather]), { prompt }, input, [], { relaxed: true });
  expect(run().plan.pending).toBeUndefined();
  useMisc.setState({ weather: '手工更新天气' });
  const conflict = run();
  expect(conflict.apply).toBeUndefined();
  expect(conflict.plan.pending).toContain('/世界/天气');
  expect(conflict.plan.pending).not.toContain('手工更新天气');
});

function portrait() {
  usePlayer.getState().setProfile({ avatar: 'player', avatarPrompt: 'private prompt', avatarTags: 'tag', avatarAppearance: 'appearance' });
  useNpc.getState().upsertNpc('C1', { avatar: 'npc', avatarPrompt: 'private npc prompt', avatarTags: 'tags' });
  useItems.setState({ items: [{ ...pill, image: 'image' }] });
}

it.each([true, false])('随正文、独立请求和已恢复的检查点允许后台补图，保留最新图片，独立=%s', separate => {
  const check = start(separate), restored = start(separate, true);
  portrait();
  expect(restored().plan.pending).toBeUndefined();
  const result = check();
  expect(result.plan.pending).toBeUndefined();
  expect(result.apply).toBeTypeOf('function');
  runStateTransaction('测试补图', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState().weather).toBe('大雨');
  expect(usePlayer.getState().profile.avatarPrompt).toBe('private prompt');
  expect(useNpc.getState().npcs.C1.avatar).toBe('npc');
  expect(useItems.getState().items[0]).toMatchObject({ image: 'image', quantity: 2 });
});

it.each(['生图标签', '生图提示词'])('自动提词只保护发生冲突的写入，姓名和编号指向同一角色，严格模式仍整批拦截（%s）', field => {
  const check = start(true);
  usePlayer.getState().setProfile({ imageTags: 'latest' });
  useNpc.getState().upsertNpc('C1', { imageTags: 'latest npc' });
  expect(check().plan.pending).toBeUndefined();
  const ops = [{ ...weather, path: '/主角档案/生图提示词' }, weather, { ...weather, path: '/NPC/向导/' + field }];
  expect(check(ops, true).apply).toBeUndefined();
  const result = check(ops);
  expect(result.issues).toMatchObject([{ indices: [0] }, { indices: [2] }]);
  expect(result.issues?.[1].reason).toContain('/NPC/C1/生图标签');
  runStateTransaction('测试提词', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState().weather).toBe('大雨');
  expect(usePlayer.getState().profile.imageTags).toBe('latest');
  expect(useNpc.getState().npcs.C1.imageTags).toBe('latest npc');
});

it.each([
  ['/世界/当地货币', () => useMisc.setState({ localCurrency: 424242 })],
  ['/世界/名称', () => useMisc.setState({ worldName: '绝密位置' })],
  ['/杂项/_累计回合', () => useMisc.setState({ turnCount: 424242 })],
  ['/物品/I_B1_01/数量', () => useItems.setState({ items: [{ ...pill, quantity: 424242 }] })],
  ['/主角档案/_主角锁定', () => useLocks.getState().lock(lkPlayerField('status'))],
  ['更新规则已改变', () => useSettings.setState({ allowAutoEquip: !useSettings.getState().allowAutoEquip })],
] as const)('安全边界发生变化时拒绝整批旧操作，诊断仅显示路径 %s', (path, change) => {
  const check = start(false);
  portrait();
  change();
  const result = check([weather, { op: 'delta', path: '/世界/当地货币', value: -9 }]);
  expect(result.issues).toMatchObject([{ code: 'MVU-120' }]);
  expect(result.plan.pending).toContain(path);
  expect(result.plan.pending).not.toMatch(/424242|绝密位置|private/);
  expect(result.before).toBeUndefined();
  expect(result.apply).toBeUndefined();
});

it('不可把同名自定义字段、隐藏战斗数值或新增条目误当为图片标记，不泄露用户键名', () => {
  const old = { 自定义变量: { private: 'A' }, 装备: { I_B1_02: { _数值: { _有图片: false } } } };
  const now = { 自定义变量: { private: 'B' }, 装备: { I_B1_02: { _数值: { _有图片: true } }, I_B1_03: { _有图片: true } } };
  expect(inspectMvuData(old, now).conflict).toBe('/自定义变量、/装备/I_B1_02/_数值、/装备/I_B1_03');
});

it('预览前后补图不影响本地修复，旧版冲突记录仍不能强行补算', () => {
  const row: ChatMessage = { id: 6, role: 'assistant', content: story,
    mvu: { pending: '原始格式错误', separate: true, code: reply([weather]) } };
  const attempt = { turn: 2, row, input, anchor: buildMvuSnapshot(input) };
  usePlayer.getState().setProfile({ avatarPrompt: 'first' });
  const preview = previewLocalRepair(attempt);
  expect(preview.sameBaseline).toBe(true);
  portrait();
  expect(() => previewLocalRepair({ ...attempt, row: { ...row,
    mvu: { ...row.mvu!, pending: '生成期间变量或更新规则已改变' } } })).toThrow(/旧更新/);
  preview.commit(row);
  expect(useMisc.getState().weather).toBe('大雨');
});

it('旧提示词缺少完整快照时仍严格比对，手动修复不能覆盖已更新的生图标签', () => {
  const anchor = buildMvuSnapshot(input);
  const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input)[1].content;
  const text = story + reply([weather]);
  expect(prepareMvuSettlement(text, { prompt }, input).plan.pending).toBeUndefined();
  usePlayer.getState().setProfile({ imageTags: 'latest' });
  expect(prepareMvuSettlement(text, { prompt }, input).issues?.[0].code).toBe('MVU-120');
  const row: ChatMessage = { id: 6, role: 'assistant', content: story,
    mvu: { pending: '原始格式错误', separate: true, code: reply([{ ...weather, path: '/主角档案/生图提示词' }]) } };
  expect(() => previewLocalRepair({ turn: 2, row, input, anchor })).toThrow('/主角档案/生图提示词');
  expect(usePlayer.getState().profile.imageTags).toBe('latest');
});

const adaptation = '轮回乐园·适应期 ';
const timer = '/限时状态/ST_B1_01/';
const timeOps = [
  { op: 'replace', path: '/世界/时间', value: adaptation + '01:00' },
  { op: 'replace', path: '/杂项/轮回历', value: adaptation + '01:00' },
  { op: 'replace', path: timer + '时长', value: '2小时' },
  { op: 'replace', path: timer + '_起始分钟', value: 60 },
];
function adaptationStart() {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  useMisc.setState({ worldName: '', worldTime: adaptation + '00:15', paradiseTime: adaptation + '00:15' });
  usePlayer.getState().setStatusEffects([{ id: 'ST_B1_01', name: '新人适应期', durationDesc: '2小时45分钟',
    startGameMin: 15, expireAtMin: 180, startTurn: 1, addedAt: 1 }]);
  return buildMvuSnapshot(input);
}

it.each(['预览', '正式结算', '全部重算', '模块重算'])('原生宽松%s忽略适应期的伴随只读值，原文保留，仍于三点到期', async flow => {
  const anchor = adaptationStart();
  const code = reply(timeOps);
  const row: ChatMessage = { id: 6, role: 'assistant', content: story,
    mvu: { pending: '原始格式错误', separate: true, code } };
  const current = () => usePlayer.getState().profile.statusEffects![0];
  if (flow === '预览') {
    const attempt = { turn: 2, row, input, anchor, ...mvuGuardOptions(true) };
    const local = previewLocalRepair(attempt);
    expect(local.preview.fixes.join()).toContain('第4条：忽略只读计时字段');
    expect(local.preview.updates).toHaveLength(3);
    expect(current().startGameMin).toBe(15);
    expect(local.commit(row).record.code).toBe(code);
  } else {
    let update = code;
    if (flow !== '正式结算') {
      const retry = flow === '模块重算' ? retrySelection({ code, separate: true, issues: [
        issue(510, '待核对', '保留', [0, 1]),
      ] }, 0) : undefined;
      const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: retry ? reply(timeOps.slice(0, 2)) : code, api: ep });
      const result = await rerollMvuUpdate(anchor, input, story, 6, new AbortController().signal, () => true, retry);
      expect(send).toHaveBeenCalledTimes(1);
      update = result!.code;
      expect(update).toContain(JSON.stringify(timeOps));
    }
    const mvu = prepareMvuSettlement(story, { update }, input, [], mvuGuardOptions(flow !== '正式结算'));
    expect(mvu.plan.pending).toBeUndefined();
    expect(mvu.issues).toBeUndefined();
    expect(mvu.repairs?.join()).toContain('第4条：忽略只读计时字段');
    expect(current().startGameMin).toBe(15);
    runStateTransaction('适应期', () => new TurnSettlement(2).apply(story, 'narrative', { mvu }));
  }
  expect(current()).toMatchObject({ durationDesc: '2小时', startGameMin: 60, expireAtMin: 180, startTurn: 2 });
  expect(useMisc.getState()).toMatchObject({ worldTime: adaptation + '01:00', paradiseTime: adaptation + '01:00' });
});

it('计时只读值即使错误也不参与计算，保留后续原始下标，时长仍须经过锁定校验', () => {
  const { data } = adaptationStart();
  const ops = [{ ...timeOps[3], value: 900 }, { ...timeOps[3], path: timer + '_到期分钟', value: -10 }, ...timeOps.slice(0, 3)];
  let verified: VerifiedPatch | undefined;
  const options = { ...mvuGuardOptions(true), preview(value: VerifiedPatch) { verified = value; } };
  const next = applyMvuPatch(ops, data, undefined, [], options, [0, 1, 3, 6, 8]);
  expect(verified?.indices).toEqual([3, 6, 8]);
  expect(next.限时状态).toMatchObject({ ST_B1_01: { _起始分钟: 15, _到期分钟: 180, 时长: '2小时' } });
  useLocks.getState().lock(lkPlayerField('statusEffects'));
  const mvu = prepareMvuSettlement(story, { update: reply(ops) }, input, [], options);
  expect(mvu.plan.pending).toContain('锁定');
  expect(mvu.apply).toBeUndefined();
});

it('NPC 状态同样重算时长，不能借主角的时长掩盖 NPC 私有字段写入', () => {
  adaptationStart();
  useNpc.getState().upsertNpc('C1', { statusEffects: [{ id: 'ST_C1_01', name: '护盾', startTurn: 1,
    durationDesc: '2小时45分钟', startGameMin: 15, expireAtMin: 180, addedAt: 1 }] });
  const duration = { ...timeOps[2], path: '/NPC/C1/限时状态/ST_C1_01/时长' };
  const echo = { ...timeOps[3], path: '/NPC/C1/限时状态/ST_C1_01/_到期分钟', value: 999 };
  const options = mvuGuardOptions(true);
  expect(() => applyMvuPatch([timeOps[2], echo], buildMvuSnapshot(input).data, undefined, [], options)).toThrow('只读');
  const update = reply([...timeOps.slice(0, 2), duration, echo]);
  const mvu = prepareMvuSettlement(story, { update }, input, [], options);
  expect(mvu.plan.pending).toBeUndefined();
  runStateTransaction('护盾', () => new TurnSettlement(2).apply(story, 'narrative', { mvu }));
  expect(useNpc.getState().npcs.C1.statusEffects![0]).toMatchObject({ startGameMin: 60, expireAtMin: 180 });
});

it('独立计时写入、其他状态、其他只读字段、额外键和重复时长不享受兼容，手动模式仍严格校验', async () => {
  const anchor = adaptationStart();
  const [, , duration, start] = timeOps;
  for (const rows of [[start], [duration, { ...start, path: '/限时状态/ST_B1_02/_起始分钟' }],
    [duration, { ...start, path: timer + '_添加时间' }], [duration, { ...start, extra: '未知' }],
    [duration, duration, start], [duration, { ...start, op: 'delta' }]]) {
    expect(() => applyMvuPatch(rows, anchor.data, undefined, [], mvuGuardOptions(true))).toThrow('只读');
  }
  useSettings.setState({ mvuGuardMode: 'manual' });
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: reply(timeOps), api: ep });
  await expect(rerollMvuUpdate(anchor, input, story, 6, new AbortController().signal, () => true)).rejects.toThrow('只读');
});

it('重算等待期间只读图片变更通过，真实余额变化保留原值且报告路径', async () => {
  const before = buildMvuSnapshot(input), code = reply([weather]);
  const run = () => rerollMvuUpdate(before, input, story, 6, new AbortController().signal, () => true);
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    portrait();
    return { content: code, api: ep };
  });
  await expect(run()).resolves.toEqual({ code });
  send.mockImplementation(async () => {
    useMisc.setState({ localCurrency: 41 });
    return { content: code, api: ep };
  });
  await expect(run()).rejects.toThrow('/世界/当地货币');
  expect(useMisc.getState().localCurrency).toBe(41);
});
