import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { useVariableMode } from '../store/variableMode';
import type { CosmosEvent } from '../systems/cosmosEvents';
import { chooseCosmosTask } from '../systems/cosmosActions';
import { CosmosTask } from './CosmosTask';
import MiscPanel from './MiscPanel';

// 服务端渲染会读取 Zustand 初始值，测试时让面板观察与动作处理器相同的一份存档。
function live<T>(store: { getState(): T }) {
  return Object.assign((pick: (s: T) => unknown) => pick(store.getState()), store);
}
vi.mock('../store/cosmosStore', async original => {
  const m = await original<typeof import('../store/cosmosStore')>();
  return { ...m, useCosmos: live(m.useCosmos) };
});
vi.mock('../store/miscStore', async original => {
  const m = await original<typeof import('../store/miscStore')>();
  return { ...m, useMisc: live(m.useMisc) };
});
vi.mock('../store/variableMode', async original => {
  const m = await original<typeof import('../store/variableMode')>();
  return { ...m, useVariableMode: live(m.useVariableMode) };
});

const initial = useCosmos.getState(), misc = useMisc.getState(), mode = useVariableMode.getState();
const event: CosmosEvent = {
  id: 'A', name: '北境航线', summary: '北境商队等待护卫', danger: '中', worlds: ['北境港'], factions: ['地精商会', '羽族'],
  createdTurn: 6, lastTurn: 12, progress: 40, stage: '升级', lead: 0, timeline: [], origin: '海上遭遇战',
  taskState: '可接取', paths: [
    { title: '护送首航', goal: '护送商船抵达北境港', outcome: '恢复通航。' },
    { title: '封锁海峡', goal: '封存北境航标坐标', outcome: '船队改道。' },
  ],
};
const task = (e: CosmosEvent) => renderToStaticMarkup(createElement(CosmosTask, { event: e, onClose: vi.fn() }));
const panel = () => renderToStaticMarkup(createElement(MiscPanel, { onClose: vi.fn() }));
beforeEach(() => {
  initial.setSettings({ enabled: true, mvuEnabled: false, participationGate: 'auto', participationUnlocked: false });
  useCosmos.setState({ events: [event] });
  useMisc.setState({ turnCount: 12, tasks: [], frozenTasks: [], archivedTasks: [], worldName: '北境港' });
});
afterEach(() => {
  useCosmos.setState(initial, true);
  useMisc.setState(misc, true);
  useVariableMode.setState(mode, true);
  localStorage.clear();
});

it('两条路线均展示后果，接取后只保留选定路线，同时只能跟进一件委托', () => {
  const offers = task(event);
  expect(offers.match(/>接取<\/button>/g)).toHaveLength(2);
  expect(offers).toContain('恢复通航');
  expect(offers).toContain('船队改道');
  const other = { ...event, id: 'B', name: '荒海争端' };
  useCosmos.setState({ events: [event, other] });
  expect(chooseCosmosTask('A', 0)).toBe(true);
  const chosen = task(useCosmos.getState().events[0]);
  expect(chosen).toContain('填入行动');
  expect(chosen).toContain('放弃委托');
  expect(chosen).not.toContain('封锁海峡');
  expect(chosen).toContain('尚不能影响大局');
  expect(task(other)).toContain('请先完成或放弃');
  expect(chooseCosmosTask('B', 1)).toBe(false);
  expect(chooseCosmosTask('A', null)).toBe(true);
  expect(chooseCosmosTask('A', 1)).toBe(false);
  expect(chooseCosmosTask('B', 1)).toBe(true);
});

it('切换世界后仍在任务页置顶展开，计入在办数，不向世界主线或支线补档', () => {
  expect(panel()).toContain('可接取 1');
  expect(chooseCosmosTask('A', 1)).toBe(true);
  useMisc.setState({ worldName: '轮回乐园', turnCount: 50 });
  const html = panel();
  expect(html).toContain('任务 (1)');
  expect(html).toContain('北境航线');
  expect(html).toContain('剩余 3 次推进');
  expect(html).toContain('封存北境航标坐标');
  expect(html).toContain('完成委托能影响事件走向');
  expect(html).not.toContain('暂无进行中任务');
  expect(useMisc.getState().tasks).toEqual([]);
  expect(useMisc.getState().archivedTasks).toEqual([]);
});

it('MVU 未启用联动时保留委托但禁用接取，结案只显示已录入的行动证据', () => {
  mode.setMode('mvu');
  expect(task(event)).toContain('万族演化已暂停');
  expect(task(event).match(/disabled=""/g)).toHaveLength(2);
  expect(chooseCosmosTask('A', 1)).toBe(false);
  const ended = { ...event, selected: 1, stage: '已结束' as const, taskState: '已完成' as const,
    evidence: '你已封存北境航标坐标。', finishedTurn: 13 };
  const html = task(ended);
  expect(html).toContain(ended.evidence);
  expect(html).not.toContain('<button');
  useCosmos.setState({ events: [ended] });
  expect(panel()).toContain('委托记录 · 1');
  expect(panel()).not.toContain('任务 (1)');
});

it('未接过的过期委托不占用任务列表，保留原空态', () => {
  useCosmos.setState({ events: [{ ...event, stage: '已结束', taskState: '已过期' }] });
  expect(panel()).toContain('暂无任务');
  expect(panel()).not.toContain('虚空委托');
});
