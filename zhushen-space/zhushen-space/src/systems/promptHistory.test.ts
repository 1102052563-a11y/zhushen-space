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
  it('仅回传正文，旧楼的系统检定原文和新楼的凭据均不占历史输入，原判仍可重放',()=>{
    const block='<检定结果>\n【联合检定】艾琳主判 → 成功（D20 [18]）\n</检定结果>';
    const rows=[
      {...row(1,'user','撬锁'),diceBlock:block,dice:[{chosen:18}]},
      {...row(2,'assistant','门打开了。'),raw:'门打开了。\n'+block},
      row(3,'user','说明标签 <检定结果>文字</检定结果> 的作用'),
    ] as const;
    expect(new PromptHistoryCache().open(rows,options(),identity).tail(3)).toEqual([
      {role:'user',content:'撬锁'},{role:'assistant',content:'门打开了。'},{role:'user',content:rows[2].content},
    ]);
    expect(rows[0].diceBlock).toBe(block);
  });
  it('旧楼连同系统固定尾句清除多拍检定，保留相似原文、标签引语和系统楼', () => {
    const table = '<检定结果>\n【系统盲骰仲裁最终裁决】阿泽 · 巧手\nP1=12\n</检定结果>';
    const note = '按上面的裁决叙述本轮行动，不重复投骰、不改难度、不另输出判定卡。失败时不给折中收益。长交涉未收场只推进当前论点，收场按最终兴趣度执行。不要替玩家决定后续行动。';
    const full = [table, table.replace('P1=12', 'P2=6'), note].join('\n');
    const story = '<检定结果>\n阿泽 · 调查\nD100 67，通过线 55 · 失败\n本次后果为「错过线索」\n</检定结果>';
    const guidance = '仅依据系统已定的成败与代价续写场景，不重掷、不改判，不额外结算战斗或掉落。有代价的成功须同时体现达成的目标和付出的代价。';
    const replay = '<检定结果>阿泽（敏捷）d20 掷出 12，成功。锁开了。</检定结果>\n请遵守原检定结果。';
    const rows = [
      { ...row(1, 'user', '撬锁'), raw: '撬锁\n' + full },
      { ...row(2, 'assistant'), raw: ['调查', story, story, guidance, '天亮了。'].join('\n').replaceAll('\n', '\r\n') },
      { ...row(3, 'user'), raw: '推门\n' + replay },
      row(4, 'user', '这是示例 ' + table + '\n' + note),
      row(5, 'assistant', '传言。\n' + note),
      row(6, 'user', '说明\n<检定结果>文字</检定结果>\n请遵守原检定结果。'),
      row(7, 'system', full),
      row(8, 'user', '开门\n' + table + '\n' + note + '我不同意。'),
    ];
    const view = new PromptHistoryCache().open(rows, options(), identity).tail(rows.length);
    expect(view.map(m => m.content)).toEqual(['撬锁', '调查\r\n天亮了。', '推门',
      ...rows.slice(3, 7).map(r => r.content), '开门\n' + note + '我不同意。']);
    expect(rows[0].raw).toBe('撬锁\n' + full);
  });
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
    expect(empty.tail(Infinity)).toEqual([]);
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
    expect(view.tail(Infinity)).toEqual(view.tail(rows.length));
    expect(render).toHaveBeenCalledOnce();
  });

  it('先取末楼再展开全文复用已有结果，返回的末楼对象不改变全文', () => {
    const render = vi.fn(identity);
    const view = new PromptHistoryCache().open([row(1), row(2), row(3)], options(), render);
    const recent = view.tail(2, true);
    const all = view.tail(Infinity);
    expect(view.tail(Infinity)).toEqual(all);
    expect(view.tail(2)).toEqual(recent);
    recent[0].content = '调用方拼接';
    view.tail(1)[0].content = '调用方临时覆盖';
    expect(all.map(m => m.content)).toEqual(['1', '2', '3']);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('动态宏只展开窗口内的对话，跨请求不复用旧值', () => {
    let n = 0;
    const render = vi.fn(() => '宏' + ++n);
    const cache = new PromptHistoryCache();
    const cfg = { ...options(), dynamic: true };
    const rows = [row(1), row(2, 'system'), row(4, 'user')];
    const active = cache.open(rows, cfg, render);
    expect(active.tail(Infinity)).toEqual([
      { role: 'assistant', content: '宏1' }, { role: 'system', content: '2' }, { role: 'user', content: '宏2' },
    ]);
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
    cache.open(base, cfg, render).tail(Infinity);
    cache.open(longer, { ...cfg }, render).tail(Infinity);
    expect(render).toHaveBeenCalledTimes(2);
    const sensitive = { ...cfg, depthSensitive: true };
    cache.open(base, sensitive, render).tail(Infinity);
    cache.open(longer, { ...sensitive }, render).tail(Infinity);
    cache.open(longer, { ...sensitive }, render).tail(Infinity);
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
    const all = cache.open(rows, cfg, render).tail(Infinity);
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

describe('长对话的发送窗口', () => {
  it('一万楼发送末三楼只索引末三楼各一次，不倒扫再正扫', () => {
    const reads: number[] = [];
    const rows = new Proxy(Array.from({ length: 10_000 }, (_, i) => row(i)), {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads.push(Number(key));
        return Reflect.get(target, key, receiver);
      },
    });
    const view = new PromptHistoryCache().open(rows, options(), identity);
    expect(view.tail(3).map(r => r.content)).toEqual(['9997', '9998', '9999']);
    expect(reads).toEqual([9997, 9998, 9999]);
  });

  it('固定 3 楼窗口连续发送，只保留最近 8 楼，切回大窗口时重算更早的正文', () => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const render = vi.fn(identity);
    const rows = Array.from({ length: 10_000 }, (_, i) => row(i));
    for (let i = 0; i < 300; i++) {
      cache.open(rows, cfg, render).tail(3);
      rows.push(row(rows.length), row(rows.length + 1));
    }
    expect(render).toHaveBeenCalledTimes(3 + 299 * 2);
    render.mockClear();
    cache.open(rows, cfg, render).tail(512);
    expect(render).toHaveBeenCalledTimes(512 - 8);
    // 从全文切回小窗口时也立即收缩，不继续持有此前的 512 条。
    cache.open(rows, cfg, render).tail(3);
    render.mockClear();
    cache.open(rows, cfg, render).tail(512);
    expect(render).toHaveBeenCalledTimes(512 - 8);
  });

  it.each([
    { size: 640, length: 6, retained: 512 },
    { size: 100, length: 8192, retained: 64 },
  ])('超出缓存上限的 $size 楼窗口，重复读取只重算未保留的前缀', ({ size, length, retained }) => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const render = vi.fn(identity);
    const text = '字'.repeat(length);
    const rows = Array.from({ length: 10_000 }, (_, i) => row(i, 'assistant', text));
    const first = cache.open(rows, cfg, render).tail(size);
    expect(render).toHaveBeenCalledTimes(size);
    render.mockClear();
    expect(cache.open(rows, cfg, render).tail(size)).toEqual(first);
    expect(render).toHaveBeenCalledTimes(size - retained);
  });

  it('系统楼密集时按实际返回的对话楼数保留缓存，深度仍然计算系统楼', () => {
    const rows = [row(1), row(2, 'user'), ...Array.from({ length: 800 }, (_, i) => row(i + 3, 'system'))];
    const cache = new PromptHistoryCache();
    const cfg = { ...options(), depthSensitive: true };
    const render = vi.fn((text: string, _role: string, depth: number) => text + '/' + depth);
    expect(cache.open(rows, cfg, render).tail(600, true).map(r => r.content)).toEqual(['1/801', '2/800']);
    expect(cache.open(rows, cfg, render).tail(Infinity, true).map(r => r.content)).toEqual(['1/801', '2/800']);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('同一配置对象切换深度规则后，延迟读取旧窗口不会污染新请求', () => {
    const cache = new PromptHistoryCache();
    const cfg = options();
    const rows = [row(7)];
    const frozen = cache.open(rows, cfg, () => '旧规则');
    expect(frozen.tail(1)[0].content).toBe('旧规则');
    cfg.depthSensitive = true;
    const active = cache.open(rows, cfg, (source, _, depth) => source + '/' + depth);
    expect(active.tail(1)[0].content).toBe('7/0');
    rows.push(row(8, 'system'));
    expect(active.tail(Infinity)[0].content).toBe('7/1');
    expect(frozen.tail(1, true)[0].content).toBe('旧规则');
    expect(active.tail(1, true)[0].content).toBe('7/1');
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
