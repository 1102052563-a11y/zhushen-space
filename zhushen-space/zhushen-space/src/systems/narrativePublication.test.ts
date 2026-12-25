import { afterEach, expect, it, vi } from 'vitest';
import { cancelBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { parseNarrativeReply } from './narrativeOutput';
import { createNarrativePublication } from './narrativePublication';
import { createNarrativeState } from './narrativeState';
import * as coordinator from './turnCoordinator';
import { TurnManager } from './turnManager';
import { useNpc } from '../store/npcStore';
import { useNpcEvo } from '../store/npcEvoStore';
import { useCharacters } from '../store/characterStore';
import { captureMvuOpening } from './saveManager';
import { useMisc } from '../store/miscStore';
import { useItems } from '../store/itemStore';
import { useGame } from '../store/gameStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { emptyPower } from './powerRules';
import { useVariables } from '../store/variableStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { buildMvuSnapshot } from './mvu/snapshot';
import { retrySelection } from './mvu/moduleRetry';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import { MvuValidationError } from './mvu/validation';
import { playerMaxHp } from './playerVitals';
import { useLedger } from './ledger/ledgerStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';

afterEach(() => {
  useMvuRollFailure.setState({ failure: undefined });
  vi.restoreAllMocks();
  useLedger.getState().clear();
  itemCoreReset();
  useNpc.setState(useNpc.getInitialState());
  useNpcEvo.setState(useNpcEvo.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useGame.setState(useGame.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useResource.setState(useResource.getInitialState());
  useVariables.setState(useVariables.getInitialState());
  useTurnChanges.setState(useTurnChanges.getInitialState());
  localStorage.clear();
});

function setup(combat = false) {
  const state = createNarrativeState();
  state.turnCountRef.current = 1;
  state.lastUserInputRef.current = '推门';
  const turns = new TurnManager();
  turns.beginTurn(1, 1);
  const messagesRef = { current: [{ id: 1, role: 'user', content: '推门' }] as ChatMessage[] };
  const saves = { waitForReply: vi.fn(), arm: vi.fn(), turnPoint: { current: undefined }, undoTurn: { current: 1 } };
  const start = vi.spyOn(coordinator, 'coordinateTurn').mockImplementation(async ctx => {
    if (ctx.currentBook()) ctx.complete(ctx.book.turn, ctx.assistantMsgId);
  });
  const error = vi.fn();
  const stop = vi.fn();
  const publish = createNarrativePublication({
    state, turns, messagesRef, saves, combatSettledRef: { current: combat ? { hp: {}, ep: {} } : null }, facilityGrantedRef: { current: [] },
    narrativeFilter: () => text => text, itemPhaseWillRunThisTurn: () => false, runners: vi.fn(),
    setMessages: update => { messagesRef.current = update(messagesRef.current); },
    setPhaseFail: vi.fn(), setCanonSettleNotice: vi.fn(), setItemRecoverNotice: vi.fn(),
    setGenError: error, setTerritoryPhaseLog: vi.fn(), stopAutoAdvance: stop,
  });
  const submit = (id = 2, done?: () => void, signal = new AbortController().signal) =>
    publish.publishNarrative(parseNarrativeReply('门外是石桥。'), undefined, { id }, done, [], signal);
  return { state, turns, saves, start, messagesRef, submit, publish, error, stop };
}

it.each(['剧情', '战报', '清算', '停止'])('正式发表才推进力量体系，%s', kind => {
  useMisc.setState({ turnCount: 1 });
  useResource.setState({ power: emptyPower(), resources: [{ id: 'fire', name: '烛火', cur: 4, max: 10, perStory: 2 }] });
  const { submit, state } = setup(kind === '战报');
  if (kind === '清算') state.lastUserInputRef.current = '【结算任务】';
  if (kind === '停止') {
    const abort = new AbortController();
    abort.abort();
    expect(() => submit(2, undefined, abort.signal)).toThrow('已停止');
  } else submit();
  expect(useResource.getState().resources[0].cur).toBe(kind === '剧情' ? 6 : 4);
});

function mvuSession() {
  const session = setup();
  const maxHp = playerMaxHp();
  useItems.setState({
    settings: { ...useItems.getState().settings, enabled: true },
    items: [{ id: 'I_B1_7', name: '止血药', category: '消耗品', quantity: 3,
      gradeDesc: '白色', effect: '止血', tags: [], equipped: false, addedAt: 0 }],
  });
  useVariables.setState({ variables: [{ key: '线索', label: '线索', value: 0, type: 'number', showInStatusBar: true }] });
  seedItemsIfEmpty(useItems.getState().items);
  usePlayer.getState().setProfile({ location: '旧路' });
  useGame.setState({ player: { ...useGame.getState().player, maxHp, hp: maxHp - 20 } });
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '喝药' }])[1].content;
  const send = (text: string) => session.publish.publishNarrative(parseNarrativeReply(text, { prompt }), undefined, { id: 2 });
  return { ...session, send, maxHp };
}

