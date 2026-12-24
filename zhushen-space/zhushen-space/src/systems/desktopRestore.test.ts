import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { SqlRequest } from '../platform/sqlite';
import { flushGameStorage, gameStorage, hydrateGameStorage } from '../platform/gameStorage';
import { compressWithMark, decompressMaybe, flushPersistWrites, resumePersistWrites } from './compressedStorage';

const send = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: send, isTauri: () => true }));
vi.mock('../platform', () => ({ isDesktop: () => true, hasSameOriginPages: () => false }));

const reload = vi.fn();
const state = (turn: number, apiKey: string) => compressWithMark(JSON.stringify({
  state: { turnCount: turn, miscApi: { apiKey } }, version: 0,
}));
const slot = {
  id: 'slot_test',
  data: {
    stores: { 'drpg-misc': state(5, '旧配置'), 'drpg-settings': '{}',
      'drpg-variable-mode': '{"state":{"mode":"mvu"},"version":0}',
      'drpg-plugin-chat': 'game-00112233445566778899aabbccddeeff' },
    messages: [{ id: 1, content: '目标楼层', images: [{ url: 'lunhui-img:v1:story' }] }],
    images: { player: 'data:image/png;base64,YWJj' },
    narrativeArchive: [{ role: 'user', content: '上一个世界' }],
    undo: { stores: { 'drpg-misc': state(4, '') }, messages: [{ id: 1, content: '回退楼层', inputImages: ['lunhui-img:v1:undo'] }] },
  },
};
const calls: SqlRequest[] = [];
let blocked = true;
let saveManager: typeof import('./saveManager');

// 首次导入会初始化所有存档相关 store，须先载入游戏状态并安装本机通信模拟。
beforeAll(async () => {
  vi.stubGlobal('location', { reload });
  hydrateGameStorage({
    'drpg-misc': state(1, '本机配置'),
    'drpg-plugin-chat': 'game-ffeeddccbbaa99887766554433221100',
  });
  send.mockImplementation(async (_: string, body: Uint8Array) => {
    const req = JSON.parse(new TextDecoder().decode(body)) as SqlRequest;
    calls.push(req);
    if (blocked && req.op === 'restoreSlot') throw new Error('磁盘空间不足');
    return new TextEncoder().encode(JSON.stringify(req.op === 'slotRestoreHead'
      ? { stores: req.id === 'slot_legacy' ? {} : slot.data.stores, token: 'native-slot' } : null)).buffer;
  });
  saveManager = await import('./saveManager');
}, 30_000);

afterEach(() => {
  resumePersistWrites();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('切档失败保持原进度可写，重试一次提交对话、归档、回退点和状态，再刷新', async () => {
  const { loadSlot } = saveManager;
  const { putChanged } = await import('./chatDb');
  await expect(loadSlot(slot.id)).rejects.toThrow('磁盘空间不足');
  expect(reload).not.toHaveBeenCalled();
  gameStorage.setItem('drpg-misc', state(2, '本机配置'));
  await putChanged([{ id: 4, role: 'assistant', content: '失败后继续' }]);
  flushPersistWrites();
  await flushGameStorage();
  expect(calls.some(req => req.op === 'messagesPatch')).toBe(true);
  // 缺失整个杂项快照时，不能把上一局回合数带入旧档。提交失败也不能改动当前进度。
  await expect(loadSlot('slot_legacy')).rejects.toThrow('磁盘空间不足');
  const legacy = calls.at(-1);
  if (legacy?.op !== 'restoreSlot') throw new Error('旧档未进入切档事务');
  expect(legacy.changes['drpg-plugin-chat']).toMatch(/^legacy-/);
  expect(legacy.changes['drpg-variable-mode']).toBeNull();
  expect(gameStorage.getItem('drpg-plugin-chat')).toBe('game-ffeeddccbbaa99887766554433221100');
  expect(JSON.parse(decompressMaybe(legacy.changes['drpg-misc'])!).state).toEqual({
    miscApi: { apiKey: '本机配置' },
  });
  expect(JSON.parse(decompressMaybe(gameStorage.getItem('drpg-misc'))!).state.turnCount).toBe(2);
  blocked = false;
  calls.length = 0;
  expect(await loadSlot(slot.id)).toBe(true);
  expect(reload).toHaveBeenCalledOnce();
  await putChanged([{ id: 6, role: 'assistant', content: '过期的响应' }]);
  expect(calls.map(r => r.op)).toEqual(['slotRestoreHead', 'restoreSlot']);
  expect(calls[0]).toEqual({ op: 'slotRestoreHead', id: slot.id });
  const restore = calls[1] as Extract<SqlRequest, { op: 'restoreSlot' }>;
  expect(restore).toEqual({ op: 'restoreSlot', id: slot.id, token: 'native-slot', changes: expect.any(Object) });
  expect(JSON.stringify(calls)).not.toMatch(/目标楼层|上一个世界|回退楼层|lunhui-img|data:image/);
  expect(restore.changes).not.toHaveProperty('drpg-settings');
  expect(restore.changes['drpg-variable-mode']).toBe(slot.data.stores['drpg-variable-mode']);
  expect(restore.changes['drpg-plugin-chat']).toBe(slot.data.stores['drpg-plugin-chat']);
  expect(JSON.parse(decompressMaybe(restore.changes['drpg-misc'])!).state).toEqual({
    turnCount: 5, miscApi: { apiKey: '本机配置' },
  });
});
