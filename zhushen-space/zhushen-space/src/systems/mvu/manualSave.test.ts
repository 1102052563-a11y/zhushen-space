import { afterEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { createNarrativeState } from '../narrativeState';
import { createProgressActions } from '../progressActions';
import type { AutoSaveSettings } from '../turnAutoSave';
import { TurnManager } from '../turnManager';
import { createTurnSaves } from '../turnSaves';
import type { TurnConfirmation } from '../turnTarget';
import { clearMvuReplay, resumeMvuReplay, saveMvuReplay } from './replayStore';
import { buildMvuSnapshot } from './snapshot';

const initial = [useCharacters, useItems, useMisc, useMvuRollFailure, useNpc, usePlayer, useSettings, useVariableMode]
  .map(store => {
    const old = store.getState();
    return () => store.setState(old as never, true);
  });
afterEach(() => {
  vi.restoreAllMocks();
  clearMvuReplay();
  initial.forEach(restore => restore());
  localStorage.clear();
  sessionStorage.clear();
});

const before = '雾港·第一日 00:15';
const after = '雾港·第一日 01:00';
const code = '<UpdateVariable><Analysis>Time and guide.</Analysis><JSONPatch>' + JSON.stringify([
  { op: 'replace', path: '/世界/时间', value: after },
  { op: 'insert', path: '/NPC/周恪', value: { 姓名: '周恪', 身份: '向导', 在场: true } },
  { op: 'delta', path: '/世界/当地货币', value: -3 },
]) + '</JSONPatch></UpdateVariable>';

async function setup(edited = true, options: AutoSaveSettings = {}) {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ turnCount: 2, worldName: '雾港', worldTime: before, localCurrencyName: '铜币', localCurrency: 20, mvuRepaired: undefined });
  useItems.setState({ panelEvents: [] });
  const turns = new TurnManager();
  const state = createNarrativeState();
  const input = '请向导带路';
  const displayed = '凌晨一点，向导周恪在门口等我。我交给他三枚铜币。';
  const pending = edited ? '独立 MVU 接口未返回有效内容' : '原更新有错误';
  const record = { code: edited ? '' : code, pending, separate: true, replayId: 'turn-2',
    issues: edited ? [{ code: 'MVU-101', level: '拦截' as const, module: '变量接口', reason: '接口中断' }] : undefined };
  const rows: ChatMessage[] = [{ id: 3, role: 'user', content: input },
    { id: 4, role: 'assistant', content: displayed, mvu: record }];
  const messagesRef = { current: rows };
  const point = { id: 'before-2', before: 1 };
  state.turnCountRef.current = 2;
  state.lastRawNarrativeRef.current = displayed;
  state.lastUserInputRef.current = input;
  state.replayAnchor.current = { id: 4, turn: 2, input, displayed, point, mvuBefore: buildMvuSnapshot(input),
    mvu: { pending, update: record.code } };
  expect(saveMvuReplay(state, rows[0], record)).toBe(true);
  const show = vi.fn<(action: TurnConfirmation | null) => void>();
  const error = vi.fn();
  let marker: string | null = null;
  const failures = { read: () => marker, write: (m: string | null) => { marker = m; } };
  const slots = new Map<string, { time: string; present?: boolean; money: number; row: ChatMessage; undo: boolean }>();
  const saveAuto = vi.fn(async (current: ChatMessage[], { snapshotId, embedUndo }: { snapshotId?: string; embedUndo: boolean }) => {
    const id = snapshotId!;
    const { worldTime, localCurrency } = useMisc.getState();
    const data = { time: worldTime, money: localCurrency, present: useNpc.getState().npcs.C1?.onScene,
      row: structuredClone(current.at(-1)!), undo: embedUndo };
    slots.set('autosave', data);
    slots.set(id, data);
    return { saved: true, snapshot: true, snapshotId: id };
  });
  let release: (() => void) | undefined;
  const waitForReply = vi.fn(async (id: number, matches?: (r: ChatMessage) => boolean) => {
    const last = () => messagesRef.current.at(-1)!;
    expect(id).toBe(4);
    if (matches && !matches(last())) await new Promise<void>(resolve => { release = resolve; });
    expect(matches?.(last())).toBe(true);
  });
  const saveUndo = vi.fn(async () => point);
  const saves = createTurnSaves({
    messagesRef, turnCountRef: state.turnCountRef, settings: () => options, failures,
    readPrevious: async () => ({ rows: [] }), waitForReply, waitForSettlement: async () => true, isSettling: turns.isSettling,
    flushChat: async () => {}, saveAuto, saveUndo, checkUndo: async () => true,
    setFailedSaveTurn: vi.fn(), setCanUndo: vi.fn(), setSavingPoint: vi.fn(), setGenError: error,
  });
  // 恢复本轮行动前的回退点后，正式发楼会把回合推进到 2。
  state.turnCountRef.current = 1;
  saves.resumeReplay(point);
  state.turnCountRef.current = 2;
  saves.arm(2, 4);
  await saves.flushReady(4);
  const actions = createProgressActions({
    state, turns, messagesRef, saves, stopAutoAdvance: vi.fn(), showConfirmation: show, setGenError: error,
    ready: () => true, ensureFull: async () => true, paged: () => false,
    updateFloor(_id, transform) {
      // 模拟 React 尚未提交修正记录。旧楼号已发布，只有新版记录入队后才可以启动自动档。
      queueMicrotask(() => {
        messagesRef.current = transform(messagesRef.current);
        release?.();
        void saves.flushReady(4);
      });
    },
  });
  const confirm = async () => {
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    const action = show.mock.calls[0][0]!;
    action.run();
    action.run();
    await vi.waitFor(() => expect(turns.busy).toBe(false));
  };
  return { actions, show, confirm, saves, saveAuto, slots, point, messagesRef, state, waitForReply, saveUndo, failures, error };
}