const update = (ops: object[]) => '<UpdateVariable>\n<Analysis>Used medicine.</Analysis>\n<JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch>\n</UpdateVariable>';

it.each([true, false])('MVU 任务证据独立核对，保留已验证的背包、装备、技能、NPC 和宠物，任务证据有效=%s', valid => {
  useMisc.setState({ worldName: '雪山', worldTier: '一阶', worldTime: '第1天 10:00', tasks: [] });
  useNpcEvo.getState().setSettings({ enabled: true });
  useNpc.getState().upsertNpc('C1', { name: '向导', onScene: true, favor: 3 });
  const { send, start, state, maxHp, messagesRef } = mvuSession();
  const evidence = '公会委托你取回铜质徽章。';
  const story = '你喝下止血药，拿到青剑，学会了疾风步。向导对你心生好感。巡逻守卫林川将白狐小白交给你。' +
    (valid ? evidence : '公会大门关闭。');
  const raw = story + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'delta', path: '/主角/生命值', value: 20 },
    { op: 'insert', path: '/新增装备/-', value: { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利', 耐久: '20/20' } },
    { op: 'insert', path: '/新增技能/-', value: { 名称: '疾风步', 类型: '主动', 等级: 'Lv.1', 效果: '快速移动' } },
    { op: 'delta', path: '/在场NPC/C1/好感度', value: 5 },
    { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻守卫' } },
    { op: 'insert', path: '/新增宠物/-', value: { 姓名: '小白', 种类: '白狐', 主人: 'B1' } },
    { op: 'insert', path: '/新增任务/-', value: { 名称: '取回徽章', 描述: '取回铜质徽章', 证据: evidence } },
  ]);
  expect(send(raw)).toBe(story);
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0][0].narrative).toBe(story);
  expect(state.eventBook().mvu).toEqual({});
  const record = messagesRef.current.at(-1)?.mvu;
  if (valid) expect(record?.issues).toBeUndefined();
  else expect(record?.issues).toMatchObject([{ code: 'MVU-500', indices: [7], reason: expect.stringContaining('证据') }]);
  expect(useGame.getState().player.hp).toBe(maxHp);
  expect(useItems.getState().items.find(i => i.name === '止血药')?.quantity).toBe(2);
  expect(useItems.getState().items.filter(i => i.name === '青剑')).toHaveLength(1);
  expect(reconcileItems(useItems.getState().items)).toEqual([]);
  expect(useCharacters.getState().characters.B1?.skills.some(s => s.name === '疾风步') ?? false).toBe(true);
  expect(useNpc.getState().npcs.C1.favor).toBe(8);
  for (const name of ['林川', '小白']) expect(Object.values(useNpc.getState().npcs).some(n => n.name === name)).toBe(true);
  expect(useMisc.getState().tasks.some(t => t.name === '取回徽章')).toBe(valid);
  expect(useNpc.getState().npcs.C1.items ?? []).toHaveLength(3);
  if (!valid) return;
  const newcomer = Object.values(useNpc.getState().npcs).find(n => n.name === '林川')!;
  expect(newcomer.mvuLoadoutReady).toEqual({ gear: true, traits: true, skills: true });
  expect(useCharacters.getState().characters[newcomer.id].skills).toHaveLength(3);
  expect(useCharacters.getState().characters[newcomer.id].traits).toHaveLength(2);
  expect(Object.values(useNpc.getState().npcs).find(n => n.name === '小白')?.mvuLoadoutReady).toBeUndefined();

  // 次轮只更新第二阶段字段，原生状态指令为空。以实际分配的 ID 访问同一批记录。
  const next = setup();
  next.state.turnCountRef.current = 2;
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '推门' }], '推门')[1].content;
  const sword = useItems.getState().items.find(i => i.name === '青剑')!.id;
  const skill = useCharacters.getState().characters.B1.skills.find(s => s.name === '疾风步')!.id;
  const pet = Object.values(useNpc.getState().npcs).find(n => n.name === '小白')!.id;
  const quest = useMisc.getState().tasks[0].id;
  const win = '你已成功取回铜质徽章。';
  const second = '向导离开了。小白变得亲近，青剑耐久下降，疾风步升到二级。' + win;
  const patch = update([
    { op: 'replace', path: '/装备/' + sword + '/耐久', value: '19/20' },
    { op: 'replace', path: '/技能/' + skill + '/等级', value: 'Lv.2' },
    { op: 'replace', path: '/在场NPC/C1/在场', value: false },
    { op: 'replace', path: '/宠物/' + pet + '/好感度', value: 8 },
    { op: 'replace', path: '/任务/' + quest + '/证据', value: win },
    { op: 'replace', path: '/任务/' + quest + '/评级', value: 'B' },
    { op: 'replace', path: '/任务/' + quest + '/状态', value: '已完成' },
  ]);
  expect(next.publish.publishNarrative(parseNarrativeReply(second + patch, { prompt }), undefined, { id: 2 })).toBe(second);
  expect(next.state.eventBook().mvu).toEqual({});
  expect(useItems.getState().items.find(i => i.id === sword)?.durability).toBe('19/20');
  expect(useCharacters.getState().characters.B1.skills.find(s => s.id === skill)?.level).toBe('Lv.2');
  expect(useNpc.getState().npcs.C1.onScene).toBe(false);
  expect(useNpc.getState().npcs[pet].favor).toBe(8);
  expect(useMisc.getState().tasks).toEqual([]);
  expect(useMisc.getState().archivedTasks).toMatchObject([{ id: quest, status: '已完成' }]);
});

