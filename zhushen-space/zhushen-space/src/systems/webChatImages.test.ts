import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { CHAT_IMAGES, clearWebMessages, deleteWebMessage, hydrateWebMessages, putWebMessage, webChatTables } from './webChatImages';

const inline = 'data:image/png;base64,AAAA';
const remote = 'https://example.test/map.webp';
const picture = (url: string) => ({ anchor: '雪山', url, prompt: '地图', nsfw: '0', ts: 5 });
const plain: ChatMessage = { id: 7, role: 'assistant', content: '北面有一座雪山。' };
const mixed: ChatMessage = {
  ...plain, images: [picture(inline), picture(remote)], inputImages: [remote, inline, '', 'DATA:IMAGE/webp;base64,AQ=='],
};

function setup(version = 4) {
  const messages = new Map<number, ChatMessage>();
  const images = new Map<number, unknown>();
  const get = vi.fn((id: number) => {
    const req = { result: structuredClone(images.get(id)), onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  });
  const media = {
    get, put: (data: unknown, id: number) => images.set(id, structuredClone(data)),
    delete: (id: number) => images.delete(id), clear: () => images.clear(),
  };
  const store = {
    transaction: { db: { version }, objectStore(name: string) { expect(name).toBe(CHAT_IMAGES); return media; } },
    put: (row: ChatMessage) => messages.set(row.id, structuredClone(row)),
    delete: (id: number) => messages.delete(id), clear: () => messages.clear(),
  } as unknown as IDBObjectStore;
  const read = () => hydrateWebMessages(store, structuredClone([...messages.values()]));
  return { messages, images, store, read, get };
}

describe('网页消息图片', () => {
  it('待补镜头跟随楼层读写，提示词只保存为文字，不生成空的图片记录', async () => {
    const { messages, images, store, read } = setup();
    const pendingImages = [{ id: 'a', before: 0, anchor: '雪山', prompt: '高山', nsfw: 'sfw' }];
    putWebMessage(store, { ...plain, pendingImages });
    expect(messages.get(7)?.pendingImages).toEqual(pendingImages);
    expect(images.size).toBe(0);
    putWebMessage(store, { ...mixed, pendingImages });
    expect(await read()).toEqual([{ ...mixed, pendingImages }]);
  });

  it('读取新旧混合楼时只查带内部标记的楼层，保留原对象和所有外链', async () => {
    const { messages, images, store, read, get } = setup();
    const original = structuredClone(mixed);
    const legacy = { ...mixed, id: 1 };
    messages.set(1, legacy);
    putWebMessage(store, mixed);
    putWebMessage(store, { ...plain, id: 9 });
    expect(webChatTables(store.transaction.db)).toEqual(['messages', 'restore', 'messageImages']);
    expect(images.size).toBe(1);
    expect(messages.get(7)?.images).toEqual([picture(''), picture(remote)]);
    expect(messages.get(7)?.inputImages).toEqual([remote, '', '', '']);
    expect(mixed).toEqual(original);
    expect(await read()).toEqual([legacy, original, { ...plain, id: 9 }]);
    expect(get.mock.calls).toEqual([[7]]);
  });

  it('旧库只读完整内容，不要求新表', async () => {
    const { store, images, read } = setup(3);
    putWebMessage(store, mixed);
    expect(webChatTables(store.transaction.db)).toEqual(['messages', 'restore']);
    expect(images.size).toBe(0);
    expect(await read()).toEqual([mixed]);
  });

  it('同一楼改为纯文字、改成外链、删除与清空均回收旧图', () => {
    const { messages, images, store } = setup();
    for (const next of [plain, { ...plain, inputImages: [remote] }]) {
      putWebMessage(store, mixed);
      putWebMessage(store, next);
      expect(images.size).toBe(0);
      expect(messages.get(next.id)).toEqual(next);
    }
    putWebMessage(store, mixed);
    putWebMessage(store, { ...mixed, id: 19 });
    deleteWebMessage(store, 7);
    expect([...images.keys()]).toEqual([19]);
    expect([...messages.keys()]).toEqual([19]);
    clearWebMessages(store);
    expect(images.size + messages.size).toBe(0);
  });

  it('未还原图片的记录不能再次当成完整内容提交', () => {
    const { messages, store } = setup();
    putWebMessage(store, mixed);
    expect(() => putWebMessage(store, messages.get(7)!)).toThrow('未还原');
  });

  it.each([
    ['缺图', undefined],
    ['数量变少', []],
    ['指向外链', [['images', 1, inline], ['inputImages', 1, inline], ['inputImages', 3, inline]]],
    ['越界', [['images', 20, inline], ['inputImages', 1, inline], ['inputImages', 3, inline]]],
    ['重复引用', [['images', 0, inline], ['images', 0, inline], ['inputImages', 3, inline]]],
    ['非内嵌值', [['images', 0, remote], ['inputImages', 1, inline], ['inputImages', 3, inline]]],
  ])('拒绝还原不完整图片记录 %s', async (_, corrupted) => {
    const { store, images, read } = setup();
    putWebMessage(store, mixed);
    images.set(7, corrupted);
    await expect(read()).rejects.toThrow('第 7 楼');
  });
});
