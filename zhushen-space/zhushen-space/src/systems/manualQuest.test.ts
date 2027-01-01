import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import * as api from './apiChat';
import { createManualQuest } from './manualQuest';
import { StateTransactionError } from './stateTransaction';
import { isStateTransactionActive } from './stateTransactionCore';

const misc = useMisc.getState();
const settings = useSettings.getState();
const player = usePlayer.getState();
const endpoint = { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const base: MiscTask = {
  id: 'T_1', name: '旧主线', status: '进行中', kind: '主线', addedAt: 11,
  desc: '', reward: '', penalty: '', startTime: '', endTime: '', worldName: '雾都',
};
const main = { '0': 'T_8', '1': '塔楼调查', kind: '主线', rings: [{ goal: '寻找线索' }, { goal: '取回卷宗' }] };
const block = (text: string) => '<upstore>\n' + text + '\n</upstore>';
const set = (patch: Record<string, unknown> = {}) => 'set(' + JSON.stringify({ ...main, ...patch }, null, 2) + ')';
const response = (content: string) => ({ content, api: endpoint });

beforeEach(() => {
  useSettings.setState({ api: endpoint, textUseSharedApi: true, apiRoutes: {} });
  useMisc.setState({
    worldName: '雾都', lastWorldSettleAt: 10, miscUseSharedApi: true,
    tasks: [base, { ...base, id: 'T_2', kind: '支线' }, { ...base, id: 'T_3', addedAt: 9 },
      { ...base, id: 'T_4', worldName: '塔城' }],
    archivedTasks: [], frozenTasks: [{ ...base, id: 'T_7', frozenAt: 1 }],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useSettings.setState(settings, true);
  useMisc.setState(misc, true);
  usePlayer.setState(player, true);
  localStorage.clear();
});

function fixture() {
  const signal = new AbortController().signal;
  const current = vi.fn(() => true);
  const evolutionTurn = vi.fn(() => ({ turn: 3, current, latest: current, signal }));
  const generate = createManualQuest({ currentTurn: () => 3, evolutionTurn, setMiscPhaseLog: vi.fn() });
  const ask = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    expect(isStateTransactionActive()).toBe(false);
    return response('<analysis>' + block(set({ '0': 'T_1' })) + '</analysis>' + block(set()));
  });
  return { generate, ask, current, signal, evolutionTurn };
}

it('只替换本世界边界后的在场主线，保留支线和历史任务，编号跳过已封存任务', async () => {
  const { generate, ask, signal, evolutionTurn } = fixture();
  expect(await generate('调查')).toMatchObject({ ok: true, msg: expect.stringContaining('替换了原有 1 条') });
  expect(evolutionTurn).toHaveBeenCalledWith(3, 'misc');
  expect(ask.mock.calls[0][1][0].content).toContain('T_8');
  expect(ask.mock.calls[0][2]).toMatchObject({ signal, requireContent: true });
  const { tasks, frozenTasks } = useMisc.getState();
  expect(tasks.map(t => t.id)).toEqual(['T_2', 'T_3', 'T_4', 'T_8']);
  expect(tasks.at(-1)).toMatchObject({
    name: '塔楼调查', kind: '主线', worldName: '雾都', currentRing: 1, rings: [{ status: 'active' }, { status: 'planned' }],
  });
  expect(frozenTasks.map(t => t.id)).toEqual(['T_7']);
});

it('手动重拟时采用本园行动和失败条款，保留已经明示的条件', async () => {
  usePlayer.getState().setProfile({ homeParadise: '天启乐园', identity: '契约者' });
  const { generate, ask } = fixture();
  expect((await generate('查货')).ok).toBe(true);
  expect(ask.mock.calls[0][1][0].content).toContain('途中损耗');
  expect(useMisc.getState().tasks.at(-1)?.penalty).toBe('强制无偿采矿');
  ask.mockResolvedValueOnce(response(block(set({ '0': 'T_9', '4': '返还预付款' }))));
  expect((await generate('清点货物')).ok).toBe(true);
  expect(useMisc.getState().tasks.at(-1)?.penalty).toBe('返还预付款');
});

it.each([
  ['借用支线编号', block(set({ '0': 'T_2' }))],
  ['任务只有名字', block(set({ rings: [] }))],
  ['结算状态', block(set({ '5': '已完成' }))],
  ['附加世界指令', block(set() + '\ntimeLocation.worldName = "别处"')],
  ['仅有推演', '<think>' + block(set()) + '</think>'],
  ['附加删除任务', block(set() + '\nde("T_2")')],
  ['截断指令', block(set()) + '<upstore>'],
])('%s 时保留原主线与世界', async (_, content) => {
  const { generate, ask } = fixture();
  ask.mockResolvedValue(response(content));
  const before = useMisc.getState();
  expect((await generate('')).ok).toBe(false);
  expect(useMisc.getState()).toBe(before);
});

it.each(['停止或重算', '同名世界重新进入', '编辑旧主线', '所属乐园变化'])('%s 后丢弃旧生成结果', async scenario => {
  const { generate, current } = fixture();
  const pending = generate('调查');
  if (scenario === '停止或重算') current.mockReturnValue(false);
  if (scenario === '所属乐园变化') usePlayer.getState().setProfile({ homeParadise: '天启乐园' });
  if (scenario === '同名世界重新进入') useMisc.setState({ lastWorldSettleAt: 20 });
  if (scenario === '编辑旧主线') misc.editTask('T_1', { name: '手动改名' });
  const expected = useMisc.getState();
  expect((await pending).ok).toBe(false);
  expect(useMisc.getState()).toBe(expected);
});

it('原主线移除时写入失败则原子回滚，不留下新任务也不吞掉错误', async () => {
  const { generate } = fixture();
  useMisc.setState({ removeTask: id => { misc.removeTask(id); throw Error('存储失败'); } });
  const before = useMisc.getState();
  await expect(generate('')).rejects.toThrow(StateTransactionError);
  expect(useMisc.getState()).toBe(before);
});
