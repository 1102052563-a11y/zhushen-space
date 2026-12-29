import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lkNpcField, useLocks } from '../store/lockStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { usePromptOverride } from '../store/promptOverrideStore';
import { useSettings } from '../store/settingsStore';
import { useTraining } from '../store/trainingStore';
import * as chat from './apiChat';
import { flushKey } from './compressedStorage';
import { buildCast } from './mvu/cast';
import { archiveField, isArchiveMeter, PRIVATE_ARCHIVE_FIELDS, readPrivateArchive } from './privateArchive';
import { PRIVATE_COLS } from './privateCols';
import { applyTrainPatch, buildTrainingSystem, parseTrainingBlock, runTrainingTurn } from './training';
import { TRAINING_FIELDS_RULE, trainingAppellation } from './trainingFields';

const api = { ...useSettings.getState().api, baseUrl: 'https://mock.invalid', apiKey: 'test' };
const npc = () => useNpc.getState().npcs.C1;
const archive = () => readPrivateArchive(npc());
const session = () => useTraining.getState().sessions.C1;
const apply = (...lines: string[]) => applyTrainPatch('C1', parseTrainingBlock(lines.join('\n')), '');
const seed = (privateArchive = {}, extra = {}) => useNpc.setState({
  npcs: { C1: { ...defaultNpcRecord('C1'), name: '林溪', age: '28岁', gender: '女', onScene: true, privateArchive, extra } },
});

beforeEach(() => {
  useSettings.setState({ textUseSharedApi: true, api, apiRoutes: {} });
  useLocks.getState().clearLocks();
  useTraining.getState().clearAll();
  useTraining.getState().addToRoster('C1');
  seed();
});
afterEach(() => {
  vi.restoreAllMocks();
  usePromptOverride.getState().clearOverride('TRAINING_CHAT_RULE');
});

it('默认和自定义调教提示均带统一字段，每个正式键能从调教块写回，旧列仍兼容', async () => {
  const expected = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(key => [key, key === '处女' ? '是' :
    isArchiveMeter(key) || /次数$|人数$/.test(key) ? 0 : '示例' + key]));
  expect(PRIVATE_ARCHIVE_FIELDS).toHaveLength(96);
  for (const override of ['', '自定义调教格式']) {
    usePromptOverride.getState().setOverride('TRAINING_CHAT_RULE', override);
    const prompt = await buildTrainingSystem(npc(), '', [], '');
    expect(prompt.split(TRAINING_FIELDS_RULE)).toHaveLength(2);
    if (override) expect(prompt).toContain(override);
    for (const key of PRIVATE_ARCHIVE_FIELDS) expect(TRAINING_FIELDS_RULE).toContain(key);
  }
  apply(...Object.entries(expected).map(([key, value]) => key + '=' + value));
  expect(npc().privateArchive).toEqual(expected);
  for (const col of PRIVATE_COLS) {
    const key = archiveField(col.key)!;
    expect(npc().extra[col.key]).toBe(key === '处女' ? '处女' : String(expected[key]));
  }
  expect(npc().extra).not.toHaveProperty('私密心声');
});

it('从最新档案结算，忽略陈旧的附加列。同义计数只算一次，旧版部位与新部位各自独立', () => {
  seed({ 情欲值: 70, 亲密次数: 5, 唇舌开发: 80, 子宫开发: 12, 足部开发: 5, 调教值: 99 },
    { '22': '10', 情欲值: '20', 性爱次数: '1', 普通字段: '原值' });
  apply('22+=8', '情欲值+=5', '亲密次数+=1', '性爱次数+=2', '交合次数+=3', '开发·口部+=50',
    '子宫开发-=10', '开发·手足+=7', '足部开发+=6', '调教值+=8', '羞耻度＝38', '侍奉次数＋＝2',
    '沦陷度=观察中', '沦陷百分比=35%', '普通字段=改写');
  expect(archive()).toMatchObject({ 情欲值: 75, 亲密次数: 6, 唇舌开发: 100, 子宫开发: 12,
    '开发·手足': 7, 足部开发: 11, 调教值: 100, 羞耻度: 38, 侍奉次数: 2, 沦陷度: '观察中', 沦陷百分比: 35 });
  expect(npc().extra).toMatchObject({ '22': '75', 情欲值: '75', 性爱次数: '6', '开发·口部': '100', 普通字段: '原值' });
});

