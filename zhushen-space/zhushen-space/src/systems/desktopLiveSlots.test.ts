import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SqlRequest } from '../platform/sqlite';
import type { SaveSlot } from './saveManager';
import type { ChatMessage } from './chatMessage';
import type { TurnConfirmation } from './turnTarget';
import type { startupRecovery } from './startupRecovery';
import type { TurnRollback } from './turnRecovery';

const send = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: send, isTauri: () => true }));
vi.mock('../platform', () => ({ isDesktop: () => true, hasSameOriginPages: () => false }));

const rows: ChatMessage[] = Array.from({ length: 10000 }, (_, i) => ({
  id: i + 1, role: i % 2 ? 'assistant' : 'user', content: '第' + (i + 1) + '楼',
}));
const calls: SqlRequest[] = [];
const reload = vi.fn();
let state: 'ready' | 'stale' | 'empty' | 'legacy';
let historyMatches: boolean;
let history: ChatMessage[];
let stores: Record<string, string>;
let save: typeof import('./saveManager');
let chat: typeof import('./chatDb');

beforeEach(async () => {
  vi.resetModules();
  reload.mockReset();
  vi.stubGlobal('location', { reload });
  calls.length = 0;
  state = 'ready';
  historyMatches = true;
  history = rows;
  stores = { 'drpg-misc': '{"state":{"turnCount":4999}}', 'drpg-settings': '{"state":{"historyLimit":1},"version":0}' };
  send.mockImplementation(async (_: string, bytes: Uint8Array) => {
    const req: SqlRequest = JSON.parse(new TextDecoder().decode(bytes));
    calls.push(req);
    const reply = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer;
    switch (req.op) {
      case 'messageWindow':
        return reply({
          rows: history.slice(-req.limit), start: Math.max(0, history.length - req.limit), userCount: history.length / 2,
          version: state === 'stale' ? 'b' : 'a', total: history.length,
        });
      case 'messages': return reply({ rows: history, next: null });
      case 'messagesPatchTail': return reply({ version: 'repaired' });
      case 'archive': return reply({ rows: [], next: null });
      case 'images': return reply(req.action === 'meta' ? [] : null);
      case 'slotMeta': return reply([{ id: 'autosave', createdAt: 123 }]);
      case 'slotKeys': return reply([]);
      case 'slotHasChat': return reply(historyMatches && req.checkHistory && req.expected === 'a');
      case 'slotUndoHead': return reply({ stores, token: 'undo-a', hasChat: state !== 'empty', legacy: state === 'legacy' });
      case 'slotRestoreHead': return reply(state === 'empty' || req.id === 'undo-with-previous' ? null : { stores, token: 'branch-a' });
      case 'slotGet': return reply({ id: req.id, data: { stores, images: {}, messages: rows.slice(0, 1) } });
      case 'slotPutLive':
      case 'restoreSlot':
      case 'restoreUndo':
        if (state === 'stale') throw new Error('版本已过期');
    }
    return reply(null);
  });
  (await import('../platform/gameStorage')).hydrateGameStorage({});
  save = await import('./saveManager');
  chat = await import('./chatDb');
}, 60000);

afterEach(async () => {
  (await import('./compressedStorage')).resumePersistWrites();
  await (await import('../platform/gameStorage')).flushGameStorage();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

// 走真实的操作锁、回合身份、写入屏障和恢复。只替换模型接口及桌面 IPC。
async function actionsForTurn(opening = false, reloaded = false, inPlace = false) {
  const { useMisc } = await import('../store/miscStore');
  const { useSettings } = await import('../store/settingsStore');
  const { useVariableMode } = await import('../store/variableMode');
  const { createNarrativeState } = await import('./narrativeState');
  const { createProgressActions } = await import('./progressActions');
  const { TurnManager } = await import('./turnManager');
  const { buildMvuSnapshot } = await import('./mvu/snapshot');
  const { markTurnPoint } = await import('./turnRecovery');
  const session = createNarrativeState();
  const turns = new TurnManager();
  const ep = { ...useSettings.getState().api, apiKey: 'mock', baseUrl: 'mock', modelId: 'mock' };
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep });
  useVariableMode.getState().setMode('mvu');
  const point = { id: 'turn-5000', before: 4999 };
  markTurnPoint(stores, point);
  const input = '登山', content = '抵达山顶。';
  const old = '<UpdateVariable><Analysis>Old</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
  const code = old.replace('Old', 'New');
  const request = vi.spyOn(await import('./apiChat'), 'apiChatFallback').mockResolvedValue({ content: code, api: ep });
  const turn = opening ? 1 : 5000, id = turn * 2;
  if (!reloaded) history = [
    ...(opening ? [] : rows.slice(0, -2)),
    { id: id - 1, role: 'user', content: input },
    { id, role: 'assistant', content, mvu: { code: old, separate: false, replayId: crypto.randomUUID() } },
  ];
  const { messages } = await chat.openConversation(true);
  const messagesRef = { current: messages };
  session.turnCountRef.current = turn;
  if (reloaded) {
    const { resumeMvuReplay } = await import('./mvu/replayStore');
    expect(useMisc.getState().turnCount).toBe(turn);
    expect(resumeMvuReplay(session, messages, opening ? undefined : point)).toBe(true);
    expect(session.lastRawNarrativeRef.current).toBe(content + old);
    expect(session.lastUserInputRef.current).toBe(input);
  } else {
    useMisc.setState({ turnCount: turn - 1 });
    const first = opening ? save.captureMvuOpening(input) : undefined;
    useMisc.setState({ turnCount: turn });
    session.lastRawNarrativeRef.current = content + old;
    session.lastUserInputRef.current = input;
    const { data, rules } = buildMvuSnapshot(input);
    session.replayAnchor.current = { id, turn, input, displayed: content, mvu: {}, mvuBefore: { data, rules },
      point: opening ? undefined : point, opening: first };
  }
  const show = vi.fn<(action: TurnConfirmation | null) => void>();
  const error = vi.fn();
  const run = vi.fn<(action: ReturnType<typeof startupRecovery>, before: number) => Promise<void>>(async () => {});
  if (inPlace) {
    vi.spyOn(await import('./ledger/coreKv'), 'resetEventCoresIdb').mockResolvedValue();
    const host = send.getMockImplementation()!;
    send.mockImplementation(async (command, bytes) => {
      const result = await host(command, bytes);
      const req: SqlRequest = JSON.parse(new TextDecoder().decode(bytes));
      if (req.op === 'restoreUndo') history = history.slice(0, -2);
      if (req.op === 'restore') history = [];
      return result;
    });
  }
  const actions = createProgressActions({
    replay: inPlace ? {
      install(rows) {
        messagesRef.current = rows;
        session.turnCountRef.current = useMisc.getState().turnCount;
        session.invalidateReplay();
      },
      run,
    } : undefined,
    state: session, turns, messagesRef, ready: () => true, paged: () => false, ensureFull: async () => true,
    stopAutoAdvance: vi.fn(), setGenError: error, showConfirmation: show,
    saves: { refreshCurrent: vi.fn(async () => true), beforeChange: async () => true, beforeManual: async () => true, beforeUndo: async () => true,
      turnPoint: { current: point }, manualPoint: { current: point } },
  });
  return { actions, session, turns, request, messagesRef, error, code, turn, run, roll() {
    actions.reRollMvu(id);
    show.mock.calls[0][0]!.run();
  } };
}

