import { sqlite } from '../platform/sqlite';
import { DEFAULT_LIMIT, type BranchCursor, type TurnPage } from './branchTree';
import type { MessageWindow } from './messageWindow';

type Reply = TurnPage & { version: string; messageCount: number };

export async function readBranchWindow(page: MessageWindow, cursor: BranchCursor): Promise<TurnPage> {
  const limit = DEFAULT_LIMIT;
  const reply = await sqlite<Reply>({ op: 'branchWindow', expected: page.version, limit, ...cursor });
  if (!reply || reply.version !== page.version || reply.messageCount !== page.total) {
    throw new Error('对话版本发生变化，请重新载入游戏。');
  }
  const { start, total, rows, nextTipId } = reply;
  const invalid = new Error('分支树回合索引不完整，请重试。');
  if (!Array.isArray(rows) || !rows[0] || !rows.at(-1)) throw invalid;
  const end = start + rows.length;
  const lastId = rows[rows.length - 1].tipMsgId;
  if (!Number.isSafeInteger(total) || total < 1 || total > page.total ||
      !Number.isSafeInteger(start) || start < 0 ||
      rows.length !== Math.min(end, limit) || end > total ||
      (cursor.parentId == null && end !== Math.min(total, cursor.end ?? total)) ||
      (end < total ? nextTipId == null || !Number.isSafeInteger(nextTipId) || nextTipId <= lastId
        : nextTipId !== null || lastId !== page.rows.at(-1)?.id) ||
      (cursor.parentId != null && ((start > 0 && cursor.parentId < rows[0].tipMsgId)
        || (nextTipId != null && cursor.parentId >= nextTipId))) ||
      rows.some((row, i) => !row || !Number.isSafeInteger(row.tipMsgId) || !Number.isSafeInteger(row.userMsgId) ||
        !Number.isSafeInteger(row.turn) || (i ? row.turn !== rows[i - 1].turn + 1 || row.tipMsgId <= rows[i - 1].tipMsgId
          : row.turn !== start && row.turn !== start + 1) ||
        typeof row.text !== 'string' || typeof row.userText !== 'string')) {
    throw invalid;
  }
  return reply;
}
