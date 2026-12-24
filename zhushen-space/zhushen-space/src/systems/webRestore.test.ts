import { afterEach, expect, it, vi } from 'vitest';
import type { SaveSlot } from './saveManager';
import type { RestoreJournal } from './webRestore';

// 仅模拟本次操作需要的 IDB。所有修改在事务完成时一起可见，可在请求成功后使任意事务中止。
function storage() {
  type Table = Map<string | number, unknown>;
  const tables = new Map<string, Table>([
    ['messages', new Map([[1, { id: 1, role: 'user', content: '旧对话' }]])],
    ['archive', new Map([[1, { role: 'assistant', content: '旧正文' }]])],
    ['slots', new Map([['undo-point', { id: 'undo-point', name: '旧回退' }]])],
    ['img', new Map([['player', '旧头像'], ['npc:1', '旧随从'], ['outfit:1', '衣柜'], ['shop-sign:1', '招牌']])],
  ]);
  const table = (name: string) => tables.get(name)!;
  const failures: string[] = [];
  const transaction = vi.fn((names: string | string[], mode: string) => {
    const scope = typeof names === 'string' ? [names] : names;
    const draft = new Map(scope.map(name => [name, new Map(table(name))]));
    const reads: (() => void)[] = [];
    const read = (result: unknown) => {
      const req = { result, onsuccess: () => {} };
      reads.push(() => req.onsuccess());
      return req;
    };
    let aborted = false;
    const tx = {
      db: { version: 4 },
      oncomplete: () => {}, onabort: () => {}, error: new Error('事务已中止'),
      abort: () => { aborted = true; },
      objectStore: (name: string): object => {
        const current = draft.get(name)!;
        return {
          transaction: tx,
          get: (key: string) => read(current.get(key)),
          getAllKeys: () => read([...current.keys()]),
          clear: () => current.clear(),
          delete: (key: string) => {
            if (failures[0] === 'delete:' + key) { failures.shift(); aborted = true; }
            current.delete(key);
            return {};
          },
          add: (value: unknown, key: string) => {
            if (current.has(key)) aborted = true;
            current.set(key, structuredClone(value));
          },
          put: (value: { id?: string | number }, key?: string) => {
            const id = key ?? value.id ?? (current.size + 1);
            current.set(id, structuredClone(value));
            return { result: id };
          },
        };
      },
    };
    queueMicrotask(() => {
      for (const run of reads) run();
      if (mode === 'readwrite' && failures[0] === scope.join(',')) {
        failures.shift();
        aborted = true;
      }
      if (aborted) return tx.onabort();
      if (mode === 'readwrite') for (const [name, values] of draft) tables.set(name, values);
      tx.oncomplete();
    });
    return tx;
  });
  const open = vi.fn((name: string) => {
    const req = {
      result: {
        version: name === 'drpg-chat' ? 4 : 1,
        objectStoreNames: { contains: (store: string) => tables.has(store) },
        createObjectStore: (store: string) => tables.set(store, new Map()),
        transaction, close: () => {},
      },
      onupgradeneeded: () => {}, onsuccess: () => {},
    };
    queueMicrotask(() => {
      if (name === 'drpg-chat' && !tables.has('restore')) req.onupgradeneeded();
      req.onsuccess();
    });
    return req;
  });
  vi.stubGlobal('indexedDB', { open });
  return { table, failures, open, transaction };
}

const data: SaveSlot['data'] = {
  stores: { 'drpg-items': '新背包' },
  messages: [{ id: 7, role: 'assistant', content: '新对话' }],
  narrativeArchive: [{ seq: 9, role: 'user', content: '新正文' }],
  images: { player: '新头像', 'item:1': '新物品', 'shop-sign:1': '快照不能覆盖店铺' },
};
const clearUndo = { id: 'undo-point', value: null };
const snapshot = (key: string) => !key.startsWith('shop-');

