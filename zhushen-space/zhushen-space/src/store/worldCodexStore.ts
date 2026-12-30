import { create } from 'zustand';
import { persist } from '../platform/persist';
import { lzStorage } from '../systems/compressedStorage';
import type { Article } from './codexLibraryStore';

// 旧版只随档保存。旧页可能已经混入其它作品，必须由玩家确认后才可移入跨档书架。
export interface WorldCodexEntry {
  ipName: string;
  sections: Record<string, Article>;
}
export interface Journal {
  notes: Record<string, Article>;
  stars: string[];
  recent: string[];
  searches: string[];
  page: string;
  scroll: number;
  last?: string;
  marks?: Record<string, { state: string; evidence: string }>;
  tab?: string;
  filter?: string;
  query?: string;
}
export const blankJournal = (): Journal => ({ notes: {}, stars: [], recent: [], searches: [], page: 'world_summary', scroll: 0 });
interface CodexState {
  enabled: boolean;
  byWorld: Record<string, WorldCodexEntry>;
  journals: Record<string, Journal>;
  bindings: Record<string, { name: string; edition: string }>;
  setEnabled(v: boolean): void;
  bind(scope: string, name: string, edition: string): void;
  edit(scope: string, change: (prev: Journal) => Partial<Journal>): void;
  clearWorld(key: string): void;
  clearAll(): void;
}

export function resolveCodexEntry(byWorld: Record<string, WorldCodexEntry>, worldName: string) {
  const key = worldName.trim();
  if (!key) return;
  if (Object.hasOwn(byWorld, key) && byWorld[key].ipName.trim() === key) return byWorld[key];
  const exact = Object.values(byWorld).filter(b => b.ipName.trim() === key);
  return exact.length === 1 ? exact[0] : undefined;
}

export const useWorldCodex = create<CodexState>()(persist(set => ({
  enabled: true, byWorld: {}, journals: {}, bindings: {},
  setEnabled: enabled => set({ enabled }),
  bind: (scope, name, edition) => set(s => ({ bindings: { ...s.bindings, [scope]: { name, edition } } })),
  edit: (scope, change) => set(s => {
    const prev = s.journals[scope] ?? blankJournal();
    return { journals: { ...s.journals, [scope]: { ...prev, ...change(prev) } } };
  }),
  clearWorld: key => set(s => {
    const byWorld = { ...s.byWorld };
    delete byWorld[key];
    return { byWorld };
  }),
  clearAll: () => set({ byWorld: {}, journals: {}, bindings: {} }),
}), {
  name: 'drpg-world-codex', storage: lzStorage(),
  merge: (saved, current) => {
    const old = saved as Partial<CodexState> | null;
    const journals = Object.fromEntries(Object.entries(old?.journals ?? {}).map(([scope, journal]) => {
      // 旧版 through 与实际停留的页面、词条、滚动位置无关。
      const restored: Journal & { through?: string } = { ...blankJournal(), ...journal };
      delete restored.through;
      return [scope, restored];
    }));
    return { ...current, enabled: old?.enabled !== false, byWorld: old?.byWorld ?? {},
      journals, bindings: old?.bindings ?? {} };
  },
}));
