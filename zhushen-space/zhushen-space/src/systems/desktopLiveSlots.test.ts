import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SqlRequest } from '../platform/sqlite';
import type { SaveSlot } from './saveManager';

const send = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: send, isTauri: () => true }));
vi.mock('../platform', () => ({ isDesktop: () => true, hasSameOriginPages: () => false }));

const rows = Array.from({ length: 10000 }, (_, i) => ({
  id: i + 1, role: i % 2 ? 'assistant' : 'user', content: '第' + (i + 1) + '楼',
}));
const calls: SqlRequest[] = [];
const reload = vi.fn();
let state: 'ready' | 'stale' | 'empty' | 'legacy';
let save: typeof import('./saveManager');
let chat: typeof import('./chatDb');

beforeEach(async () => {
  vi.resetModules();
  reload.mockReset();
  vi.stubGlobal('location', { reload });
  calls.length = 0;
  state = 'ready';
  const stores = { 'drpg-misc': '{"state":{"turnCount":4999}}', 'drpg-settings': '{"state":{"historyLimit":1},"version":0}' };
  send.mockImplementation(async (_: string, bytes: Uint8Array) => {
    const req: SqlRequest = JSON.parse(new TextDecoder().decode(bytes));
    calls.push(req);
    const reply = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).buffer;
    switch (req.op) {
      case 'messageWindow':
        return reply({
          rows: rows.slice(-req.limit), start: rows.length - req.limit, userCount: 5000,
          version: state === 'stale' ? 'b' : 'a', total: rows.length,
        });
      case 'messages': return reply({ rows, next: null });
      case 'archive': return reply({ rows: [], next: null });
      case 'slotMeta': return reply([{ id: 'autosave', createdAt: 123 }]);
      case 'slotKeys': return reply([]);
      case 'slotUndoHead': return reply({ stores, token: 'undo-a', hasChat: state !== 'empty', legacy: state === 'legacy' });
      case 'slotRestoreHead': return reply(state === 'empty' ? null : { stores, token: 'branch-a' });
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
}, 20000);

afterEach(async () => {
  (await import('./compressedStorage')).resumePersistWrites();
  await (await import('../platform/gameStorage')).flushGameStorage();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('一万楼手动档、回退点、支线和自动快照只传状态与预览，回退点按槽类型嵌入', async () => {
  const { messages } = await chat.openConversation(true);
  const branch = { origin: 'rollback', parentMsgId: 9998 } as const;
  const manual = await save.saveSlot(null, '当前', messages);
  await save.saveSlot(save.UNDO_ID, '回退点', messages, false);
  const branchId = await save.saveBranchPoint(messages, branch);
  await save.autoSaveSlot(messages);
  await save.bumpAutoSave();
  const puts = calls.flatMap(req => req.op === 'slotPutLive' ? [req] : []);
  expect(puts.map(r => r.embedUndo)).toEqual([true, false, true, true, false, true]);
  const slots = puts.map(r => r.slot as SaveSlot);
  expect(slots.map(s => s.id)).toEqual([manual, save.UNDO_ID, branchId, 'autosave', expect.stringMatching(/^autosnap_/), 'autosave']);
  for (const req of puts) {
    expect(req).toMatchObject({ expected: 'a', slot: { tipMsgId: 10000, preview: { lastText: '第10000楼' }, data: { messages: [] } } });
    expect((req.slot as SaveSlot).data.undo).toBeUndefined();
  }
  expect(slots[0].data.images).toBeDefined();
  expect(slots[2].branch).toEqual(branch);
  expect(slots[3].createdAt).toBe(123);
  expect(calls.filter(r => ['slotGet', 'slotPut', 'messages', 'storyImage'].includes(r.op))).toEqual([]);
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

it('恢复最旧支线前保存当前进度，不会提前裁掉目标或收藏', async () => {
  const metas = Array.from({ length: save.BRANCH_KEEP + 2 }, (_, n) => ({
    id: 'branch_' + n, updatedAt: n, branch: { pinned: n === 1 },
  }));
  send.mockImplementationOnce(async () => new TextEncoder().encode(JSON.stringify(metas)).buffer);
  await save.pruneBranchPoints('branch_0');
  expect(calls.filter(r => r.op === 'slotDelete')).toEqual([{ op: 'slotDelete', id: 'branch_2' }]);
});

it('单独提取角色时只请求存档状态，角色不存在不读取历史', async () => {
  expect(await save.extractPlayerFromSlot('slot_test')).toBeNull();
  expect(calls.filter(r => r.op !== 'statePatch')).toEqual([{ op: 'slotRestoreHead', id: 'slot_test' }]);
});

it('收藏和改名只提交指定字段，不读取消息和嵌入回退点', async () => {
  await save.setBranchPinned('branch_1', true);
  await save.setBranchPinned('branch_1', false);
  await save.renameBranchPoint('branch_1', '  原点  ');
  await save.renameSlot('slot_test', '新存档');
  await save.renameSlot('slot_test', '  ');
  expect(calls.filter(r => r.op !== 'statePatch')).toEqual([
    { op: 'slotEditMeta', id: 'branch_1', pinned: true },
    { op: 'slotEditMeta', id: 'branch_1', pinned: false },
    { op: 'slotEditMeta', id: 'branch_1', name: '原点' },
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
