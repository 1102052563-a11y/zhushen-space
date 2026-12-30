import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ADVISOR_KEY, useAdvisor } from '../store/advisorStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useMp } from '../store/multiplayerStore';
import { advisorDirection, currentStudio } from './advisorDirection';
import { adjustPlan } from './advisorDraft';
import { changeBeat, clearSimulation, reviewStudio, runStudio, undoAdjustment, updateStudio, type Beat, type Plan } from './advisorPlan';
import { apiChatFallback } from './apiChat';
import { cancelBackground } from './backgroundTasks';
import { flushPersistWrites } from './compressedStorage';

vi.mock('./apiChat', async original => ({ ...await original<typeof import('./apiChat')>(), apiChatFallback: vi.fn() }));

const send = vi.mocked(apiChatFallback);
const s = useSettings.getState();
const model = { ...s.api, baseUrl: 'https://example.invalid', apiKey: 'mock', modelId: 'test' };
const misc = useMisc.getState();
const signal = new AbortController().signal;
const action = '我带着日志绕路离开。', body = '桥梁已经被冲垮。你带着日志抵达了河口。';
const beat = (title: string): Beat => ({
  title, goal: title, status: 'pending', condition: '退潮', clue: '泥水', secret: '桥下有暗道', branch: '从桥下绕行',
});
const plan: Plan = { title: '峡湾', hook: '潮水之谜', beats: [beat('抵达河口'), beat('上桥'), beat('找到沉船')] };
const changed = { action: 'done', evidence: '桥梁已经被冲垮', reason: '从河口改乘渡船', changes: [{ index: 2, ...beat('改乘渡轮') }] };
const reply = (raw: unknown) => ({ api: model, content: typeof raw === 'string' ? raw : JSON.stringify(raw) });
const review = () => reviewStudio(8, action, body, () => true);

it('允许逐条核实的多句证据，任何一条来自候选项或杜撰都不能推进', () => {
  const raw = { ...changed, evidence: ['桥梁已经被冲垮', '抵达了河口'] };
  const result = adjustPlan(plan, raw, body);
  expect(result?.plan.beats[0].status).toBe('done');
  expect(result?.plan.beats[1].title).toBe('改乘渡轮');
  expect(() => adjustPlan(plan, { ...raw, evidence: [...raw.evidence, '船已经开走'] }, body)).toThrow('未在本轮');
  expect(() => adjustPlan(plan, { ...raw, evidence: [] }, body)).toThrow('未在本轮');
});

it('明确放弃核查与问旧料指向同一项，另外的核查不影响当前幕', () => {
  const p = { ...plan, beats: [{ ...beat('西棚问旧料'), goal: '问出旧料的来源' }] };
  expect(adjustPlan(p, { action: 'keep' }, body, '我说：“我放弃核查旧料。”')?.plan.beats[0].status).toBe('skipped');
  expect(adjustPlan(p, { action: 'keep' }, body, '我放弃核查车票。')).toBeUndefined();
});

beforeEach(() => {
  useSettings.setState({ autoSaveEnabled: false, apiLibrary: [], apiRoutes: {}, textUseSharedApi: true, api: model });
  useMisc.setState({ worldName: '白雾峡湾', turnCount: 8, miscUseSharedApi: true });
  useAdvisor.getState().resetSession();
  send.mockReset();
});
afterEach(() => {
  useAdvisor.getState().resetSession();
  useAdvisor.persist.clearStorage();
  useSettings.setState(s);
  useMisc.setState(misc);
  useMp.setState(useMp.getInitialState(), true);
  useWorldRecord.getState().clearAll();
});

it('原问答清空仅清空旧房间；旧存档覆盖时不沿用此前规划', async () => {
  useAdvisor.getState().push('user', '灯塔在哪？', '白雾峡湾');
  updateStudio({ plan, active: true, direction: '远方的信号', guiding: true });
  useAdvisor.getState().clear();
  expect(currentStudio().plan).toEqual(plan);
  flushPersistWrites();
  const snapshot = localStorage.getItem(ADVISOR_KEY)!;
  useAdvisor.setState({ studios: {} });
  flushPersistWrites();
  localStorage.setItem(ADVISOR_KEY, snapshot);
  await useAdvisor.persist.rehydrate();
  expect(currentStudio()).toMatchObject({ active: true, plan, guiding: true });
  localStorage.setItem(ADVISOR_KEY, JSON.stringify({ state: { draft: '老档' }, version: 0 }));
  await useAdvisor.persist.rehydrate();
  expect(currentStudio().plan).toBeNull();
  expect(useAdvisor.getState().draft).toBe('老档');
});

it('同名世界的新实例和其他世界不会误用上一次的剧情', () => {
  const world = useWorldRecord.getState();
  world.activateWorld({ name: '白雾峡湾' });
  updateStudio({ plan, active: true });
  expect(currentStudio().active).toBe(true);
  world.leaveActive();
  world.activateWorld({ name: '白雾峡湾' });
  expect(advisorDirection(action)).toEqual([]);
  useMisc.setState({ worldName: '水城' });
  expect(currentStudio().plan).toBeNull();
});

