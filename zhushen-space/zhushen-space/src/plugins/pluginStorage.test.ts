import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
});

// Stage each batch until the test explicitly commits or aborts the transaction.
function testDatabase() {
  const disk = new Map<string, unknown>();
  const writes: Array<(abort?: boolean) => void> = [];
  const db = {
    transaction(_store: string, mode: string) {
      const changes = new Map<string, unknown>();
      const reads: Array<() => void> = [];
      const tx = {
        objectStore: () => ({
          put: (value: object, key: string) => changes.set(key, value),
          get(key: string) {
            const request = { result: disk.get(key), onsuccess: () => {} };
            reads.push(() => request.onsuccess());
            return request;
          },
        }),
        oncomplete: () => {}, onabort: () => {}, error: Error('quota'),
      };
      if (mode === 'readwrite') writes.push(abort => {
        if (abort) return tx.onabort();
        for (const [key, value] of changes) disk.set(key, value);
        tx.oncomplete();
      });
      else queueMicrotask(() => { reads.forEach(read => read()); tx.oncomplete(); });
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', { open() {
    const request = { result: db, onsuccess: () => {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  } });
  const queued = () => vi.waitFor(() => expect(writes).toHaveLength(1));
  return { disk, queued, async finish(abort = false) {
    await queued();
    writes.shift()!(abort);
  } };
}

it('旧脚本库和聊天变量仅在新事务提交后迁移，写入失败保留待保存的修改并允许重试', async () => {
  const db = testDatabase();
  const { loadPluginState, savePluginState, flushPluginStorage, pluginPrefix } = await import('./pluginStorage');
  localStorage.setItem(pluginPrefix + 'global', '{"old":true}');
  localStorage.setItem(pluginPrefix + 'chat.a', '{"level":1}');
  expect(await loadPluginState('a')).toEqual({ local: { old: true }, saved: { level: 1 } });
  const local = { script: 'a'.repeat(6 * 1024 * 1024) };
  const writing = savePluginState('a', local, { level: 2 });
  await db.finish(true);
  await expect(writing).rejects.toThrow('quota');
  expect(db.disk.size).toBe(0);
  expect(localStorage.getItem(pluginPrefix + 'global')).toBe('{"old":true}');
  expect(await loadPluginState('a')).toEqual({ local, saved: { level: 2 } });
  const retry = flushPluginStorage();
  await db.finish();
  await retry;
  expect(localStorage.getItem(pluginPrefix + 'global')).toBeNull();
  expect(localStorage.getItem(pluginPrefix + 'chat.a')).toBeNull();
  vi.resetModules();
  const fresh = await import('./pluginStorage');
  expect(await fresh.loadPluginState('a')).toEqual({ local, saved: { level: 2 } });
  expect(await fresh.loadPluginState('b')).toEqual({ local, saved: {} });
});

it('切档读取等待排队的写入，旧事务完成不会覆盖新脚本，也不会混淆两份存档', async () => {
  const db = testDatabase();
  const { loadPluginState, savePluginState } = await import('./pluginStorage');
  const first = savePluginState('a', { version: 1 }, { level: 1 });
  await db.queued();
  const next = savePluginState('b', { version: 2 }, { level: 2 });
  const switching = loadPluginState('a');
  await db.finish();
  await first;
  expect(db.disk.get('global')).toEqual({ version: 1 });
  await db.finish();
  await next;
  expect(await switching).toEqual({ local: { version: 2 }, saved: { level: 1 } });
  expect(await loadPluginState('b')).toEqual({ local: { version: 2 }, saved: { level: 2 } });
});
