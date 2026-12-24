import type { ChatMessage } from './chatMessage';

export function lastRow<T>(rows: readonly T[], matches: (row: T) => unknown) {
  for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i])) return rows[i];
  return undefined;
}

/** 正文进入结算时，React 可能还没提交这一楼。按楼层编号定位，避免把上一轮误当成本轮替换。 */
export function recentNarrative(rows: readonly Pick<ChatMessage, 'id' | 'role' | 'content'>[],
  latest: string, count: number, currentId?: number) {
  const limit = Math.trunc(count);
  if (!(limit > 1)) return latest;
  const recent = [latest];
  let skipLast = currentId == null;
  for (let i = rows.length - 1; i >= 0 && recent.length < limit; i--) {
    const row = rows[i];
    if (row.role !== 'assistant' || (currentId != null && row.id >= currentId)) continue;
    if (skipLast) { skipLast = false; continue; }
    recent.push(String(row.content || ''));
  }
  if (skipLast) return latest;
  return recent.map((text, ago) => `【${ago ? '前' + ago + '回合正文' : '本回合正文'}】\n${text}`).reverse().join('\n\n');
}