it('生成后待启用，正文只拿当前幕与选定节奏，清算、暂停均不拿', async () => {
  send.mockResolvedValueOnce(reply('灯塔开始发出求救信号。')).mockResolvedValueOnce(reply(plan));
  await runStudio('guide', '', [], signal);
  updateStudio({ template: '三幕，分支要有风险' });
  await runStudio('outline', '调查码头', [], signal);
  expect(JSON.stringify(send.mock.calls[1][1])).toContain('分支要有风险');
  expect(advisorDirection(action)).toEqual([]);
  updateStudio({ guiding: true, pace: 'fast', active: true });
  const prompt = advisorDirection('我向河口走去。')[0].content;
  expect(prompt).toMatch(/节奏紧凑.*\n.*求救信号.*抵达河口/);
  expect(prompt).not.toMatch(/找到沉船|潮水之谜|桥下有暗道|泥水|从桥下绕行/);
  expect(advisorDirection('确认回归')).toEqual([]);
  updateStudio({ guiding: false, active: false });
  expect(advisorDirection(action)).toEqual([]);
});

it('仅重排和改写未演的幕，重写后续时保留已完成和跳过的内容', async () => {
  updateStudio({ plan, active: true });
  changeBeat(1, 'skip');
  changeBeat(0, 'down');
  expect(currentStudio().plan?.beats[0].title).toBe('找到沉船');
  changeBeat(0, 'done');
  expect(() => changeBeat(0, { goal: '改历史' })).toThrow();
  changeBeat(2, { goal: '过河口' });
  expect(advisorDirection('我向河口走去。')[0].content).toContain('过河口');
  send.mockResolvedValueOnce(reply({ ...plan, beats: [{ ...beat('改道'), status: 'done' }] }));
  await runStudio('revise', '改道', [], signal);
  expect(currentStudio().plan?.beats.map(b => [b.title, b.status])).toEqual([
    ['找到沉船', 'done'], ['上桥', 'skipped'], ['改道', 'pending'],
  ]);
  expect(currentStudio().active).toBe(false);
});

const declined: Plan = { ...plan, beats: [
  { ...beat('借底单'), status: 'skipped' }, { ...beat('验脂'), status: 'skipped' },
  { ...beat('质问两杂役'), goal: '让至少一人交出朱红油纸、给出口供' }, beat('求见掌柜'),
] };
const leave = '那两个杂役我不盘问，也不要他们的油纸和口供。我去退牌。';
const departure = '你直接说明自己这趟不干了，哪怕没有工钱，牌子也还给他。';
it('第35回合：主动拒绝优先于 revise，保留后续有效调整，下一回合不再注入旧幕', async () => {
  updateStudio({ plan: declined, active: true });
  expect(advisorDirection(leave)).toEqual([]);
  send.mockResolvedValueOnce(reply({
    action: 'revise', reason: '待演第一幕（质问两杂役）因玩家主动放弃而跳过，不再列入改写。',
    evidence: '直接说明自己这趟不干了', changes: [{ index: 4, ...beat('到驿站换宿') }],
  }));
  await reviewStudio(8, leave, departure, () => true);
  expect(currentStudio().plan?.beats[2].status).toBe('skipped');
  expect(currentStudio().plan?.beats[3].title).toBe('到驿站换宿');
  expect(currentStudio().history[0]).toContain('跳过「质问两杂役」');
  const prompt = advisorDirection('我到驿站换宿。')[0].content;
  expect(prompt).toContain('到驿站换宿');
  expect(prompt).not.toContain('朱红油纸');
  undoAdjustment();
  expect(currentStudio()).toMatchObject({ plan: declined, active: false });
});

it.each(['暂时不盘问那两个杂役，先吃饭。', '这两个杂役我先不盘问，等饭后再说。'])(
  '临时绕行让本轮引导退让，不因模型误报 skip 丢失原幕：%s', async input => {
    updateStudio({ plan: declined, active: true, guiding: true, direction: '抓紧追问' });
    expect(advisorDirection(input)).toEqual([]);
    send.mockResolvedValueOnce(reply({ action: 'skip', reason: '玩家拒绝', evidence: '你停下来吃饭' }));
    await reviewStudio(8, input, '你停下来吃饭。', () => true);
    expect(currentStudio().plan).toEqual(declined);
  });

it.each(['我放弃上桥。', '我不再上桥。', '我拒绝这幕。'])('明确放弃时，接口故障也不把旧幕留给下回合：%s', async input => {
  updateStudio({ plan: { ...plan, beats: [beat('上桥')] }, active: true });
  send.mockRejectedValueOnce(Error('HTTP 503'));
  await reviewStudio(8, input, '你离开了这里。', () => true);
  expect(currentStudio().active).toBe(false);
  expect(currentStudio().plan?.beats[0].status).toBe('skipped');
  expect(currentStudio().error).toContain('后续保留原样');
});

