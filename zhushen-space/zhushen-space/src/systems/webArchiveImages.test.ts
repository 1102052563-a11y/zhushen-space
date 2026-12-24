import { expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { ARCHIVE_IMAGES, expandArchiveImages } from './webArchiveImages';

const key = 'lunhui-archive-image:v1:abc';
const local = 'data:image/png;base64,YQ==';
const remote = 'https://example.invalid/remote.png';

function archive(images: Record<string, string | undefined>) {
  const get = vi.fn((id: string) => {
    const request = { result: images[id], onsuccess() {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  });
  const objectStore = vi.fn(() => ({ get }));
  return { get, objectStore, tx: { objectStore } as unknown as IDBTransaction };
}

function row(): ChatMessage {
  return {
    id: 1, role: 'assistant', content: '北港',
    images: [{ anchor: '港', prompt: '夜色', url: key, nsfw: '', ts: 1 }],
    inputImages: [remote, key, local, key],
  };
}

it('正文和内嵌回退点的同一张图只读一次，原位回填且保留顺序、锚点和非本机引用', async () => {
  const { tx, get, objectStore } = archive({ [key]: local });
  const main = row(), undo = row();
  await expandArchiveImages(tx, [[main], undefined, [undo]]);
  expect(objectStore).toHaveBeenCalledWith(ARCHIVE_IMAGES);
  expect(get).toHaveBeenCalledExactlyOnceWith(key);
  for (const message of [main, undo]) {
    expect(message.images?.[0]).toEqual({ ...row().images![0], url: local });
    expect(message.inputImages).toEqual([remote, local, local, local]);
  }
  main.images![0].anchor = '改写';
  expect(undo.images![0].anchor).toBe('港');
});

it('跨事务不复用已删除或损坏的配图，任一引用失效不提前回填其余字段', async () => {
  const valid = archive({ [key]: local });
  await expandArchiveImages(valid.tx, [[row()]]);
  for (const images of [{}, { [key]: remote }]) {
    const { tx, get } = archive({ ...images, [key + '2']: local });
    const main = row();
    main.images![0].url = key + '2';
    const before = structuredClone(main);
    await expect(expandArchiveImages(tx, [[main]])).rejects.toThrow('存档配图缺失');
    expect(get).toHaveBeenCalledTimes(2);
    expect(main).toEqual(before);
  }
});

it('没有短键的旧存档和纯文本无需查询图片表', async () => {
  const { tx, objectStore } = archive({});
  await expandArchiveImages(tx, [[{ id: 1, role: 'user', content: '出发', inputImages: [local, remote] }]]);
  expect(objectStore).not.toHaveBeenCalled();
});