it.each([true, false])('桌面 MVU 重算原页接管已提交的进度，解除写锁后可继续发送，开局 %s', async opening => {
  const { request, session, code, turn, roll, turns, error, run, messagesRef } = await actionsForTurn(opening, false, true);
  const oldPublication = session.capturePublication();
  roll();
  await vi.waitFor(() => expect(turns.snapshot().operation).toBeUndefined(), { timeout: 5000 });
  expect(error.mock.calls.flat().filter(Boolean)).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
  expect(oldPublication()).toBe(false);
  expect(calls.filter(r => r.op === (opening ? 'restore' : 'restoreUndo'))).toHaveLength(1);
  expect(calls.find(r => r.op === 'restore' || r.op === 'restoreUndo')?.changes).not.toHaveProperty('drpg-cosmos');
  expect(reload).not.toHaveBeenCalled();
  const { resumingGame } = await import('./resumeFlag');
  expect(resumingGame()).toBe(false);
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'revar', data: expect.objectContaining({
      input: '登山', mvu: expect.objectContaining({ reroll: expect.objectContaining({ code, content: '抵达山顶。' }) }),
    }),
  }), turn - 1);
  expect(messagesRef.current).toHaveLength((turn - 1) * 2);
  expect(session.turnCountRef.current).toBe(turn - 1);
  const { useMisc } = await import('../store/miscStore');
  const { flushGameStorage } = await import('../platform/gameStorage');
  const { flushPersistWrites } = await import('./compressedStorage');
  calls.length = 0;
  expect(await turns.run('send', async () => {
    const next: ChatMessage = { id: turn * 2 - 1, role: 'user', content: '继续登山' };
    await chat.putChanged([...messagesRef.current, next] as import('./chatDb').StoredMsg[]);
    useMisc.getState().setTurnCount(turn);
    flushPersistWrites();
    await flushGameStorage();
  })).toBe(true);
  expect(calls.find(r => r.op === 'messagesPatch')).toMatchObject({ put: [{ content: '继续登山' }], remove: [] });
  expect(calls.some(r => r.op === 'statePatch' && r.changes['drpg-misc'])).toBe(true);
}, 90000);

it.each(['ready', 'stale', 'empty'] as const)('重 Roll 拒绝后只恢复一次重算前快照，保留原始失败原因 %s', async status => {
  const { recoverRejectedReroll, readRerollNotice } = await import('./mvu/rerollRecovery');
  const checkpoint = 'autosnap_123_mvu_test';
  const restored = vi.fn();
  state = status;
  const result = recoverRejectedReroll({ code: '候选', content: '山顶', checkpoint }, 5000, 10000,
    Error('换装条件不满足'), restored);
  if (status === 'ready') {
    await result;
    expect(readRerollNotice(5000, 10000)).toContain('换装条件不满足');
  } else {
    await expect(result).rejects.toThrow(status === 'stale' ? /换装条件不满足.*版本已过期.*自动快照/ : /换装条件不满足.*未找到/);
    expect(readRerollNotice(5000, 10000)).toBeUndefined();
  }
  expect(calls.flatMap(r => r.op === 'restoreSlot' ? [r.id] : [])).toEqual(status === 'empty' ? [] : [checkpoint]);
  expect(restored).toHaveBeenCalledTimes(status === 'ready' ? 1 : 0);
  expect(reload).toHaveBeenCalledTimes(status === 'ready' ? 1 : 0);
});

