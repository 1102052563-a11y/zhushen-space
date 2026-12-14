import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import {
  isStoryImagePlaceholder, isStoryImageToken, materializeStoryImages,
  replaceSavedImages, storyImageSrc, storyImageView, useStoryImages,
} from './storyImages';

const read = vi.hoisted(() => vi.fn());
vi.mock('./sqlite', () => ({ sqlite: read }));

const one = 'lunhui-img:v1:a';
const two = 'lunhui-img:v1:0123456789abcdef0123456789abcd-_';
const png = 'data:image/png;base64,YWJj';
const webp = 'data:image/webp;base64,ZGVm';
const remote = 'https://example.org/image.webp?v=2';
const image = (url: string) => ({ anchor: '第一个锚点', nsfw: 'sfw', prompt: '天上挂着一轮明月', ts: 3, url });

function deferred<T = string>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => { read.mockReset(); });

it('写入回执复用同图，保留重绘结果、编辑内容和未更改楼层', () => {
  const saved = new Map([[png, two]]);
  const rows = [
    { content: '输入', inputImages: [png, remote] },
    { content: '编辑后', images: [image(webp), image(png)] },
    { content: '新生成', images: [image(webp)] },
  ];
  const next = replaceSavedImages(rows, saved);
  expect(next[0]).toEqual({ content: '输入', inputImages: [two, remote] });
  expect(next[1]).toEqual({ content: '编辑后', images: [image(webp), image(two)] });
  expect(next[1].images?.[0]).toBe(rows[1].images?.[0]);
  expect(next[2]).toBe(rows[2]);
  expect(rows[0].inputImages).toEqual([png, remote]);
  expect(replaceSavedImages(next, saved)).toBe(next);
});

it('旧档缺失图片项时仍能处理其他图片的回执，保留原下标', () => {
  const old = { images: [null, image(png)], inputImages: '旧格式' } as unknown as { images: ReturnType<typeof image>[]; inputImages: string[] };
  const [next] = replaceSavedImages([old], new Map([[png, two]]));
  expect(next.images).toEqual([null, image(two)]);
  const view = storyImageView(next).getSnapshot();
  expect(view.inputImages).toBeUndefined();
  expect(view.images?.length).toBe(2);
  expect(isStoryImagePlaceholder(view.images?.[0].url)).toBe(true);
});

describe('正文图片导出', () => {
  it('没有句柄的网页消息直接复用原数组，不读取本机数据', async () => {
    const rows = [{ images: [image(png)], inputImages: [remote] }, { content: one }];
    expect(await materializeStoryImages(rows)).toBe(rows);
    expect([one, two, png, remote, null, {}, 'lunhui-img:v2:a'].map(isStoryImageToken))
      .toEqual([true, true, false, false, false, false, false]);
    expect(read).not.toHaveBeenCalled();
  });

  it('跨楼层和图片类型去重，保序且只复制包含句柄的对象', async () => {
    read.mockResolvedValueOnce(png).mockResolvedValueOnce(webp);
    const story = { id: 2, images: [image(two), image(remote), image(one)], inputImages: [remote] };
    const rows: (Partial<typeof story> & { content?: string })[] = [
      { id: 1, inputImages: [one, two, one] }, story, { id: 3, content: one },
    ];
    const result = await materializeStoryImages(rows);
    expect(read.mock.calls).toEqual([[{ op: 'storyImage', token: one }], [{ op: 'storyImage', token: two }]]);
    expect(result[0].inputImages).toEqual([png, webp, png]);
    expect(result[1].images).toEqual([image(webp), image(remote), image(png)]);
    expect(result[1].images?.[1]).toBe(story.images[1]);
    expect(result[1].inputImages).toBe(story.inputImages);
    expect(result[2]).toBe(rows[2]);
    expect(story.images[0].url).toBe(two);
  });

  it('损坏、缺失和非图片数据均拒绝导出，修复后可重试', async () => {
    read.mockRejectedValueOnce(new Error('图片文件缺失'))
      .mockResolvedValueOnce('data:text/html,<p>错误</p>')
      .mockResolvedValueOnce(png);
    const rows = [{ inputImages: [one] }];
    await expect(materializeStoryImages(rows)).rejects.toThrow('图片文件缺失');
    await expect(materializeStoryImages(rows)).rejects.toThrow('本机图片数据无效');
    expect(await materializeStoryImages(rows)).toEqual([{ inputImages: [png] }]);
  });
});