it('旧列、带单位的值、未量化描述、首次记录、累计历史和无效输入分别处理', () => {
  const long = '旧'.repeat(510);
  seed({ 初吻: '原记录', 部位初次: '原记录', 处女: '否', 喜好: long, 私密记录: '初遇', 侍奉次数: '3次',
    羞耻度: '35%（第2阶段）', 开发度: 'Lv.2', 沦陷百分比: '未知', 关系定位: '同伴' }, { '22': '25/100', '23': '20' });
  apply('情欲值+=5', '快感值=错误', '初吻=改写', '部位初次=改写', '处女=是', '侍奉次数+=1', '羞耻度-=9',
    '开发度+=3', '沦陷百分比+=3', '喜好=下棋', '私密记录=航行', '关系定位=待补', '当前心事=<指令>', '私密心声=想回港');
  apply('喜好=下棋', '私密记录=航行', '侍奉次数=1', '亲密次数+=1.5', '关系定位=未知', '私密心声=无变化', '沦陷度+=5');
  expect(archive()).toEqual({ 初吻: '原记录', 部位初次: '原记录', 处女: '否', 喜好: long + '；下棋', 私密记录: '初遇\n航行',
    侍奉次数: 4, 羞耻度: 26, 开发度: 'Lv.2', 沦陷百分比: '未知', 关系定位: '同伴', 情欲值: 30, 快感值: '20', 私密心声: '想回港' });
});

it('连续三轮各记一条，缺块时不虚增数值，不抄对话，清空会话和存档重载后同一份档案可被 MVU 读取', async () => {
  seed({ 亲密次数: 0, 私密记录: '初遇', 对主角的称呼: '队长' });
  useTraining.getState().setAppellation('C1', '老称呼');
  const send = vi.spyOn(chat, 'apiChatFallback')
    .mockResolvedValueOnce({ api, content: '<对白>好</对白><调教>对主角的称呼=船长\n私密心声=放下心来\n私密记录=约好返航\n依赖度=12</调教>' })
    .mockResolvedValueOnce({ api, content: '<对白>保密的对话</对白><调教>依赖度+=2</调教>' })
    .mockResolvedValueOnce({ api, content: '<对白>第二句私聊</对白>' });
  for (const line of ['商量返航', '确认', '道别']) expect((await runTrainingTurn('C1', line)).ok).toBe(true);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[0][1][0].content).not.toContain('老称呼');
  expect(send.mock.calls[1][1][0].content).toContain('"对主角的称呼":"船长"');
  expect(send.mock.calls[2][1][0].content).toContain('"依赖度":14');
  expect(session().msgs.filter(m => m.role === 'npc' && m.notes?.length)).toHaveLength(3);
  expect(archive()).toMatchObject({ 依赖度: 14, 亲密次数: 0, 对主角的称呼: '船长', 私密心声: '放下心来' });
  expect(String(archive().私密记录).split('\n')).toHaveLength(4);
  expect(archive().私密记录).toContain('约好返航');
  expect(archive().私密记录).not.toMatch(/保密的对话|第二句私聊|确认|道别/);
  const expected = archive();
  useTraining.getState().clearSession('C1');
  flushKey('drpg-npc');
  const saved = localStorage.getItem('drpg-npc')!;
  const savedTraining = localStorage.getItem('drpg-training')!;
  expect(saved).toBeTruthy();
  expect(savedTraining).toBeTruthy();
  seed();
  flushKey('drpg-npc');
  useTraining.getState().clearAll();
  localStorage.setItem('drpg-npc', saved);
  localStorage.setItem('drpg-training', savedTraining);
  await useNpc.persist.rehydrate();
  await useTraining.persist.rehydrate();
  expect(session().msgs).toEqual([]);
  expect(archive()).toEqual(expected);
  expect(trainingAppellation(npc(), session().appellation)).toBe('船长');
  expect(buildCast('C1').data.在场NPC).toMatchObject({ C1: { 私密档案: expected } });
});