it.each([true, false])('桌面 MVU 手动存档、自动存档、滚动档保留行动前变量，重载后可重算，开局 %s', async opening => {
  const key = 'drpg-mvu-replay';
  const { gameStorage, flushGameStorage } = await import('../platform/gameStorage');
  const { saveMvuReplay } = await import('./mvu/replayStore');
  const { isCompressed } = await import('./compressedStorage');
  const first = await actionsForTurn(opening);
  const messages = first.messagesRef.current;
  expect(saveMvuReplay(first.session, messages.at(-2), messages.at(-1)?.mvu)).toBe(true);
  await flushGameStorage();
  const snapshot = gameStorage.getItem(key);
  expect(isCompressed(snapshot)).toBe(true);
  expect(localStorage.getItem(key)).toBeNull();
  expect(calls.some(r => r.op === 'statePatch' && r.changes[key] === snapshot)).toBe(true);
  const manual = await save.saveSlot(null, '读取后重算', messages);
  const auto = await save.autoSaveSlot(messages, { embedUndo: !opening });
  expect(auto).toMatchObject({ saved: true, snapshot: true });
  const slots = calls.flatMap(r => r.op === 'slotPut' || r.op === 'slotPutLive' ? [r.slot as SaveSlot] : []);
  expect(slots.map(slot => slot.id)).toEqual([manual, save.AUTOSAVE_ID, auto.snapshotId]);
  for (const slot of slots) expect(slot.data.stores[key]).toBe(snapshot);

  const undo = stores;
  const selected = slots[opening ? 0 : 2];
  stores = selected.data.stores;
  gameStorage.removeItem(key);
  expect(await save.loadSlot(selected.id)).toBe(true);
  const restore = calls.find(r => r.op === 'restoreSlot');
  expect(restore?.changes[key]).toBe(snapshot);
  expect(first.request).not.toHaveBeenCalled();

  // 模拟 EXE 读档后整页重建。只带回 SQLite 实际收到的变更和楼层，不复用旧的内存状态。
  const live = Object.fromEntries(Object.entries(restore!.changes).filter((pair): pair is [string, string] =>
    typeof pair[1] === 'string'));
  first.request.mockRestore();
  vi.resetModules();
  reload.mockReset();
  calls.length = 0;
  stores = undo;
  (await import('../platform/gameStorage')).hydrateGameStorage(live);
  save = await import('./saveManager');
  chat = await import('./chatDb');
  const second = await actionsForTurn(opening, true);
  expect(second.request).not.toHaveBeenCalled();
  second.roll();
  await vi.waitFor(() => expect(second.turns.snapshot().operation).toBeUndefined(), { timeout: 5000 });
  expect(second.error.mock.calls.flat().filter(Boolean)).toEqual([]);
  expect(second.request).toHaveBeenCalledOnce();
  expect(calls.filter(r => r.op === (opening ? 'restore' : 'restoreUndo'))).toHaveLength(1);
  expect(calls.find(r => r.op === 'restore' || r.op === 'restoreUndo')?.changes).not.toHaveProperty('drpg-cosmos');
  expect(reload).toHaveBeenCalledOnce();
  const { getResumeFlag, PENDING_REVAR_KEY } = await import('./resumeFlag');
  const { readRecalculation } = await import('./turnReplay');
  expect(readRecalculation(getResumeFlag(PENDING_REVAR_KEY)!, second.turn - 1)).toMatchObject({
    input: '登山', mvu: { reroll: { code: second.code, content: '抵达山顶。' } },
  });
}, 60000);

it('首轮专用快照不嵌套旧的重算记录，也不携带设备和其他变量域的密钥', async () => {
  const { gameStorage } = await import('../platform/gameStorage');
  const { compressWithMark, decompressMaybe, flushPersistWrites } = await import('./compressedStorage');
  const { useMisc } = await import('../store/miscStore');
  useMisc.setState({ turnCount: 0 });
  flushPersistWrites();
  const secret = JSON.stringify({ state: { api: { apiKey: '设备配置测试值' }, enabled: false }, version: 0 });
  gameStorage.setItem('drpg-settings', secret);
  gameStorage.setItem('drpg-image-gen', secret);
  gameStorage.setItem('drpg-npc-evo', compressWithMark(secret));
  gameStorage.setItem('drpg-mvu-replay', compressWithMark('{"previous":true}'));
  const first = save.captureMvuOpening('登山');
  const before = first.slot.data.stores;
  expect(before).not.toHaveProperty('drpg-mvu-replay');
  expect(before).not.toHaveProperty('drpg-settings');
  expect(before).not.toHaveProperty('drpg-image-gen');
  expect(Object.values(before).map(decompressMaybe).join('')).not.toContain('设备配置测试值');
  expect(decompressMaybe(gameStorage.getItem('drpg-npc-evo'))).toBe(secret);
  expect(save.reviveMvuOpening('登山', before)?.input).toBe('登山');
});

