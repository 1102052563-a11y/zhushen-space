import type { ContextSelection } from './contextTypes';

export type Row = Record<string, unknown>;

export const object = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
export const entries = (v: unknown) => Object.entries(object(v)).map(([id, r]) => [id, object(r)] as const);
export function selectKeys(row: Row, ...keys: string[]) {
  return Object.fromEntries(keys.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]]));
}
export function tail(value: unknown, size: number) {
  return size > 0 && Array.isArray(value) ? value.slice(-size) : [];
}
export function compactMap(value: unknown, f: (r: Row, id: string) => Row) {
  return Object.fromEntries(entries(value).map(([id, row]) => [id, f(row, id)]));
}

// 原编号不做前缀匹配，避免 C1 命中 C10。中文名只供选择，不赋予结算权限。
export function matcher(text: string) {
  const ids = new Set(text.match(/[\w-]+/g));
  return (id: string, name?: unknown) => (!!id && (/^[\w-]+$/.test(id) ? ids.has(id) : text.includes(id))) ||
    (typeof name === 'string' && name.trim().length >= 2 && text.includes(name));
}
export function relevance(context: ContextSelection) {
  return {
    direct: matcher(context.input + '\n' + context.story),
    prior: matcher(context.recent),
    limit: (n: number) => Math.floor(n * context.scale),
  };
}
