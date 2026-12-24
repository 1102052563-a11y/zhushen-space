import { afterEach, expect, it, vi } from 'vitest';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { createDraft, resolveCreation } from './characterCreation';
import type { ChatMessage } from './chatMessage';
import { createCreationActions } from './creationActions';
import * as saveManager from './saveManager';
import { TurnManager } from './turnManager';

const hero = resolveCreation({ ...createDraft(), name: '新角色' });
const previous = [{ id: 6, role: 'user', content: '上一局行动' }] satisfies ChatMessage[];
const defaults = useSettings.getState();
const offline = useMp.getState();

afterEach(() => {
  vi.restoreAllMocks();
  useMp.setState(offline, true);
  useSettings.setState(defaults, true);
  usePlayer.setState(usePlayer.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  localStorage.clear();
});

function setup() {
  useSettings.setState({ customOpening: '开始 ${name}' });
  usePlayer.getState().setProfile({ name: '旧角色' });
  const clear = vi.spyOn(saveManager, 'clearProgress').mockResolvedValue(undefined);
  const messagesRef = { current: previous as ChatMessage[] };
  const state = { turnCountRef: { current: 3 }, lastUserInputRef: { current: '上一局行动' }, invalidateReplay: vi.fn() };
  const turns = new TurnManager();
  const ctx = {
    turns, state, messagesRef, msgId: { current: 6 },
    hydrated: vi.fn(() => true), pending: vi.fn(() => false),
    ensureFull: vi.fn(async () => true),
    saves: { beforeChange: vi.fn(async () => true), reset: vi.fn() },
    resetSession: vi.fn(), enter: vi.fn(), setGenError: vi.fn(),
    setMessages: vi.fn((rows: ChatMessage[]) => { messagesRef.current = rows; }),
    callApi: vi.fn(async () => {}),
  };
  const actions = createCreationActions(ctx);
  function unchanged() {
    expect(ctx.resetSession).not.toHaveBeenCalled();
    expect(ctx.saves.reset).not.toHaveBeenCalled();
    expect(ctx.enter).not.toHaveBeenCalled();
    expect(ctx.callApi).not.toHaveBeenCalled();
    expect(ctx.setMessages).not.toHaveBeenCalled();
    expect(usePlayer.getState().profile.name).toBe('旧角色');
    expect(turns.busy).toBe(false);
  }
  return { ...ctx, ...actions, clear, unchanged };
}

it('同一回合锁覆盖展开对话、建档到开局回复，连续确认只开一局', async () => {
  const c = setup();
  const start = c.confirmCreation(hero);
  await expect(c.confirmCreation(hero)).rejects.toThrow('当前操作');
  await start;
  expect(c.ensureFull).toHaveBeenCalledOnce();
  expect(c.saves.beforeChange).toHaveBeenCalledBefore(c.clear);
  expect(c.clear).toHaveBeenCalledExactlyOnceWith();
  expect(c.clear).toHaveBeenCalledBefore(c.resetSession);
  expect(c.saves.reset).toHaveBeenCalledOnce();
  expect(c.state.invalidateReplay).toHaveBeenCalledOnce();
  expect(c.state.turnCountRef.current).toBe(0);
  expect(c.msgId.current).toBe(1);
  expect(c.messagesRef.current).toEqual([{ id: 1, role: 'user', content: '开始 新角色' }]);
  expect(c.setMessages).toHaveBeenCalledBefore(c.callApi);
  expect(c.callApi).toHaveBeenCalledExactlyOnceWith('开始 新角色', [], { anchorId: 1 });
  expect(usePlayer.getState().profile.name).toBe('新角色');
});

it('历史未读完、存在待恢复正文或无法展开长对话时不触发归档', async () => {
  const c = setup();
  c.hydrated.mockReturnValueOnce(false);
  await expect(c.confirmCreation(hero)).rejects.toThrow('读取');
  c.pending.mockReturnValueOnce(true);
  await expect(c.confirmCreation(hero)).rejects.toThrow('恢复');
  c.ensureFull.mockResolvedValueOnce(false);
  await expect(c.confirmCreation(hero)).rejects.toThrow('完整读取');
  expect(c.clear).not.toHaveBeenCalled();
  expect(c.saves.beforeChange).not.toHaveBeenCalled();
  c.unchanged();
});

it('空开场白和旧模板的错误字段在清理旧档前发现', async () => {
  const c = setup();
  useSettings.setState({ customOpening: '${talentEffect}' });
  await expect(c.confirmCreation(hero)).rejects.toThrow('开场白');
  useSettings.setState({ customOpening: '' });
  await expect(c.confirmCreation({ ...hero, companions: [{ name: { id: 1 } }] })).rejects.toThrow('随行人物');
  expect(c.clear).not.toHaveBeenCalled();
  c.unchanged();
});

it('写入失败保留草稿和旧会话，重试成功才撤销上一局的恢复标记', async () => {
  const c = setup();
  c.turns.beginTurn(3, 6);
  c.saves.beforeChange.mockResolvedValueOnce(false);
  await expect(c.confirmCreation(hero)).rejects.toThrow('上一局尚未保存');
  expect(c.clear).not.toHaveBeenCalled();
  c.clear.mockRejectedValueOnce(Error('归档失败'));
  await expect(c.confirmCreation(hero)).rejects.toThrow('归档失败');
  c.unchanged();
  expect(c.messagesRef.current).toBe(previous);
  expect(c.turns.snapshot().unfinished).toMatchObject({ turn: 3, inputId: 6 });
  await c.confirmCreation(hero);
  expect(c.turns.snapshot().unfinished).toBeUndefined();
  expect(c.callApi).toHaveBeenCalledOnce();
});

it.each(['对话已修改', '加入联机', '已停止', '回合已变化'] as const)('等待存档时%s，不能清除旧会话', async reason => {
  const c = setup();
  c.saves.beforeChange.mockImplementation(async () => {
    if (reason === '对话已修改') c.messagesRef.current = [...previous];
    if (reason === '加入联机') useMp.setState({ status: 'connected' });
    if (reason === '已停止') c.turns.stopAll();
    if (reason === '回合已变化') c.state.turnCountRef.current++;
    return true;
  });
  await expect(c.confirmCreation(hero)).rejects.toThrow(/进度已变化|联机/);
  expect(c.clear).not.toHaveBeenCalled();
  c.unchanged();
});

function interrupted() {
  const c = setup();
  const opening: ChatMessage = { id: 1, role: 'user', content: '开局显示', raw: '开局原文' };
  c.messagesRef.current = [opening, { id: 2, role: 'assistant', content: '片段' }];
  c.turns.beginTurn(1, 1);
  c.state.turnCountRef.current = 1;
  return { ...c, opening };
}

it('重试只重发一次最初的开场白，不重建角色、不再开一回合', async () => {
  const c = interrupted();
  await Promise.all([c.retryOpening(), c.retryOpening()]);
  expect(c.clear).not.toHaveBeenCalled();
  expect(c.saves.reset).not.toHaveBeenCalled();
  expect(c.messagesRef.current).toEqual([c.opening]);
  expect(c.callApi).toHaveBeenCalledExactlyOnceWith('开局原文', [], { anchorId: 1, retryOpening: true });
  expect(c.state.turnCountRef.current).toBe(1);
});

it('重试期间同一楼层发生修改或存储出错，保留原预览并提示错误', async () => {
  const c = interrupted();
  c.saves.beforeChange.mockImplementationOnce(async () => {
    c.messagesRef.current = [{ ...c.opening, content: '已修改' }, c.messagesRef.current[1]];
    return true;
  });
  await c.retryOpening();
  c.saves.beforeChange.mockRejectedValueOnce(Error('存储出错'));
  await c.retryOpening();
  expect(c.setGenError).toHaveBeenCalledWith(expect.stringContaining('存储出错'));
  expect(c.messagesRef.current).toHaveLength(2);
  expect(c.turns.snapshot().unfinished).toMatchObject({ turn: 1, inputId: 1 });
  c.unchanged();
});