it('桌面回退仍拦截写入中发生的换轮、同轮换代、正文修改和外部停止，原回合可重试', async () => {
  const { actions, session, turns, messagesRef, error } = await actionsForTurn();
  const flush = vi.spyOn(await import('./wbDb'), 'flushLibrary');
  const storage = await import('./compressedStorage');
  const original = messagesRef.current;
  for (const interrupt of [
    () => { session.turnCountRef.current++; },
    () => session.invalidateReplay(),
    () => { messagesRef.current = [...original.slice(0, -1), { ...original.at(-1)!, content: '修改正文' }]; },
    () => turns.stopAll(),
  ]) {
    flush.mockImplementationOnce(async () => { interrupt(); });
    await actions.rollbackTurn();
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining('等待写入'));
    expect(calls.some(r => r.op === 'restoreUndo')).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.persistWritesSuspended()).toBe(false);
    messagesRef.current = original;
    session.turnCountRef.current = 5000;
    error.mockClear();
  }
  await actions.rollbackTurn();
  expect(error).not.toHaveBeenCalled();
  expect(calls.filter(r => r.op === 'restoreUndo')).toHaveLength(1);
  expect(reload).toHaveBeenCalledOnce();
}, 30000);

it('主角按楼层重算后，桌面自动档包含新位置且不创建其他存档', async () => {
  const { messages } = await chat.openConversation(true);
  const { usePlayer } = await import('../store/playerStore');
  const { useVariableMode } = await import('../store/variableMode');
  const { createEvolutionContext } = await import('./useEvolutionStatus');
  const { ManualBatches, floorRange } = await import('./manualEvolution');
  const { createManualEvolution } = await import('./manualEvolutionActions');
  const { TurnManager } = await import('./turnManager');
  const { decompressMaybe } = await import('./compressedStorage');
  useVariableMode.getState().setMode('standard');
  const turns = new TurnManager();
  const evolution = createEvolutionContext({ generationEpoch: { current: 0 }, turnCountRef: { current: 5000 } });
  const player = async () => {
    usePlayer.getState().setProfile({ location: '轮回乐园·专属房间' });
    return true;
  };
  const skip = async () => false;
  const error = vi.fn();
  const actions = createManualEvolution({
    jobs: new ManualBatches(vi.fn()), turns, evolution, saveChanges: save.bumpAutoSave,
    rows: () => messages, narrative: () => '', blocked: () => false, online: () => false,
    setFailure: vi.fn(), setItemLog: vi.fn(), error,
    runners: { player, item: skip, npc: skip, pet: skip, faction: skip, territory: skip, team: skip, cosmos: skip, misc: skip },
  });
  const unbind = save.bindBackgroundSave(write => turns.run('save', write));
  try {
    await actions.runFloorBatches('player', floorRange(1, '1', '1', '1'), '');
    expect(error).not.toHaveBeenCalled();
    const slots = calls.flatMap(req => req.op === 'slotPutLive' ? [req.slot as SaveSlot] : []);
    expect(slots.map(slot => slot.id)).toEqual(['autosave']);
    const data = JSON.parse(decompressMaybe(slots[0].data.stores['drpg-player-evo']) ?? '{}');
    expect(data.state.profile.location).toBe('轮回乐园·专属房间');
  } finally { unbind(); }
}, 30000);

it.each(['A', 'B'] as const)('桌面 NPC 策略 %s 单项重算后把离场状态同步写入固定自动档', async strategy => {
  const { messages } = await chat.openConversation(true);
  const { useNpc } = await import('../store/npcStore');
  const { useNpcEvo } = await import('../store/npcEvoStore');
  const { useSettings } = await import('../store/settingsStore');
  const { useVariableMode } = await import('../store/variableMode');
  const { createNpcEvolution } = await import('./npcEvolution');
  const { createNpcShortCommands } = await import('./npcShortCommands');
  const { createEvolutionContext } = await import('./useEvolutionStatus');
  const { ManualBatches } = await import('./manualEvolution');
  const { createManualEvolution } = await import('./manualEvolutionActions');
  const { TurnManager } = await import('./turnManager');
  const { decompressMaybe } = await import('./compressedStorage');
  useVariableMode.getState().setMode('standard');
  useSettings.setState({ textUseSharedApi: true, apiRoutes: {},
    api: { ...useSettings.getState().api, apiKey: 'mock', baseUrl: 'https://local.test' } });
  const settings = useNpcEvo.getState().settings;
  useNpcEvo.setState({ npcUseSharedApi: true, settings: { ...settings, enabled: true, strategy,
    entries: [{ identifier: 'demo', enabled: true, role: 'system', name: '测试', content: '核对人物' }],
    scheduling: { ...settings.scheduling, evoGateMode: 'off', offSceneQuota: 0, retryCount: 0 } } });
  useNpc.getState().upsertNpc('C1', { name: '周横', onScene: false, kitDone: true });
  useNpc.getState().upsertNpc('C2', { name: '梁铎', onScene: true, kitDone: true });
  const reply = vi.spyOn(await import('./npcEvolutionHelpers'), 'npcChatCompletion')
    .mockResolvedValue('<state>scene.C2 = exit</state><upstore></upstore>');
  const turns = new TurnManager();
  const evolution = createEvolutionContext({ generationEpoch: { current: 0 }, turnCountRef: { current: 5000 } });
  const { runNpcEvolutionPhase } = createNpcEvolution({
    ...evolution, ...createNpcShortCommands(evolution.currentTurn),
    setNpcPhaseLog: vi.fn(), setNpcPhaseRunning: vi.fn(), setCleanupNpcs: vi.fn(),
  });
  const skip = async () => false;
  const error = vi.fn();
  const actions = createManualEvolution({
    jobs: new ManualBatches(vi.fn()), turns, evolution, saveChanges: save.bumpAutoSave,
    rows: () => messages, narrative: () => '周横已走，梁铎也走出大厅。', blocked: () => false, online: () => false,
    setFailure: vi.fn(), setItemLog: vi.fn(), error,
    runners: { npc: runNpcEvolutionPhase, item: skip, player: skip, pet: skip, faction: skip, territory: skip,
      team: skip, cosmos: skip, misc: skip },
  });
  const unbind = save.bindBackgroundSave(write => turns.run('save', write));
  try {
    await actions.recalculate('npc');
    expect(error).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledOnce();
    expect(useNpc.getState().npcs.C2.onScene).toBe(false);
    const slots = calls.flatMap(req => req.op === 'slotPutLive' ? [req.slot as SaveSlot] : []);
    expect(slots.map(slot => slot.id)).toEqual(['autosave']);
    const data = JSON.parse(decompressMaybe(slots[0].data.stores['drpg-npc']) ?? '{}');
    expect(data.state.npcs).toMatchObject({ C1: { onScene: false }, C2: { onScene: false } });
  } finally { unbind(); }
}, 30000);

