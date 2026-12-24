import type { ManagedPhase } from './turnPlan';

export const evolutionNames = { item: '物品', player: '主角', npc: 'NPC', pet: '宠物' };
export type EvolutionKey = keyof typeof evolutionNames;
type Frequency = { every?: number; read?: number };
function positive(n?: number) {
  return n && Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

/** 全局与模块均表示最短间隔，只在调度入口取一次较长值。 */
export function evolutionInterval(cfg?: Frequency, frequency?: number) {
  return Math.max(positive(cfg?.every), positive(frequency));
}
export function evolutionDue(turn: number, cfg?: Frequency, frequency?: number) {
  return turn % evolutionInterval(cfg, frequency) === 0;
}
export function evolutionLimit(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(99, Math.max(0, Math.floor(n))) : 0;
}

export interface EvolutionContext {
  readonly smart: boolean;
  readonly plan?: ReadonlySet<ManagedPhase>;
  readonly latest: string;
  readonly raw: string;
  readonly presence?: string;
  take(key: EvolutionKey, purpose: string): boolean;
  remaining(): number;
  skip(key: EvolutionKey, reason: string): void;
  applied(key: EvolutionKey): void;
}

export interface EvolutionReport {
  limit: number;
  used: number;
  calls: Partial<Record<EvolutionKey, number>>;
  lastAppliedTurn: Partial<Record<EvolutionKey, number>>;
  blocked: EvolutionKey[];
  skipped: EvolutionKey[];
}

type Decision = (key: EvolutionKey, reason: string, status: 'skipped' | 'pending') => void;

/** 单次正式结算独占。只计算显式发起的模型任务，重复回调、手动操作、网络重试不共用这份计数。 */
export function createEvolutionBudget(turn: number, limit: number | undefined, notify: Decision,
  current: () => boolean, previous?: EvolutionReport) {
  const report: EvolutionReport = {
    limit: evolutionLimit(limit), used: 0, calls: {}, blocked: [], skipped: [], lastAppliedTurn: {},
  };
  if (previous) for (const k of Object.keys(evolutionNames) as EvolutionKey[]) {
    const last = previous.lastAppliedTurn?.[k];
    if (last != null && Number.isSafeInteger(last) && last >= 0 && last < turn) report.lastAppliedTurn[k] = last;
  }
  const remaining = () => report.limit ? Math.max(0, report.limit - report.used) : Infinity;
  function take(key: EvolutionKey, purpose: string) {
    if (!current()) return false;
    if (remaining() === 0) {
      if (!report.blocked.includes(key)) {
        report.blocked.push(key);
        notify(key, '已达本轮演化上限，' + purpose + '未执行，可按需手动重算', 'pending');
      }
      return false;
    }
    report.used++;
    report.calls[key] = (report.calls[key] ?? 0) + 1;
    return true;
  }
  function skip(key: EvolutionKey, reason: string) {
    if (!current() || report.skipped.includes(key)) return;
    report.skipped.push(key);
    notify(key, reason, 'skipped');
  }
  function applied(key: EvolutionKey) {
    if (current() && !report.blocked.includes(key)) report.lastAppliedTurn[key] = turn;
  }
  return { report, controls: { take, remaining, skip, applied } };
}
