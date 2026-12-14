import { describe, expect, it, vi } from 'vitest';
import { lastAssistantText, PromptHistoryCache } from './promptHistory';

type Open = Parameters<PromptHistoryCache['open']>;
type Row = Open[0][number];
const options = (): Open[1] => ({
  global: [], preset: [], locked: false, depthSensitive: false, dynamic: false,
});
const row = (id: number, role: Row['role'] = 'assistant', content = String(id)): Row => ({ id, role, content });
const identity = (text: string) => text;

describe('提示词历史按需处理', () => {
  it('一万楼取末三楼时不读取前面楼层的文本，只执行三次渲染', () => {
    const history = Array.from({ length: 10_000 }, (_, i) => row(i + 1));
    Object.defineProperty(history[0], 'content', { get() { throw new Error('不应读取首楼正文'); } });
    const render = vi.fn(identity);
    const view = new PromptHistoryCache().open(history, options(), render);
    expect(render).not.toHaveBeenCalled();
    expect(view.tail(3)).toEqual([
      { role: 'assistant', content: '9998' },
      { role: 'assistant', content: '9999' },
      { role: 'assistant', content: '10000' },
    ]);
    expect(render.mock.calls).toEqual([
      ['9998', 'assistant', 2, true], ['9999', 'assistant', 1, true], ['10000', 'assistant', 0, true],
    ]);
  });

  it('普通上下文保留系统楼，记忆窗口跳过系统楼但按原楼层计算深度', () => {
    const rows = [
      row(1), row(3, 'user'), row(9, 'system'), { ...row(11), raw: '原稿' },
      { ...row(19, 'system'), raw: '系统原文' },
    ];
    const render = vi.fn((text: string, _: string, depth: number) => text + '/' + depth);
    const view = new PromptHistoryCache().open(rows, { ...options(), depthSensitive: true }, render);
    expect(view.tail(2, true)).toEqual([
      { role: 'user', content: '3/3' }, { role: 'assistant', content: '原稿/1' },
    ]);
    expect(view.tail(3)).toEqual([
      { role: 'system', content: '9' }, { role: 'assistant', content: '原稿/1' }, { role: 'system', content: '系统原文' },
    ]);
    expect(render.mock.calls).toEqual([['3', 'user', 3, false], ['原稿', 'assistant', 1, false]]);
    expect(view.tail(100, true).map(m => m.content)).toEqual(['1/4', '3/3', '原稿/1']);
  });

  it('零条、系统楼、空原文和全量上下文的边界互不干扰', () => {
    const render = vi.fn(identity);
    const cache = new PromptHistoryCache();
    const cfg = options();
    const empty = cache.open([], cfg, render);
    expect(empty.tail(3)).toEqual([]);
    expect(empty.full()).toEqual([]);
    expect(cache.open([row(1, 'system')], cfg, render).tail(3, true)).toEqual([]);
    const rows = [row(1, 'user'), { ...row(2), raw: '' }, row(4, 'system')];
    const view = cache.open(rows, cfg, render);
    expect(view.tail(0)).toEqual([]);
    expect(view.tail(0, true)).toEqual([]);
    expect(view.tail(-1)).toEqual([]);
    expect(view.tail(Number.NaN)).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(view.tail(rows.length)).toEqual([
      { role: 'user', content: '1' }, { role: 'assistant', content: '' }, { role: 'system', content: '4' },
    ]);
    expect(view.tail(Infinity)).toEqual(view.full());
    expect(render).toHaveBeenCalledOnce();
  });

  it('先取末楼再展开全文复用已有结果，返回的末楼对象不改变全文', () => {
    const render = vi.fn(identity);
    const view = new PromptHistoryCache().open([row(1), row(2), row(3)], options(), render);
    const recent = view.tail(2, true);
    const all = view.full();
    expect(view.full()).toBe(all);
    expect(view.tail(2)).toEqual(recent);
    recent[0].content = '调用方拼接';
    view.tail(1)[0].content = '调用方临时覆盖';
    expect(all.map(m => m.content)).toEqual(['1', '2', '3']);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('Agent 先生成全文时动态宏只在此请求展开一次，跨请求不复用旧值', () => {
    let n = 0;
    const render = vi.fn(() => '宏' + ++n);
    const cache = new PromptHistoryCache();
    const cfg = { ...options(), dynamic: true };
    const rows = [row(1), row(2, 'system'), row(4, 'user')];
    const first = cache.open(rows, cfg, render);
    const all = first.full();
    expect(first.tail(2)).toEqual(all.slice(-2));
    expect(first.tail(2, true)).toEqual([all[0], all[2]]);
    expect(first.full()).toBe(all);
    expect(render).toHaveBeenCalledTimes(2);
    expect(cache.open(rows, { ...cfg }, render).tail(1)[0].content).toBe('宏3');
    expect(cache.open(rows, { ...cfg, dynamic: false }, render).tail(1)[0].content).toBe('宏4');
    expect(cache.open(rows, cfg, render).tail(1)[0].content).toBe('宏5');
  });
});

describe('提示词缓存的失效与容量', () => {
  it('以真实原文、角色和烘焙标志判断缓存，等长编辑不会命中旧值', () => {
    const render = vi.fn((text: string, role: string, _depth: number, baked: boolean) => [text, role, baked].join('/'));
    const cache = new PromptHistoryCache();
    const cfg = options();
    const read = (message: Row) => cache.open([message], { ...cfg }, render).tail(1)[0].content;
    const base = row(1, 'assistant', '春天');
    expect(read(base)).toBe('春天/assistant/true');
    expect(read({ ...base, content: '冬天' })).toBe('冬天/assistant/true');
    expect(read({ ...base, raw: '冬天' })).toBe('冬天/assistant/false');
    expect(read({ ...base, content: '显示文本改变', raw: '冬天' })).toBe('冬天/assistant/false');
    expect(read({ ...base, role: 'user', raw: '冬天' })).toBe('冬天/user/false');
    expect(read({ ...base, role: 'user', raw: '秋天' })).toBe('秋天/user/false');
    expect(render).toHaveBeenCalledTimes(5);
  });

  it('全局配置或预设引用更换、锁定状态改变、显式清空都使旧结果失效', () => {
    const render = vi.fn(identity);
    const cache = new PromptHistoryCache();
    let cfg = options();
    const read = () => cache.open([row(1)], { ...cfg }, render).tail(1);
    read();
    read();
    expect(render).toHaveBeenCalledOnce();
    cfg = { ...cfg, global: [] };
    read();
    cfg = { ...cfg, preset: [] };
    read();
    cfg = { ...cfg, preset: undefined };
    read();
    cfg = { ...cfg, locked: true };
    read();
    cache.clear();
    read();
    expect(render).toHaveBeenCalledTimes(6);
  });

  it('仅带深度约束的规则会因末尾增加楼层而重新变换旧楼', () => {
    const render = vi.fn(identity);
    const cache = new PromptHistoryCache();
    const cfg = options();
    const base = [row(1), row(2)];
    const longer = [...base, row(3, 'system')];
    cache.open(base, cfg, render).full();
    cache.open(longer, { ...cfg }, render).full();
    expect(render).toHaveBeenCalledTimes(2);
    const sensitive = { ...cfg, depthSensitive: true };
    cache.open(base, sensitive, render).full();
    cache.open(longer, { ...sensitive }, render).full();
    cache.open(longer, { ...sensitive }, render).full();
    expect(render.mock.calls.slice(2)).toEqual([
      ['1', 'assistant', 1, true], ['2', 'assistant', 0, true],
      ['1', 'assistant', 2, true], ['2', 'assistant', 1, true],
    ]);
  });

  it('延迟取用旧请求时不能拿新规则的缓存或污染新请求', () => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const older = cache.open([row(1)], cfg, () => '旧规则');
    const nextCfg = { ...cfg, locked: true };
    const render = vi.fn(() => '新规则');
    const latest = cache.open([row(1)], nextCfg, render);
    expect(latest.tail(1)[0].content).toBe('新规则');
    expect(older.tail(1)[0].content).toBe('旧规则');
    expect(cache.open([row(1)], { ...nextCfg }, render).tail(1)[0].content).toBe('新规则');
    expect(render).toHaveBeenCalledOnce();
  });

  it('超过 512 个楼层后淘汰旧条目，仍可读取所有历史', () => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const render = vi.fn(identity);
    const rows = Array.from({ length: 513 }, (_, i) => row(i));
    const all = cache.open(rows, cfg, render).full();
    expect(all).toHaveLength(513);
    cache.open(rows, cfg, render).tail(512);
    expect(render).toHaveBeenCalledTimes(513);
    expect(cache.open([rows[0]], cfg, render).tail(1)).toEqual([all[0]]);
    expect(render).toHaveBeenCalledTimes(514);
  });

  it('原文和结果合计最多 1,048,576 字符，超大单楼直出且不挤掉已有缓存', () => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const render = vi.fn(identity);
    const read = (item: Row) => cache.open([item], cfg, render).tail(1)[0].content;
    const exact = row(1, 'user', '字'.repeat(524288));
    const oversized = row(2, 'assistant', exact.content + '字');
    expect(read(exact)).toBe(exact.content);
    expect(read(exact)).toBe(exact.content);
    expect(read(oversized)).toBe(oversized.content);
    expect(read(oversized)).toBe(oversized.content);
    read(exact);
    expect(render).toHaveBeenCalledTimes(3);
    read(row(3));
    read(exact);
    expect(render).toHaveBeenCalledTimes(5);
  });
});

describe('最后一条助手正文', () => {
  it('从后向前忽略其他角色，读取显示内容，不跳过空的末条回复', () => {
    const previous = { ...row(1), get content(): string { throw new Error('多读了较早楼层'); } };
    const rows = [previous, { ...row(3), raw: '原文' }, row(4, 'system'), row(8, 'user')];
    expect(lastAssistantText(rows)).toBe('3');
    expect(lastAssistantText([...rows, row(9, 'assistant', '')])).toBe('');
    expect(lastAssistantText([row(1, 'user'), row(2, 'system')])).toBe('');
    expect(lastAssistantText([])).toBe('');
  });
});
