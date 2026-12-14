import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AGENT_RUN_KEY, useAgentRun } from '../store/agentRunStore';
import { useSettings } from '../store/settingsStore';
import { flushPersistWrites, resumePersistWrites } from './compressedStorage';
import { clearProgress, externalSlot, loadSlot, saveBranchPoint, saveSlot, UNDO_ID, type SaveSlot } from './saveManager';

const slots = vi.hoisted(() => new Map<string, SaveSlot>());
vi.mock('./saveDb', () => ({ saveDb: {
  get: async (id: string) => slots.get(id),
  put: async (slot: SaveSlot) => slots.set(slot.id, slot),
  del: async (id: string) => slots.delete(id),
  keys: async () => [...slots.keys()],
  allMeta: async () => [...slots.values()],
} }));
vi.mock('./chatDb', async original => ({
  ...await original<typeof import('./chatDb')>(),
  replaceAll: vi.fn(), clearArchive: vi.fn(), loadArchive: async () => [], loadForDisplay: async () => [],
}));
vi.mock('./imageSync', async original => ({
  ...await original<typeof import('./imageSync')>(),
  clearSnapshotDomainImages: vi.fn(), snapshotImages: async () => ({}),
}));
vi.mock('./ledger/coreKv', async original => ({
  ...await original<typeof import('./ledger/coreKv')>(), resetEventCoresIdb: vi.fn(),
}));

const state = useAgentRun.getState;
const messages = [{ id: 1, role: 'user', content: '开始' }];
const memory = (text: string) => ({ 'persist/notes.md': text });

beforeEach(() => {
  vi.stubGlobal('location', { reload: vi.fn() });
  state().clearAll();
});
afterEach(() => {
  resumePersistWrites();
  flushPersistWrites();
  slots.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function restore(id: string) {
  expect(await loadSlot(id)).toBe(true);
  // 模拟旧运行在刷新前完成，不能覆写刚读入的分支。
  state().setPersistFiles(memory('迟到回写'));
  state().endRun('completed');
  flushPersistWrites();
  resumePersistWrites();
  await useAgentRun.persist.rehydrate();
}

it('工作区快照只读，运行结束可查，下一次运行清空，不进入导出数据', async () => {
  state().setPersistFiles(memory('已保存'));
  state().startRun();
  const scratch = { 'output/main.md': '草稿', 'persist/notes.md': '尚未提交' };
  state().setWorkspace(scratch);
  scratch['output/main.md'] = '后续变更';
  state().submitGuidance('待处理指引');
  const id = await saveSlot(null, '运行中', messages, false);
  const portable = await externalSlot(slots.get(id)!);
  const archived = JSON.parse(portable.data.stores[AGENT_RUN_KEY]);
  expect(archived.state).toEqual({ runs: [], persistFiles: memory('已保存') });
  expect(JSON.stringify(portable)).not.toMatch(/草稿|尚未提交|待处理指引/);
  state().endRun('cancelled');
  state().setWorkspace({ 'output/main.md': '迟到快照' });
  expect(state().workspace['output/main.md']).toBe('草稿');
  state().startRun();
  expect(state().workspace).toEqual({});
  expect(state().persistFiles).toEqual(memory('已保存'));
});

it('分支与嵌入的回退点分别恢复当时的记忆和日志，保留设备级设置', async () => {
  state().setPersistFiles(memory('回退点'));
  await saveSlot(UNDO_ID, '上回合', messages, false);
  const runId = state().startRun();
  state().setPersistFiles(memory('支线'));
  state().endRun('completed');
  const branch = await saveBranchPoint(messages, { origin: 'manual', parentMsgId: 1 });
  expect(branch).toBeTruthy();
  state().setPersistFiles(memory('其他支线'));
  await saveSlot(UNDO_ID, '其他支线回退点', messages, false);
  state().startRun();
  state().setWorkspace({ 'output/main.md': '另一份草稿' });
  useSettings.getState().setAgentNarrative({ parallelDelegates: true });
  await restore(branch!);
  expect(state().runs[0].id).toBe(runId);
  expect(state().persistFiles).toEqual(memory('支线'));
  expect(state().workspace).toEqual({});
  expect(state().active).toBeNull();
  expect(useSettings.getState().agentNarrative.parallelDelegates).toBe(true);
  await restore(UNDO_ID);
  expect(state().persistFiles).toEqual(memory('回退点'));
  expect(state().runs).toEqual([]);
});

it('没有 Agent 字段的旧档和旧回退点不会继承上个分支的记忆', async () => {
  const id = await saveSlot(null, '旧档', messages, false);
  const slot = slots.get(id)!;
  delete slot.data.stores[AGENT_RUN_KEY];
  slot.data.undo = { messages, stores: { [AGENT_RUN_KEY]: JSON.stringify({ state: { runs: [] } }) } };
  state().setPersistFiles(memory('别的分支'));
  await restore(id);
  expect(localStorage.getItem(AGENT_RUN_KEY)).toBeNull();
  expect(state().persistFiles).toEqual({});
  state().setPersistFiles(memory('另一个分支'));
  await restore(UNDO_ID);
  expect(state().persistFiles).toEqual({});
});

it('旧包中的临时字段和非 persist/ 文件无法进入当前或回退记忆', async () => {
  const id = await saveSlot(null, '旧包', messages, false);
  const slot = slots.get(id)!;
  const stores = { [AGENT_RUN_KEY]: JSON.stringify({ state: {
    persistFiles: { ...memory('保留'), 'output/main.md': '临时', 'persist/../draft.md': '临时' },
    workspace: { 'draft.txt': '临时' }, active: { id: '临时' }, pendingGuidance: ['临时'],
  } }) };
  slot.data.stores = stores;
  slot.data.undo = { messages, stores };
  const portable = await externalSlot(slot, true);
  expect(JSON.stringify(portable)).not.toContain('临时');
  expect(slot.data.stores[AGENT_RUN_KEY]).toContain('临时');
  await restore(id);
  expect(state().persistFiles).toEqual(memory('保留'));
  expect(state().active).toBeNull();
  expect(state().workspace).toEqual({});
  expect(state().pendingGuidance).toEqual([]);
});

it('新游戏清空日志、记忆、工作区、指引及上一局的支线和回退点', async () => {
  state().startRun();
  state().endRun('completed');
  state().setPersistFiles(memory('上一局'));
  await saveSlot(UNDO_ID, '上回合', messages, false);
  const branch = await saveBranchPoint(messages, { origin: 'manual', parentMsgId: 1 });
  state().startRun();
  state().setWorkspace({ 'draft.txt': '临时' });
  state().submitGuidance('临时');
  await clearProgress();
  expect(state()).toMatchObject({ runs: [], pendingGuidance: [], active: null });
  expect(state().persistFiles).toEqual({});
  expect(state().workspace).toEqual({});
  expect(JSON.parse(localStorage.getItem(AGENT_RUN_KEY)!).state).toEqual({ runs: [], persistFiles: {} });
  expect(slots.has(UNDO_ID)).toBe(false);
  expect(slots.has(branch!)).toBe(false);
});