it.each(['我拒绝上桥。', '那两个杂役我不盘问。', '我不同意。'])('候选和 tips 不进入核对、不能作为完成证据：%s', async input => {
  updateStudio({ plan, active: true });
  send.mockResolvedValueOnce(reply({ action: 'done', reason: '抵达', evidence: '你抵达河口' }));
  await reviewStudio(8, input, '你原地等候。\n<small>请选择下一步行动：你抵达河口。\ntips: [旁观者]</small>', () => true);
  expect(JSON.parse(send.mock.calls[0][1][1].content).本轮正文).toBe('你原地等候。');
  expect(currentStudio().plan).toEqual(plan);
});

it('根据新行动与正文完成本幕并重写受影响的路线，只核对一次且能回退', async () => {
  updateStudio({ plan, active: true });
  send.mockResolvedValue(reply(changed));
  await review();
  const request = JSON.parse(send.mock.calls[0][1][1].content);
  expect(request).toMatchObject({ 玩家行动: action, 本轮正文: body });
  expect(send.mock.calls[0][2]?.singleAttempt).toBe(true);
  expect(currentStudio().plan?.beats[0].status).toBe('done');
  expect(advisorDirection('我去等渡轮。')[0].content).toContain('改乘渡轮');
  expect(currentStudio().history[0]).toContain(changed.evidence);
  await review();
  expect(send).toHaveBeenCalledOnce();
  undoAdjustment();
  expect(currentStudio()).toMatchObject({ plan, active: false, previous: undefined });
  expect(useMisc.getState().turnCount).toBe(8);
});

it.each(['空答', '{"action":', { ...changed, evidence: '不存在的原文' }, { ...changed, changes: [{ index: 1, ...beat('改已演') }] },
  { ...changed, changes: [{ index: 6, ...beat('越界') }] }, { ...changed, changes: [...changed.changes, ...changed.changes] }])(
  '核对失败不会部分推进或清掉原大纲 %#', async raw => {
    updateStudio({ plan, active: true });
    send.mockResolvedValue(reply(raw));
    await review();
    expect(currentStudio().plan).toEqual(plan);
    expect(currentStudio().error).toContain('保留原大纲');
  });

it('未开启、暂停、关掉动态调整、来宾、结算、过期回合均免调用', async () => {
  await review();
  updateStudio({ plan });
  await review();
  updateStudio({ active: true, dynamic: false });
  await review();
  updateStudio({ dynamic: true });
  await reviewStudio(7, action, body, () => true);
  await reviewStudio(8, '确认回归', body, () => true);
  useMp.setState({ status: 'connected', role: 'player' });
  await review();
  expect(() => changeBeat(0, 'done')).toThrow();
  expect(advisorDirection(action)).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

it.each(['手动修改', '读档', '换世界', '新回合'])('异步调整期间%s，丢弃迟到结果', async event => {
  updateStudio({ plan, active: true });
  send.mockImplementationOnce(async () => {
    if (event === '手动修改') changeBeat(0, { goal: '先察看水流' });
    if (event === '读档') cancelBackground();
    if (event === '换世界') useMisc.setState({ worldName: '雨城' });
    if (event === '新回合') useMisc.setState({ turnCount: 9 });
    return reply(changed);
  });
  await review();
  useMisc.setState({ worldName: '白雾峡湾' });
  expect(currentStudio().plan?.beats[0].status).toBe('pending');
  expect(currentStudio().previous).toBeUndefined();
  expect(currentStudio().error).toBe('');
});

it('平行线只带同房间追问，主线、参谋问答、动态核对都不看到分支', async () => {
  updateStudio({ plan, active: true });
  const data = useMisc.getState();
  const prompt = advisorDirection('我走向河口');
  send.mockResolvedValueOnce(reply('假如交出钥匙，船长会放行。')).mockResolvedValueOnce(reply('船已远行。'))
    .mockResolvedValueOnce(reply({ action: 'keep' }));
  await runStudio('simulate', '换个做法呢？', [], signal);
  await runStudio('simulate', '继续', [], signal);
  expect(send.mock.calls[1][1].some(m => m.content.includes('船长会放行'))).toBe(true);
  expect(useMisc.getState()).toBe(data);
  expect(useAdvisor.getState().msgs).toEqual([]);
  expect(advisorDirection('我走向河口')).toEqual(prompt);
  await review();
  expect(JSON.stringify(send.mock.calls[2][1])).not.toContain('船长会放行');
  clearSimulation();
  expect(currentStudio().simulation).toEqual([]);
  expect(currentStudio().plan).toEqual(plan);
});

it('无关行动不注入，返回原线时只给有关目标，不为另一条线索安排巧合', () => {
  updateStudio({ plan: { ...plan, beats: [{ ...beat('打工换宿'), goal: '洗完锅碗换铺位，并听到过路人的消息' }] }, active: true });
  expect(advisorDirection('我在桥边钓鱼')).toEqual([]);
  expect(advisorDirection('我去洗锅碗')[0].content).not.toContain('过路人');
  expect(advisorDirection('我去洗锅碗')[0].content).toContain('换铺位');
  expect(advisorDirection('锅碗我先不洗')).toEqual([]);
});
