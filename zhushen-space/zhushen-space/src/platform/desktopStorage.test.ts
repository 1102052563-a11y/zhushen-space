import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlRequest } from './sqlite';

// 使用完整的前端调用链，仅在 WebView 边界替代 Tauri 和旧 IndexedDB。
const host = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => host);

function useHost(handle: (req: SqlRequest) => unknown) {
  const requests: SqlRequest[] = [];
  host.invoke.mockImplementation(async (command: string, body: Uint8Array) => {
    expect(command).toBe('storage_request');
    expect(body).toBeInstanceOf(Uint8Array);
    const req = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    requests.push(req);
    const reply = await handle(req);
    return new TextEncoder().encode(JSON.stringify(reply ?? null)).buffer;
  });
  return requests;
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

const slots = [{ id: 'autosave', name: '自动存档' }, { id: 'slot_1', name: '第二章 🌌' }];
const messages = [{ id: 3, role: 'user', content: '出发' }];
const archive = [{ seq: 7, role: 'assistant', content: '上一世界' }];

function legacyIdb(failTable?: string) {
  const open = vi.fn((name: string) => {
    const db = {
      close: vi.fn(),
      objectStoreNames: { contains: () => true },
      transaction(names: string | string[], mode: string) {
        expect(mode).toBe('readonly');
        const tx = {
          error: new Error('旧库读取失败'),
          onabort: () => {}, oncomplete: () => {},
          objectStore: (table: string) => ({
            getAllKeys: () => ({ result: slots.map((s) => s.id) }),
            get: (id: string) => ({ result: slots.find((s) => s.id === id) }),
            getAll: () => ({ result: table === 'messages' ? messages : archive }),
          }),
        };
        queueMicrotask(() => failTable && [names].flat().includes(failTable) ? tx.onabort() : tx.oncomplete());
        return tx;
      },
    };
    const req = { result: db, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    expect(['drpg-chat', 'drpg-archive']).toContain(name);
    return req;
  });
  vi.stubGlobal('indexedDB', { open });
  return open;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  host.isTauri.mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('桌面存储启动', () => {
  it.each([
    [0, false, { hasChat: false }],
    [10000, false, { hasChat: true }],
    [0, true, undefined],
    [10000, true, undefined],
    [10000, undefined, undefined],
    [-1, false, undefined],
  ] as const)('封面按数量 %s 和待恢复状态 %s 决定是否延迟启动', async (messages, hasPendingTurn, menu) => {
    const calls = useHost(req => req.op === 'info' ? { migrated: true, messages, hasPendingTurn } : {});
    const { prepareDesktopStorage } = await import('./desktopStorage');
    expect(await prepareDesktopStorage(vi.fn())).toEqual(menu);
    expect(calls.map(req => req.op)).toEqual(['info', 'states']);
  });

  it('桌面已迁移存档通过一次提交合并旧剧情，完成后才允许读取，重开不重复', async () => {
    const states: Record<string, string> = {
      'drpg-tables': JSON.stringify({ state: { tables: { chronicle: { content: [[], [1, '雨夜', '北湾', '归还信物']] } } } }),
      'drpg-misc': JSON.stringify({ state: { turnCount: 7 } }),
      'drpg-dbadvance': JSON.stringify({ state: { enabled: true } }),
    };
    const calls = useHost(req => {
      if (req.op === 'info') return { migrated: true };
      if (req.op === 'states') return states;
      if (req.op === 'statePatch') {
        expect(req.changes).toEqual({ 'drpg-tables': null, 'drpg-dbadvance': null, 'drpg-misc': expect.any(String) });
        for (const [key, value] of Object.entries(req.changes)) {
          if (value === null) delete states[key];
          else states[key] = value;
        }
      }
    });
    const { prepareDesktopStorage } = await import('./desktopStorage');
    const { gameStorage } = await import('./gameStorage');
    await prepareDesktopStorage(vi.fn());
    expect(JSON.parse(gameStorage.getItem('drpg-misc')!).state).toMatchObject({
      turnCount: 7, smallSummaries: ['雨夜 · 北湾 · 归还信物'],
    });
    vi.resetModules();
    await (await import('./desktopStorage')).prepareDesktopStorage(vi.fn());
    expect(calls.map(r => r.op)).toEqual(['info', 'states', 'statePatch', 'info', 'states']);
  });

  it('首次迁移后按已提交的消息数量显示返回入口', async () => {
    legacyIdb();
    useHost(req => req.op === 'info' ? { migrated: false, messages: 0, hasPendingTurn: false } : {});
    const { prepareDesktopStorage } = await import('./desktopStorage');
    expect(await prepareDesktopStorage(vi.fn())).toEqual({ hasChat: true });
  });
  it('首次逐槽导入，只迁移游戏白名单，下一次启动从 SQLite 同步预加载', async () => {
    const open = legacyIdb();
    let migrated = false;
    const states: Record<string, string> = {
      'zhushen-save-v1': '{"player":{"hp":83}}', 'drpg-misc': 'LZ旧记录', 'drpg-account-vault': '道具',
    };
    for (const [key, value] of Object.entries(states)) localStorage.setItem(key, value);
    for (const key of ['drpg-cloud-token', 'drpg-chat-token', 'drpg-local-acct', 'drpg-wallet', 'drpg-unknown']) {
      localStorage.setItem(key, '不要导入');
    }
    const requests = useHost((req) => {
      if (req.op === 'info') return { migrated };
      if (req.op === 'migrationCommit') migrated = true;
      if (req.op === 'states') return { ...states, 'drpg-chat-token': '忽略此值' };
    });
    const { prepareDesktopStorage } = await import('./desktopStorage');
    const { gameStorage } = await import('./gameStorage');
    expect(() => gameStorage.getItem('drpg-misc')).toThrow('载入');
    await prepareDesktopStorage(vi.fn());
    expect(requests).toEqual([
      { op: 'info', startup: true }, { op: 'migrationBegin' },
      ...slots.map((slot) => ({ op: 'migrationSlot', slot })),
      { op: 'migrationCommit', slots: slots.length, messages, archive, states }, { op: 'states' },
    ]);
    expect(gameStorage.getItem('drpg-misc')).toBe('LZ旧记录');
    expect(gameStorage.getItem('drpg-chat-token')).toBe('不要导入');
    expect(localStorage.getItem('drpg-misc')).toBe('LZ旧记录');
    states['drpg-misc'] = 'LZ新的进度';
    vi.resetModules(); // 模拟一次整页重新加载，Rust 侧保留已迁移状态
    await (await import('./desktopStorage')).prepareDesktopStorage(vi.fn());
    expect(requests.slice(6)).toEqual([{ op: 'info', startup: true }, { op: 'states' }]);
    expect(open.mock.calls).toEqual([['drpg-archive'], ['drpg-chat']]);
    expect((await import('./gameStorage')).gameStorage.getItem('drpg-misc')).toBe('LZ新的进度');
  });

  it.each(['slots', 'archive'])('旧库 %s 表读取失败会回滚，原始副本仍在且可重试', async (table) => {
    legacyIdb(table);
    localStorage.setItem('drpg-misc', '原始副本');
    const requests = useHost((req) => {
      if (req.op === 'info') return { migrated: false };
      if (req.op === 'states') return { 'drpg-misc': '原始副本' };
    });
    const { prepareDesktopStorage } = await import('./desktopStorage');
    const { gameStorage } = await import('./gameStorage');
    await expect(prepareDesktopStorage(vi.fn())).rejects.toThrow('旧库读取失败');
    expect(requests.at(-1)).toEqual({ op: 'migrationRollback' });
    expect(requests.some((r) => r.op === 'migrationCommit' || r.op === 'states')).toBe(false);
    expect(localStorage.getItem('drpg-misc')).toBe('原始副本');
    expect(() => gameStorage.getItem('drpg-misc')).toThrow('载入');
    legacyIdb();
    await prepareDesktopStorage(vi.fn());
    expect(gameStorage.getItem('drpg-misc')).toBe('原始副本');
  });

  it('迁移提交失败后排队回滚，保留导致失败的原始错误', async () => {
    legacyIdb();
    const requests = useHost((req) => {
      if (req.op === 'info') return { migrated: false };
      if (req.op === 'migrationCommit') throw '磁盘空间不足';
      if (req.op === 'migrationRollback') throw '回滚失败';
    });
    const { prepareDesktopStorage } = await import('./desktopStorage');
    await expect(prepareDesktopStorage(vi.fn())).rejects.toThrow('磁盘空间不足');
    expect(requests.slice(-2).map((r) => r.op)).toEqual(['migrationCommit', 'migrationRollback']);
  });

  it('原生迁移已提交但回复丢失，重新启动以已提交标记为准，不重复导入旧副本', async () => {
    const opened = legacyIdb();
    localStorage.setItem('drpg-misc', '旧版状态');
    let committed: Extract<SqlRequest, { op: 'migrationCommit' }> | undefined;
    const requests = useHost(req => {
      if (req.op === 'info') return {
        migrated: !!committed, messages: committed?.messages.length ?? 0, hasPendingTurn: false,
      };
      if (req.op === 'migrationCommit') {
        committed = req;
        throw new Error('确认丢失');
      }
      if (req.op === 'states') return committed?.states;
    });
    await expect((await import('./desktopStorage')).prepareDesktopStorage(vi.fn())).rejects.toThrow('确认丢失');
    const before = (await import('./gameStorage')).gameStorage;
    expect(() => before.getItem('drpg-misc')).toThrow('载入');
    expect(committed).toEqual({
      op: 'migrationCommit', slots: 2, messages, archive, states: { 'drpg-misc': '旧版状态' },
    });
    expect(localStorage.getItem('drpg-misc')).toBe('旧版状态');
    vi.resetModules();
    localStorage.setItem('drpg-misc', '禁止覆盖新库');
    await expect((await import('./desktopStorage')).prepareDesktopStorage(vi.fn())).resolves.toEqual({ hasChat: true });
    expect((await import('./gameStorage')).gameStorage.getItem('drpg-misc')).toBe('旧版状态');
    expect(opened.mock.calls).toEqual([['drpg-archive'], ['drpg-chat']]);
    expect(requests.filter(req => req.op === 'migrationSlot')).toHaveLength(2);
    expect(requests.filter(req => req.op === 'migrationCommit')).toHaveLength(1);
    expect(requests.slice(-2).map(req => req.op)).toEqual(['info', 'states']);
  });
});

describe('备份和关闭时的最后一次写入', () => {
  it('关闭中新增的图片提交后才允许退出，重复关闭事件只处理一次', async () => {
    vi.stubGlobal('document', new EventTarget());
    const { gameStorage, hydrateGameStorage } = await import('./gameStorage');
    const { registerImageFlush } = await import('./images');
    const { installStorageLifecycle } = await import('./storageLifecycle');
    const entered = signal(), resume = signal(), closed = signal();
    const order: string[] = [];
    let dirty = false;
    registerImageFlush(async () => {
      if (dirty) order.push('image');
      dirty = false;
    }, () => dirty);
    host.invoke.mockImplementation(async (command: string, body: Uint8Array) => {
      if (command === 'enable_close_guard') return;
      if (command === 'finish_close') {
        order.push('closed');
        closed.resolve();
        return;
      }
      expect(command).toBe('storage_request');
      expect(JSON.parse(new TextDecoder().decode(body)).op).toBe('statePatch');
      entered.resolve();
      await resume.promise;
      order.push('state');
      return new TextEncoder().encode('null').buffer;
    });
    hydrateGameStorage({});
    await installStorageLifecycle();
    gameStorage.setItem('drpg-settings', 'close');
    window.dispatchEvent(new Event('lunhui:close'));
    await entered.promise;
    dirty = true;
    window.dispatchEvent(new Event('lunhui:close'));
    resume.resolve();
    await closed.promise;
    expect(order).toEqual(['state', 'image', 'closed']);
  });

  it('状态写入期间新增的对话写入若失败，备份会等待其重试成功', async () => {
    const { gameStorage, hydrateGameStorage } = await import('./gameStorage');
    const { putChanged, hasPendingChatWrites } = await import('../systems/chatDb');
    const { createFullBackup } = await import('../components/FullBackup');
    const entered = signal(), resume = signal();
    let attempts = 0;
    const calls = useHost(async req => {
      if (req.op === 'statePatch') {
        entered.resolve();
        await resume.promise;
      }
      if (req.op === 'messagesPatch' && ++attempts === 1) throw new Error('数据库忙');
      if (req.op === 'fullBackup') return { name: '含最后一条回复' };
    });
    hydrateGameStorage({});
    gameStorage.setItem('drpg-settings', 'save');
    const backup = createFullBackup();
    await entered.promise;
    const reply = { id: 12, role: 'assistant' as const, content: '最终回复' };
    const write = expect(putChanged([reply])).rejects.toThrow('数据库忙');
    expect(hasPendingChatWrites()).toBe(true);
    resume.resolve();
    await write;
    await expect(backup).resolves.toEqual({ name: '含最后一条回复' });
    expect(calls.map(req => req.op)).toEqual(['statePatch', 'messagesPatch', 'messagesPatch', 'fullBackup']);
    expect(calls[2]).toEqual({ op: 'messagesPatch', put: [reply], remove: [] });
    expect(hasPendingChatWrites()).toBe(false);
  });

  it('等待状态写入时追加的防抖修改也应落盘，晚到的写入失败会阻止备份，重试保留新值', async () => {
    vi.useFakeTimers();
    const { gameStorage, hydrateGameStorage } = await import('./gameStorage');
    const { lzLocalStorage, decompressMaybe } = await import('../systems/compressedStorage');
    const { scheduleWb, prepareLibrary } = await import('../systems/wbDb');
    const { createFullBackup } = await import('../components/FullBackup');
    const entered = signal(), resume = signal();
    const library = { worldBooks: [{ id: 'wb', name: '新世界书' }], textWorldBooks: [], textPresets: [] };
    const states: Record<string, string | null> = {};
    let writes = 0;
    const calls = useHost(async req => {
      if (req.op === 'library') {
        if (req.action === 'ready') return true;
        if (req.action === 'load') return { files: {}, data: {} };
        if (req.action === 'save') return {};
      }
      if (req.op === 'statePatch') {
        if (++writes === 1) {
          entered.resolve();
          await resume.promise;
        }
        if (writes === 2) throw new Error('空间不足');
        Object.assign(states, req.changes);
      }
      if (req.op === 'fullBackup') return { name: '已备份' };
    });
    hydrateGameStorage({});
    await prepareLibrary();
    gameStorage.setItem('drpg-settings', '先写设置');
    const saving = createFullBackup();
    await entered.promise;
    lzLocalStorage.setItem('drpg-misc', '后写状态');
    scheduleWb(library);
    resume.resolve();
    await expect(saving).rejects.toThrow('空间不足');
    expect(calls.some(r => r.op === 'fullBackup')).toBe(false);
    lzLocalStorage.setItem('drpg-misc', '重试前的新值');
    await expect(createFullBackup()).resolves.toEqual({ name: '已备份' });
    expect(calls.filter(r => r.op === 'library' && r.action === 'save')).toEqual([
      { op: 'library', action: 'save', payload: library },
    ]);
    expect(decompressMaybe(states['drpg-misc'])).toBe('重试前的新值');
    expect(calls.at(-1)).toEqual({ op: 'fullBackup' });
  });
});

describe('长对话分批传输', () => {
  it.each(['messages', 'archive'] as const)('%s 依游标读取，同一队列里的写入必须等待最后一页', async (op) => {
    const { sqlite, drainSqlite } = await import('./sqlite');
    const cursor = { start: '9007199254740993', changes: 11, external: 7 };
    const second = signal(), resume = signal();
    const requests = useHost(async (req) => {
      if (req.op !== op) return;
      if (!('cursor' in req)) return { rows: [{ content: '正文 🌌', images: ['图'] }], next: cursor };
      second.resolve();
      await resume.promise;
      return { rows: [{ content: '第二段' }], next: null };
    });
    const result = sqlite({ op });
    const write = sqlite({ op: 'messagesReplace', messages: [] });
    const closed = vi.fn();
    const flush = drainSqlite().then(closed);
    await second.promise;
    expect(requests).toEqual([{ op }, { op, cursor }]);
    expect(closed).not.toHaveBeenCalled();
    resume.resolve();
    expect(await result).toEqual([{ content: '正文 🌌', images: ['图'] }, { content: '第二段' }]);
    await Promise.all([write, flush]);
    expect(requests.map(r => r.op)).toEqual([op, op, 'messagesReplace']);
    expect(closed).toHaveBeenCalledOnce();
  });

  it('中途读取失败不发布半份历史，禁止空写覆盖，重试从头开始', async () => {
    const chat = await import('../systems/chatDb');
    const cursor = { start: '7', changes: 2, external: 0 };
    let failed = true;
    const requests = useHost((req) => {
      if (!('cursor' in req)) return { rows: messages, next: cursor };
      if (failed) throw '缺失图片';
      return { rows: [{ ...messages[0], id: 7 }], next: null };
    });
    await expect(chat.loadAll()).rejects.toThrow('缺失图片');
    await expect(chat.putChanged([])).rejects.toThrow('暂停');
    failed = false;
    const retry = await chat.loadAll();
    expect(retry.map(m => m.id)).toEqual([3, 7]);
    await chat.putChanged(retry);
    expect(requests).toEqual([
      { op: 'messages' }, { op: 'messages', cursor },
      { op: 'messages' }, { op: 'messages', cursor },
    ]);
  });

  it('主界面逐页使用图片引用，图库读取不污染增量写入基线', async () => {
    const chat = await import('../systems/chatDb');
    const cursor = { start: '7', changes: 2, external: 0 };
    const token = 'lunhui-img:v1:' + 'a'.repeat(32);
    const requests = useHost(req => {
      if (req.op !== 'messages') return;
      const url = req.deferImages ? token : 'data:image/png;base64,YWJj';
      if ('cursor' in req) return { rows: [{ ...messages[0], id: 7, inputImages: [url] }], next: null };
      return { rows: [{ ...messages[0], images: [{ url }] }], next: cursor };
    });
    const display = await chat.loadForDisplay();
    expect(display).toMatchObject([{ images: [{ url: token }] }, { inputImages: [token] }]);
    expect(await chat.loadAll()).toMatchObject([{ images: [{ url: 'data:image/png;base64,YWJj' }] }, { id: 7 }]);
    await chat.putChanged(display);
    expect(requests).toHaveLength(4);
    await chat.putChanged([{ ...display[0], content: '修改' }, display[1]]);
    expect(requests[4]).toMatchObject({ op: 'messagesPatch', put: [{ id: 3, content: '修改', images: [{ url: token }] }], remove: [] });
  });

  it('写入成功后按此次快照压缩配图与附件，回写界面短引用不触发二次保存', async () => {
    const chat = await import('../systems/chatDb');
    const png = 'data:image/png;base64,YWJj';
    const jpg = 'data:image/jpeg;base64,ZGVm';
    const a = 'lunhui-img:v1:' + 'a'.repeat(32);
    const b = 'lunhui-img:v1:' + 'b'.repeat(30) + '-_';
    const row = { id: 9, role: 'assistant' as const, content: '带图', images: [{ url: png, prompt: '天空' }], inputImages: [jpg] };
    const compact = vi.fn();
    const started = signal(), written = signal();
    const requests = useHost(async () => {
      started.resolve();
      await written.promise;
      return [[9, 'images', 0, a], [9, 'inputImages', 0, b]];
    });
    const saving = chat.putChanged([row], compact);
    await started.promise;
    expect(compact).not.toHaveBeenCalled();
    expect(requests[0]).toEqual({ op: 'messagesPatch', put: [row], remove: [], compactImages: true });
    row.images[0].url = 'data:image/png;base64,ZHUE';
    written.resolve();
    await saving;
    expect(compact).toHaveBeenCalledWith(new Map([[png, a], [jpg, b]]));
    expect(row.inputImages).toEqual([jpg]);
    expect(row.images[0].url).toBe('data:image/png;base64,ZHUE');
    const updated = { ...row, images: [{ url: a, prompt: '天空' }], inputImages: [b] };
    await chat.putChanged([updated], compact);
    expect(requests).toHaveLength(1);
    await chat.putChanged([{ ...updated, content: '修订' }], compact);
    expect(requests[1]).not.toHaveProperty('compactImages');
    expect(compact).toHaveBeenCalledOnce();
  });

  it('忽略越界、非图片、未知类型和无效短引用，保留其他字段', async () => {
    const chat = await import('../systems/chatDb');
    const png = 'data:image/png;base64,YWJj';
    const token = 'lunhui-img:v1:' + 'c'.repeat(32);
    const row = { id: 1, role: 'user' as const, content: png, inputImages: ['https://example.org/1.png', png] };
    const requests = useHost(() => [
      null, [2, 'inputImages', 1, token], [1, 'inputImages', 0, token], [1, 'inputImages', 2, token],
      [1, 'content', 1, token], [1, 'inputImages', 1, 'lunhui-img:v1:bad'], [1, 'inputImages', 1, 'https://example.org/x'],
    ]);
    const compact = vi.fn();
    await chat.putChanged([row], compact);
    await chat.putChanged([row], compact);
    expect(compact).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toHaveProperty('compactImages', true);
  });

  it('增量保存失败时不通知，关闭前重试和未提供回调时沿用原写入协议', async () => {
    const chat = await import('../systems/chatDb');
    const row = { id: 3, role: 'user' as const, content: '', inputImages: ['data:image/png;base64,AAAA'] };
    let failed = true;
    const requests = useHost(() => {
      if (failed) throw new Error('写入失败');
    });
    const compact = vi.fn();
    await expect(chat.putChanged([row], compact)).rejects.toThrow('写入失败');
    failed = false;
    await chat.flushChatWrites();
    await chat.putChanged([{ ...row, content: '不压缩' }]);
    expect(compact).not.toHaveBeenCalled();
    expect(requests).toHaveLength(3);
    expect(requests[0]).toHaveProperty('compactImages', true);
    expect(requests[1]).toEqual({ op: 'messagesPatch', put: [row], remove: [] });
    expect(requests[2]).not.toHaveProperty('compactImages');
  });

  it('游标停滞时停止读取并允许后续操作', async () => {
    const { sqlite } = await import('./sqlite');
    const requests = useHost((req) => req.op === 'archive'
      ? { rows: archive, next: { start: '8', changes: 1, external: 0 } }
      : ['test']);
    await expect(sqlite({ op: 'archive' })).rejects.toThrow('分页顺序异常');
    expect(await sqlite({ op: 'slotKeys' })).toEqual(['test']);
    expect(requests.map(r => r.op)).toEqual(['archive', 'archive', 'slotKeys']);
  });
});

describe('同步镜像、写入与读档', () => {
  it('一批状态写入尚未完成时的新修改按顺序提交，包括删除与并发刷新', async () => {
    const { gameStorage, hydrateGameStorage, flushGameStorage } = await import('./gameStorage');
    hydrateGameStorage({});
    const started = signal(), finish = signal();
    const requests = useHost(() => { started.resolve(); return finish.promise; });
    gameStorage.setItem('drpg-misc', '甲');
    gameStorage.setItem('drpg-items', '背包');
    const one = flushGameStorage();
    await started.promise;
    gameStorage.setItem('drpg-misc', '乙');
    gameStorage.removeItem('drpg-items');
    const two = flushGameStorage();
    expect(gameStorage.getItem('drpg-misc')).toBe('乙');
    expect(gameStorage.getItem('drpg-items')).toBeNull();
    expect(requests).toHaveLength(1);
    finish.resolve();
    await Promise.all([one, two]);
    expect(requests).toEqual([
      { op: 'statePatch', changes: { 'drpg-misc': '甲', 'drpg-items': '背包' } },
      { op: 'statePatch', changes: { 'drpg-misc': '乙', 'drpg-items': null } },
    ]);
  });

  it('失败重试保留整批未写入的数据，后来的改动优先', async () => {
    const { gameStorage, hydrateGameStorage, flushGameStorage } = await import('./gameStorage');
    hydrateGameStorage({ 'drpg-calendar': '旧日历' });
    const started = signal(), finish = signal();
    const requests = useHost(async () => {
      if (requests.length === 1) {
        started.resolve();
        await finish.promise;
        throw '写入失败';
      }
    });
    gameStorage.setItem('drpg-misc', '旧');
    gameStorage.setItem('drpg-items', '背包');
    gameStorage.removeItem('drpg-calendar');
    const pending = flushGameStorage();
    await started.promise;
    gameStorage.setItem('drpg-misc', '新');
    finish.resolve();
    await expect(pending).rejects.toThrow('写入失败');
    await flushGameStorage();
    await flushGameStorage();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({ op: 'statePatch', changes: {
      'drpg-misc': '新', 'drpg-items': '背包', 'drpg-calendar': null,
    } });
  });

  it('自动写入失败会通知界面，用户重试后可继续保存', async () => {
    vi.useFakeTimers();
    const { gameStorage, hydrateGameStorage, flushGameStorage } = await import('./gameStorage');
    hydrateGameStorage({});
    const warn = vi.fn();
    window.addEventListener('lunhui:storage-error', warn);
    const requests = useHost(() => { if (requests.length === 1) throw '暂时不可写'; });
    gameStorage.setItem('drpg-misc', '当前回合');
    await vi.advanceTimersByTimeAsync(100);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0].detail).toContain('暂时不可写');
    await flushGameStorage();
    expect(requests[1]).toEqual(requests[0]);
  });

  it('读档先刷旧进度，只提交白名单；失败解除冻结，成功屏蔽旧界面更新', async () => {
    const { commitGameRestore, gameStorage, hydrateGameStorage, flushGameStorage } = await import('./gameStorage');
    const { sqlite } = await import('./sqlite');
    hydrateGameStorage({});
    const requests = useHost(() => undefined);
    const changes = { 'drpg-misc': '读入', 'drpg-items': null, 'drpg-cloud-token': '跳过' };
    gameStorage.setItem('drpg-misc', '原进度');
    const rejected = commitGameRestore(changes, async () => { throw new Error('读档失败'); });
    gameStorage.setItem('drpg-misc', '冻结期间');
    await expect(rejected).rejects.toThrow('读档失败');
    expect(gameStorage.getItem('drpg-misc')).toBe('原进度');
    gameStorage.setItem('drpg-misc', '继续游戏');
    await commitGameRestore(changes, (filtered) => sqlite({ op: 'restore', changes: filtered, messages, keepUndo: true }));
    gameStorage.setItem('drpg-misc', '延迟写入');
    gameStorage.removeItem('drpg-misc');
    gameStorage.setItem('resume-flag', '1');
    await flushGameStorage();
    await expect(commitGameRestore({}, async () => {})).rejects.toThrow('正在读档');
    expect(localStorage.getItem('resume-flag')).toBe('1');
    expect(requests).toEqual([
      { op: 'statePatch', changes: { 'drpg-misc': '原进度' } },
      { op: 'statePatch', changes: { 'drpg-misc': '继续游戏' } },
      { op: 'restore', changes: { 'drpg-misc': '读入', 'drpg-items': null }, messages, keepUndo: true },
    ]);
  });

  it('网页版使用 Web Storage，不能触发桌面通信', async () => {
    host.isTauri.mockReturnValue(false);
    const { gameStorage, flushGameStorage } = await import('./gameStorage');
    const { sqlite } = await import('./sqlite');
    gameStorage.setItem('drpg-misc', '网页');
    expect(localStorage.getItem('drpg-misc')).toBe('网页');
    expect(gameStorage.getItem('drpg-misc')).toBe('网页');
    gameStorage.removeItem('drpg-misc');
    expect(localStorage.getItem('drpg-misc')).toBeNull();
    await flushGameStorage();
    await expect(sqlite({ op: 'info' })).rejects.toThrow('桌面数据库');
    expect(host.invoke).not.toHaveBeenCalled();
  });

  it('串行二进制通信，前一请求失败不阻塞后续调用，只有缺失的存档返回 null', async () => {
    const { sqlite, drainSqlite } = await import('./sqlite');
    const started = signal(), finish = signal();
    const requests = useHost(async (req) => {
      if (req.op === 'slotPut') {
        started.resolve();
        await finish.promise;
        throw '写入中止';
      }
      return null;
    });
    const first = sqlite({ op: 'slotPut', slot: slots[1] });
    const get = sqlite({ op: 'slotGet', id: 'slot_1' });
    const del = sqlite({ op: 'slotDelete', id: 'slot_1' });
    const drained = vi.fn();
    const drain = drainSqlite().then(drained);
    await started.promise;
    expect(requests).toEqual([{ op: 'slotPut', slot: slots[1] }]);
    expect(drained).not.toHaveBeenCalled();
    finish.resolve();
    await expect(first).rejects.toThrow('写入中止');
    expect(await get).toBeNull();
    expect(await del).toBeUndefined();
    await drain;
    expect(drained).toHaveBeenCalledOnce();
  });
});