it('已结算楼粘贴重算只预检，必须确认，不能叠加写入或代替单组修复', async () => {
  const s = await setup(false);
  const last = s.messagesRef.current.at(-1)!;
  const paste = (draft: string, original = code) => s.actions.applyEditedMvu(4, draft, undefined, original);
  expect((await paste(code)).ok).toBe(false);
  last.mvu = { code, separate: true, issues: [{ code: 'MVU-110', reason: '待核对', level: '跳过', module: '路径', indices: [1] }] };
  expect((await paste(code)).ok).toBe(false);
  last.mvu = { code, separate: true };
  expect((await s.actions.applyEditedMvu(4, code)).ok).toBe(false);
  expect((await paste(code, code + ' ')).ok).toBe(false);
  expect((await paste(code.slice(0, -3))).ok).toBe(false);
  expect((await paste(code.replace(/\[.*\]/, '[]'))).ok).toBe(false);
  expect((await paste(code.replace('/世界/时间', '/不存在/时间'))).ok).toBe(false);
  useSettings.setState({ mvuGuardMode: 'native' });
  expect((await paste(code)).ok).toBe(false);
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  expect(s.show).not.toHaveBeenCalled();
  expect(await paste(code)).toEqual({ ok: true });
  expect(s.show.mock.calls[0][0]).toMatchObject({ title: '本地重放 MVU', desc: expect.stringContaining('3 条操作') });
  expect(useMisc.getState().localCurrency).toBe(20);
  expect(s.saveAuto).toHaveBeenCalledOnce();
});

