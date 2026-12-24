import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TurnManager } from './turnManager';
import { createConversationClear } from './clearConversation';
import type { ChatMessage } from './chatMessage';

const service = vi.hoisted(() => ({
  desktop: vi.fn(), sqlite: vi.fn(), web: vi.fn(), save: vi.fn(), read: vi.fn(), version: vi.fn(),
}));
vi.mock('../platform', () => ({ isDesktop: service.desktop }));
vi.mock('../platform/sqlite', () => ({ sqlite: service.sqlite }));
vi.mock('./saveManager', () => ({ UNDO_ID: 'undo-point', saveSlot: service.save }));
vi.mock('./chatDb', () => ({
  commitChatRestore: (_rows: unknown[], write: () => Promise<void>) => write(),
  committedChatVersion: service.version,
}));
vi.mock('./messageWindow', () => ({ readMessageWindow: service.read, WINDOW_SIZE: 96 }));
vi.mock('./webRestore', () => ({ clearWebConversation: service.web, WebRestoreIncomplete: class extends Error {} }));

const rows: ChatMessage[] = [{ id: 9999, role: 'user', content: '举灯' }, { id: 10000, role: 'assistant', content: '海船入港' }];
const page = { start: 9998, total: 10000, version: '原档', rows };

function setup(paged = true) {
  const current = vi.fn(() => true);
  const installEmpty = vi.fn();
  const ctx = {
    conversation: {
      page: paged ? page : undefined, messages: rows, ready: true, dirtyTail: false, sending: false, expanding: false,
      captureClear: () => ({ current, installEmpty }),
    },
    turns: new TurnManager(), saves: { beforeChange: vi.fn(async () => true), reset: vi.fn() },
    blocked: false, pending: vi.fn(() => false), turn: 38, currentTurn: vi.fn(() => 38), reset: vi.fn(),
  };
  const action = createConversationClear(ctx);
  return { ...ctx, ...action, current, installEmpty, ctx };
}

beforeEach(() => {
  vi.resetAllMocks();
  service.save.mockResolvedValue('slot_恢复档');
  service.sqlite.mockResolvedValue(undefined);
  service.web.mockResolvedValue(undefined);
  service.desktop.mockReturnValue(false);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => { vi.restoreAllMocks(); });

it('万楼分页直接按已提交版本备份，成功后才替换视图', async () => {
  const s = setup();
  service.web.mockImplementation(async () => { expect(s.installEmpty).not.toHaveBeenCalled(); });
  await expect(s.handleClearConversation()).resolves.toBe(true);
  expect(service.save).toHaveBeenCalledWith(null, '清空对话前 · 第 38 回合', rows);
  expect(service.web).toHaveBeenCalledWith('slot_恢复档', 'undo-point', page, expect.any(Function));
  expect(service.read).not.toHaveBeenCalled();
  expect(s.installEmpty).toHaveBeenCalledOnce();
  expect(s.reset).toHaveBeenCalledOnce();
  expect(s.saves.reset).toHaveBeenCalledOnce();
});

it('桌面版只用一笔事务清空对话与回退点，不改世界状态、图库及归档', async () => {
  service.desktop.mockReturnValue(true);
  const s = setup();
  await s.handleClearConversation();
  expect(service.sqlite).toHaveBeenCalledExactlyOnceWith({ op: 'restore', messages: [], keepUndo: false, changes: {} });
  expect(service.web).not.toHaveBeenCalled();
});

it('清空失败保留原视图与回退状态，同一次确认重试沿用已保存的恢复档', async () => {
  const s = setup();
  service.web.mockRejectedValueOnce(Error('写入失败'));
  await expect(s.handleClearConversation()).rejects.toThrow('原记录已保留');
  expect(s.reset).not.toHaveBeenCalled();
  expect(s.installEmpty).not.toHaveBeenCalled();
  expect(s.saves.reset).not.toHaveBeenCalled();
  await s.handleClearConversation();
  expect(service.save.mock.calls.map(call => call[0])).toEqual([null, 'slot_恢复档']);
});

it('存档屏障失败或备份中止不能提交清空', async () => {
  const s = setup();
  s.saves.beforeChange.mockResolvedValueOnce(false);
  await expect(s.handleClearConversation()).rejects.toThrow('完成本回合存档');
  service.save.mockRejectedValueOnce(Error('配额'));
  await expect(s.handleClearConversation()).rejects.toThrow('恢复档保存失败');
  expect(service.web).not.toHaveBeenCalled();
  expect(s.installEmpty).not.toHaveBeenCalled();
});

it('锁住并发点击，备份完成时对话、回合或联机状态变化都不得清空', async () => {
  for (const reason of ['conversation', 'turn', 'network']) {
    const s = setup();
    let complete!: (slot: string) => void;
    service.save.mockReturnValueOnce(new Promise<string>(resolve => { complete = resolve; }));
    const pending = s.handleClearConversation();
    await Promise.resolve();
    await expect(s.handleClearConversation()).rejects.toThrow('结束当前操作');
    if (reason === 'conversation') s.current.mockReturnValue(false);
    if (reason === 'turn') s.currentTurn.mockReturnValue(39);
    if (reason === 'network') s.pending.mockReturnValue(true);
    complete('slot_备份');
    await expect(pending).rejects.toThrow('已变化');
    expect(service.web).not.toHaveBeenCalled();
    expect(s.turns.busy).toBe(false);
  }
});

it('短档请求本页原版本，不能接受其他标签页改过的同编号正文', async () => {
  const s = setup(false);
  service.version.mockReturnValue('本页版本');
  service.read.mockRejectedValueOnce(Error('对话版本已变化'));
  await expect(s.handleClearConversation()).rejects.toThrow('版本已变化');
  expect(service.read).toHaveBeenCalledWith({ expected: '本页版本', limit: 1, countUsers: false });
  expect(service.save).not.toHaveBeenCalled();
});

it('旧库无版本时逐楼核对，即使总数与末楼相同也不清空已变更的进度', async () => {
  const s = setup(false);
  service.read.mockResolvedValueOnce({ version: '新版本', total: 2, rows: [{ ...rows[0], content: '另一份行动' }, rows[1]] });
  await expect(s.handleClearConversation()).rejects.toThrow('已变化');
  expect(service.save).not.toHaveBeenCalled();
});

it('阅读尚未完成、末页在写、确认暂停时不允许开始清空', () => {
  for (const field of ['ready', 'dirtyTail', 'sending', 'expanding'] as const) {
    const { ctx } = setup();
    ctx.conversation[field] = field !== 'ready';
    expect(createConversationClear(ctx).clearBlocked).toBe(true);
  }
});