describe('同轮挂载的批量读图', () => {
  const row = (token: string) => storyImageView({ inputImages: [token] });
  const noop = () => {};

  it('最多 8 项，短回复后按原顺序继续，跳过离屏楼层并允许重新订阅在途图片', async () => {
    const first = deferred<{ url: string }[]>();
    read.mockReturnValueOnce(first.promise).mockImplementation(({ tokens }) => tokens.map(() => ({ url: webp })));
    const tokens = Array.from({ length: 11 }, (_, i) => 'lunhui-img:v1:' + i);
    const views = tokens.map(row);
    const stop = views.map(view => view.subscribe(noop));
    stop[0](); // 发出前撤销
    await Promise.resolve();
    expect(read).toHaveBeenCalledExactlyOnceWith({ op: 'storyImages', tokens: tokens.slice(1, 9) });
    stop[1]();
    const reopen = views[1].subscribe(noop);
    stop[2](); // 在途且已返回
    stop[4](); // 在途但未返回
    stop[9](); // 下批尚未发出
    first.resolve([{ url: png }, { url: webp }, { url: png }]);
    await Promise.resolve();
    expect(read).toHaveBeenLastCalledWith({ op: 'storyImages', tokens: [...tokens.slice(5, 9), tokens[10]] });
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    for (const i of [1, 3]) expect(views[i].getSnapshot().inputImages).toEqual([png]);
    for (const i of [5, 6, 7, 8, 10]) expect(views[i].getSnapshot().inputImages).toEqual([webp]);
    for (const i of [0, 2, 4, 9]) expect(isStoryImagePlaceholder(views[i].getSnapshot().inputImages?.[0])).toBe(true);
    reopen();
    stop.forEach(close => close());
  });

  it('同批缺图或内容损坏不影响其余图片，显示和导出共享失败与重试', async () => {
    read.mockResolvedValueOnce([{ error: '文件已丢失' }, { url: png }, { url: 'data:text/html,abc' }])
      .mockResolvedValueOnce([{ url: webp }, { url: png }]);
    const third = 'lunhui-img:v1:third';
    const [a, b, c] = [one, two, third].map(row);
    const stop = [a, b, c].map(view => view.subscribe(noop));
    const source = [{ inputImages: [one] }];
    await expect(materializeStoryImages(source)).rejects.toThrow('文件已丢失');
    expect(a.getSnapshot().error).toBeTruthy();
    expect(b.getSnapshot().inputImages).toEqual([png]);
    expect(c.getSnapshot().error).toBeTruthy();
    a.retry();
    c.retry();
    expect(await materializeStoryImages(source)).toEqual([{ inputImages: [webp] }]);
    expect(read.mock.calls).toEqual([
      [{ op: 'storyImages', tokens: [one, two, third] }],
      [{ op: 'storyImages', tokens: [one, third] }],
    ]);
    expect([a, b, c].map(v => v.getSnapshot().error)).toEqual([null, null, null]);
    stop.forEach(close => close());
  });

  it.each([{ reply: [] }, { reply: null }, { reply: Array(3).fill({ url: png }) }])(
    '拒绝批量异常响应 $reply，不空转，允许单图重试', async ({ reply }) => {
      read.mockResolvedValueOnce(reply).mockResolvedValueOnce(png);
      const [a, b] = [one, two].map(row);
      const stop = [a, b].map(view => view.subscribe(noop));
      await expect(materializeStoryImages([{ inputImages: [one] }])).rejects.toThrow('批量读取结果无效');
      expect(b.getSnapshot().error).toBeTruthy();
      b.retry();
      await materializeStoryImages([{ inputImages: [two] }]);
      expect(read).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenLastCalledWith({ op: 'storyImage', token: two });
      expect(b.getSnapshot().inputImages).toEqual([png]);
      stop.forEach(close => close());
    },
  );

  it('一个订阅者抛错不阻断同楼、同批和下一批', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(noop);
    read.mockResolvedValueOnce([{ url: png }, { url: webp }]).mockResolvedValueOnce(png);
    const [a, b] = [one, two].map(row);
    const notify = vi.fn();
    const stop = a.subscribe(() => { throw new Error('楼层失效'); });
    const stopOther = a.subscribe(notify);
    const stopB = b.subscribe(noop);
    try {
      await materializeStoryImages([{ inputImages: [one] }]);
      expect(notify).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledOnce();
      expect(b.getSnapshot().inputImages).toEqual([webp]);
      await materializeStoryImages([{ inputImages: [two] }]);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      stop(); stopOther(); stopB();
      warn.mockRestore();
    }
  });
});