it('桌面分页修正 MVU 后，两个自动档绑定新对话版本，写入修正后的时间和在场 NPC', async () => {
  const { createTurnSaves } = await import('./turnSaves');
  const { useMisc } = await import('../store/miscStore');
  const { useNpc } = await import('../store/npcStore');
  const { decompressMaybe } = await import('./compressedStorage');
  const { messages, page } = await chat.openConversation(true);
  const messagesRef = { current: messages };
  const saves = createTurnSaves({
    messagesRef, turnCountRef: { current: 5000 }, settings: () => ({}), failures: { read: () => null, write: vi.fn() },
    isSettling: () => false, waitForSettlement: async () => true, waitForReply: async () => {},
    readPrevious: async () => ({ rows: [] }), flushChat: chat.flushChatWrites, saveAuto: save.autoSaveSlot,
    saveUndo: vi.fn(), checkUndo: vi.fn(), setFailedSaveTurn: vi.fn(), setCanUndo: vi.fn(),
    setSavingPoint: vi.fn(), setGenError: vi.fn(),
  });
  useMisc.setState({ turnCount: 5000, worldTime: '00:15' });
  saves.arm(5000, 10000);
  expect(await saves.flushReady(10000)).toBe(true);
  const mvu = { code: '', edited: true, appliedCode: '已修正' };
  useMisc.setState({ worldTime: '01:00' });
  useNpc.getState().upsertNpc('C1', { name: '周恪', onScene: true });
  messagesRef.current = messages.map(row => row.id === 10000 ? { ...row, mvu } : row);
  void chat.putTailChanged(page!, messagesRef.current);
  expect(await saves.refreshCurrent(5000, 10000, mvu)).toBe(true);
  const writes = calls.flatMap(req => req.op === 'slotPutLive' ? [{ version: req.expected, slot: req.slot as SaveSlot }] : []);
  expect(writes.map(w => w.version)).toEqual(['a', 'a', 'repaired', 'repaired']);
  expect(writes.map(w => w.slot.id)).toEqual(['autosave', expect.stringMatching(/^autosnap_/), 'autosave', writes[1].slot.id]);
  for (const { slot } of writes.slice(2)) {
    const read = (name: string) => JSON.parse(decompressMaybe(slot.data.stores[name]) ?? '{}').state;
    expect(read('drpg-misc').worldTime).toBe('01:00');
    expect(read('drpg-npc').npcs.C1).toMatchObject({ name: '周恪', onScene: true });
  }
}, 30000);

it('一万楼手动档、回退点和自动快照只传状态与预览，回退点按槽类型嵌入', async () => {
  const { messages } = await chat.openConversation(true);
  const manual = await save.saveSlot(null, '当前', messages);
  await save.saveSlot(save.UNDO_ID, '回退点', messages, false);
  const result = await save.autoSaveSlot(messages, { embedUndo: true });
  expect(result).toMatchObject({ saved: true, snapshot: true });
  await save.bumpAutoSave();
  const puts = calls.flatMap(req => req.op === 'slotPutLive' ? [req] : []);
  expect(puts.map(r => r.embedUndo)).toEqual([true, false, true, true, true]);
  const slots = puts.map(r => r.slot as SaveSlot);
  expect(slots.map(s => s.id)).toEqual([manual, save.UNDO_ID, 'autosave', expect.stringMatching(/^autosnap_/), 'autosave']);
  for (const req of puts) {
    expect(req).toMatchObject({ expected: 'a', slot: { tipMsgId: 10000, preview: { lastText: '第10000楼' }, data: { messages: [] } } });
    expect((req.slot as SaveSlot).data.undo).toBeUndefined();
  }
  expect(slots[0].data.images).toBeDefined();
  expect(slots[2].createdAt).toBe(123);
  expect(slots[3].id).toBe(result.snapshotId);
  expect(calls.filter(r => ['slotGet', 'slotPut', 'messages', 'storyImage'].includes(r.op))).toEqual([]);
});

