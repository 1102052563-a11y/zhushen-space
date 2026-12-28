import type { ChatMessage } from './chatMessage';
import { StateTransactionError } from './stateTransactionCore';

export const manualPhases = [
  { icon: '🎒', label: '物品 / 背包', key: 'item' },
  { icon: '🧬', label: '主角属性', key: 'player' },
  { icon: '📇', label: 'NPC', key: 'npc' },
  { icon: '🐾', label: '宠物', key: 'pet' },
  { icon: '🏛', label: '势力', key: 'faction' },
  { icon: '🏯', label: '领地', key: 'territory' },
  { icon: '🛡', label: '冒险团', key: 'team' },
  { icon: '🌌', label: '万族', key: 'cosmos' },
  { icon: '📋', label: '杂项演化（任务·时间·天气·大事）', key: 'misc' },
] as const;

export type ManualPhase = typeof manualPhases[number]['key'];
export type BatchProgress = { cur: number; total: number; single?: boolean };
export type ManualEvidence = { body: string; single: boolean };
export const manualExtraPrefix = '\n\n【本次手动更新·玩家额外要求（请在更新该变量时优先遵循）】：';
export type ManualRunners = Record<Exclude<ManualPhase, 'misc' | 'item'>,
    (text: string, force: true) => Promise<unknown>>
  & Record<'item', (text: string) => Promise<unknown>>
  & { misc: (text: string, messageId?: number, evidence?: ManualEvidence) => Promise<unknown> };

// 记录面板的单次重算和按楼层更新共用调用规则。杂项总结归到每批最后一楼。
export function runManualPhase(runners: ManualRunners, key: ManualPhase, text: string, messageId?: number) {
  if (key === 'misc') return runners.misc(text, messageId);
  if (key === 'item') return runners[key](text);
  return runners[key](text, true);
}

export function canRetryChange(key: string): key is ManualPhase {
  return key === 'item' || key === 'player' || key === 'npc' || key === 'misc';
}

type Row = Pick<ChatMessage, 'id' | 'content' | 'role' | 'narrativeDraft' | 'mvu'>;
const isFloor = (row: Row) => row.role === 'assistant' && !row.mvu && !row.narrativeDraft && !!row.content.trim();

export function countNarrativeFloors(rows: readonly Row[]) {
  let total = 0;
  for (const row of rows) if (isFloor(row)) total++;
  return total;
}

// 楼层序号从 1 开始，只计算有内容的 AI 楼。弹窗预览和执行共用同一份范围。
export function floorRange(total: number, start: string, end: string, interval: string) {
  const clamp = (value: string, fallback: number) => Math.max(1, Math.min(total, Math.round(Number(value) || fallback)));
  const a = clamp(start, 1), b = clamp(end, total);
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const span = total ? hi - lo + 1 : 0;
  const step = Math.min(span || 1, Math.max(1, Math.round(Number(interval) || 1)));
  return { total, lo, hi, span, step, times: Math.ceil(span / step) };
}
export type FloorRange = ReturnType<typeof floorRange>;

// 执行前冻结选区的正文和楼号。默认只处理最新一楼，从末尾取到即停，不保留整局消息或配图。
export function selectNarrativeFloors(rows: readonly Row[], range: FloorRange) {
  const selected: Pick<Row, 'id' | 'content'>[] = [];
  const reverse = range.total - range.hi < range.lo - 1;
  let skip = reverse ? range.total - range.hi : range.lo - 1;
  for (let n = 0; n < rows.length && selected.length < range.span; n++) {
    const row = rows[reverse ? rows.length - 1 - n : n];
    if (!isFloor(row)) continue;
    if (skip > 0) { skip--; continue; }
    selected.push({ id: row.id, content: row.content });
  }
  return reverse ? selected.reverse() : selected;
}

interface Batch {
  key: ManualPhase;
  range: FloorRange;
  extra: string;
  runners: ManualRunners;
  current(): boolean;
}

export type ManualProgress = Partial<Record<ManualPhase, BatchProgress>>;

/** 不同变量可并行，同一变量一次只跑一组。停止后旧任务的 finally 不能清掉新进度。 */
export class ManualBatches {
  private running = new Map<ManualPhase, BatchProgress>();
  constructor(private readonly publish: (state: ManualProgress) => void) {}

  reset() {
    if (!this.running.size) return;
    this.running.clear();
    this.publish({});
  }

  busy(key?: ManualPhase) {
    return key ? this.running.has(key) : this.running.size > 0;
  }

  // 背包和变量记录的单次重算也使用楼层任务的锁。占用在调用阶段前同步发布。
  async single(key: ManualPhase, work: (owns: () => boolean) => Promise<void>) {
    if (this.busy(key)) return;
    const status = { cur: 1, total: 1, single: true };
    const owns = () => this.running.get(key) === status;
    this.running.set(key, status);
    try {
      this.publish(Object.fromEntries(this.running));
      await work(owns);
    } finally {
      if (owns()) {
        this.running.delete(key);
        this.publish(Object.fromEntries(this.running));
      }
    }
  }

  async run(rows: readonly Row[], batch: Batch) {
    const { key, range } = batch;
    if (!range.times || this.running.has(key) || !batch.current()) return;
    let status = { cur: 0, total: range.times };
    const owns = () => this.running.get(key) === status;
    this.running.set(key, status);
    try {
      return await runSelected(selectNarrativeFloors(rows, range), batch, () => owns() && batch.current(), cur => {
        status = { cur, total: range.times };
        this.running.set(key, status);
        this.publish(Object.fromEntries(this.running));
      });
    } finally {
      if (owns()) {
        this.running.delete(key);
        this.publish(Object.fromEntries(this.running));
      }
    }
  }
}

/** 顺序执行。网络异常可跳过该批，结算写入失败需停在现场，停止或切换进度后不再派发。 */
async function runSelected(selected: ReturnType<typeof selectNarrativeFloors>, batch: Batch, current: () => boolean, progress: (cur: number) => void) {
  const { key, range, runners } = batch;
  const extra = batch.extra.trim();
  let applied = false;
  for (let i = 0; i < selected.length; i += range.step) {
    if (!current()) break;
    progress(i / range.step + 1);
    const end = Math.min(i + range.step, selected.length);
    const parts: string[] = [];
    for (let j = i; j < end; j++) parts.push(selected[j].content);
    const body = parts.join('\n\n');
    const text = extra ? body + manualExtraPrefix + extra : body;
    if (!text.trim()) continue;
    try {
      const id = selected[end - 1].id;
      const result = key === 'misc' ? await runners.misc(text, id, { body, single: range.span === 1 && selected.length === 1 })
        : await runManualPhase(runners, key, text, id);
      if (result === true) applied = true;
    }
    catch (error) {
      if (!current()) break;
      if (error instanceof StateTransactionError) throw error;
      console.warn('[按楼层更新] 批次失败', error);
    }
  }
  return applied && current();
}
