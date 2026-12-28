import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { createStore } from 'zustand/vanilla';
import { clearSave, loadSave, writeSave } from '../utils/save';
import {
  debouncedLocalStorage, decompressMaybe, flushPersistWrites, lzLocalStorage, migrateCompressLegacy,
} from '../systems/compressedStorage';
import { isDesktop } from './index';
import { flushGameStorage, gameStorage, hydrateGameStorage } from './gameStorage';
import { activeStorageKeys, persist } from './persist';
import { gameStorageKeys } from './storageKeys';

// 走真实的内存镜像和二进制请求编码，仅替代桌面宿主。
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => new TextEncoder().encode('null').buffer) }));
vi.mock('./index', () => ({ isDesktop: vi.fn(() => true) }));

beforeAll(() => hydrateGameStorage({}));

afterEach(async () => {
  flushPersistWrites();
  vi.mocked(isDesktop).mockReturnValue(true);
  localStorage.clear();
  gameStorage.clear();
  await flushGameStorage();
  vi.clearAllMocks();
});

type TestState = { turn: number; temporary: boolean };
const makeStore = () => createStore<TestState>()(
  persist((): TestState => ({ turn: 0, temporary: false }), {
    name: 'drpg-calendar',
    version: 2,
    partialize: ({ turn }) => ({ turn }),
  }),
);

describe('游戏状态持久化', () => {
  it('桌面启动优先加载游戏存储，保留版本与 partialize 规则', () => {
    const old = '{"state":{"turn":1},"version":2}';
    localStorage.setItem('drpg-calendar', old);
    gameStorage.setItem('drpg-calendar', '{"state":{"turn":3},"version":2}');
    const store = makeStore();
    expect(store.getState().turn).toBe(3);
    store.setState({ turn: 4, temporary: true });
    expect(JSON.parse(gameStorage.getItem('drpg-calendar')!)).toEqual({ state: { turn: 4 }, version: 2 });
    store.persist.clearStorage();
    expect(gameStorage.getItem('drpg-calendar')).toBeNull();
    expect(localStorage.getItem('drpg-calendar')).toBe(old);
  });

  it('快照先合并压缩和普通写入，仅收入游戏白名单', async () => {
    const { captureEvoSnapshot, useSnapshots, snapState } = await import('../store/snapshotStore');
    const json = JSON.stringify({ state: { name: '旧记录'.repeat(200) } });
    localStorage.setItem('drpg-misc', '旧副本');
    gameStorage.setItem('drpg-chat-token', 'skip');
    gameStorage.setItem('drpg-misc', json);
    migrateCompressLegacy(['drpg-misc']);
    expect(gameStorage.getItem('drpg-misc')).toMatch(/^LZ/);
    expect(lzLocalStorage.getItem('drpg-misc')).toBe(json);
    lzLocalStorage.setItem('drpg-misc', '{"state":{"turn":2}}');
    debouncedLocalStorage.setItem('drpg-items', json);
    captureEvoSnapshot(2);
    const snap = useSnapshots.getState().latest()!;
    expect(decompressMaybe(snap.stores['drpg-misc'])).toBe('{"state":{"turn":2}}');
    expect(snapState(snap, 'drpg-misc')).toEqual({ turn: 2 });
    expect(snap.stores['drpg-items']).toBe(json);
    expect(snap.stores['drpg-chat-token']).toBeUndefined();
    await flushGameStorage();
    const [command, payload] = vi.mocked(invoke).mock.calls[0];
    expect(command).toBe('storage_request');
    const patch = JSON.parse(new TextDecoder().decode(payload as Uint8Array));
    expect(patch.op).toBe('statePatch');
    // 首次尚未写入的变量只在演化快照中有初始基线。拍快照不能让它变成一笔桌面写入。
    const { 'drpg-variables': baseline, ...stored } = snap.stores;
    const { DEFAULT_VARIABLES } = await import('../store/variableStore');
    expect(JSON.parse(baseline)).toEqual({ state: { variables: DEFAULT_VARIABLES }, version: 0 });
    expect(patch.changes).not.toHaveProperty('drpg-variables');
    expect(patch.changes).toMatchObject(stored);
    expect(patch.changes).not.toHaveProperty('drpg-chat-token');
    expect(localStorage.getItem('drpg-misc')).toBe('旧副本');
    expect(localStorage.getItem('drpg-items')).toBeNull();
  });

  it('主角自定义 v1 存档在桌面读写及清除时不影响旧副本', () => {
    localStorage.setItem('zhushen-save-v1', '旧副本');
    const player = { hp: 88, maxHp: 100, mp: 50, maxMp: 50, atk: 18, def: 6, san: 100, maxSan: 100, points: 0, cleared: [] };
    writeSave(player, { level: 2 });
    expect(loadSave()).toEqual({ version: 1, player, enhanceLevels: { level: 2 } });
    clearSave();
    expect(loadSave()).toBeNull();
    expect(localStorage.getItem('zhushen-save-v1')).toBe('旧副本');
  });

  it('网页默认 persist 继续使用浏览器存储', () => {
    vi.mocked(isDesktop).mockReturnValue(false);
    makeStore().setState({ turn: 7 });
    expect(makeStore().getState().turn).toBe(7);
    expect(activeStorageKeys()).toContain('drpg-calendar');
    expect(localStorage.getItem('drpg-calendar')).toContain('"turn":7');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('固定白名单排除独立事件核心及登录、聊天身份', () => {
    expect(new Set(gameStorageKeys).size).toBe(gameStorageKeys.length);
    for (const key of ['drpg-wallet', 'drpg-npc-core', 'drpg-items-core', 'drpg-chat-token', 'drpg-cloud-user', 'drpg-cloud-token']) {
      expect(gameStorageKeys).not.toContain(key);
    }
  });
});