it('万楼从第 5001 回合回退后能重生第 5000 回合，两个操作只用各自的原生恢复事务', async () => {
  const { markTurnPoint, readTurnPoint } = await import('./turnRecovery');
  const { useMisc } = await import('../store/miscStore');
  const previous = { id: 'turn-5000', before: 4999 };
  markTurnPoint(stores, previous);
  useMisc.setState({ turnCount: 5000 });
  const pairedId = 'undo-with-previous';
  const host = send.getMockImplementation()!;
  // 模拟 SQLite 先把仍有效的旧回退点嵌入副本，再覆盖活动槽。前端只能读槽头。
  let pair: { stores: typeof stores; undo: typeof stores; rows: ChatMessage[] } | undefined;
  send.mockImplementation(async (command, bytes) => {
    const result = await host(command, bytes);
    const req: SqlRequest = JSON.parse(new TextDecoder().decode(bytes));
    if (req.op === 'slotPutLive') {
      const slot = req.slot as SaveSlot;
      if (slot.id === pairedId && req.embedUndo) pair = { stores: slot.data.stores, undo: stores, rows: history };
      if (slot.id === save.UNDO_ID) stores = slot.data.stores;
    }
    if (req.op === 'slotRestoreHead' && req.id === pairedId)
      return new TextEncoder().encode(JSON.stringify(pair ? { stores: pair.stores, token: 'pair-a' } : null)).buffer;
    if (req.op === 'restoreSlot' && req.id === pairedId && pair) {
      stores = pair.undo;
      history = pair.rows;
    }
    return result;
  });
  const { messages } = await chat.openConversation(true);
  const point = await save.saveTurnPoint(messages, 5000, previous);
  const writes = calls.flatMap(req => req.op === 'slotPutLive' ? [req] : []);
  expect(writes).toMatchObject([
    { expected: 'a', embedUndo: true, slot: { id: pairedId, data: { messages: [] } } },
    { expected: 'a', embedUndo: false, slot: { id: save.UNDO_ID, data: { messages: [] } } },
  ]);
  expect(readTurnPoint(stores)).toMatchObject(point);
  history = [...rows, { id: 10001, role: 'user', content: '下一轮' }, { id: 10002, role: 'assistant', content: '已完成' }];
  useMisc.setState({ turnCount: 5001 });
  await chat.openConversation(true);
  expect(await save.loadSlot(save.UNDO_ID, undefined, { turn: 5001, point, stepBack: true })).toBe(true);
  const back = calls.filter(req => req.op === 'restoreSlot');
  expect(back).toMatchObject([{ id: pairedId, expected: 'a', token: 'pair-a' }]);
  expect(reload).toHaveBeenCalledOnce();

  // 重载后只从 SQLite 重新读取恢复的分页和槽头，不借用回退前的内存引用。
  vi.resetModules();
  (await import('../platform/gameStorage')).hydrateGameStorage({ 'drpg-misc': back[0].changes['drpg-misc']! });
  save = await import('./saveManager');
  chat = await import('./chatDb');
  const restored = await chat.openConversation(true);
  expect(restored.messages.at(-1)?.id).toBe(10000);
  const identify = vi.fn();
  expect(await save.undoPointHasChat(restored.messages, identify)).toBe(true);
  expect(identify).toHaveBeenCalledExactlyOnceWith(previous);
  expect(await save.loadSlot(save.UNDO_ID, undefined, { turn: 5000, point: previous })).toBe(true);
  const restores = calls.filter(req => req.op === 'restoreSlot' || req.op === 'restoreUndo');
  expect(restores).toMatchObject([
    { op: 'restoreSlot', id: pairedId, token: 'pair-a' },
    { op: 'restoreUndo', expected: 'a', token: 'undo-a' },
  ]);
  const { decompressMaybe } = await import('./compressedStorage');
  expect(restores.map(r => JSON.parse(decompressMaybe(r.changes['drpg-misc'])!).state.turnCount)).toEqual([5000, 4999]);
  expect(calls.filter(req => ['slotGet', 'messages', 'restore', 'slotPut'].includes(req.op))).toEqual([]);
}, 90000);

it('万楼自动保存无可信回退点时两个槽均禁用嵌入，重试沿用快照编号', async () => {
  const { messages } = await chat.openConversation(true);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    state = 'stale';
    const failed = await save.autoSaveSlot(messages, { embedUndo: false });
    expect(failed).toMatchObject({ saved: false, snapshot: false });
    state = 'ready';
    const retried = await save.autoSaveSlot(messages, { snapshotId: failed.snapshotId, embedUndo: false });
    expect(retried).toEqual({ saved: true, snapshot: true, snapshotId: failed.snapshotId });
    const puts = calls.flatMap(req => req.op === 'slotPutLive' ? [req] : []);
    expect(puts.map(r => (r.slot as SaveSlot).id)).toEqual(['autosave', failed.snapshotId, 'autosave', failed.snapshotId]);
    expect(puts.every(r => !r.embedUndo && (r.slot as SaveSlot).data.messages.length === 0)).toBe(true);
  } finally { warn.mockRestore(); }
});

it('分页快照拒绝替代数组和过期版本，导出按需完整读取且不改变分页基线', async () => {
  const { messages } = await chat.openConversation(true);
  await expect(save.saveSlot(null, '错误分页', messages.slice(), false)).rejects.toThrow();
  const migrated = await save.migrationSlot(null, messages);
  expect(migrated.data.messages).toHaveLength(10000);
  expect(migrated.data.messages[0]).toEqual(rows[0]);
  expect(await chat.currentChatRows()).toBe(messages);
  state = 'stale';
  await expect(save.saveSlot(null, '失效', messages, false)).rejects.toThrow('版本已过期');
  await expect(save.chatForExport(messages)).rejects.toThrow('版本');
  expect(calls.filter(r => r.op === 'slotPut')).toHaveLength(0);
});

