import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from './apiChat';
import { createWorldEvolution } from './worldEvolution';
import { floorRange, ManualBatches, manualExtraPrefix } from './manualEvolution';
import { useMisc, type MiscTask } from '../store/miscStore';
import { applyMiscCommands, serializeTasks } from './miscParser';
import { drainArbitration } from './npcGrowthGuard';
import { settlementTasks } from './presetSettlement';
import { prepareQuestEvolution, settleQuestEvolution } from './questSettlement';
import { questPrompt } from './questEvolution';
import { previousWorldStory } from './standardWorldVisit';
import type { ChatMessage } from './chatMessage';
import { useTurnChanges } from '../store/turnChangesStore';
import { useLedger } from './ledger/ledgerStore';

const oldTime = '1998年09月29日 01:30', start = '1998年09月28日 20:40', end = '1998年09月29日 02:40';
const proof = '跨过侧廊踏入浣熊市警察局正门大厅的瞬间，外头凄厉的风雨声顿时被厚实的石墙与钉死在落地高窗上的钢制防暴卷帘削去了大半';
const target = '协助浣熊市警察局残存守军稳固一楼防线——封堵东侧一楼走廊与西侧备勤通道的破损窗闸，确保正门大厅在午夜尸潮冲击下不被攻破。';
const narrative = [
  '> 任务期限（任务世界绝对时刻）：1998年09月29日 02:40（第一环原限01:30已于20:40提前达成）',
  proof + '。', '> **【📜任务】**',
  '> 主线任务（第二环·第一环「死城立足」已验收完成）：孤垒防线',
  '> 任务目标：' + target, '> 任务简介：守住警署。', '> 任务区域：浣熊市警察局主体建筑及外院',
  '> 任务期限：' + end + '截止（自' + start + '起算，剩余6小时00分钟）',
  '> 🎁奖励：基础功勋与守御贡献（于最终世界结算时按综合评价统一核发），并开启主线任务下一环',
].join('\n');
const progress = '主线第二环「孤垒防线」已由烙印发布：协助浣熊市警察局残存守军稳固一楼防线；期限' + end +
  '（自' + start + '起算，剩余6小时）；奖励为基础功勋与守御贡献并于最终结算核发、开启下一环，惩罚为强行抹杀。';
const summary = '在长椅静坐至八点四十分整满十五分钟，第一环「死城立足」验收完成，主线第二环「孤垒防线」开启';
const advance = 'ringAdvance("T_1",' + JSON.stringify({ summary, rating: 'B', evidence: proof }) + ')';
const update = 'add("T_1",' + JSON.stringify({ progress }) + ')';
const finish = 'add("T_1",' + JSON.stringify({ status: '已完成', rating: 'S', evidence: proof }) + ')';
const first = { idx: 1, goal: '在警署内驻留十五分钟', status: 'active', reward: '第一环奖励', endTime: oldTime } as const;
const seed: MiscTask = { id: 'T_1', kind: '主线', name: '死城立足', worldName: '浣熊市',
  desc: first.goal, reward: '统一结算', penalty: '失败', status: '进行中', startTime: '', endTime: oldTime,
  currentRing: 1, rings: [first], addedAt: 10 };
const original = useMisc.getState();
const changes = useTurnChanges.getState(), ledger = useLedger.getState();
function run(lines = [advance, update], story = narrative) {
  applyMiscCommands('<upstore>\n' + lines.join('\n') + '\n</upstore>', { domain: 'tasks', narrative: story });
  return useMisc.getState().tasks[0];
}
beforeEach(() => {
  useMisc.setState({ worldName: '浣熊市', turnCount: 6, worldTime: start, lastWorldSettleAt: 1, tasks: [seed],
    archivedTasks: [], localCurrency: 25 });
});
afterEach(() => {
  vi.restoreAllMocks();
  useMisc.setState(original, true);
  useTurnChanges.setState(changes, true);
  useLedger.setState(ledger, true);
  drainArbitration();
});

