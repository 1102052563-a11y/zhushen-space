import { create } from 'zustand';
import { persist } from '../platform/persist';
import type { CreationTemplateData } from '../systems/characterCreation';

// 工坊和已保存的模板继续共用原有数据结构。
export type { CreationTemplateData };

export interface SavedTemplate { id: string; name: string; createdAt: number; data: CreationTemplateData }

interface CreationTemplateState {
  templates: SavedTemplate[];
  addTemplate: (name: string, data: CreationTemplateData) => void;  // 同名覆盖
  removeTemplate: (id: string) => void;
}

export const useCreationTemplates = create<CreationTemplateState>()(
  persist(
    (set) => ({
      templates: [],
      addTemplate: (name, data) =>
        set((s) => {
          const nm = name.trim() || `模板 ${new Date().toLocaleString()}`;
          const idx = s.templates.findIndex((t) => t.name === nm);
          const entry: SavedTemplate = { id: idx >= 0 ? s.templates[idx].id : `tpl_${Date.now()}`, name: nm, createdAt: Date.now(), data };
          const next = [...s.templates];
          if (idx >= 0) next[idx] = entry; else next.unshift(entry);
          return { templates: next };
        }),
      removeTemplate: (id) => set((s) => ({ templates: s.templates.filter((t) => t.id !== id) })),
    }),
    { name: 'drpg-creation-templates' }
  )
);