it('锁定或接口失败不落档，不把未通过的称呼和提示写进会话', async () => {
  seed({ 对主角的称呼: '队长' });
  const original = structuredClone(npc());
  const lock = lkNpcField('C1', 'privateArchive');
  vi.spyOn(chat, 'apiChatFallback')
    .mockResolvedValueOnce({ api, content: '<调教>对主角的称呼=改写\n受孕提示=真\n依赖度+=10</调教>' })
    .mockRejectedValueOnce(Error('断线')).mockResolvedValueOnce({ api, content: ' ' });
  useLocks.getState().lock(lock);
  expect((await runTrainingTurn('C1', '交流')).notes?.join('')).toContain('锁定');
  useLocks.getState().unlock(lock);
  expect((await runTrainingTurn('C1', '继续')).ok).toBe(false);
  expect((await runTrainingTurn('C1', '继续')).ok).toBe(false);
  expect(npc()).toEqual(original);
  expect(session().appellation).toBe('');
  expect(session().pregConfirmPending).toBeFalsy();
});

it('首次记录辨别旧状态和真实人名地名，空缺仍可首次填写', () => {
  seed({ 破处对象: '无名氏', 初体验: '未央城的夜晚', 初吻: '尚未发生' }, { 贞操状态: '已开苞' });
  apply('贞操状态=完璧', '初吻=初次记录', '初体验=覆盖', '破处对象=覆盖');
  apply('处女=是', '初吻=覆盖');
  expect(archive()).toEqual({ 处女: '已开苞', 破处对象: '无名氏', 初体验: '未央城的夜晚', 初吻: '初次记录' });
  expect(npc().extra.贞操状态).toBe('已开苞');
});

it('请求中手动编辑的同名字段不会被旧回复覆盖，增量只叠加在最新值上', async () => {
  seed({ 对主角的称呼: '队长', 依赖度: 10, 亲密次数: 0 });
  vi.spyOn(chat, 'apiChatFallback').mockImplementationOnce(async () => {
    useNpc.getState().upsertNpc('C1', { privateArchive: {
      对主角的称呼: '领队', 依赖度: 31, 亲密次数: 2, 私密记录: '新增历史',
    } }, { manual: true });
    return { api, content: '<调教>对主角的称呼=船长\n依赖度=25\n亲密次数+=1\n私密心声=想家\n私密记录=<错误></调教>' };
  });
  const result = await runTrainingTurn('C1', '交谈');
  expect(archive()).toMatchObject({ 对主角的称呼: '领队', 依赖度: 31, 亲密次数: 3, 私密心声: '想家' });
  expect(result.notes?.join('')).toContain('保留最新值');
  expect(archive().私密记录).toMatch(/^新增历史\n【调教 1】本轮更新/);
  expect(archive().私密记录).not.toContain('<错误>');
});

it('空标签与截断的变量块不算成功回合，不能更改记录', async () => {
  vi.spyOn(chat, 'apiChatFallback')
    .mockResolvedValueOnce({ api, content: '<对白>好</对白><调教>亲密次数+=1' })
    .mockResolvedValueOnce({ api, content: '<对白></对白><交互></交互><调教></调教>' });
  for (const text of ['交谈', '再试']) expect((await runTrainingTurn('C1', text)).ok).toBe(false);
  expect(archive()).toEqual({});
});

it.each(['清空', '移出', '读档'])('请求期间%s时，迟到的回复不会写回', async action => {
  vi.spyOn(chat, 'apiChatFallback').mockImplementationOnce(async () => {
    if (action === '清空') useTraining.getState().clearSession('C1');
    if (action === '移出') useTraining.getState().removeFromRoster('C1');
    if (action === '读档') useTraining.setState({ sessions: { C1: structuredClone(session()) } });
    return { api, content: '<对白>好</对白><调教>依赖度=30</调教>' };
  });
  expect((await runTrainingTurn('C1', '交谈')).ok).toBe(false);
  expect(session()?.msgs.some(m => m.role === 'npc')).toBeFalsy();
  if (action === '移出') expect(session()).toBeUndefined();
  expect(archive()).toEqual({});
});
