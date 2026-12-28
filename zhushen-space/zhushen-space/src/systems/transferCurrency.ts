import { useMisc } from '../store/miscStore';

/** 常规转账只接受已知币种及当前世界的确切币名。保留旧正文完全省略币种时的默认值。 */
export function transferCurrencyType(type: unknown, grade?: unknown) {
  if (type === undefined && grade === undefined) return '乐园币';
  if (type != null && grade != null && type !== grade) return;
  const value = type ?? grade;
  if (typeof value !== 'string' || !value.trim()) return;
  const name = value.trim();
  if (/^(乐园币|下品|中品)$/.test(name)) return '乐园币';
  if (/^(灵魂钱币|魂币|灵魂币|魂钱币|上品|极品)$/.test(name)) return '灵魂钱币';
  if (/^(当地货币|本地货币)$/.test(name) || name === useMisc.getState().localCurrencyName) return '当地货币';
}
