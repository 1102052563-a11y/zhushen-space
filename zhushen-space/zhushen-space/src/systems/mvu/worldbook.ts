import type { WorldBook, WorldBookEntry } from '../../store/settingsStore';

// 标签可在注释任意位置。部分酒馆导出把方括号写成 \[mvu_plot\]。
const plot = /\[\s*mvu[_-]plot\s*\\?\]/i;
const updateOnly = /\[\s*mvu[_-]update\s*\\?\]/i;
const init = /\[\s*initvar\s*\\?\]/i;

/** 分流已经触发的条目。书的能力看整本书，标签本身不使条目常驻。
 * 使用原条目引用识别归属，避免导入书同名、重复 uid 时串书。 */
export function splitMvuBooks(books: WorldBook[], hits: WorldBookEntry[], separate: boolean) {
  const story: WorldBookEntry[] = [];
  const update: WorldBookEntry[] = [];
  if (!hits.length) return { story, update };

  const supported = new Set<WorldBookEntry>();
  for (const book of books) {
    if (!book.enabled || !book.entries.some(e => plot.test(e.comment) || updateOnly.test(e.comment))) continue;
    for (const entry of book.entries) supported.add(entry);
  }
  for (const entry of hits) {
    if (!entry.enabled || init.test(entry.comment)) continue;
    const forPlot = plot.test(entry.comment);
    const forUpdate = updateOnly.test(entry.comment);
    // 同时带两个标签的条目在两侧都保留。单次生成仍准备 update，供后续重 Roll。
    if (!separate || forPlot || !forUpdate) story.push(entry);
    if (supported.has(entry) && (!forPlot || forUpdate)) update.push(entry);
  }
  return { story, update };
}
