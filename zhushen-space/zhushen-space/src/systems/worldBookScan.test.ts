import { describe, expect, it, vi } from 'vitest';
import type { WorldBook, WorldBookEntry } from '../store/settingsStore';
import { passActiveWhen } from './promptConditions';
import { scanWorldBooks } from './worldBookScan';
import { selectCraftWbEntries } from './craftWorldBook';
import { selectJoyWbEntries } from './joyWorldBook';

vi.mock('./runtimeVars', () => ({ buildRuntimeVars: () => ({ 阶位: '五阶' }) }));

function entry(key: string[], patch: Partial<WorldBookEntry> = {}): WorldBookEntry {
  return {
    uid: 1, key, keysecondary: [], comment: '', content: '', enabled: true,
    constant: false, selective: true, order: 100, position: 0, ...patch,
  };
}
function book(entries: WorldBookEntry[], enabled = true): WorldBook {
  return { id: 'shared-id', name: '世界书', enabled, entries, createdAt: 0 };
}
const padding = () => book([entry(Array.from({ length: 180 }, (_, i) => '填充词' + i))]);

// 对照正文原先逐条 includes 的行为。
function reference(books: WorldBook[], ctx: string, homeBare: string, when: (e: WorldBookEntry) => boolean) {
  return books.filter(b => b.enabled).flatMap(b => b.entries.filter(e => e.enabled && when(e) && (
    e.constant ||
    (e.selective && e.key.some(k => k && ctx.includes(k.toLowerCase()))) ||
    (!!homeBare && (e.comment || '').endsWith(homeBare + '乐园'))
  )));
}

