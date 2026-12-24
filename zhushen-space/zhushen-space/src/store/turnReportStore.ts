/* 最近的状态与物品处理结果。仅供本次会话的运行概览读取，历史追溯走演化账本。 */
import { create } from 'zustand';

export interface TurnApplyRecord {
  id: number;
  turn: number;              // 回合号（调用方没传 ctx 时 -1）
  source: string;            // 来源阶段（narrative / item-phase / …）
  at: number;                // 时间戳（展示用）
  stateApplied: number;      // <state> 成功应用条数
  stateFailed: string[];     // <state> 失败明细（key + 原因）
  itemApplied: number;       // 物品指令闸门放行条数
  itemRejected: string[];    // 物品指令未生效明细（not_found / dup …）
  itemBlocked: number;       // 拦截的 createItem/货币（奖励预告守卫 + 设施已发放抑制）
  drift: string[];           // 应用后的看门狗违规快照（域：明细）
}

const CAP = 40;

interface TurnReportState {
  records: TurnApplyRecord[];
  seq: number;
  push: (r: Omit<TurnApplyRecord, 'id' | 'at'>) => void;
  clear: () => void;
}

export const useTurnReport = create<TurnReportState>()((set) => ({
  records: [],
  seq: 0,
  push: (r) =>
    set((s) => {
      const id = s.seq + 1;
      return { seq: id, records: [...s.records, { ...r, id, at: Date.now() }].slice(-CAP) };
    }),
  clear: () => set({ records: [], seq: 0 }),
}));

/** 一条记录是否"有事发生"（无事的阶段回复不进报告，防刷屏）。 */
export function recordHasActivity(r: Omit<TurnApplyRecord, 'id' | 'at'>): boolean {
  return (
    r.stateApplied > 0 || r.stateFailed.length > 0 ||
    r.itemApplied > 0 || r.itemRejected.length > 0 || r.itemBlocked > 0
  );
}