it('万楼回退校验只传当前分页版本，在本机比对完整历史', async () => {
  const { messages } = await chat.openConversation(true);
  expect(await save.undoPointHasChat(messages)).toBe(true);
  expect(calls.filter(req => req.op !== 'statePatch').map(req => req.op)).toEqual(['messageWindow', 'slotHasChat']);
  expect(calls.at(-1)).toEqual({ op: 'slotHasChat', id: save.UNDO_ID, checkHistory: true, expected: 'a' });
});

it('桌面重载只识别本局相邻回合的回退点，旧档缺编号与损坏的编号分开处理', async () => {
  const { markTurnPoint, TURN_POINT_KEY } = await import('./turnRecovery');
  const { messages } = await chat.openConversation(true);
  const point = { id: 'branch-5000', before: 4999 };
  const identify = vi.fn();
  markTurnPoint(stores, point);
  historyMatches = false;
  expect(await save.undoPointHasChat(messages, identify)).toBe(false);
  expect(identify).not.toHaveBeenCalled();
  expect(calls.some(r => r.op === 'slotUndoHead')).toBe(false);

  historyMatches = true;
  expect(await save.undoPointHasChat(messages, identify)).toBe(true);
  expect(identify).toHaveBeenCalledExactlyOnceWith(point);
  identify.mockClear();
  stores[TURN_POINT_KEY] = '{';
  expect(await save.undoPointHasChat(messages, identify)).toBe(false);
  expect(identify).not.toHaveBeenCalled();
  delete stores[TURN_POINT_KEY];
  expect(await save.undoPointHasChat(messages, identify)).toBe(true);
  expect(identify).toHaveBeenCalledExactlyOnceWith(null);
  expect(calls.some(r => r.op === 'messages' || r.op === 'slotGet')).toBe(false);
});

it('桌面端从不带重算记录的旧档恢复时明确清空上一局记录', async () => {
  const { gameStorage } = await import('../platform/gameStorage');
  gameStorage.setItem('drpg-mvu-replay', '{"stale":"旧记录"}');
  await chat.openConversation(true);
  expect(await save.loadSlot('slot_old')).toBe(true);
  expect(calls.find(r => r.op === 'restoreSlot')).toMatchObject({ changes: { 'drpg-mvu-replay': null } });
});

it('开始新局后，参谋消息和未发送的草稿均清空', async () => {
  vi.spyOn(await import('./ledger/coreKv'), 'resetEventCoresIdb').mockResolvedValue(undefined);
  const { useAdvisor } = await import('../store/advisorStore');
  useAdvisor.getState().push('user', '上一局的消息', '水城');
  useAdvisor.getState().setDraft('想继续问');
  const stale = useAdvisor.getState().msgs;
  await save.clearProgress();
  expect(useAdvisor.getState().msgs).not.toBe(stale);
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState()).toMatchObject({ msgs: [], draft: '' });
});

it('桌面端开始新局删除实时重算记录并提交 SQLite，不使用网页本地存储兜底', async () => {
  vi.spyOn(await import('./ledger/coreKv'), 'resetEventCoresIdb').mockResolvedValue(undefined);
  const { gameStorage, flushGameStorage } = await import('../platform/gameStorage');
  gameStorage.setItem('drpg-mvu-replay', '{"stale":"旧记录"}');
  await flushGameStorage();
  expect(localStorage.getItem('drpg-mvu-replay')).toBeNull();
  await save.clearProgress();
  expect(gameStorage.getItem('drpg-mvu-replay')).toBeNull();
  expect(calls.filter(r => r.op === 'statePatch').flatMap(r =>
    'drpg-mvu-replay' in r.changes ? [r.changes['drpg-mvu-replay']] : [])).toEqual(['{"stale":"旧记录"}', null]);
});

it('万楼自动回退先核对本轮编号和完整历史，再按分页版本与槽令牌提交，过期后可以重试', async () => {
  const { markTurnPoint, TURN_POINT_KEY } = await import('./turnRecovery');
  const { messages } = await chat.openConversation(true);
  const point = { id: 'turn-5000', before: 4999 };
  stores['drpg-variable-mode'] = '{"state":{"mode":"mvu"},"version":0}';
  markTurnPoint(stores, point);
  const rollback: TurnRollback = { point, inputId: 9999, replyId: 10000, current: () => true, rows: () => messages };
  const activate = vi.fn();
  const restore = () => save.loadSlot(save.UNDO_ID, activate, rollback);
  await expect(save.loadSlot(save.UNDO_ID, activate, { ...rollback, point: { ...point, id: '另一分支' } })).rejects.toThrow();
  expect(calls.some(req => req.op === 'slotHasChat')).toBe(false);
  historyMatches = false;
  await expect(restore()).rejects.toThrow('偏离原对话');
  expect(calls.at(-1)).toEqual({ op: 'slotHasChat', id: save.UNDO_ID, checkHistory: true, expected: 'a' });
  expect(calls.some(req => req.op === 'restoreUndo')).toBe(false);
  historyMatches = true;
  state = 'stale';
  await expect(restore()).rejects.toThrow('版本已过期');
  expect(activate).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(await chat.currentChatRows()).toBe(messages);

  state = 'ready';
  expect(await restore()).toBe(true);
  expect(activate).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  expect(calls.filter(req => req.op !== 'statePatch').map(req => req.op)).toEqual([
    'messageWindow', 'slotUndoHead', 'slotUndoHead', 'slotHasChat',
    'slotUndoHead', 'slotHasChat', 'restoreUndo', 'slotUndoHead', 'slotHasChat', 'restoreUndo',
  ]);
  for (const req of calls) {
    if (req.op === 'slotHasChat') expect(req).toEqual({ op: 'slotHasChat', id: save.UNDO_ID, checkHistory: true, expected: 'a' });
    if (req.op !== 'restoreUndo') continue;
    expect(req).toMatchObject({ expected: 'a', token: 'undo-a' });
    expect(req.changes).toMatchObject({ 'drpg-misc': '{"state":{"turnCount":4999}}', 'drpg-npc': null });
    expect(req.changes).not.toHaveProperty(TURN_POINT_KEY);
    expect(req.changes).not.toHaveProperty('drpg-settings');
    expect(req.changes).not.toHaveProperty('drpg-variable-mode');
  }
});