describe('世界书关键词索引', () => {
  it.each([false, true])('scanDepth 按楼层局部匹配，不混入更早的命中；索引=%s', indexed => {
    const latest = entry(['甲'], { scanDepth: 1 });
    const prior = entry(['Nest'], { scanDepth: 1 });
    const twoBack = entry(['乙'], { scanDepth: 3, depth: 0 });
    const older = entry(['丙'], { scanDepth: 3 });
    const normal = entry(['丙']);
    const zero = entry(['甲'], { scanDepth: 0 });
    const fixed = entry([], { scanDepth: 0, constant: true });
    const books = [...(indexed ? [padding()] : []), book([latest, prior, twoBack, older, normal, zero, fixed])];
    const recent = ['甲', 'NEST', '乙', '丙'];
    const text = recent.join(' ').toLowerCase();
    expect(scanWorldBooks(books, text, { recent })).toEqual([latest, twoBack, normal, fixed]);
    prior.scanDepth = 2;
    expect(scanWorldBooks(books, text, { recent })).toEqual([latest, prior, twoBack, normal, fixed]);
    expect(scanWorldBooks(books, text)).toEqual([latest, prior, twoBack, older, normal, zero, fixed]);
  });

  it('重叠关键词、后缀、大小写和特殊符号都按字面匹配，保留同名条目及注入位置', () => {
    const a = entry(['火', '火', '青火']);
    const b = entry(['火焰'], { position: 4, depth: 3, role: 2 });
    const c = entry(['🔥FlAmE', '青火焰']);
    const d = entry(['I\u0307']);
    const e = entry(['火焰', '']);
    const books = [padding(), book([a, b, c, d]), book([entry(['/火.*/']), entry(['']), e])];
    const hits = scanWorldBooks(books, '青火焰 青火焰 İ'.toLowerCase());
    expect(hits).toEqual([a, b, c, d, e]);
    expect(hits[1]).toBe(b);
    expect(scanWorldBooks(books, '🔥flame')).toEqual([c]);
    expect(scanWorldBooks(books, '/火.*/')).toEqual([a, books[2].entries[0]]);
    expect(scanWorldBooks(books, '')).toEqual([]);
  });

  it('按原顺序逐一判断启用条目的 random 条件，未命中也求值，每轮重新判断常驻与所属乐园', () => {
    const gated = (patch: Partial<WorldBookEntry> = {}) => entry(['火'], { activeWhen: 'random:50', ...patch });
    const miss = gated({ key: ['冰'] });
    const always = gated({ constant: true });
    const home = gated({ selective: false, comment: '[mvu_plot]天启乐园' });
    const unrelated = entry([], { comment: '天启乐园(笔法)' });
    const match = gated();
    const books = [padding(), book([miss, always, gated({ enabled: false })]), book([gated()], false), book([home, unrelated, match])];
    const calls: WorldBookEntry[] = [];
    const rolls = [0.8, 0.8, 0.1, 0.1, 0.1, 0.1, 0.1, 0.8];
    const when = (e: WorldBookEntry) => {
      calls.push(e);
      return passActiveWhen(e.activeWhen, { random: () => rolls.shift()! });
    };
    expect(scanWorldBooks(books, '火', { when, homeBare: '天启' })).toEqual([home, match]);
    expect(calls).toEqual([books[0].entries[0], miss, always, home, unrelated, match]);
    expect(scanWorldBooks(books, '火', { when, homeBare: '轮回' })).toEqual([always]);
    expect(rolls).toEqual([]);
  });

  it('复用同一书单时可原地改词、替换正文、调整启用状态与顺序，同 UID 的不同分支互不影响', () => {
    const a = entry(['契约']);
    const b = entry(['猎人']);
    const books = [padding(), book([a, b])];
    expect(scanWorldBooks(books, '契约')).toEqual([a]);
    a.key[0] = '猎人';
    expect(scanWorldBooks(books, '契约')).toEqual([]);
    const edited = { ...b, content: '更新的正文' };
    books[1].entries = [edited, a];
    expect(scanWorldBooks(books, '猎人')).toEqual([edited, a]);
    a.selective = false;
    expect(scanWorldBooks(books, '猎人')).toEqual([edited]);
    a.constant = true;
    edited.enabled = false;
    expect(scanWorldBooks(books, '猎人')).toEqual([a]);
    const other = [padding(), book([b])];
    expect(scanWorldBooks(other, '猎人')).toEqual([b]);
    books[1].enabled = false;
    expect(scanWorldBooks(books, '猎人')).toEqual([]);
    books[1] = book([edited, b]);
    expect(scanWorldBooks(books, '猎人')).toEqual([b]);
  });

  it('单个异常长词超出建树上限时，前后条目和同条目里后续关键词仍可命中', () => {
    const first = entry(['天启']);
    const oversized = entry(['初始', '长'.repeat(200_000), '后缀']);
    const last = entry(['猎人']);
    const books = [padding(), book([first, oversized, last])];
    expect(scanWorldBooks(books, '天启 后缀 猎人')).toEqual([first, oversized, last]);
    expect(scanWorldBooks(books, '初始')).toEqual([oversized]);
  });

  it('提前编译不会因条件未通过的旧条目缺失 key 而中断其他条目', () => {
    const old = { ...entry([]), key: undefined } as unknown as WorldBookEntry;
    const valid = entry(['猎人']);
    const when = (e: WorldBookEntry) => e !== old;
    expect(scanWorldBooks([padding(), book([old, valid])], '猎人', { when })).toEqual([valid]);
  });

  it('与原扫描差分比对小书、索引和多本中英混合书，包含重复、禁用、字面正则和代理对', () => {
    let seed = 132;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const atoms = ['a', 'B', 'aB', 'aBc', '战', '战斗', '斗', '乐园', '0', ' ', '(', '\\w', '[', 'İ', 'É', '🔥', '\uD83D', 'Δ', 'ς', ''];
    const text = (n: number) => Array.from({ length: n }, () => atoms[rand(atoms.length)]).join('');
    for (const size of [7, 300]) {
      const books = Array.from({ length: 3 }, () => book(Array.from({ length: size }, (_, i) =>
        entry(Array.from({ length: 3 }, () => text(rand(5))), {
          uid: i % 40, enabled: rand(8) !== 0, selective: rand(5) !== 0, constant: rand(21) === 0,
          comment: rand(24) === 0 ? '[档案]天启乐园' : text(4),
        }))));
      for (let turn = 0; turn < 35; turn++) {
        const ctx = text(rand(180)).toLowerCase();
        const homeBare = turn % 2 ? '天启' : '';
        const when = (e: WorldBookEntry) => (turn + e.uid) % 9 !== 0;
        if (turn % 5 === 0) books[0].enabled = !books[0].enabled;
        if (turn % 3 === 0) books[1].entries[rand(size)].key[1] = text(2);
        const expected = reference(books, ctx, homeBare, when);
        const actual = scanWorldBooks(books, ctx, { homeBare, when });
        expect(actual.length).toBe(expected.length);
        expect(actual.every((row, i) => row === expected[i])).toBe(true);
      }
    }
  });

  it('停用依赖旧数据源的常驻或关键词条目，保留不受影响的条目', () => {
    const normal = entry(['战斗']);
    const old = entry([], { constant: true, activeWhen: 'cell:人物/角色/好感度 > 20' });
    const negated = entry(['战斗'], { activeWhen: '!db:x' });
    const books = [book([normal, old, negated])];
    expect(selectCraftWbEntries(books, '战斗')).toEqual([normal]);
    expect(selectJoyWbEntries(books, '战斗')).toEqual([normal]);
  });

  it('合成按 order 升序，欢愉宫保留书内顺序，变量和 seed 条件仍然生效', () => {
    const later = entry(['BOSS'], { order: 100, activeWhen: 'seed:boss' });
    const earlier = entry([], { order: 1, constant: true, activeWhen: 'var:阶位 == 五阶' });
    const blocked = entry([], { constant: true, activeWhen: 'var:阶位 == 六阶' });
    const books = [padding(), book([later, earlier, blocked])];
    expect(selectCraftWbEntries(books, '打Boss')).toEqual([earlier, later]);
    expect(selectJoyWbEntries(books, '打Boss')).toEqual([later, earlier]);
  });
});
