import type { core } from 'zod/mini';
import { PRIVATE_KEYS } from '../privateCols';
import { MvuValidationError } from './validation';

export type Data = Record<string, unknown>;
export type Write = () => void;
export const dimensions = { str: '力量', agi: '敏捷', con: '体质', int: '智力', cha: '魅力', luck: '幸运' } as const;
export const dimKeys = Object.keys(dimensions) as (keyof typeof dimensions)[];

export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 人物更新失败：' + reason);
}
export function record(value: unknown, label: string): Data {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    !Object.keys(value).some(k => ['prototype', 'constructor', '__proto__'].includes(k)), label + '必须是普通对象');
  return value as Data;
}
// 诊断只列短字段标签，不转述字段值、私密列或可能包含凭据的异常键。
export function castFieldLabel(key: string): string {
  if (PRIVATE_KEYS.has(key) || /^私密/.test(key)) return '私密字段';
  return /^[\p{Script=Han}\w·.-]{1,28}$/u.test(key) &&
    !/^(?:sk[-_]|bearer|token|api[-_]?key|secret|password)/i.test(key) ? key : '异常字段名';
}
export function fields(value: unknown, allowed: string[], label: string, required = allowed): Data {
  const row = record(value, label);
  const invalid = Object.keys(row).filter(k => !allowed.includes(k));
  const missing = required.filter(k => !Object.hasOwn(row, k));
  if (invalid.length || missing.length) {
    const labels = (keys: string[]) => keys.slice(0, 5).map(castFieldLabel).join('、') + (keys.length > 5 ? '等' : '');
    const details = [invalid.length && '无效字段：' + labels(invalid), missing.length && '缺少字段：' + labels(missing)];
    check(false, label + '的字段或编号不正确，' + details.filter(Boolean).join('，'));
  }
  return row;
}
export function rows(value: unknown, key: string): Data[] {
  check(Array.isArray(value), key + '须为新增列表');
  return Array.from(value, v => record(v, key));
}
export function line(value: unknown, key: string, max = 2048, empty = false): string {
  check(typeof value === 'string' && (empty || !!value.trim()) && value.length <= max &&
    !/[\p{Cc}\p{Cf}\u2028\u2029<>"\\={}]/u.test(value) && !/[A-Za-z_]\w*\s*\(/.test(value),
  key + '须为安全单行文本，最多 ' + max + ' 字符');
  return value.trim();
}
export function numeric(value: unknown, key: string, min: number, max: number): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
    key + '应为 ' + min + ' 至 ' + max + ' 的整数');
  return value;
}
export function bool(value: unknown, key: string) {
  check(typeof value === 'boolean', key + '须为布尔值');
  return value;
}
export function tags(value: unknown): string[] {
  check(Array.isArray(value), '标签须为数组');
  return Array.from(value, v => line(v, '标签', 80));
}
export const plain = (s: unknown) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029<>]/gu, ' ');
export const keyOf = (name: string) => name.normalize('NFKC').replace(/[\s·•・\-—_,，.。、|｜()（）【】\[\]:：]/gu, '').toLowerCase();
export function equal(a: unknown, b: unknown) {
  return a === b || (a !== null && typeof a === 'object' && b !== null && typeof b === 'object' &&
    JSON.stringify(a) === JSON.stringify(b));
}
export function differences(before: Data, after: Data): Data {
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => !equal(before[k], v)));
}

/** 复制嵌套值，避免变量快照把存档对象本身交给插件。图片、私有协议和二进制不进入正文。 */
export function snapshot(v: unknown): unknown {
  if (typeof v === 'string') return /^data:[\w/+.-]+[;,]/i.test(v) ? '已存储' : plain(v);
  if (Array.isArray(v)) return v.map(snapshot);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([key, val]) =>
    val !== undefined && !['__proto__', 'prototype', 'constructor'].includes(key)).map(([key, val]) => [plain(key), snapshot(val)]));
  return v;
}
export function strings<T extends object>(row: T, keys: Record<string, keyof T>) {
  return Object.fromEntries(Object.entries(keys).map(([label, key]) => [label, plain(row[key])]));
}
export function textPatch<T extends object>(diff: Data, keys: Record<string, keyof T>, required: string[] = []): Partial<T> {
  return Object.fromEntries(Object.entries(keys).filter(([key]) => key in diff)
    .map(([key, field]) => [field, line(diff[key], key, key === '名称' ? 80 : 2048, !required.includes(key))])) as Partial<T>;
}

// Zod 的原消息可能引用字段值。只保留出错路径和必要的类型提示。
export function fieldIssues(row: Data, issues: core.$ZodIssue[], label = '技能') {
  return issues.slice(0, 5).map(issue => {
    const path = issue.path.map(key => castFieldLabel(String(key))).join('/');
    if (issue.code === 'unrecognized_keys') {
      return (path && path + '下') + '无效字段：' + issue.keys.slice(0, 5).map(castFieldLabel).join('、');
    }
    if (issue.path.length === 1 && !Object.hasOwn(row, issue.path[0])) return '缺少字段：' + path;
    return (path || label) + (issue.code === 'invalid_type' && issue.expected === 'string' ? '须为文本' : '格式无效');
  }).join('，');
}