it.each([true, false])('确认后覆盖本回合自动档和同一快照，先等修正楼发布，人工粘贴=%s', async edited => {
  const s = await setup(edited);
  const ids = [...s.slots.keys()];
  expect(s.slots.get('autosave')?.time).toBe(before);
  if (edited) expect(await s.actions.applyEditedMvu(4, code)).toEqual({ ok: true });
  else s.actions.repairMvu(4);
  expect(s.saveAuto).toHaveBeenCalledOnce();
  expect(useMisc.getState().localCurrency).toBe(20);
  await s.confirm();
  expect(s.error.mock.calls.flat().filter(Boolean)).toEqual([]);
  expect(s.saveAuto).toHaveBeenCalledTimes(2);
  expect(s.saveUndo).not.toHaveBeenCalled();
  expect(s.waitForReply).toHaveBeenCalledOnce();
  expect([...s.slots.keys()]).toEqual(ids);
  for (const saved of s.slots.values()) {
    expect(saved).toMatchObject({ time: after, present: true, money: 17, undo: true });
    expect(saved.row.mvu?.pending).toBeUndefined();
    expect(saved.row.mvu?.code).toBe(edited ? '' : code);
    expect(saved.row.mvu?.appliedCode).toBe(edited ? code : undefined);
  }
  expect(s.state.turnCountRef.current).toBe(2);
  expect(s.state.replayAnchor.current?.mvu?.update).toBe(code);
  const restored = createNarrativeState();
  restored.turnCountRef.current = 2;
  const saved = s.slots.get('autosave')!.row;
  if (edited) {
    const other = { ...saved, mvu: { ...saved.mvu!, appliedCode: code.replace(after, before) } };
    expect(resumeMvuReplay(restored, [s.messagesRef.current[0], other], s.point)).toBe(false);
    expect(restored.replayAnchor.current).toBeFalsy();
  }
  expect(resumeMvuReplay(restored, [s.messagesRef.current[0], saved], s.point)).toBe(true);
  expect(restored.replayAnchor.current?.mvu?.update).toBe(code);
  expect(restored.replayAnchor.current?.mvu?.pending).toBeUndefined();
  expect((await s.actions.applyEditedMvu(4, code)).ok).toBe(false);
});

it('修正预览后回合已变化时拒绝应用，也不覆盖旧档', async () => {
  const s = await setup();
  expect(await s.actions.applyEditedMvu(4, code)).toEqual({ ok: true });
  s.state.turnCountRef.current++;
  await s.confirm();
  expect(s.error).toHaveBeenLastCalledWith(expect.stringMatching(/对话或回合已变化/));
  expect(useMisc.getState().worldTime).toBe(before);
  expect(s.saveAuto).toHaveBeenCalledOnce();
  expect(s.slots.get('autosave')?.time).toBe(before);
});

it.each([{ autoSaveEnabled: false }, { autoSaveEvery: 3 }])('本轮不自动存档时只提交实时变更 %o', async options => {
  const s = await setup(true, options);
  expect(await s.actions.applyEditedMvu(4, code)).toEqual({ ok: true });
  await s.confirm();
  expect(useMisc.getState().worldTime).toBe(after);
  expect(s.saveAuto).not.toHaveBeenCalled();
  expect(s.waitForReply).not.toHaveBeenCalled();
  expect(s.failures.read()).toBeNull();
});

it('写入失败只重试存档，避免修复重复扣款或回到原空代码', async () => {
  const s = await setup();
  const id = [...s.slots.keys()][1];
  s.saveAuto.mockRejectedValueOnce(Error('磁盘忙')).mockRejectedValueOnce(Error('磁盘忙'));
  expect(await s.actions.applyEditedMvu(4, code)).toEqual({ ok: true });
  await s.confirm();
  expect(s.error).toHaveBeenLastCalledWith(expect.stringMatching(/已生效.*自动存档未完成/));
  expect(s.failures.read()).toContain(id);
  expect(s.slots.get('autosave')?.time).toBe(before);
  expect(await s.saves.retry()).toBe(true);
  expect(s.slots.get('autosave')?.money).toBe(17);
  expect(s.slots.get(id)?.row.mvu?.appliedCode).toBe(code);
  expect(s.slots.size).toBe(2);
  expect(s.failures.read()).toBeNull();
});

it('读档重算只提供原变量的修正和重 Roll，不再单独请求人物档案', async () => {
  const { actions } = await setup(false);
  expect(actions).toHaveProperty('reRollMvu');
  expect(actions).toHaveProperty('repairMvu');
  expect(actions).not.toHaveProperty('completeMvuProfiles');
});