describe('可见楼层的正文图片', () => {
  it('渲染未挂载时只显示本地占位图，普通外链与旧图保持原样', () => {
    function Row() {
      const { images, inputImages } = useStoryImages({ images: [image(one), image(remote)], inputImages: [two, png] });
      return createElement('p', {}, JSON.stringify([images, inputImages]));
    }
    const html = renderToString(createElement(Row));
    expect(html).not.toContain('lunhui-img:');
    expect(html).toContain('data:image/svg+xml,');
    expect(html).toContain(remote);
    expect(html).toContain(png);
    expect(read).not.toHaveBeenCalled();
  });

  it('同时显示和导出只读一次，卸载后清除大图，下次挂载重新加载', async () => {
    const query = deferred();
    read.mockReturnValueOnce(query.promise).mockResolvedValueOnce(webp);
    const source = { images: [image(one)], inputImages: [one] };
    const a = storyImageView(source);
    const b = storyImageView(source);
    const detachA = a.subscribe(vi.fn());
    const detachB = b.subscribe(vi.fn());
    const exporting = materializeStoryImages([source]);
    await Promise.resolve(); // 当前轮挂载与导出已经合并并发出
    expect(read).toHaveBeenCalledOnce();
    expect(isStoryImagePlaceholder(a.getSnapshot().images?.[0].url)).toBe(true);
    query.resolve(png);
    expect((await exporting)[0].inputImages).toEqual([png]);
    expect(a.getSnapshot().images?.[0]).toEqual(image(png));
    expect(b.getSnapshot().inputImages?.[0]).toBe(png);
    detachA();
    detachB();
    expect(isStoryImagePlaceholder(a.getSnapshot().images?.[0].url)).toBe(true);
    const release = b.subscribe(vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    expect(b.getSnapshot().inputImages?.[0]).toBe(webp);
    expect(read).toHaveBeenCalledTimes(2);
    release();
  });

  it('快速滚动移除未发出的旧请求，重生成后旧响应无法覆盖新图片', async () => {
    const query = deferred();
    read.mockReturnValueOnce(query.promise);
    const old = storyImageView({ images: [image(one), image(two)] });
    const callback = vi.fn();
    const unmount = old.subscribe(callback);
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    unmount();
    const regenerated = storyImageView({ images: [image(webp)] });
    const detach = regenerated.subscribe(vi.fn());
    query.resolve(png);
    await Promise.resolve();
    expect(callback).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    expect(regenerated.getSnapshot().images?.[0].url).toBe(webp);
    detach();
    read.mockResolvedValueOnce(png);
    await materializeStoryImages([{ inputImages: [two] }]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('每楼只排一张图，多图楼层离屏时撤回剩余任务', async () => {
    const first = deferred();
    const next = deferred<Array<{ url: string }>>();
    read.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
    const many = storyImageView({ inputImages: [one, two, 'lunhui-img:v1:third'] });
    const waiting = storyImageView({ images: [image('lunhui-img:v1:other')] });
    const closeA = many.subscribe(vi.fn());
    await Promise.resolve(); // 首楼已经发出，第二楼在途排队
    const closeB = waiting.subscribe(vi.fn());
    first.resolve(png);
    await Promise.resolve();
    expect(read).toHaveBeenLastCalledWith({ op: 'storyImages', tokens: ['lunhui-img:v1:other', two] });
    closeA();
    next.resolve([{ url: webp }, { url: png }]);
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    expect(waiting.getSnapshot().images?.[0].url).toBe(webp);
    closeB();
  });

  it('新挂载的楼层复用已载入的同图，即使首图仍在等待，也不会保留离屏楼层', async () => {
    const first = deferred();
    read.mockResolvedValueOnce(png).mockReturnValueOnce(first.promise);
    const active = storyImageView({ images: [image(one)] });
    const close = active.subscribe(vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    const second = storyImageView({ inputImages: [two, one] });
    const stop = second.subscribe(vi.fn());
    await Promise.resolve();
    close();
    expect(second.getSnapshot().inputImages?.[1]).toBe(png);
    first.resolve(webp);
    await Promise.resolve();
    expect(second.getSnapshot().inputImages).toEqual([webp, png]);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it('失败时只重试坏图，保留原下标、提示词和已载入的图片', async () => {
    read.mockRejectedValueOnce(new Error('缺失')).mockResolvedValueOnce(png).mockResolvedValueOnce(webp);
    const source = { images: [image(one), image(remote), image(two)], inputImages: [one] };
    const view = storyImageView(source);
    const unmount = view.subscribe(vi.fn());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(view.getSnapshot().error).toBeTruthy();
    expect(view.getSnapshot().images?.[2].url).toBe(png);
    expect(isStoryImagePlaceholder(view.getSnapshot().inputImages?.[0])).toBe(true);
    view.retry();
    await Promise.resolve();
    await Promise.resolve();
    expect(view.getSnapshot().error).toBeNull();
    expect(view.getSnapshot().images).toEqual([image(webp), image(remote), image(png)]);
    expect(view.getSnapshot().inputImages).toEqual([webp]);
    expect(read).toHaveBeenCalledTimes(3);
    unmount();
  });

  it('拒绝把非图片内容和未知协议作为图片地址', () => {
    for (const value of [null, '', one, 'data:text/html,xyz', 'file:///somewhere', 'javascript:noop()']) {
      expect(isStoryImagePlaceholder(storyImageSrc(value))).toBe(true);
    }
    for (const value of [png, remote, '/img/icon.png', 'blob:https://example.com/a']) {
      expect(storyImageSrc(value)).toBe(value);
    }
    const blocked = storyImageView({ inputImages: ['data:text/html,xyz'], images: [image('file:///somewhere')] });
    expect(isStoryImagePlaceholder(blocked.getSnapshot().images?.[0].url)).toBe(true);
    expect(isStoryImagePlaceholder(blocked.getSnapshot().inputImages?.[0])).toBe(true);
  });

  it('普通楼层不创建读图任务，同一楼层快速重新挂载时仍然只取一次', async () => {
    const images = [image(remote)];
    const direct = storyImageView({ images });
    expect(direct.getSnapshot().images).toBe(images);
    direct.subscribe(vi.fn())();
    expect(read).not.toHaveBeenCalled();
    const query = deferred();
    read.mockReturnValueOnce(query.promise);
    const view = storyImageView({ images: [image(one)] });
    const stale = vi.fn();
    view.subscribe(stale)();
    const latest = vi.fn();
    const unmount = view.subscribe(latest);
    await Promise.resolve();
    query.resolve(png);
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    expect(stale).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    expect(view.getSnapshot().images?.[0].url).toBe(png);
    unmount();
  });
});