it('空回退点不覆盖当前对话，失效令牌允许重试，成功后直到刷新阻止旧消息写回', async () => {
  const { messages } = await chat.openConversation(true);
  state = 'empty';
  expect(await save.loadSlot(save.UNDO_ID)).toBe(false);
  state = 'stale';
  await expect(save.loadSlot(save.UNDO_ID)).rejects.toThrow('版本已过期');
  expect(reload).not.toHaveBeenCalled();
  expect(await chat.currentChatRows()).toBe(messages);
  state = 'ready';
  expect(await save.loadSlot(save.UNDO_ID)).toBe(true);
  expect(reload).toHaveBeenCalledOnce();
  await chat.putChanged([{ id: 1, role: 'user', content: '迟到消息' }]);
  expect(calls.filter(r => r.op !== 'statePatch').map(r => r.op))
    .toEqual(['messageWindow', 'slotUndoHead', 'slotUndoHead', 'restoreUndo', 'slotUndoHead', 'restoreUndo']);
  const restore = calls.at(-1) as Extract<SqlRequest, { op: 'restoreUndo' }>;
  expect(restore).toMatchObject({ expected: 'a', token: 'undo-a' });
  expect(restore.changes['drpg-misc']).toContain('4999');
  expect(restore.changes).not.toHaveProperty('drpg-settings');
});

it.each(['slot_test', 'branch_123', 'autosnap_123'])('万楼切换 %s 只传状态，目标消失或变化后原分页仍可用', async id => {
  const { messages } = await chat.openConversation(true);
  state = 'empty';
  expect(await save.loadSlot(id)).toBe(false);
  state = 'stale';
  await expect(save.loadSlot(id)).rejects.toThrow('版本已过期');
  expect(reload).not.toHaveBeenCalled();
  expect(await chat.currentChatRows()).toBe(messages);
  state = 'ready';
  expect(await save.loadSlot(id)).toBe(true);
  expect(reload).toHaveBeenCalledOnce();
  expect(calls.filter(r => r.op !== 'statePatch').map(r => r.op))
    .toEqual(['messageWindow', 'slotRestoreHead', 'slotRestoreHead', 'restoreSlot', 'slotRestoreHead', 'restoreSlot']);
  expect(calls.at(-1)).toEqual({ op: 'restoreSlot', id, token: 'branch-a', expected: 'a', changes: expect.any(Object) });
});

it('旧版额外保存的完整进度作为普通存档列出，回退点和滚动档仍单独管理', async () => {
  const metas = ['slot_test', 'branch_1', save.UNDO_ID, 'autosnap_123'].map((id, updatedAt) => ({ id, updatedAt }));
  send.mockImplementationOnce(async () => new TextEncoder().encode(JSON.stringify(metas)).buffer);
  expect((await save.listSlots()).map(slot => slot.id)).toEqual(['branch_1', 'slot_test']);
  expect(calls.some(r => r.op === 'slotDelete')).toBe(false);
});

it('单独提取角色时只请求存档状态，角色不存在不读取历史', async () => {
  expect(await save.extractPlayerFromSlot('slot_test')).toBeNull();
  expect(calls.filter(r => r.op !== 'statePatch')).toEqual([{ op: 'slotRestoreHead', id: 'slot_test' }]);
});

it('改名只提交指定字段，不读取消息和嵌入回退点', async () => {
  await save.renameSlot('slot_test', '新存档');
  await save.renameSlot('slot_test', '  ');
  expect(calls.filter(r => r.op !== 'statePatch')).toEqual([
    { op: 'slotEditMeta', id: 'slot_test', name: '新存档', updatedAt: expect.any(Number) },
  ]);
});

it('附带图片的旧回退点仍恢复全部存档域', async () => {
  await chat.openConversation(true);
  state = 'legacy';
  expect(await save.loadSlot(save.UNDO_ID)).toBe(true);
  expect(calls.filter(r => r.op !== 'statePatch').map(r => r.op)).toEqual(['messageWindow', 'slotUndoHead', 'slotGet', 'restore']);
  expect(calls.at(-1)).toMatchObject({ keepUndo: true, images: {}, messages: [rows[0]] });
});