it.each([true, false])('按同楼正式公告补发缺环及跨日新期限，推进指令在前=%s', advanceFirst => {
  const t = run(advanceFirst ? [advance, update] : [update, advance]);
  expect(t).toMatchObject({ id: 'T_1', name: seed.name, status: '进行中', currentRing: 2, progress,
    startTime: start, endTime: end, desc: '「孤垒防线」' + target, miscAdvanceTurn: 6 });
  expect(t.rings).toEqual([{ ...first, status: 'done', summary, rating: 'B' },
    { idx: 2, goal: '「孤垒防线」' + target, status: 'active', startTime: start, endTime: end }]);
  const prompt = serializeTasks([t]);
  expect(prompt).toContain(end);
  expect(prompt).toContain('环2[active] 「孤垒防线」');
  const stats = settlementTasks(useMisc.getState())!.summary;
  expect(stats).toContain('完成主线：0 条');
  expect(stats).toContain('1/2环达成');
  expect(stats.match(/第一环奖励/g)).toHaveLength(1);
  expect(useMisc.getState()).toMatchObject({ localCurrency: 25, archivedTasks: [] });
});

it('仅补上同楼已推进但未接续的环，重复请求和矛盾的终局指令都不再推进或结算', () => {
  const done = run([advance]);
  expect(done.rings?.[0].status).toBe('done');
  const restored = run([finish, advance, update, advance, finish, 'de("T_1")']);
  expect(restored.currentRing).toBe(2);
  expect(restored.rings?.[0]).toEqual(done.rings?.[0]);
  expect(run([advance, update, finish])).toEqual(restored);
  expect(useMisc.getState().archivedTasks).toHaveLength(0);
});

it('正式发布的后一环按后续楼层另行验收，只有全部达成才统计整条主线', () => {
  const ongoing = run();
  expect(ongoing.currentRing).toBe(2);
  useMisc.setState({ turnCount: 7 });
  const evidence = '午夜尸潮退尽，大厅守军全部生还，第二环全部目标达成。';
  const done = run(['ringAdvance("T_1",' + JSON.stringify({ summary: '击退尸潮', evidence }) + ')'], evidence);
  expect(done.rings?.map(r => r.status)).toEqual(['done', 'done']);
  expect(settlementTasks(useMisc.getState())!.summary).toContain('完成主线：1 条');
});

it('分行公告按数字环号匹配，跨楼重发原公告不重复验收或覆盖后续进度', () => {
  const split = narrative.replace('主线任务（第二环·第一环「死城立足」已验收完成）', '第一环「死城立足」已验收完成。\n> 主线任务（第2环）');
  const t = run([advance, update.replace('已由烙印发布', '已发布')], split);
  expect(t.currentRing).toBe(2);
  useMisc.setState({ turnCount: 7, worldTime: '1998年09月28日 20:55' });
  useMisc.getState().editTask('T_1', { progress: '已封堵东侧第一扇窗' });
  const latest = useMisc.getState().tasks[0];
  expect(run()).toBe(latest);
  expect(latest.rings?.[1].status).toBe('active');
});

it.each([
  ['仅推进，没有进度', [advance], narrative],
  ['仅给进度', [update], narrative],
  ['仅进度声称发布', [advance, update], proof],
  ['烙印预告', [advance, update.replace('已由烙印发布', '将由烙印发布')], narrative],
  ['正文预告', [advance, update], narrative.replace('📜任务', '任务预告')],
  ['名字有歧义', [advance, update.replace('孤垒防线', '别的目标')], narrative],
  ['前一环未完成', [advance, update], narrative.replace('已验收完成', '尚未验收完成')],
  ['跨环', [advance, update.replace('第二环', '第三环')], narrative.replace('第二环', '第三环')],
  ['推进证据不在正文', [advance.replace(proof, '不能定位的虚构证据'), update], narrative],
  ['截止时刻不一致', [advance, update.replace(end, oldTime)], narrative],
  ['时限已过', [advance, update.replace(end, start)], narrative.replaceAll(end, start)],
  ['旧期限倒退', [advance, update.replace(end, end.replace('02:40', '00:30'))], narrative.replaceAll(end, end.replace('02:40', '00:30'))],
  ['第二张任务卡', [advance, update], narrative + '\n' + narrative],
] as const)('%s 时不能改写既有路线和时限', (_scenario, lines, story) => {
  const t = run([...lines], story);
  expect(t.rings).toHaveLength(1);
  expect(t.endTime).toBe(oldTime);
});

