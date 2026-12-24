import { describe, expect, it } from 'vitest';
import { parseWorldBook, sigOfEntry, type WorldBook, type WorldBookEntry } from '../../store/settingsStore';
import { scanWorldBooks } from '../worldBookScan';
import { splitMvuBooks } from './worldbook';

function makeBook(...entries: Partial<WorldBookEntry>[]): WorldBook {
  const raw = entries.map(e => ({ uid: 1, content: '资料', constant: true, ...e }));
  return { ...parseWorldBook(JSON.stringify(raw), '同名书'), id: 'same', enabled: true, createdAt: 0 };
}

describe('MVU 世界书', () => {
  it('酒馆条目保留零层和身份，扫描层数与注入深度互不影响', () => {
    const { entries } = parseWorldBook(JSON.stringify({ entries: {
      0: { position: 4, depth: 0, role: 0, disable: false, scanDepth: 3 },
      1: { extensions: { position: 4, depth: 3, role: 2, scan_depth: 1 } },
      2: { position: 4, depth: -1, role: 5, disable: true, scanDepth: null },
    } }));
    expect(entries[0]).toMatchObject({ position: 4, depth: 0, role: 0, enabled: true, scanDepth: 3 });
    expect(entries[1]).toMatchObject({ position: 4, depth: 3, role: 2, scanDepth: 1 });
    expect(entries[2]).toMatchObject({ enabled: false, position: 4 });
    for (const key of ['depth', 'role', 'scanDepth']) expect(entries[2]).not.toHaveProperty(key);
    expect(sigOfEntry(entries[0])).not.toBe(sigOfEntry({ ...entries[0], scanDepth: 1 }));
  });

  it('按命中顺序分流，双标签共享、不重发初始化，合并生成保留变量重算视图', () => {
    const b = makeBook(
      { comment: '[MVU-plot]设定' }, { comment: '记录\\[mvu_update\\]' },
      { comment: '[mvu_Plot]资料[MVU-UPDATE]' }, { comment: '说明' },
      { comment: '[InitVar]' }, { comment: '[mvu_update]\\[INITVAR\\]' },
      { comment: '[mvu_plot]', enabled: false },
    );
    const ordinary = makeBook({ comment: '说明', content: '[mvu_update]' });
    const [plot, update, both, shared] = b.entries;
    const [other] = ordinary.entries;
    const hits = [update, other, both, plot, shared, ...b.entries.slice(4)];
    const split = splitMvuBooks([b, ordinary], hits, true);
    expect(split.story).toEqual([other, both, plot, shared]);
    expect(split.update).toEqual([update, both, shared]);
    const joined = splitMvuBooks([b, ordinary], hits, false);
    expect(joined.story).toEqual([update, other, both, plot, shared]);
    expect(joined.update).toEqual(split.update);
    expect(hits).toHaveLength(8);
  });

  it.each(['[mvu_plot]', '[MVU_UPDATE]', '\\[MVU-plot\\]'])('同书只需一个 %s 标记，无须当前命中；名字、内容和 UID 相同的普通书不串入', comment => {
    const marked = makeBook({ comment, constant: false, selective: true, key: ['未命中'] }, { comment: '相同' });
    const ordinary = makeBook({ comment: '相同' });
    const books = [ordinary, marked];
    const hits = scanWorldBooks(books, '');
    const { story, update } = splitMvuBooks(books, hits, true);
    expect(story).toEqual(hits);
    expect(update).toHaveLength(1);
    expect(update[0]).toBe(marked.entries[1]);
  });
});
