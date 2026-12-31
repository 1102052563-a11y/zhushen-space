import type { ChatMessage } from './chatMessage';
import { historyText } from './settlementHistory';

export function lastRow<T>(rows: readonly T[], matches: (row: T) => unknown) {
  for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i])) return rows[i];
  return undefined;
}

type Row = Pick<ChatMessage, 'id' | 'role' | 'content' | 'narrativeDraft' | 'mvu' | 'settlementReceipt'>;

/** React 可能还没提交这一楼，按楼层编号定位。提示词和本地核对必须使用相同的回合编号。 */
function* preceding(rows: readonly Row[], currentId?: number) {
  let skipLast = currentId == null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.role !== 'assistant' || (currentId != null && row.id >= currentId)) continue;
    if (skipLast) { skipLast = false; continue; }
    if (!row.narrativeDraft && row.content?.trim()) yield row;
  }
}

export function recentNarrative(rows: readonly Row[], latest: string, count: number, currentId?: number) {
  const limit = Math.trunc(count);
  if (!(limit > 1)) return latest;
  const recent = [latest];
  for (const row of preceding(rows, currentId)) {
    recent.push(historyText(row));
    if (recent.length >= limit) break;
  }
  if (recent.length === 1 && currentId == null) return latest;
  return recent.map((text, ago) => `【${ago ? '前' + ago + '回合正文' : '本回合正文'}】\n${text}`).reverse().join('\n\n');
}

/** 自动演化可参考全部读取到的正文，但只能核对上次成功之后的常规楼。旧档缺少成功记录时按实际调用间隔取值。 */
export function pendingNarratives(rows: readonly Row[], latest: string, currentId: number | undefined,
  turn: number, read: number, interval: number, lastApplied?: number) {
  const pending = [{ turn, content: latest }];
  const depth = Math.min(turn, Math.trunc(read), lastApplied == null ? interval : turn - lastApplied);
  if (!(depth > 1)) return pending;
  for (const row of preceding(rows, currentId)) {
    if (row.mvu) break;
    pending.push({ turn: turn - pending.length, content: row.content });
    if (pending.length >= depth) break;
  }
  return pending;
}