it('已有计划和玩家锁定均保持原结构', () => {
  const planned = { idx: 2, status: 'planned', goal: '原有地点与原有目标' } as const;
  useMisc.setState({ tasks: [{ ...seed, rings: [first, planned] }] });
  expect(run().rings?.[1]).toEqual({ ...planned, status: 'active' });
  useMisc.setState({ tasks: [{ ...seed, locked: true }] });
  expect(run().rings).toHaveLength(1);
});

it.each([undefined, '本轮验收通过并领取证书'])('只在正式完成且未写新进度时收尾旧待验收文案 %s', explicit => {
  useMisc.setState({ tasks: [{ ...seed, progress: '已提交报告，等待验收' }] });
  const evidence = '警署已核实全部报告，全部主线任务均已完成。';
  const line = 'add("T_1",' + JSON.stringify({ status: '已完成', evidence, progress: explicit }) + ')';
  run([line], '仍在等待，尚未通过验收。');
  expect(useMisc.getState().tasks[0].status).toBe('进行中');
  run([line], evidence);
  expect(useMisc.getState().archivedTasks[0]).toMatchObject({ status: '已完成', progress: explicit ?? '已提交报告，已完成' });
});

const missed: MiscTask = { ...seed, progress, miscAdvanceTurn: 6, rings: [{ ...first, status: 'done', summary, rating: 'B' }] };
const thirdEnd = '1998年09月29日 08:40';
const thirdGoal = '于破晓之后（1998年09月29日 08:40前）协助警署守军筹措生路。';
const secondProof = '正门大厅直至02:40不被攻破（全部达成）。';
const secondSummary = '随后排班轮替、清创换药并完成02:40值守交接，一楼防线完好无平民折损';
const dual = [
  '> 任务期限（任务世界绝对时刻）：1998年09月29日 02:40（第二环「孤垒防线」于02:40期满达成；新开启第三环期限至1998年09月29日 08:40）｜剩余 6小时00分钟',
  '> 主线任务（第二环·已完成）：孤垒防线',
  '> 任务目标：' + secondProof,
  '> 主线任务（第三环·开启）：孤署寻路',
  '> 任务目标：' + thirdGoal,
  '> 任务期限：' + thirdEnd + '截止（自' + end + '起算，剩余6小时00分钟）',
].join('\n');
const toThird = [
  'ringAdvance("T_1",' + JSON.stringify({ summary: secondSummary, rating: 'A', evidence: secondProof }) + ')',
  'add("T_1",' + JSON.stringify({ progress: '主线第三环「孤署寻路」已发布：' + thirdGoal + '期限' + thirdEnd }) + ')',
];
const third = { idx: 3, status: 'active', goal: '「孤署寻路」' + thirdGoal, startTime: end, endTime: thirdEnd } as const;
const longDual = dual.replace('> 主线任务（第二环', '> **【📜任务】**\n> 主线任务（第二环')
  .replace('> 主线任务（第三环', [
    '> 任务简介：稳固防线。', '> 任务区域：警署。', '> 奖励：综合结算。', '> 惩罚：失败。', '> 世界之源：15%。',
    '守军松了一口气。', '窗外尚未天亮。', '“仓库的水还能撑几天？”', '队长将杯子放回桌上。',
    '“饮水充足。”', '有人敲门。', '烙印浮起新的文字。', '> **【📜任务】**', '> 主线任务（第三环',
  ].join('\n')).replace('> 任务期限：', '> 任务简介：寻找出路。\n> 任务区域：警署。\n> 任务期限：') +
  '\n> 奖励：综合结算。\n> 惩罚：失败。\n> 世界之源：15%。';

function atSecond() {
  const second = run();
  useMisc.setState({ turnCount: 10, worldTime: end });
  return second;
}