it('MVU 写入中途遇到规则冲突会撤回扣药和装备，正文仍只发表一次', () => {
  const { send, state, start, messagesRef, error } = mvuSession();
  const insert = useItems.getState().addItem;
  vi.spyOn(useItems.getState(), 'addItem').mockImplementationOnce(item => {
    insert(item);
    throw new MvuValidationError('装备写入时冲突');
  });
  const story = '你喝下止血药，拿到了青剑。';
  expect(send(story + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'insert', path: '/新增装备/-', value: { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利' } },
  ]))).toBe(story);
  expect(error).toHaveBeenCalledWith(expect.stringContaining('装备写入时冲突'));
  expect(useItems.getState().items).toMatchObject([{ name: '止血药', quantity: 3 }]);
  expect(reconcileItems(useItems.getState().items)).toEqual([]);
  expect(state.eventBook().mvu?.pending).toContain('冲突');
  expect(start).toHaveBeenCalledOnce();
  expect(messagesRef.current).toHaveLength(2);
});

it('MVU 正文喝药只扣一瓶，忽略旧格式指令，不把变量发回模型，重算保留原始补丁', () => {
  const { send, state, messagesRef, start, maxHp, error } = mvuSession();
  const raw = '一口喝下药剂。<state>hp.B1 = 1\n线索 += 40</state><状态结算>主角 当前HP：1/100</状态结算>' + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'delta', path: '/主角/生命值', value: 20 },
    { op: 'delta', path: '/自定义变量/线索', value: 1 },
    { op: 'replace', path: '/世界/地点', value: '小径' },
  ]);
  expect(send(raw)).toBe('一口喝下药剂。');
  expect(error).not.toHaveBeenCalled();
  expect(messagesRef.current.at(-1)?.raw).toBeUndefined();
  expect(messagesRef.current.at(-1)?.mvu?.code).toBe(raw.slice(raw.indexOf('<UpdateVariable>')));
  expect(start.mock.calls[0][0].narrative).toBe('一口喝下药剂。');
  expect(state.replayAnchor.current?.mvu).toBeDefined();
  expect(state.lastRawNarrativeRef.current).toBe(raw);
  expect(state.eventBook().mvu).toEqual({});
  expect(useGame.getState().player.hp).toBe(maxHp);
  expect(useVariables.getState().variables[0].value).toBe(1);
  expect(usePlayer.getState().profile.location).toBe('小径');
  expect(() => send(raw)).toThrow();
  expect(useItems.getState().items[0].quantity).toBe(2);
});