async function clearFixture() {
  const { table, failures } = storage();
  const web = await import('./webRestore');
  await web.recoverWebRestore();
  const expected = { total: 1, version: '旧版本' };
  const undo = { stores: { a: '1', b: '2' }, messages: [{ id: 1, role: 'user', content: '行动' }] };
  table('restore').set('message-state', expected);
  table('slots').set('undo-point', { id: 'undo-point', updatedAt: 1, data: undo });
  table('slots').set('backup', {
    id: 'backup', updatedAt: 2, data: { messages: data.messages, undo: { ...undo, stores: { b: '2', a: '1' } } },
  });
  const run = () => web.clearWebConversation('backup', 'undo-point', expected, () => true);
  return { table, failures, web, run };
}

it('清空不能覆盖另一页刚切换的同楼数新进度，也不能清掉新的回退点', async () => {
  const { table, run } = await clearFixture();
  table('restore').set('message-state', { total: 1, version: '新版本' });
  await expect(run()).rejects.toThrow('事务已中止');
  expect(table('slots').has('undo-point')).toBe(true);
  expect(table('messages').size).toBe(1);
  expect(table('restore').has('pending')).toBe(false);
});

it('清空时兼容状态键顺序不同的恢复档，只清当前对话和回退点', async () => {
  const { table, run } = await clearFixture();
  await run();
  expect(table('messages').size).toBe(0);
  expect(table('slots').has('undo-point')).toBe(false);
  expect(table('slots').has('backup')).toBe(true);
  expect(table('archive').get(1)).toMatchObject({ content: '旧正文' });
  expect(table('img').get('player')).toBe('旧头像');
  expect(table('restore').has('pending')).toBe(false);
});

it.each(['删除', '覆盖'])('清空反复中止后%s手动恢复档，原回退点仍可使用且无需重新写入', async change => {
  const { table, run, failures, web } = await clearFixture();
  const { saveDb } = await import('./saveDb');
  const write = vi.spyOn(saveDb, 'put').mockRejectedValue(new Error('空间不足'));
  const old = structuredClone(table('slots').get('undo-point'));
  for (let attempt = 0; attempt < 2; attempt++) {
    failures.push('messages,restore,messageImages,messageSearch');
    await expect(run()).rejects.toThrow('事务已中止');
    expect(table('restore').has('pending')).toBe(false);
    expect(table('slots').get('undo-point')).toMatchObject(old as object);
  }
  if (change === '删除') table('slots').delete('backup');
  else table('slots').set('backup', { id: 'backup', updatedAt: 4 });
  await web.recoverWebRestore();
  expect(write).not.toHaveBeenCalled();
  expect(table('messages').size).toBe(1);
  expect(table('slots').get('undo-point')).toMatchObject(old as object);
});

it.each([false, true])('空对话已提交后清理失败，恢复时只删原回退点，另一窗口写入新槽 %s', async replaced => {
  const { table, run, failures, web } = await clearFixture();
  failures.push('delete:undo-point');
  await expect(run()).rejects.toBeInstanceOf(web.WebRestoreIncomplete);
  const journal = table('restore').get('pending') as RestoreJournal;
  expect(journal).toEqual({ states: {}, cleanupUndo: { id: 'undo-point', token: expect.any(String) } });
  expect(table('messages').size).toBe(0);
  table('slots').delete('backup');
  failures.push('delete:undo-point');
  await expect(web.recoverWebRestore()).rejects.toBeInstanceOf(web.WebRestoreIncomplete);
  const newer = { id: 'undo-point', updatedAt: 1, name: '同一时刻创建的另一局回退点' };
  if (replaced) table('slots').set('undo-point', newer);
  await web.recoverWebRestore();
  await web.recoverWebRestore();
  expect(table('slots').get('undo-point')).toEqual(replaced ? newer : undefined);
  expect(table('restore').has('pending')).toBe(false);
});

it('原回退点已删除但日志删除中止，重启可以重复清理', async () => {
  const { table, run, failures, web } = await clearFixture();
  failures.push('restore');
  await expect(run()).rejects.toBeInstanceOf(web.WebRestoreIncomplete);
  expect(table('slots').has('undo-point')).toBe(false);
  expect(table('restore').has('pending')).toBe(true);
  await web.recoverWebRestore();
  expect(table('restore').has('pending')).toBe(false);
});