it('同楼两张公告分列验收与开启时只用新目标和新期限，不会按旧环结算主线或重复推进', () => {
  const second = atSecond();
  const t = run([...toThird, finish], dual);
  expect(t).toMatchObject({ currentRing: 3, status: '进行中', desc: third.goal, startTime: end, endTime: thirdEnd, miscAdvanceTurn: 10 });
  expect(t.rings).toEqual([second.rings![0], { ...second.rings![1], status: 'done', summary: secondSummary, rating: 'A' }, third]);
  expect(settlementTasks(useMisc.getState())!.summary).toContain('完成主线：0 条');
  expect(run(toThird, dual)).toEqual(t);
  expect(useMisc.getState()).toMatchObject({ localCurrency: 25, archivedTasks: [] });
});

it.each([false, true])('同楼已推进时能补第三环，后续可补第四环（跨楼=%s）', recover => {
  atSecond();
  run([toThird[0]], dual);
  const t = run(toThird, dual);
  expect(t.rings?.at(-1)).toEqual(third);
  useMisc.setState({ turnCount: 14, worldTime: thirdEnd });
  const evidence = '已找到向城外撤离的通道。', nextEnd = '1998年09月29日 14:40';
  const story = [
    '> 主线任务（第3环·已达成）：孤署寻路', '> 任务目标：' + evidence,
    '> 主线任务（第4环·已发布）：撤离', '> 任务目标：带领幸存者离开。', '> 任务期限：' + nextEnd,
  ].join('\n');
  const saved = run([
    'ringAdvance("T_1",' + JSON.stringify({ summary: evidence, rating: 'B', evidence }) + ')',
    'add("T_1",{"progress":"主线第4环「撤离」已发布：带领幸存者离开。期限' + nextEnd + '"})',
  ], recover ? evidence : story);
  if (recover) {
    expect(saved.rings?.at(-1)?.status).toBe('done');
    useMisc.setState({ turnCount: 15 });
    const request = prepareQuestEvolution({ turn: 15, current: () => true }, { current: '浣熊市' }, () => story);
    expect(request.restored?.task.currentRing).toBe(4);
    settleQuestEvolution(request, '<upstore/>', '一行人正在整备。');
  }
  const fourth = useMisc.getState().tasks[0];
  expect(fourth.currentRing).toBe(4);
  expect(fourth.rings?.at(-1)).toEqual({ idx: 4, goal: '「撤离」带领幸存者离开。', status: 'active', endTime: nextEnd });
  expect(fourth.rings?.slice(0, 2)).toEqual(t.rings?.slice(0, 2));
});

it('第十楼已验收但总结没提新环，第十一楼按上楼双公告与落库进度补记', () => {
  atSecond();
  const saved = run(toThird, secondProof);
  expect(saved).toMatchObject({ currentRing: 2, endTime: end, miscAdvanceTurn: 10 });
  expect(saved.rings?.at(-1)).toMatchObject({ status: 'done', rating: 'A', summary: secondSummary });
  useMisc.setState({ turnCount: 11, worldTime: '1998年09月29日 02:45' });
  const query = (story = dual) => prepareQuestEvolution({ turn: 11, current: () => true }, { current: '浣熊市' }, () => story);
  expect(query(dual.replace('已完成）：孤垒防线', '已完成）：另一支线')).restored).toBeUndefined();
  const request = query();
  expect(questPrompt(request, '')).toContain('环3[active] 「孤署寻路」');
  expect(useMisc.getState().tasks[0]).toBe(saved);
  settleQuestEvolution(request, '<upstore>add("T_1",{"progress":"正在筹备出发"})</upstore>', '正在筹备出发。');
  const restored = useMisc.getState().tasks[0];
  expect(restored).toMatchObject({ currentRing: 3, progress: '正在筹备出发', miscAdvanceTurn: 10, endTime: thirdEnd });
  expect(restored.rings).toEqual([...saved.rings!, third]);
  expect(query().restored).toBeUndefined();
});

