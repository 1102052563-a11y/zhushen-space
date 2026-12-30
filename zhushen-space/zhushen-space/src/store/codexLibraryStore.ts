import { create } from 'zustand';
import { persist } from '../platform/persist';
import { lzStorage } from '../systems/compressedStorage';
import type { SourceNote } from '../systems/webCitations';
import type { CodexSearch } from '../systems/codexSearch';

// 只保存有明确作品、版本的原著资料。玩家入场、问答、检索历史都属于随档状态。
export const DEFAULT_EDITION = '原著正篇';
export const LIBRARY_KEY = 'drpg-codex-library';
export const editionKey = (name: string, edition = DEFAULT_EDITION) =>
  JSON.stringify([name.trim().normalize('NFC').toLowerCase(), edition.trim().normalize('NFC') || DEFAULT_EDITION]);
export interface TextVersion {
  content: string;
  updatedAt: number;
  sources?: string[];
  sourceNotes?: SourceNote[];
  search?: CodexSearch;
  author?: 'ai' | 'player' | 'import';
  title?: string;
}
export interface Article extends TextVersion { previous?: TextVersion }
export interface WorkBook { ipName: string; edition: string; sections: Record<string, Article> }

export function versioned(next: TextVersion, prev?: Article): Article {
  if (!prev) return next;
  const { previous, ...last } = prev;
  const unchanged = next.content === last.content && next.author === last.author &&
    JSON.stringify(next.sources ?? []) === JSON.stringify(last.sources ?? []);
  return { ...next, previous: unchanged ? previous : last };
}
export function safeCitations(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  return Array.from(new Set(urls.filter((s): s is string => {
    if (typeof s !== 'string' || s.length > 4096 || !s.startsWith('https://')) return false;
    try {
      const u = new URL(s);
      return !u.username && !u.password && ![...u.searchParams.keys()].some(k => /^(?:key|api[_-]?key|access_token|token)$/i.test(k));
    } catch { return false; }
  }))).slice(0, 20);
}
const keys = ['world_summary','key_plot_points','hidden_arc','unique_assets','canon_characters_bio','factions','power_system'];
export function exportBook(book: WorkBook) {
  return JSON.stringify({ format: 'world-codex/v1', work: book.ipName, edition: book.edition,
    sections: Object.entries(book.sections).map(([key, section]) => ({
      key, content: section.content, sources: safeCitations(section.sources),
    })) }, null, 2);
}
export function importBook(text: string): WorkBook {
  const bad = () => new Error('请输入有效的世界百科作品资料。');
  if (text.length > 2_000_000) throw bad();
  const obj = JSON.parse(text.replace(/^\uFEFF/, ''));
  const label = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= 120 && !/[\u0000-\u001f]/.test(s);
  if (obj?.format !== 'world-codex/v1' || !label(obj.work) || !label(obj.edition) || !Array.isArray(obj.sections)
    || !obj.sections.length || obj.sections.length > keys.length) throw bad();
  const sections: WorkBook['sections'] = {};
  for (const s of obj.sections) {
    if (!keys.includes(s?.key) || Object.hasOwn(sections, s.key) || typeof s.content !== 'string'
      || !s.content.trim() || s.content.length > 200000) throw bad();
    sections[s.key] = { author: 'import', updatedAt: Date.now(), content: s.content.trim(), sources: safeCitations(s.sources) };
  }
  return { ipName: obj.work.trim(), edition: obj.edition.trim(), sections };
}
interface Library {
  books: Record<string, WorkBook>;
  web: boolean;
  prefs: (patch: Pick<Library, 'web'>) => void;
  save: (book: WorkBook) => void;
  remove: (id: string) => void;
}
export const useCodexLibrary = create<Library>()(persist((set) => ({
  books: {}, web: false,
  prefs: ({ web }) => set({ web }),
  save: book => set(s => {
    const id = editionKey(book.ipName, book.edition);
    const sections = { ...s.books[id]?.sections };
    for (const [key, value] of Object.entries(book.sections)) {
      if (!keys.includes(key) || !value.content.trim()) continue;
      sections[key] = versioned(value, sections[key]);
    }
    return { books: { ...s.books, [id]: { ...book, sections } } };
  }),
  remove: id => set(s => {
    const books = { ...s.books };
    delete books[id];
    return { books };
  }),
}), {
  name: LIBRARY_KEY, storage: lzStorage(),
  merge: (saved, current) => {
    // 只还原仍在使用的字段，避免旧版 mode 被合并回书架并再次写入。
    const old = saved as Partial<Library> | null;
    return { ...current, books: old?.books ?? current.books, web: old?.web ?? current.web };
  },
}));