it('旧版清空日志仍按原恢复档重建紧凑回退点，不覆盖已有回退槽', async () => {
  const { table, web } = await clearFixture();
  const { saveDb } = await import('./saveDb');
  const write = vi.spyOn(saveDb, 'put').mockResolvedValue('undo-point');
  const old = { states: {}, clearUndo: { backup: 'backup', updatedAt: 2, head: { id: 'undo-point', updatedAt: 1 } } };
  table('restore').set('pending', old);
  await web.recoverWebRestore();
  expect(write).not.toHaveBeenCalled();
  table('slots').delete('undo-point');
  table('restore').set('pending', old);
  await web.recoverWebRestore();
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ id: 'undo-point' }),
    expect.objectContaining({ body: { messages: [{ id: 1, role: 'user', content: '行动' }], history: undefined } }));
  expect(table('restore').has('pending')).toBe(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
});

it('保留旧库的两个表，只在最后一起提交正文及归档，旧档未带衣柜图时不动本机衣柜', async () => {
  const { table, open, transaction } = storage();
  const { recoverWebRestore, restoreWebSlot } = await import('./webRestore');
  await recoverWebRestore();
  expect(open).toHaveBeenCalledWith('drpg-chat', 4);
  expect(table('messages').get(1)).toMatchObject({ content: '旧对话' });
  expect(table('archive').size).toBe(1);
  const spy = vi.spyOn(localStorage, 'setItem');
  await restoreWebSlot(data, data.stores, clearUndo, snapshot);
  expect(transaction).toHaveBeenLastCalledWith(['messages', 'restore', 'messageImages', 'archive', 'messageSearch'], 'readwrite');
  expect([...table('messages').values()]).toEqual(data.messages);
  expect([...table('archive').values()]).toEqual([{ role: 'user', content: '新正文', world: '' }]);
  expect(table('slots').size).toBe(0);
  expect(table('restore').has('pending')).toBe(false);
  expect(table('restore').get('message-state')).toEqual({
    total: 1, version: expect.any(String), origin: expect.any(String),
  });
  expect(Object.fromEntries(table('img'))).toEqual({
    player: '新头像', 'outfit:1': '衣柜', 'shop-sign:1': '招牌', 'item:1': '新物品',
  });
  expect(spy.mock.calls).toEqual([['drpg-items', '新背包']]);
});

it('消息与借用的历史范围一起提交，下一次读档失败时保留原有分支', async () => {
  const { table, failures } = storage();
  const { restoreWebSlot } = await import('./webRestore');
  const messages = Array.from({ length: 256 }, (_, i) => ({ id: 2 * i + 1, role: 'assistant' as const, content: '正文' + i }));
  const main = { origin: '已核对的旧档', count: 128 };
  await restoreWebSlot({ messages, stores: {} }, {}, undefined, snapshot, { main });
  const prior = table('restore').get('message-state');
  expect(prior).toEqual({ version: expect.any(String), origin: expect.not.stringMatching(/^已核对的旧档$/), total: 256, inherited: main });
  failures.push('messages,restore,messageImages,messageSearch');
  await expect(restoreWebSlot({ messages: data.messages, stores: {} }, {}, undefined, snapshot)).rejects.toThrow('事务已中止');
  expect(table('restore').get('message-state')).toEqual(prior);
  expect(table('messages').size).toBe(256);
  expect(table('restore').has('pending')).toBe(false);
  await restoreWebSlot({ messages: data.messages, stores: {} }, {}, undefined, snapshot);
  expect(table('restore').get('message-state')).not.toHaveProperty('inherited');
});

it.each(['restore', 'slots', 'img', 'messages,restore,messageImages,archive,messageSearch'])('事务 %s 中止后所有域保留原值', async phase => {
  const { table, failures } = storage();
  const { restoreWebSlot } = await import('./webRestore');
  localStorage.setItem('drpg-items', '旧背包');
  failures.push(phase);
  await expect(restoreWebSlot(data, data.stores, clearUndo, snapshot)).rejects.toThrow('事务已中止');
  expect(localStorage.getItem('drpg-items')).toBe('旧背包');
  expect(table('messages').get(1)).toMatchObject({ content: '旧对话' });
  expect(table('archive').get(1)).toMatchObject({ content: '旧正文' });
  expect(table('slots').get('undo-point')).toMatchObject({ name: '旧回退' });
  expect(table('restore').size).toBe(0);
  expect(Object.fromEntries(table('img'))).toEqual({
    player: '旧头像', 'npc:1': '旧随从', 'outfit:1': '衣柜', 'shop-sign:1': '招牌',
  });
});