it('同楼双卡相距十四行或更多时仍可直接发布，下一楼也能从相同公告续接', () => {
  atSecond();
  expect(run(toThird, longDual).rings?.at(-1)).toEqual(third);
  useMisc.setState({ turnCount: 6, tasks: [seed], worldTime: start });
  atSecond();
  run(toThird, secondProof);
  useMisc.setState({ turnCount: 11 });
  const request = prepareQuestEvolution({ turn: 11, current: () => true }, { current: '浣熊市' },
    () => longDual.replace('有人敲门。', '雨声渐歇。\n'.repeat(70)));
  expect(request.restored?.task.rings?.at(-1)).toEqual(third);
});

function manualRecovery() {
  atSecond();
  const saved = run(toThird, secondProof);
  const m = useMisc.getState();
  const endpoint = { ...m.miscApi, baseUrl: 'https://offline.invalid', apiKey: 'mock', modelId: 'offline' };
  useMisc.setState({ miscApi: endpoint, miscUseSharedApi: false, weather: '阴',
    settings: { ...m.settings, enabled: false, worldEnabled: true, questEnabled: true, questAdvanceGate: true } });
  const weather = '<upstore>timeLocation.weather = "小雨"</upstore>';
  const mock = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content: weather });
  const rows: ChatMessage[] = [{ id: 19, role: 'user', content: '固守大厅。' }, { id: 20, role: 'assistant', content: longDual }];
  const { runMiscEvolutionPhase } = createWorldEvolution({
    currentTurn: () => 10, evolutionTurn: () => ({ turn: 10, current: () => true, latest: () => true }),
    setMiscPhaseLog: vi.fn(), rows: () => rows, updateFloor: vi.fn(), prevWorldNameRef: { current: '浣熊市' },
  });
  return { saved, mock, rows, endpoint, runMiscEvolutionPhase,
    retry: (id?: number, text = longDual) => runMiscEvolutionPhase(text, id, undefined, true) };
}

it.each([undefined, 20])('只回天气的手动重算按本楼双卡补环，复算不重复推进、发奖或归档，消息编号 %s', async id => {
  const { saved, mock, endpoint, retry } = manualRecovery();
  const advance = vi.spyOn(useMisc.getState(), 'advanceRing');
  expect(await retry(id)).toBe(true);
  expect(mock.mock.calls[0][1][0].content).toContain('环3[active] 「孤署寻路」');
  const repaired = useMisc.getState().tasks[0];
  expect(repaired).toMatchObject({ currentRing: 3, endTime: thirdEnd, progress: saved.progress, miscAdvanceTurn: 10 });
  expect(repaired.rings).toEqual([...saved.rings!, third]);
  mock.mockResolvedValueOnce({ api: endpoint, content: '<upstore>\n' + [toThird[0], 'de("T_1")',
    'add("T_1",{"status":"已完成","evidence":"' + secondProof + '"})'].join('\n') + '\n</upstore>' });
  await retry(id);
  expect(advance).not.toHaveBeenCalled();
  expect(useMisc.getState()).toMatchObject({ tasks: [repaired], archivedTasks: [], weather: '小雨', localCurrency: 25 });
  expect(mock).toHaveBeenCalledTimes(2);
});

it.each(['最新单楼', '旧楼', '多选分批', '多选合批', '仅额外要求有公告', '末楼草稿'])(
  '带手动额外要求时只核对所选最新单楼原文，%s', async scenario => {
    const { mock, rows, endpoint, runMiscEvolutionPhase } = manualRecovery();
    rows.unshift({ id: 18, role: 'assistant', content: longDual });
    if (scenario === '末楼草稿') rows[2].narrativeDraft = 'unfinished';
    if (scenario === '仅额外要求有公告') rows[2].content = '守卫完成交接。';
    const extra = scenario === '仅额外要求有公告' ? longDual : '只更新天气\n不要重复推进主线';
    if (scenario !== '最新单楼') mock.mockResolvedValue({ api: endpoint, content: '<upstore>\n' + toThird.join('\n') + '\n</upstore>' });
    const noop = vi.fn();
    const jobs = new ManualBatches(noop);
    const lo = scenario.startsWith('多选') || scenario === '旧楼' ? '1' : '2';
    const hi = scenario === '旧楼' ? '1' : '2';
    await jobs.run(rows, { key: 'misc', range: floorRange(2, lo, hi, scenario === '多选合批' ? '2' : '1'),
      extra, current: () => true, runners: {
        item: noop, player: noop, npc: noop, pet: noop, faction: noop, territory: noop, team: noop, cosmos: noop,
        misc: (text, id, evidence) => runMiscEvolutionPhase(text, id, undefined, true, evidence),
      } });
    expect(mock).toHaveBeenCalledTimes(scenario === '多选分批' ? 2 : 1);
    expect(mock.mock.calls[0][1][0].content).toContain(manualExtraPrefix.trim() + extra);
    const t = useMisc.getState().tasks[0];
    expect(t.currentRing).toBe(scenario === '最新单楼' ? 3 : 2);
    if (scenario === '最新单楼') expect(t.rings?.at(-1)).toEqual(third);
    else expect(t.rings).toHaveLength(2);
  });

