import { create } from 'zustand';
import type { RollHistory } from '../systems/mvu/rerollFeedback';

// 被拒绝的重算结果只用于当前回合的诊断，不能覆盖已保存的更新块。
interface MvuRollFailureState {
  history?: RollHistory;
  refining?: { id: number; part: number; total: number; stop(): void };
  failure?: { id: number; code: string; reason: string; group?: string; action?: 'fill'; npcId?: string; recoveryIncomplete?: boolean };
  fill?: {
    id: number;
    code: string;
    count: number;
    localRepair?: boolean;
    minimumOnly?: boolean;
    fallbackReason?: string;
    skipped?: string[];
    repairedCode?: string;
    repairs?: string[];
    detail?: { expanded: number; skipped: string[]; pending: string[] };
    loadout?: { generated: number; local: number; missing: string[]; completed: number };
  };
}

export const useMvuRollFailure = create<MvuRollFailureState>(() => ({}));