it.each(['', '<UpdateVariable><Analysis>partial', update([
  { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
  { op: 'delta', path: '/主角/生命值', value: 1000000 },
])])('MVU 缺失、截断或有一条越界时整批待核对，旧协议和额外演化不能代写 #%#', tail => {
  const { send, state, error, stop, maxHp, messagesRef } = mvuSession();
  expect(send('喝下药剂。<state>hp.B1 = 1</state>' + tail)).toBe('喝下药剂。');
  expect(messagesRef.current.at(-1)?.mvu).toMatchObject({ code: tail, pending: expect.any(String) });
  expect(error).toHaveBeenCalledWith(expect.stringContaining('MVU 未更新'));
  expect(stop).toHaveBeenCalled();
  expect(state.eventBook().mvu?.pending).toBeTruthy();
  expect(useTurnChanges.getState().records.some(r => r.status === 'pending' && r.reason?.includes('MVU'))).toBe(true);
  expect(useGame.getState().player.hp).toBe(maxHp - 20);
  expect(useItems.getState().items[0].quantity).toBe(3);
});

it.each(['new', 'invalid', 'prior-failed'] as const)('重 Roll 从行动前状态结算一次，保留展示内容和失败时的原补丁 %s', scenario => {
  const { state, publish, messagesRef, maxHp } = mvuSession();
  const first = update([{ op: 'delta', path: '/主角/生命值', value: 5 }]);
  const code = update([{ op: 'delta', path: '/主角/生命值', value: scenario === 'invalid' ? 999999 : 10 }]);
  const content = '伤势好转。';
  const reroll = { code, content, choices: ['返回'], raw: '血量恢复。', think: '旧楼', images: [] };
  publish.publishNarrative(parseNarrativeReply('血量恢复。' + first, {
    reroll, pending: scenario === 'prior-failed' ? '旧错误' : undefined,
  }), undefined, { id: 2 });
  const row = messagesRef.current.at(-1)!;
  const invalid = scenario === 'invalid';
  expect(row.mvu).toMatchObject({ code: invalid ? first : code, separate: !invalid });
  expect(row).toMatchObject({ content, choices: reroll.choices, raw: reroll.raw, images: [], think: '旧楼' });
  expect(state.eventBook().mvu).toEqual({ reroll: true });
  expect(state.replayAnchor.current?.mvuBefore?.data.主角).toMatchObject({ 生命值: maxHp - 20 });
  expect(state.replayAnchor.current?.mvu?.update).toBe(invalid ? undefined : code);
  expect(useMvuRollFailure.getState().failure?.code).toBe(invalid ? code : undefined);
  expect(useGame.getState().player.hp).toBe(maxHp - (invalid ? 15 : 10));
});

it('独立更新只执行变量接口的补丁，正文误出的块不能重复结算或污染下一轮', () => {
  const { state, publish, messagesRef, maxHp } = mvuSession();
  const code = update([{ op: 'delta', path: '/主角/生命值', value: 10 }]);
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '推门' }], '推门', true)[1].content;
  publish.publishNarrative(parseNarrativeReply('喝药。' + update([]), { prompt, update: code }), undefined, { id: 2 });
  expect(useGame.getState().player.hp).toBe(maxHp - 10);
  expect(messagesRef.current.at(-1)).toMatchObject({ content: '喝药。', mvu: { code, separate: true } });
  expect(state.replayAnchor.current?.mvu).toEqual({ update: code });
});

it('MVU 在生成中遇到手动编辑时留下玩家新值，拒绝基于旧快照写入', () => {
  const { send, state } = mvuSession();
  usePlayer.getState().setProfile({ location: '新路' });
  send('走到门口。' + update([{ op: 'replace', path: '/世界/地点', value: '门口' }]));
  expect(state.eventBook().mvu?.pending).toContain('改变');
  expect(usePlayer.getState().profile.location).toBe('新路');
});

it('MVU 明确的空数组表示无变化，允许正文发布且不触发补算', () => {
  const { send, error, state } = mvuSession();
  expect(send('站着。' + update([]))).toBe('站着。');
  expect(error).not.toHaveBeenCalled();
  expect(state.eventBook().mvu).toEqual({});
});

it('同号重放、下一回合或切换进度后旧请求永远失效', () => {
  const state = createNarrativeState();
  const old = state.capturePublication();
  expect(old()).toBe(true);
  state.invalidateReplay();
  const renewed = state.capturePublication();
  expect(old()).toBe(false);
  expect(renewed()).toBe(true);
  state.turnCountRef.current += 1;
  expect(renewed()).toBe(false);
  const live = state.capturePublication();
  cancelBackground();
  expect(live()).toBe(false);
});

it('过期阶段不能替换正在使用的回合账本', () => {
  const state = createNarrativeState();
  state.turnCountRef.current = 8;
  const current = state.eventBook();
  expect(() => state.eventBook(7)).toThrow('回合已经变化');
  expect(state.eventBook()).toBe(current);
});

