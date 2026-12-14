import { afterEach, describe, expect, it, vi } from 'vitest';
import { materializeStoryImages, storyImageView } from './storyImages';
import { clearNarrativeHtmlCache, narrativeHtmlCacheUsage, toHtmlWithImagesCached } from '../systems/narrativeHtml';
import { useSettings } from '../store/settingsStore';
import { useImageViewer } from '../store/imageViewerStore';

const read = vi.hoisted(() => vi.fn());
vi.mock('./sqlite', () => ({ sqlite: read }));

const png = 'data:image/png;base64,' + 'YWJj'.repeat(174762) + 'YWI=';
const reading = useSettings.getState().reading;

afterEach(() => {
  useSettings.setState({ reading });
  useImageViewer.getState().close();
  clearNarrativeHtmlCache();
  read.mockReset();
  vi.restoreAllMocks();
});

describe('虚拟列表重叠滚动的图片开销', () => {
  it('32 楼依次滚入同一张 512 KiB 的本机图片', async () => {
    // 只量出传给 HTML 的字符数和图片读取次数，不计浏览器解码后的像素内存。
    read.mockResolvedValue(png);
    const url = 'lunhui-img:v1:memory';
    let chars = 0;
    let release: (() => void) | undefined;
    for (let i = 0; i < 32; i++) {
      const row = storyImageView({ images: [{ url, anchor: '楼', nsfw: '', ts: 1, prompt: '' }] });
      const detach = row.subscribe(() => {});
      await Promise.resolve();
      await Promise.resolve();
      const html = toHtmlWithImagesCached(i, '第' + i + '楼', row.getSnapshot().images);
      expect(html).toContain('<img src="blob:');
      chars += html.length;
      release?.();
      release = detach;
    }
    release?.();
    console.info('32 楼，读图次数 %d，累计 HTML 字符数 %d', read.mock.calls.length, chars);
    expect(read).toHaveBeenCalledOnce();
    expect(chars).toBeLessThan(64 * 1024);
  });

  it('大图分段转换只生成一个临时地址，灯箱关闭后释放，导出仍取完整原图并检验缺图', async () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    read.mockResolvedValue(png);
    const rows = [{ inputImages: ['lunhui-img:v1:visible'] }];
    const a = storyImageView(rows[0]);
    const b = storyImageView(rows[0]);
    const closeA = a.subscribe(() => {});
    const closeB = b.subscribe(() => {});
    await Promise.resolve();
    await Promise.resolve();
    const src = a.getSnapshot().inputImages![0];
    expect(src).toMatch(/^blob:/);
    expect(b.getSnapshot().inputImages![0]).toBe(src);
    expect(create).toHaveBeenCalledOnce();
    const blob = create.mock.calls[0][0] as Blob;
    expect(blob.size).toBe(512 * 1024);
    expect(blob.type).toBe('image/png');
    expect(await blob.text()).toBe('abc'.repeat(174762) + 'ab');
    expect((await materializeStoryImages(rows))[0].inputImages[0]).toBe(png);
    expect(rows[0].inputImages[0]).toBe('lunhui-img:v1:visible');
    read.mockRejectedValueOnce(new Error('原图已移除'));
    await expect(materializeStoryImages(rows)).rejects.toThrow('原图已移除');
    closeA();
    expect(revoke).not.toHaveBeenCalled();
    useImageViewer.getState().open(src);
    closeB();
    expect(revoke).not.toHaveBeenCalled();
    useImageViewer.getState().close();
    expect(revoke).toHaveBeenCalledExactlyOnceWith(src);
  });

  it('不支持临时地址、SVG 和旧版换行编码安全地沿用原 URL', async () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('不支持'); });
    const inputs = [png, png.replace('image/png', 'image/svg+xml'), png.replace('YWJj', 'YWJj\n')];
    for (const value of inputs) {
      read.mockResolvedValueOnce(value);
      const row = storyImageView({ inputImages: ['lunhui-img:v1:legacy'] });
      const close = row.subscribe(() => {});
      await Promise.resolve();
      await Promise.resolve();
      expect(row.getSnapshot().inputImages![0]).toBe(value);
      close();
    }
    expect(create).toHaveBeenCalledOnce();
  });

  it('240 楼长正文保留近期模板，切换上下文可立即清空', () => {
    clearNarrativeHtmlCache();
    useSettings.setState({ reading: { ...reading, codexHl: false } });
    for (let i = 0; i < 240; i++) {
      const text = String(i).padStart(3, '0') + '〇'.repeat(32765);
      toHtmlWithImagesCached(i, text);
    }
    console.info('240 楼，缓存保留量按 UTF-16 估算', narrativeHtmlCacheUsage());
    const { entries, textBytes } = narrativeHtmlCacheUsage();
    expect(entries).toBeGreaterThan(0);
    expect(entries).toBeLessThan(240);
    expect(textBytes).toBeLessThanOrEqual(8 * 1024 * 1024);
    clearNarrativeHtmlCache();
    expect(narrativeHtmlCacheUsage()).toEqual({ entries: 0, textBytes: 0 });
  });

  it('短消息仍有条数上限，重复命中不重复记账，超大正文或内嵌图片不滞留', () => {
    useSettings.setState({ reading: { ...reading, codexHl: false } });
    for (let i = 0; i < 1000; i++) toHtmlWithImagesCached(i, '短消息');
    const usage = narrativeHtmlCacheUsage();
    expect(usage.entries).toBe(240);
    for (let i = 0; i < 50; i++) toHtmlWithImagesCached(999, '短消息');
    expect(narrativeHtmlCacheUsage()).toEqual(usage);
    const text = '大'.repeat(262145);
    expect(toHtmlWithImagesCached(999, text)).toBe(text);
    toHtmlWithImagesCached(998, 'data:image/png;base64,AA==');
    expect(narrativeHtmlCacheUsage().entries).toBe(238);
    expect(narrativeHtmlCacheUsage().textBytes).toBeLessThan(usage.textBytes);
  });
});
