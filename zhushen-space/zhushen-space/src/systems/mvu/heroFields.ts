import { MvuValidationError } from './validation';

export type Data = Record<string, unknown>;
export const talentFields = {
  品级: 'rarity', 类型: 'category', 等级: 'level', 效果: 'effect', 描述: 'desc', 来源: 'source', 属性加成: 'attrBonus', 备注: 'note',
} as const;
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

// 校验和落库共用。只拆分与行动前摘要完全一致的回显，不从模型回复重建创角资料。
export function creationBackgroundParts(previous: string, value: string) {
  const summary = previous.startsWith('【开局设定】') ? previous.split('【补充背景】')[0].trimEnd() : '';
  if (!summary || !value.startsWith(summary)) return { summary, detail: value, complete: true };
  const suffix = value.slice(summary.length).trimStart();
  const detail = suffix.replace(/^(?:【补充背景】|[｜|]\s*(?:入园来历|来历|补充背景)\s*[：:])\s*/u, '');
  // 首轮需有明确分隔，避免把摘要末尾的改写误认成新来历。后续仍兼容旧档直接续写。
  return { summary, detail, complete: detail !== suffix };
}

export { boundedNumber as number } from './limits';
export function additions(value: unknown, fields: string[]) {
  check(Array.isArray(value), '新条目列表须为数组');
  return value.map(v => {
    const data = record(v);
    for (const k of Object.keys(data)) check(fields.includes(k), '新条目不允许字段 ' + k);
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
