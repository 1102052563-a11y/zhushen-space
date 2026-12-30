import { describe, it, expect } from 'vitest';
import { toHtmlWithImages, toHtmlWithImagesCached } from './narrativeHtml';

/* 渲染层缓存（治「打字卡几秒」）：按楼层 id + 内容签名记忆化 toHtmlWithImages。
   核心正确性 = 内容没变才复用、内容一变必重算（绝不留旧 HTML 残影）。 */
describe('toHtmlWithImagesCached', () => {
  it('结算块只按原有标题选择提示样式，正文和无标题引用不推断类型', () => {
    for (const [title, kind] of [['任务推进', 'quest'], ['感知判定', 'check'], ['系统提示', 'notice']]) {
      const html = toHtmlWithImages('【' + title + '】\n任务判定文本。');
      expect(html).toContain('data-ruling="' + kind + '"');
      expect(html).toContain('任务判定文本。');
    }
    expect(toHtmlWithImages('> 任务判定文本。')).toContain('data-ruling="entry"');
    expect(toHtmlWithImages('他的任务是等待提示。')).not.toContain('data-ruling');
  });

  it('同锚点和无锚点补图保持原顺序，重叠的锚点仍匹配正文', () => {
    const pictures = ['门', '门前。', '门前。', '', '无匹配'].map((anchor, index) => ({
      anchor, url: `https://example.org/${index}`, ts: index, nsfw: 'sfw', prompt: '',
    }));
    const html = toHtmlWithImagesCached(25, '门前。远处是桥。', pictures);
    expect([...html.matchAll(/<img [^>]*?data-img-idx="(\d+)"/g)].map(m => m[1])).toEqual(['0', '1', '2', '3', '4']);
    expect(html.indexOf('data-img-idx="2"')).toBeLessThan(html.indexOf('远处是桥。'));
    expect(html.indexOf('data-img-idx="3"')).toBeGreaterThan(html.indexOf('远处是桥。'));
  });

  it('相同 id+内容 → 与直接调用完全一致，二次调用命中缓存', () => {
    const t = '苏晓拔剑，寒光一闪，直取咽喉。';
    const direct = toHtmlWithImages(t);
    const a = toHtmlWithImagesCached(1, t);
    const b = toHtmlWithImagesCached(1, t);
    expect(a).toBe(direct);   // 缓存版产出 = 原函数产出
    expect(b).toBe(a);        // 二次调用（打字等无关重渲染）返回同值
  });

  it('同一 id 内容变了 → 重算，绝不返回旧 HTML（编辑正文/流式追加不留残影）', () => {
    const first = toHtmlWithImagesCached(2, '第一版正文内容。');
    const second = toHtmlWithImagesCached(2, '改写之后的正文内容。');
    expect(second).not.toBe(first);
    expect(second).toContain('改写之后的正文内容');
    expect(second).not.toContain('第一版正文内容');
    expect(second).toBe(toHtmlWithImages('改写之后的正文内容。'));   // 与现算一致（不是缓存拼凑）
  });

  it('不同 id 互不串档', () => {
    const x = toHtmlWithImagesCached(10, 'AAA 的故事。');
    const y = toHtmlWithImagesCached(11, 'BBB 的故事。');
    expect(x).toContain('AAA');
    expect(y).toContain('BBB');
    expect(x).not.toContain('BBB');
  });

  it('同一个楼层从占位图到加载完成再到重生成，不在缓存中保存旧图片', () => {
    const text = '门前。门后。';
    const picture = { anchor: '门前。', url: 'lunhui-img:v1:a', ts: 2, prompt: '不应渲染的提示词', nsfw: 'sfw' };
    const pending = toHtmlWithImagesCached(20, text, [picture]);
    expect(pending).not.toContain('lunhui-img:');
    expect(pending).toContain('data:image/svg+xml,');
    const png = 'data:image/png;base64,YWJj';
    const loaded = toHtmlWithImagesCached(20, text, [{ ...picture, url: png }]);
    expect(loaded).toContain(png);
    expect(loaded.indexOf(png)).toBeLessThan(loaded.indexOf('门后。'));
    const newPicture = { ...picture, url: 'https://example.org/new.webp', nsfw: '新版' };
    const changed = toHtmlWithImagesCached(20, text, [newPicture]);
    expect(changed).toContain(newPicture.url);
    expect(changed).toContain('alt="新版"');
    expect(changed).not.toContain(png);
    expect(changed).not.toContain('不应渲染的提示词');
    const moved = toHtmlWithImagesCached(20, text, [{ ...newPicture, anchor: '门后。' }]);
    expect(moved.indexOf(newPicture.url)).toBeGreaterThan(moved.indexOf('门后。'));
    expect(toHtmlWithImagesCached(20, text, [])).not.toContain('<img');
  });

  it('替换图片时只展开一层，地址与说明中的引号安全转义，原文占位符不串图', () => {
    const image = { anchor: '', url: 'https://example.org/@@ZSIMG1@@?a=1&b="2"', nsfw: '描述" title="abc<>&', ts: 3, prompt: '' };
    const html = toHtmlWithImages('保留 @@ZSIMG1@@', [image, { ...image, url: 'data:image/webp;base64,AA==' }]);
    expect(html).toContain('src="https://example.org/@@ZSIMG1@@?a=1&amp;b=&quot;2&quot;"');
    expect(html).toContain('alt="描述&quot; title=&quot;abc&lt;&gt;&amp;"');
    expect(html).toContain('保留 @@ZSIMG1@@');
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('data-img-idx="1"');
  });
});