it('不带选区信息的手动重算也能核对附加要求之前的原文', async () => {
  const { retry } = manualRecovery();
  await retry(20, longDual + manualExtraPrefix + '仅更新天气。');
  expect(useMisc.getState().tasks[0].rings?.at(-1)).toEqual(third);
});

it('手动选最新楼时不能借用未选择的上一楼公告', async () => {
  const { retry, rows, saved } = manualRecovery();
  rows.unshift({ id: 18, role: 'assistant', content: longDual });
  rows[2].content = '守卫交接。';
  useMisc.getState().editTask(saved.id, { miscAdvanceTurn: 9 });
  await retry(20, rows[2].content + manualExtraPrefix + '仅更新天气。');
  expect(useMisc.getState().tasks[0].rings).toHaveLength(2);
});

it.each(['旧楼', '多楼合并', '锁定', '错误环名', '缺评级', 'MVU', '草稿', '替换正文', '切换回合', '关闭任务'])(
  '手动重算遇到%s时禁止补环', async scenario => {
    const { retry, rows, saved } = manualRecovery();
    if (scenario === '锁定') useMisc.getState().toggleTaskLock(saved.id);
    if (scenario === '错误环名') useMisc.getState().editTask(saved.id, { progress: saved.progress!.replace('孤署寻路', '其他目标') });
    if (scenario === '缺评级') useMisc.getState().editTask(saved.id, { rings: saved.rings!.map(r => ({ ...r, rating: '' })) });
    if (scenario === 'MVU') rows[1].mvu = { code: '[]' };
    if (scenario === '草稿') rows[1].narrativeDraft = 'unfinished';
    const pending = retry(scenario === '旧楼' ? 18 : 20, scenario === '多楼合并' ? '上一楼\n' + longDual : longDual);
    if (scenario === '替换正文') rows[1] = { ...rows[1], content: '原文已删除。' };
    if (scenario === '切换回合') useMisc.setState({ turnCount: 11 });
    if (scenario === '关闭任务') useMisc.setState({ settings: { ...useMisc.getState().settings, questEnabled: false } });
    await pending;
    expect(useMisc.getState().tasks[0].rings).toHaveLength(2);
  });

it.each([
  ['验收的环号不符', dual.replace('第二环·已完成', '第一环·已完成')],
  ['验收的旧环名称不符', dual.replace('已完成）：孤垒防线', '已完成）：别的防线')],
  ['旧环还在进行中', dual.replace('已完成', '进行中')],
  ['新环只是预告', dual.replace('第三环·开启', '第三环·即将开启')],
  ['整段是示例', '示例：\n' + dual],
  ['新卡只有旧环目标', dual.replace('> 任务目标：' + thirdGoal, '')],
  ['新卡与进度期限冲突', dual.replace(thirdEnd + '截止', end + '截止')],
  ['同轮多张新环卡', dual + '\n> 主线任务（第三环·开启）：其他任务'],
])('%s，不能用双公告补写第三环', (_, story) => {
  atSecond();
  const t = run(toThird, story);
  expect(t.rings).toHaveLength(2);
  expect(t.endTime).toBe(end);
});

