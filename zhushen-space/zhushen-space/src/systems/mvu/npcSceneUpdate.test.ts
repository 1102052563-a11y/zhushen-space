import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { runStateTransaction } from '../stateTransaction';
import { captureContext, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';
import { prepareMvuSettlement } from './narrative';
import { publicMvuOperation } from './publicPaths';
import { buildMvuSnapshot } from './snapshot';

const put = useNpc.getState().upsertNpc;
const actor = () => useNpc.getState().npcs.C7;
const memories = () => useCharacters.getState().characters.C7?.memory?.shortTerm;
const input = '我继续往前走。';
const story = '莉莎走到我面前，同我一起抵达岔道，蹲在松树后。';
const edit = (field: string, value: unknown) => ({ op: 'replace', path: '/NPC/C7/' + field, value });
const recall = edit('在场', true);
const memo = (内容: string, 时间 = '初春 第1日 13:10') =>
  ({ op: 'insert', path: '/NPC/C7/记忆/-', value: { 时间, 地点: '松林岔道', 内容 } });
const news = [memo('在公会约定并肩行动。', '初春 第1日 12:30'), memo('在松林看到翻倒的木车。')];
const code = (ops: object[]) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const settings = useSettings.getState();
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext({ fullTurns: 0, npcDetail: 0 }) });
  useMisc.setState({ turnCount: 12, worldName: '边境镇', tasks: [] });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  put('C7', { name: '莉莎', onScene: false, lastSeenTurn: 11, npcTag: '土著', worldName: '边境镇', background: '在北郊采蘑菇长大' });
});
afterEach(() => {
  useSettings.setState(settings, true);
  useLocks.getState().clearLocks();
  useMisc.setState(useMisc.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  localStorage.clear();
});

it.each([true, false])('店员离场和记忆更新不会因日常视图裁掉当前动机而整组失败，精简=%s', slim => {
  put('C7', { onScene: true, profession: '店员', gender: '女', bodyType: '人形', motiveNow: '提醒断线风险',
    privateArchive: { 当前心事: '担心店里的旧项圈', 私密心声: '先提醒对方。' } });
  const base = buildMvuSnapshot(input);
  const context = { ...captureContext(base.data), budget: slim ? 1 : 0 };
  const prose = '莉莎提醒到一半，我便断开了连接。';
  const sent = projectMvuContext(base, input, prose, '独立更新', context);
  expect(sent.prompt).toContain('提醒断线风险');
  expect(sent.prompt).not.toContain('在北郊采蘑菇长大');
  const changes = [edit('在场', false), edit('状态', '留在广场布告栏前'), edit('当前动机', '想再联系对方'),
    edit('私密档案', { 当前心事: '还没说完就断线了。' }), memo('未能说完警告。')];
  const source = { actionData: base.data, context, update: code(changes) };
  for (const replay of [false, true]) {
    const result = prepareMvuSettlement(prose, replay ? source : { ...source, sentView: { data: sent.data, separate: true } },
      input, [], { strict: true, relaxed: true });
    expect(result.plan.pending).toBeUndefined();
    expect(result.issues?.length ?? 0).toBe(0);
    if (replay) runStateTransaction('店员离场', result.apply!);
  }
  expect(actor()).toMatchObject({ onScene: false, motiveNow: '想再联系对方', status: '留在广场布告栏前',
    privateArchive: { 当前心事: '还没说完就断线了。', 私密心声: '先提醒对方。' }, background: '在北郊采蘑菇长大' });
  expect(memories()).toMatchObject([{ content: '未能说完警告。' }]);
});

it('预算不足的在场人物也保留外观，仍不开放未发送的旧档字段', () => {
  put('C7', { onScene: true, profession: '法师', appearance5: '倚墙站立' });
  const base = buildMvuSnapshot(input);
  const context = { ...captureContext(base.data), budget: 1 };
  const sent = projectMvuContext(base, input, '', '随正文', context);
  expect(object(object(sent.data.在场NPC).C7)).toMatchObject({ 外观: '倚墙站立' });
  expect(sent.prompt).not.toContain('在北郊采蘑菇长大');
  const blocked = prepareMvuSettlement(story + code([edit('背景', '覆盖')]), { context, actionData: base.data }, input, [], { strict: true });
  expect(blocked.plan.pending).toContain('未列在本轮变量表中');
});

it.each([true, false])('可见离场编号先返场再追加多条记忆，预览与写入保持原编号，宽松=%s', relaxed => {
  useCharacters.getState().appendMemory('C7', { time: '上午', location: '镇口', content: '上次的记忆。' });
  const base = buildMvuSnapshot(input);
  const context = captureContext(base.data);
  const sent = projectMvuContext(base, input, story, '独立更新', context);
  expect(sent.data._离场NPC).toMatchObject({ C7: '莉莎' });
  expect(sent.prompt).not.toMatch(/上次的记忆|在北郊采蘑菇长大/);
  const ops = [recall, ...news, news[1]];
  let visible: object[] = [];
  const result = prepareMvuSettlement(story, { actionData: base.data, update: code(ops), context, sentView: { data: sent.data, separate: true } },
    input, [], { strict: true, relaxed, preview: p => { visible = p.operations.map(publicMvuOperation); } });
  expect(result.plan.pending).toBeUndefined();
  expect(visible).toEqual(ops);
  expect(actor().onScene).toBe(false);
  expect(memories()).toHaveLength(1);
  runStateTransaction('原编号返场', result.apply!);
  expect(actor()).toMatchObject({ onScene: true, lastSeenTurn: 12, background: '在北郊采蘑菇长大' });
  expect(Object.keys(useNpc.getState().npcs)).toEqual(['C7']);
  expect(memories()?.map(row => row.content)).toEqual(['上次的记忆。', ...news.map(row => row.value.内容)]);
});

it.each(['未返场', '借用编号', '离场', '记忆上锁', '在场上锁', '隐去编号', '跨世界', '归档', '私下未告知', '传闻', '同名', '伪造队列', '多余字段', '改旧档'])(
  '拒绝越权的返场记忆，保持原状态与记忆 · %s', kind => {
    let ops: object[] = [recall, ...news], prose = story;
    if (kind === '未返场') ops = news;
    if (kind === '借用编号') {
      put('C8', { name: '林川', onScene: false });
      ops = [{ ...recall, path: '/NPC/C8/在场' }, ...news];
    }
    if (kind === '离场') ops.push(edit('在场', false));
    if (kind === '记忆上锁' || kind === '在场上锁') useLocks.getState().lock(lkNpcField('C7', kind === '在场上锁' ? 'onScene' : 'memory'));
    if (kind === '跨世界') put('C7', { worldName: '远星' });
    if (kind === '归档') put('C7', { archived: true });
    if (kind === '传闻') prose = '据说莉莎来到岔道。';
    if (kind === '私下未告知') prose += '我私下交代此事，莉莎并不知情。莉莎不知道。';
    if (kind === '同名') put('C8', { name: '林川', extra: { 化名: '莉莎' }, archived: true });
    if (kind === '伪造队列') ops = [recall, { op: 'insert', path: '/返场NPC/-', value: { 原编号: 'C7', 记忆: news[0].value } }];
    if (kind === '多余字段') ops.push({ ...news[0], value: { ...news[0].value, 好感度: 100 } });
    if (kind === '改旧档') ops.push(edit('背景', '覆盖'));
    const base = buildMvuSnapshot(input);
    const data = kind === '隐去编号' ? { ...base.data, _离场NPC: {} } : base.data;
    const result = prepareMvuSettlement(prose, { update: code(ops), sentView: { separate: true, data } }, input, [], { strict: true, relaxed: true });
    expect(result.plan.pending).toBeTruthy();
    expect(result.apply).toBeUndefined();
    expect(actor().onScene).toBe(false);
    expect(memories()).toBeUndefined();
  });
