import { create } from 'zustand';
import { requestModels } from '../systems/requestModels';
import { persist } from '../platform/persist';
import type { ApiConfig } from './settingsStore';
import { useSettings } from './settingsStore';
import type { DiceMode, Difficulty, OutcomeLevel, AttrKey, Advantage, ResolveResult, DiceTuning } from '../systems/diceEngine';
import { DEFAULT_TUNING } from '../systems/diceEngine';
import type { StoryResult } from '../systems/storyTypes';

/* 剧情检定的设置与记录。AI 只识别行动，storyEngine 负责计算、免检和掷骰。
   保留旧档中的骰制、难度、草稿和历史字段，旧版调参与失败重掷不参与新规则。 */

/** 一次检定的历史记录 */
export interface DiceCheckRecord {
  story?: StoryResult;
  table?: import('../systems/tableDesk').Receipt;
  id: number;
  ts: number;
  actorName: string;
  actionText: string;
  attrLabel: string;
  difficulty?: Difficulty;
  opposed: boolean;
  opponentName?: string;
  mode: DiceMode;
  dice: number[];
  chosen: number;
  total: number;
  dc: number;
  P: number;
  level: OutcomeLevel;
  success: boolean;
  multiplier: number;
  backlash: boolean;
}

export interface DiceSettings {
  enabled: boolean;
  autoMode: boolean;
  diceReview: boolean;
  strict?: boolean;
  tabletop: boolean;
  tableManual: boolean;
  luckyPair?: boolean;  // 仅单人双卡模式，默认关闭，旧档与联机规则不变。
  mode: DiceMode;             // 'd20'（默认）/ 'd100'
  judgeMode: 'frontend' | 'ai' | 'ai-full'; // 兼容旧档，后两项统一为 AI 识别、程序裁定。
  rerollOnFail: number; // 仅为迁移旧配置保留，剧情骰禁用自动重掷。
  animMs: number;            // 摇骰动画时长（常驻，不做跳过开关）
  includeLuck: boolean;      // 幸运修正是否计入
  /** 难度基础率/DC 覆盖（留空用引擎默认 DIFFICULTY_BASE） */
  diffOverride: Partial<Record<Difficulty, { rate: number; dc: number }>>;
  /** 技能/天赋/装备封顶 + 递减强度（防装备池碾压；可调，留空用 DEFAULT_TUNING） */
  tuning: DiceTuning;
}

const DEFAULT_SETTINGS: DiceSettings = {
  enabled: true,
  autoMode: true,
  strict: false,
  tabletop: true,
  tableManual: true,
  luckyPair: false,
  diceReview: false,
  rerollOnFail: 0,
  mode: 'd20',
  judgeMode: 'ai',
  animMs: 760,
  includeLuck: false,
  diffOverride: {},
  tuning: { ...DEFAULT_TUNING },
};

// 兼容已保存的旧版 AI 骰子草稿。
interface JudgeOutcome {
  success: boolean;
  level: OutcomeLevel;
  reasoning: string;
  consequences: string[];
  usedAI: boolean;           // false = 回退到了前端结果
  error?: string;
}

/** 骰子页草稿：关闭面板后保留，再次打开恢复上次/进行中的检定（含结果） */
export interface DiceDraft {
  action: string;
  attrKey: AttrKey;
  difficulty: Difficulty;
  advantage: Advantage;
  extraMod: number;
  opposed: boolean;
  social: boolean;
  opponent: string;
  enemyAttrKey: AttrKey;
  result: ResolveResult | null;
  verdict: JudgeOutcome | null;
}

interface DiceState {
  settings: DiceSettings;
  history: DiceCheckRecord[];
  draft: DiceDraft | null;

  diceApi: ApiConfig;
  diceUseSharedApi: boolean;
  diceAvailableModels: string[];
  diceModelsLoading: boolean;
  diceModelsError: string;

  setSettings: (patch: Partial<DiceSettings>) => void;
  setDiffOverride: (d: Difficulty, v: { rate: number; dc: number } | null) => void;
  addHistory: (rec: Omit<DiceCheckRecord, 'id' | 'ts'>) => void;
  clearHistory: () => void;
  setDraft: (d: DiceDraft) => void;
  clearDraft: () => void;

  setDiceApi: (patch: Partial<ApiConfig>) => void;
  setDiceUseSharedApi: (v: boolean) => void;
  fetchDiceModels: () => Promise<void>;
}

const HISTORY_CAP = 50;

export const useDice = create<DiceState>()(
  persist(
    (set, get) => ({
      settings: { ...DEFAULT_SETTINGS },
      history: [],
      draft: null,

      diceApi: {
        baseUrl: 'https://api.openai.com/v1', apiKey: '', modelId: 'gpt-4o-mini',
        temperature: 0.4, maxTokens: 1024, topP: 1,
      },
      diceUseSharedApi: true,
      diceAvailableModels: [],
      diceModelsLoading: false,
      diceModelsError: '',

      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      setDiffOverride: (d, v) =>
        set((s) => {
          const next = { ...s.settings.diffOverride };
          if (v == null) delete next[d];
          else next[d] = v;
          return { settings: { ...s.settings, diffOverride: next } };
        }),
      addHistory: (rec) =>
        set((s) => ({
          history: [{ ...rec, id: Date.now() + Math.floor(Math.random() * 1000), ts: Date.now() }, ...s.history].slice(0, HISTORY_CAP),
        })),
      clearHistory: () => set({ history: [] }),
      setDraft: (d) => set({ draft: d }),
      clearDraft: () => set({ draft: null }),

      setDiceApi: (patch) => set((s) => ({ diceApi: { ...s.diceApi, ...patch } })),
      setDiceUseSharedApi: (v) => set({ diceUseSharedApi: v }),
      fetchDiceModels: async () => {
        const s = get();
        const api = s.diceUseSharedApi
          ? (() => { const ss = useSettings.getState(); return ss.textUseSharedApi ? ss.api : ss.textApi; })()
          : s.diceApi;
        if (!api.baseUrl || !api.apiKey) { set({ diceModelsError: '请先填写 API 地址和 Key' }); return; }
        set({ diceModelsLoading: true, diceModelsError: '' });
        try {
          const res = await requestModels(api);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          const models = (json.data ?? json.models ?? []).map((m: any) => m.id ?? m.name ?? '').filter(Boolean).sort();
          set({ diceAvailableModels: models, diceModelsLoading: false });
        } catch (e: any) {
          set({ diceModelsError: e.message ?? '请求失败', diceModelsLoading: false });
        }
      },
    }),
    {
      name: 'drpg-dice',
      merge: (persisted: any, current) => ({
        ...current,
        ...persisted,
        settings: { ...DEFAULT_SETTINGS, ...(persisted?.settings ?? {}), tuning: { ...DEFAULT_TUNING, ...(persisted?.settings?.tuning ?? {}) } },
        history: Array.isArray(persisted?.history) ? persisted.history : [],
        draft: persisted?.draft ?? null,
        diceApi: { ...current.diceApi, ...(persisted?.diceApi ?? {}) },
        diceUseSharedApi: persisted?.diceUseSharedApi ?? current.diceUseSharedApi,
        diceAvailableModels: [],
        diceModelsLoading: false,
        diceModelsError: '',
      }),
    },
  ),
);