it('同回合换楼号重入仍只发表正文和创建存档一次', () => {
  const { submit, messagesRef, saves, start } = setup();
  expect(submit()).toBe('门外是石桥。');
  expect(() => submit(3)).toThrow('重复发表');
  expect(messagesRef.current).toHaveLength(2);
  expect(start).toHaveBeenCalledOnce();
  expect(saves.arm).toHaveBeenCalledExactlyOnceWith(1, 2, '门外是石桥。');
});

it('已取消请求和占用中的楼号必须在结算前拒绝', () => {
  const { submit, messagesRef, saves, start, turns } = setup();
  expect(() => submit(2, undefined, AbortSignal.abort())).toThrow('停止');
  expect(() => submit(1)).toThrow('预留楼层');
  expect(turns.snapshot().unfinished?.phase).toBe('generation');
  expect(messagesRef.current).toHaveLength(1);
  expect(start).not.toHaveBeenCalled();
  expect(saves.arm).not.toHaveBeenCalled();
});

it('开局写入异常还原正文和账本后可以重新提交', () => {
  const { submit, messagesRef, state, turns, start } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(state.eventBook(), 'apply').mockImplementationOnce(() => { throw Error('写入失败'); });
  expect(() => submit()).toThrow();
  expect(state.eventBook().narrativeCommitted).toBe(false);
  expect(state.lastRawNarrativeRef.current).toBe('');
  expect(messagesRef.current).toHaveLength(1);
  expect(turns.snapshot().unfinished?.phase).toBe('generation');
  expect(start).not.toHaveBeenCalled();
  expect(submit()).toBe('门外是石桥。');
});

it('诊断回调异常不会打断已提交的正文结算和存档', () => {
  const { submit, saves, start, state } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  submit(2, () => { throw Error('显示异常'); });
  expect(start).toHaveBeenCalledOnce();
  expect(saves.arm).toHaveBeenCalledOnce();
  expect(state.replayAnchor.current).toMatchObject({ id: 2, input: '推门', turn: 1 });
});

it.each(['推门', '另一局'])('开局只发布与本次创角匹配的专用重算入口 · %s', input => {
  useMisc.setState({ turnCount: 0 });
  const opening = { ...captureMvuOpening(input), restore: vi.fn(async () => true) };
  useMisc.setState({ turnCount: 1 });
  const { state, saves, send } = mvuSession();
  saves.undoTurn.current = 0;
  state.opening.current = opening;
  send('门外是石桥。' + update([]));
  if (input === '推门') {
    expect(state.replayAnchor.current?.opening).toBe(opening);
    expect(state.replayAnchor.current?.mvuBefore).toBeDefined();
    expect(state.replayAnchor.current?.point).toBeUndefined();
  } else expect(state.replayAnchor.current).toBeNull();
  expect(opening.restore).not.toHaveBeenCalled();
});

it.each([true, false])('单组重算重放原行动，原扣药不重复，候选不能改写另一个失败模块 · %s', fixed => {
  const { publish, messagesRef, maxHp } = mvuSession();
  const spend = { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 };
  const hp = { op: 'delta', path: '/主角/生命值', value: 10 };
  const invalid = { op: 'delta', path: '/NPC/无人/好感度', value: 5 };
  const prior = useMisc.getState().weather;
  const weather = { op: 'replace', path: '/世界/天气', value: 7 };
  const original = update([spend, hp, invalid, weather]);
  const content = '喝下药剂。雨中没有找到向导。';
  const response = update([{ ...weather, value: fixed ? '小雨' : 100 }]);
  const snapshot = buildMvuSnapshot('喝药');
  const initial = prepareMvuSettlement(content, { update: original }, '喝药');
  expect(initial.issues).toHaveLength(2);
  const issues = initial.issues;
  const selected = retrySelection({ code: original, separate: true, issues }, 1);
  const reroll = { content, ...selected.combine(response, snapshot.data) };
  publish.publishNarrative(parseNarrativeReply(content, { update: original, reroll }), undefined, { id: 2 });
  const floor = messagesRef.current.at(-1)!.mvu!;
  expect(floor.code).toBe(fixed ? reroll.code : original);
  expect(floor.retry?.response).toBe(fixed ? response : undefined);
  expect(floor.issues?.[0].indices).toEqual([2]);
  expect(useMisc.getState().weather).toBe(fixed ? '小雨' : prior);
  expect(useItems.getState().items[0].quantity).toBe(2);
  expect(useGame.getState().player.hp).toBe(maxHp - 10);
});
