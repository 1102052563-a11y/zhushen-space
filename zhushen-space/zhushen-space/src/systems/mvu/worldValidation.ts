import { MvuValidationError } from './validation';

export type Data = Record<string, unknown>;
export type Apply = () => void;

export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 杂项更新失败：' + reason);
}

export function record(value: unknown, required: string[], optional: string[] = []): Data {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), '需要普通对象');
  const allowed = new Set([...required, ...optional]);
  check(required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && allowed.has(key) && d?.enumerable && 'value' in d && d.value !== undefined;
  }), '字段缺失或含有未知字段');
  return value as Data;
}

export function list(value: unknown, cap = Number.MAX_SAFE_INTEGER): unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= cap &&
    Reflect.ownKeys(value).length === value.length + 1, '列表格式或条数无效');
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    check(d?.enumerable && 'value' in d, '列表不能留空');
  }
  return value;
}

export function same(current: unknown, next: unknown) {
  if (Array.isArray(current)) {
    const arr = list(next, current.length);
    check(arr.length === current.length, '不能删改历史记录');
    current.forEach((row, i) => same(row, arr[i]));
  } else if (current && typeof current === 'object') {
    const row = record(next, Object.keys(current));
    for (const [key, old] of Object.entries(current)) same(old, row[key]);
  } else check(current === next, '只读字段或游戏数据已经改变');
}

export function change(old: Data, value: unknown, writable: string[]): Data {
  const row = record(value, Object.keys(old));
  const patch: Data = {};
  for (const [key, current] of Object.entries(old)) {
    if (!writable.includes(key)) same(current, row[key]);
    else if (JSON.stringify(current) !== JSON.stringify(row[key])) patch[key] = row[key];
  }
  return patch;
}

export const show = (s?: string) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029<>]/gu, ' ');

export function text(value: unknown, max: number, empty = false): string {
  if (empty && (value === undefined || value === '')) return '';
  check(typeof value === 'string' && value.trim() && value.length <= max && show(value) === value &&
    !/["\\={}\x60<>]|[a-z_]\w*\s*\(|(?:system|developer|assistant)\s*:|忽略.{0,12}(?:指令|规则|提示词)/i.test(value.normalize('NFKC')),
  '须用不含指令的安全单行文本，最多 ' + max + ' 字符');
  return value.trim();
}

export function int(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max, '整数超出范围');
  return value;
}

export function pick<const T extends string>(value: unknown, choices: readonly T[]): T {
  check(choices.some(v => v === value), '只能选择' + choices.join('、'));
  return value as T;
}
