import { create } from 'zustand';
import type { CurrencyWallet } from './itemStore';

export type TurnChangeStatus = 'applied' | 'skipped' | 'rejected' | 'corrected' | 'pending';
export interface TurnChangeMeta {
  turn: number;
  source: string;
  eventId: string;
  reason?: string;
  evidence?: string;
  status?: TurnChangeStatus;
}

export type TurnValue = string | number | boolean | null;
export type ChangeTarget = (
  | { kind: 'player'; key: 'hp' | 'mp' }
  | { kind: 'wallet'; key: keyof CurrencyWallet }
  | { kind: 'item' | 'variable'; key: string }
) & { version: number; min?: number; max?: number };

export interface TurnChange {
  label: string;
  before: TurnValue;
  after: TurnValue;
  proposal?: number | string;
  rule?: string;
  target?: ChangeTarget;
  readOnly?: string;
}
export interface TurnChangeRecord extends TurnChangeMeta {
  id: number;
  at: number;
  status: TurnChangeStatus;
  changes: TurnChange[];
  omitted: number;
}

// 只保留本次游戏的短摘要。唯一编号在清空后也不会复用，旧窗口不能误改新事件。
export const TURN_CHANGE_CAP = 100;
export const CHANGE_DETAIL_CAP = 48;

interface HistoryState {
  records: TurnChangeRecord[];
  append: (event: Omit<TurnChangeRecord, 'id' | 'at'>) => void;
  clear: () => void;
}

let nextId = 0;
export const useTurnChanges = create<HistoryState>()(set => ({
  records: [],
  append: event => set(state => ({
    records: [{ ...event, at: Date.now(), id: ++nextId }, ...state.records].slice(0, TURN_CHANGE_CAP),
  })),
  clear: () => set({ records: [] }),
}));
