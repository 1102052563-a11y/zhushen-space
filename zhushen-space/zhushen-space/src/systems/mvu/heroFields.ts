import { MvuValidationError } from './validation';

export type Data = Record<string, unknown>;
export function check(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new MvuValidationError('主角变量更新失败，' + detail);
}
export function record(value: unknown): Data {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value)), '字段必须是对象');
  return value as Data;
}
export function same(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
export function diff(before: unknown, after: unknown) {
  const a = record(before), b = record(after);
  check(Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b, k)), '已有词条不能增删字段');
  return Object.fromEntries(Object.keys(a).filter(k => !same(a[k], b[k])).map(k => [k, b[k]]));
}
export function line(value: unknown, field: string, required = false) {
  check(typeof value === 'string' && (!required || !!value.trim()) &&
    !/[\p{Cc}\u2028\u2029<>]/u.test(value), field + '应为单行文本');
  return value;
}
export function number(value: unknown, field: string, lower = 0, upper = Number.MAX_SAFE_INTEGER) {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= lower && value <= upper, field + '超出范围或不是整数');
  return value;
}
export function additions(value: unknown, fields: string[]) {
  check(Array.isArray(value), '新增列表须为数组');
  return value.map(v => {
    const data = record(v);
    for (const k of Object.keys(data)) check(fields.includes(k), '新增条目不允许字段 ' + k);
    return data;
  });
}
export function edits(before: unknown, after: unknown) {
  const orig = record(before);
  return Object.entries(diff(before, after)).map(([id, row]) => ({
    id, old: record(orig[id]), row: record(row), changes: diff(orig[id], row),
  }));
}

export function keyed<T>(rows: T[], key: (row: T) => string, view: (row: T) => Data) {
  const map = new Map<string, T>();
  rows.forEach((row, i) => {
    const name = key(row);
    let id = name && !name.startsWith('_') && !['constructor', 'prototype'].includes(name) ? name : '条目' + (i + 1);
    while (map.has(id)) id += '#';
    map.set(id, row);
  });
  return { map, data: Object.fromEntries([...map].map(([id, row]) => [id, view(row)])) };
}
