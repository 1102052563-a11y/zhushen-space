import { MvuValidationError } from './validation';

// 结算规划完全同步。每次正式规划、重算或分组预检分别收集记录，失败的候选不影响下一次。
type LimitsContext = { notes: string[]; scope: string; seen: Set<string> };
let current: LimitsContext | undefined;

export function withMvuBounds<T>(notes: string[], plan: () => T): T {
  const prior = current;
  current = { notes, scope: '', seen: new Set(notes) };
  try { return plan(); } finally { current = prior; }
}

export function withMvuScope<T>(label: string, plan: () => T): T {
  const context = current;
  if (!context) return plan();
  const prior = context.scope;
  context.scope = prior + label + ' · ';
  try { return plan(); } finally { context.scope = prior; }
}

// 只接受完整数字或数字文本。不能从编号、描述、单位、公式或空字符串猜测数值。
export function mvuNumericInput(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return;
  const text = value.normalize('NFKC').trim().replace(/^−/, '-');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return;
  const result = Number(text);
  return Number.isFinite(result) ? result : undefined;
}

export function boundedNumber(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = true, precision?: number): number {
  const raw = mvuNumericInput(value);
  if (raw === undefined) throw new MvuValidationError('MVU 变量更新失败：' + field + '须为有效数字');
  const low = Math.max(Number.MIN_SAFE_INTEGER, integer ? Math.ceil(min) : min);
  const high = Math.min(Number.MAX_SAFE_INTEGER, integer ? Math.floor(max) : max);
  if (!(low <= high)) throw new MvuValidationError('MVU 变量更新失败：' + field + '上下限配置冲突');
  const rounded = integer ? Math.round(raw) : precision == null ? raw : Number(raw.toFixed(precision));
  const result = Math.min(high, Math.max(low, rounded));
  if (current && raw !== result) {
    const reason = raw > high ? '上限' : raw < low ? '下限' : integer ? '取整' : '精度';
    const note = current.scope + field + ' ' + raw + ' → ' + result + '（' + reason + '）';
    if (!current.seen.has(note)) {
      current.seen.add(note);
      current.notes.push(note);
    }
  }
  return result;
}
