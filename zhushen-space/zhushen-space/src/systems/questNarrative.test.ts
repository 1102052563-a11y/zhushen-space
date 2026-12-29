import { afterEach, beforeEach, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskCard } from '../components/MiscPanel';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { buildQuestInjection } from './promptInjections';
import { buildWorldviewInjection } from './worldEntry';
import { pickQuests } from './storyStrip';
import { serializeSettledTasks } from './miscParser';

const original = useMisc.getState(), records = useWorldRecord.getState();
const worldName = '霜钟港';
const task = (patch: Partial<MiscTask> = {}): MiscTask => ({
  id: 'T_7', kind: '主线', name: '止住潮汐', desc: '查明水位异常原因', worldName,
  status: '进行中', startTime: '', endTime: '', reward: '', penalty: '', addedAt: 101, ...patch,
});
const prompt = (input = '', recent: string[] = []) => buildQuestInjection(true, input, recent)[0]?.content ?? '';
const panel = (t: MiscTask) => renderToStaticMarkup(createElement(TaskCard, { t, main: t.kind === '主线' }));
beforeEach(() => {
  useMisc.setState({ worldName, tasks: [], archivedTasks: [], lastWorldSettleAt: 100,
    settings: { ...original.settings, questInjectEnabled: true, questSideCap: 1 } });
  useWorldRecord.setState({ records: [], activeId: null });
});
afterEach(() => {
  useMisc.setState(original, true);
  useWorldRecord.setState(records, true);
});

it('仅 MVU 入场从空任务表规划世界主线，旧旅程不拦截，本次结案不重发', () => {
  expect(buildQuestInjection()).toEqual([]);
  useMisc.setState({ archivedTasks: [{ ...task({ addedAt: 5 }), settledAt: 80 }] });
  expect(prompt()).toContain('世界志主线阶段');
  expect(prompt()).toContain('玩家明确接受');
  expect(prompt()).toContain('隐藏任务');
  useMisc.setState({ archivedTasks: [{ ...task(), settledAt: 140 }] });
  expect(prompt()).toContain('本次旅程的主线已结束');
  expect(prompt()).not.toContain('规划一条主线');
  useMisc.setState({ worldName: '轮回乐园' });
  expect(prompt()).toBe('');
});

it('世界志任务预埋只在本次 MVU 正文引导中出现，尊重入场修订、手动覆盖与注入开关', () => {
  const id = records.activateWorld({ name: worldName });
  records.setWorldview(id, { 世界名: worldName, 剧情走向: { 主线阶段: ['寻图', '开闸', '退潮'] },
    任务预埋: [{ 类型: '主线', 名称: '止住潮汐' }, { 类型: '隐藏', 名称: '鲛人遗嘱' }] });
  const view = (mvu = true) => buildWorldviewInjection(mvu)[0]?.content ?? '';
  expect(view()).toContain('寻图 → 开闸 → 退潮');
  expect(view()).toContain('鲛人遗嘱');
  expect(view(false)).not.toContain('鲛人遗嘱');
  expect(useMisc.getState().tasks).toEqual([]);
  records.updateRecord(id, { entryChanges: ['sideMission'] });
  expect(view()).toContain('止住潮汐');
  expect(view()).not.toContain('鲛人遗嘱');
  records.updateRecord(id, { worldviewText: '自定的港口', entryChanges: [] });
  expect(view()).not.toContain('任务预埋');
  records.updateRecord(id, { worldviewText: undefined });
  useMisc.setState({ settings: { ...original.settings, questInjectEnabled: false } });
  expect(view()).not.toContain('任务预埋');
  expect(prompt()).toBe('');
});

it('承接上环成果与下环条件，连续受阻只建议改道，任务卡及进度条不泄漏后续目标', () => {
  const t = task({ currentRing: 2, finale: '找出内鬼', rings: [
    { idx: 1, status: 'done', goal: '找到水文图', summary: '图上标出了旧闸门' },
    { idx: 2, status: 'active', goal: '打开闸门', endTime: '第2天 06:00' },
    { idx: 3, status: 'planned', goal: '找出内鬼', hint: '闸下露出一张伪造的放水令' },
  ] });
  useMisc.setState({ tasks: [t, task({ name: '外地案件', worldName: '北岸' })] });
  const text = prompt('继续', ['打开闸门受阻。', '止住潮汐仍未完成。']);
  expect(text).toContain('图上标出了旧闸门');
  expect(text).toContain('第2环已完成');
  expect(text).toContain('第3环已开启');
  expect(text).toContain('原定目标「找出内鬼」');
  expect(text).toContain('闸下露出');
  expect(text).toContain('近两次尝试均受阻');
  expect(text).not.toContain('外地案件');
  expect(prompt()).not.toContain('近两次尝试均受阻');
  expect(pickQuests([t])[0]).toMatchObject({ ringIdx: 2, ringGoal: '打开闸门', ringEnd: '第2天 06:00' });
  expect(panel(t)).toContain('打开闸门');
  expect(panel(t)).not.toContain('找出内鬼');
  expect(t.rings?.[1].status).toBe('active');
});

it('单环和扁平旧档均引导本次交接，待续不再重复已验收的目标，玩家上锁后不要求续环', () => {
  useMisc.setState({ tasks: [task()] });
  expect(prompt()).toContain('第2环已开启');
  const pending = task({ awaitingNextRing: true, rings: [{ idx: 1, status: 'done', goal: '取证' }] });
  useMisc.setState({ tasks: [pending] });
  expect(prompt()).toContain('第2环已开启');
  expect(prompt()).not.toContain('当前环目标 → 取证');
  expect(pickQuests([pending])[0].ringLabel).toContain('等待下一环');
  expect(panel(pending)).toContain('等待下一环');
  useMisc.setState({ tasks: [{ ...pending, locked: true }] });
  expect(prompt()).not.toContain('第2环已开启');
});

it('末尾可选环保留玩家选择，已全部验收的旧档不再要求重做第一环', () => {
  const t = task({ rings: [
    { idx: 1, status: 'active', goal: '熄灭信标' },
    { idx: 2, status: 'planned', goal: '深入废墟', optional: true },
  ] });
  useMisc.setState({ tasks: [t] });
  expect(prompt()).toContain('玩家决定是否继续可选环');
  expect(prompt()).not.toContain('第2环已开启');
  useMisc.setState({ tasks: [{ ...t, rings: [{ idx: 1, status: 'done', goal: '熄灭信标' }] }] });
  expect(prompt()).toContain('核对终局，勿重做旧环');
  expect(prompt()).not.toContain('当前环目标 →');
});

it('指名的隐藏任务优先回流，归类支线，面板、楼层与结算均保留隐藏标签', () => {
  const hidden = task({ kind: '支线', hiddenQuest: true, name: '鲛人遗嘱', progress: '已收齐两枚蜡封' });
  useMisc.setState({ tasks: [hidden, task({ id: 'T_8', kind: '支线', name: '寻找水手', addedAt: 900 })] });
  const text = prompt('我交付鲛人遗嘱');
  expect(text).toContain('【隐藏任务】鲛人遗嘱');
  expect(text).toContain('已收齐两枚蜡封');
  expect(text).not.toContain('寻找水手');
  expect(pickQuests([hidden])[0]).toMatchObject({ main: false, typeLabel: '隐藏' });
  expect(serializeSettledTasks([hidden])).toContain('[隐藏]鲛人遗嘱');
  expect(panel(hidden)).toContain('>隐藏<');
});
