import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { createNarrativeState } from './narrativeState';
import { createProgressActions } from './progressActions';
import { markStreamPreview } from './streamPreview';
import type { AutoSaveSettings } from './turnAutoSave';
import { hasInterruptedTurn, TurnManager } from './turnManager';
import { createTurnSaves } from './turnSaves';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

async function interrupted(options: AutoSaveSettings = {}, generation = false) {
  const state = createNarrativeState();
  const turns = new TurnManager();
  const messagesRef = { current: [
    { id: 3, role: 'user', content: '出发' }, { id: 4, role: 'assistant', content: '抵达城门。' },
  ] as ChatMessage[] };
  const rows: ChatMessage[] = [...messagesRef.current,
    { id: 5, role: 'user', content: '跟周恪在门口会合' }, { id: 6, role: 'assistant', content: '周恪在门口等我。' }];
  let tip = 4;
  let marker: string | null = null;
  const setGenError = vi.fn();
  const setFailedSaveTurn = vi.fn();
  const saveAuto = vi.fn(async (chat: ChatMessage[], { snapshotId }: { snapshotId?: string; embedUndo: boolean }) => {
    tip = chat.at(-1)!.id;
    return { saved: true, snapshot: true, snapshotId: snapshotId! };
  });
  const saveUndo = vi.fn(async () => ({ id: 'previous', before: 2 }));
  const saves = createTurnSaves({
    messagesRef, turnCountRef: state.turnCountRef, settings: () => options,
    failures: { read: () => marker, write: m => { marker = m; } },
    waitForSettlement: turns.waitForSettlement, isSettling: turns.isSettling,
    waitForReply: vi.fn(), readPrevious: vi.fn(), flushChat: vi.fn(), saveAuto, saveUndo,
    checkUndo: vi.fn(), setFailedSaveTurn, setCanUndo: vi.fn(), setSavingPoint: vi.fn(), setGenError,
  });
  state.turnCountRef.current = 2;
  expect(await saves.beforeTurn()).toBe(true);
  state.turnCountRef.current = 3;
  messagesRef.current = rows;
  turns.beginTurn(3, 5);
  if (!generation) {
    const npc = Promise.resolve();
    const running = turns.settle([npc], () => saves.arm(3, 6));
    turns.stopAll();
    await running;
  }
  const ensureFull = vi.fn(async () => { messagesRef.current = rows; return true; });
  const { keepInterrupted } = createProgressActions({
    state, turns, messagesRef, saves, stopAutoAdvance: vi.fn(), setGenError,
    ready: () => true, paged: () => messagesRef.current.length === 1, ensureFull, showConfirmation: vi.fn(),
  });
  const record = turns.snapshot().unfinished!;
  return { messagesRef, rows, state, turns, saves, saveUndo, saveAuto, ensureFull, setGenError, setFailedSaveTurn,
    keep: () => keepInterrupted(record), tip: () => tip, marker: () => marker };
}

it('第三回合停止 NPC 后仍保留中断恢复入口，点击保留才存至第 6 条，不再演化或重写回退点', async () => {
  const s = await interrupted();
  expect(s.tip()).toBe(4);
  expect(s.saveAuto).not.toHaveBeenCalled();
  const restart = new TurnManager();
  restart.restoreInterrupted(3, 5);
  expect(restart.snapshot().unfinished).toMatchObject({ phase: 'settlement' });
  expect(await s.turns.run('send', vi.fn())).toBe(false);
  await Promise.all([s.keep(), s.keep()]);
  await s.keep();
  expect(s.tip()).toBe(6);
  expect(s.saveAuto).toHaveBeenCalledOnce();
  expect(s.saveAuto).toHaveBeenCalledWith(s.rows, { snapshotId: expect.stringMatching(/^autosnap_/), embedUndo: true });
  expect(s.saveUndo).toHaveBeenCalledOnce();
  expect(s.state.turnCountRef.current).toBe(3);
  expect(s.marker()).toBeNull();
  expect(hasInterruptedTurn()).toBe(false);
  expect(await s.turns.run('send', vi.fn())).toBe(true);
});

it.each([{ autoSaveEnabled: false }, { autoSaveEvery: 2 }])('关闭或未达到自动档间隔时只接受当前进度 %o', async options => {
  const s = await interrupted(options);
  await s.keep();
  expect(hasInterruptedTurn()).toBe(false);
  expect(s.saveAuto).not.toHaveBeenCalled();
  expect(s.tip()).toBe(4);
  expect(s.marker()).toBeNull();
});

it.each(['generation', 'missing', 'draft', 'preview'])('未发表正式正文时保留仍不覆盖旧档 %s', async type => {
  const s = await interrupted({}, type === 'generation');
  if (type === 'missing') s.messagesRef.current = s.rows.slice(0, -1);
  if (type === 'draft') s.rows.at(-1)!.narrativeDraft = '尚未定稿';
  if (type === 'preview') s.messagesRef.current = markStreamPreview(s.rows, [...s.rows.slice(0, -1), { ...s.rows.at(-1)! }]);
  await s.keep();
  expect(hasInterruptedTurn()).toBe(false);
  expect(s.saveAuto).not.toHaveBeenCalled();
  expect(s.tip()).toBe(4);
});

it('末页独占一条超长正文时核对对应玩家行动后才存', async () => {
  const s = await interrupted();
  s.messagesRef.current = s.rows.slice(-1);
  await s.keep();
  expect(s.ensureFull).toHaveBeenCalledOnce();
  expect(s.tip()).toBe(6);
});

it('旧保留按钮不能确认另一回合或覆盖自动档', async () => {
  const s = await interrupted();
  s.turns.beginTurn(4, 7);
  await s.keep();
  expect(s.turns.snapshot().unfinished).toMatchObject({ turn: 4, inputId: 7 });
  expect(s.saveAuto).not.toHaveBeenCalled();
});

it('写盘失败后走自动档重试，不重新执行已中断的结算', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const s = await interrupted();
  s.saveAuto.mockRejectedValueOnce(Error('磁盘忙')).mockRejectedValueOnce(Error('磁盘忙'));
  await s.keep();
  expect(hasInterruptedTurn()).toBe(false);
  expect(s.tip()).toBe(4);
  expect(s.setFailedSaveTurn).toHaveBeenCalledWith(3);
  expect(s.marker()).toContain('autosnap_');
  expect(await s.saves.retry()).toBe(true);
  expect(s.tip()).toBe(6);
  expect(new Set(s.saveAuto.mock.calls.map(([, options]) => options.snapshotId)).size).toBe(1);
  expect(s.marker()).toBeNull();
});