it('跨库回滚再失败保留恢复记录，重启可重复执行且不把旧聊天放入 localStorage', async () => {
  const { table, failures } = storage();
  const { restoreWebSlot, WebRestoreIncomplete } = await import('./webRestore');
  localStorage.setItem('drpg-items', '旧背包');
  failures.push('messages,restore,messageImages,archive,messageSearch', 'slots');
  await expect(restoreWebSlot(data, data.stores, clearUndo, snapshot)).rejects.toBeInstanceOf(WebRestoreIncomplete);
  const journal = table('restore').get('pending') as RestoreJournal;
  expect(journal.states).toEqual({ 'drpg-items': '旧背包' });
  expect(journal.undo?.value).toMatchObject({ name: '旧回退' });
  expect(journal.images).toEqual({ player: '旧头像', 'npc:1': '旧随从', 'item:1': null });
  await expect(restoreWebSlot(data, data.stores, clearUndo, snapshot)).rejects.toThrow('存在待恢复记录');
  vi.resetModules();
  const { recoverWebRestore } = await import('./webRestore');
  failures.push('img');
  await expect(recoverWebRestore()).rejects.toThrow('事务已中止');
  expect(table('restore').size).toBe(1);
  await recoverWebRestore();
  await recoverWebRestore();
  expect(table('restore').size).toBe(0);
  expect(table('slots').get('undo-point')).toMatchObject({ name: '旧回退' });
  expect(table('img').get('player')).toBe('旧头像');
  expect(table('img').has('item:1')).toBe(false);
  expect(table('messages').get(1)).toMatchObject({ content: '旧对话' });
  expect(localStorage.getItem('drpg-items')).toBe('旧背包');
  expect(localStorage.length).toBe(1);
});

it('仅载入回退点时保留回退槽与过往归档，按先缩小再扩容的顺序写入', async () => {
  const { table } = storage();
  const { restoreWebSlot } = await import('./webRestore');
  localStorage.setItem('small', '1');
  localStorage.setItem('large', '12345');
  const spy = vi.spyOn(localStorage, 'setItem');
  const stores = { small: '12345', large: '1' };
  await restoreWebSlot({ messages: data.messages, stores }, stores, undefined, snapshot);
  expect(spy.mock.calls).toEqual([['large', '1'], ['small', '12345']]);
  expect(table('slots').get('undo-point')).toMatchObject({ name: '旧回退' });
  expect(table('archive').get(1)).toMatchObject({ content: '旧正文' });
  expect(table('img').get('player')).toBe('旧头像');
});

it('临近容量上限时先保留恢复日志再释放旧内容，写入失败原样回滚，可以重试', async () => {
  const { table } = storage();
  const { recoverWebRestore } = await import('./webRestore');
  const raw = JSON.stringify({ state: { tables: { chronicle: { content: [[], [1, '月夜', '', '渡口']] } } } });
  const misc = JSON.stringify({ state: { turnCount: 2 } });
  localStorage.setItem('drpg-tables', raw);
  localStorage.setItem('drpg-misc', misc);
  const set = localStorage.setItem.bind(localStorage);
  let full = true;
  const observed: boolean[] = [];
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (k === 'drpg-misc' && v !== misc) {
      observed.push(table('restore').has('pending') && localStorage.getItem('drpg-tables') === null);
      if (full) throw Error('quota');
    }
    set(k, v);
  });
  await expect(recoverWebRestore()).rejects.toThrow('quota');
  expect(localStorage.getItem('drpg-misc')).toBe(misc);
  expect(localStorage.getItem('drpg-tables')).toBe(raw);
  full = false;
  await recoverWebRestore();
  expect(observed).toEqual([true, true]);
  expect(localStorage.getItem('drpg-tables')).toBeNull();
  expect(localStorage.getItem('drpg-misc')).toContain('渡口');
  expect(table('restore').has('pending')).toBe(false);
});