function nextFloor(patch: Partial<MiscTask> = {}, previous = narrative) {
  useMisc.setState({ turnCount: 7, tasks: [{ ...missed, ...patch }] });
  const rows: ChatMessage[] = [
    { id: 11, role: 'user', content: '在警署等候' },
    { id: 12, role: 'assistant', content: previous },
    { id: 13, role: 'user', content: '前往走廊' },
    { id: 14, role: 'assistant', content: '守军仍在固守。' },
  ];
  const query = () => prepareQuestEvolution({ turn: 7, current: () => true }, { current: '浣熊市' },
    () => previousWorldStory(rows, 14));
  return { rows, query };
}

it('原公告在上一楼时，先提供正确提示，等第七楼有正式回复才补上第二环，并保留本楼新进度', () => {
  const { query } = nextFloor();
  const request = query(), before = useMisc.getState();
  expect(questPrompt(request, '')).toContain('环2[active] 「孤垒防线」');
  expect(before.tasks[0].rings).toHaveLength(1);
  settleQuestEvolution(request, '<upstore>add("T_1",{"progress":"已封堵东窗"})</upstore>', '已封堵东窗。');
  const t = useMisc.getState().tasks[0];
  expect(t).toMatchObject({ currentRing: 2, status: '进行中', progress: '已封堵东窗', miscAdvanceTurn: 6,
    endTime: end, rings: [missed.rings![0], { idx: 2, status: 'active', goal: '「孤垒防线」' + target }] });
  expect(query().restored).toBeUndefined();
  expect(useMisc.getState().localCurrency).toBe(before.localCurrency);
  expect(settlementTasks(useMisc.getState())!.summary).toContain('完成主线：0 条');
});

it.each(['玩家锁定', '支线', '异世界', '隔楼', '缺评级', '缺总结', '进度歧义', '只有新楼出现任务卡', '上楼是 MVU',
  '上楼是草稿', '不是当前最新楼', '上一楼后经过结算', '权限开关关闭', '主线重复'])(
  '上一楼接续证据不完整时不补写 %s', scenario => {
    const { query, rows } = nextFloor({
      locked: scenario === '玩家锁定', kind: scenario === '支线' ? '支线' : '主线',
      worldName: scenario === '异世界' ? '另一个世界' : '浣熊市', miscAdvanceTurn: scenario === '隔楼' ? 5 : 6,
      progress: scenario === '进度歧义' ? progress.replace('孤垒防线', '另一战线') : progress,
      rings: [{ ...missed.rings![0], summary: scenario === '缺总结' ? '' : summary, rating: scenario === '缺评级' ? '' : 'B' }],
    });
    if (scenario === '只有新楼出现任务卡') { rows[1].content = '前一楼没有交接。'; rows[3].content = narrative; }
    if (scenario === '上楼是 MVU') rows[1].mvu = { code: '[]' };
    if (scenario === '上楼是草稿') rows[1].narrativeDraft = 'unfinished';
    if (scenario === '不是当前最新楼') rows.push({ id: 16, role: 'assistant', content: narrative });
    if (scenario === '上一楼后经过结算') useMisc.setState({ lastWorldSettleAt: missed.addedAt + 1 });
    if (scenario === '权限开关关闭') useMisc.setState({ settings: { ...original.settings, questEnabled: false } });
    if (scenario === '主线重复') useMisc.setState({ tasks: [missed, { ...missed, id: 'T_2' }] });
    expect(query().restored).toBeUndefined();
  });

it.each(['变更原正文', '等待时锁定', '关闭任务维护'])('等待回复期间%s则取消整次补记', scenario => {
  const { query, rows } = nextFloor();
  const request = query();
  expect(request.restored).toBeTruthy();
  if (scenario === '变更原正文') rows[1].content = '旧楼已改。';
  else if (scenario === '关闭任务维护') useMisc.setState({ settings: { ...original.settings, questEnabled: false } });
  else useMisc.getState().toggleTaskLock('T_1');
  expect(settleQuestEvolution(request, '<upstore/>', '新的行动。')).toBeUndefined();
  expect(useMisc.getState().tasks[0].rings).toHaveLength(1);
});
