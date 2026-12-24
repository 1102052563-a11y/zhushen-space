import { sqlite } from '../platform/sqlite';
import { isDesktop } from '../platform';
import { readWebWindow } from './webMessageWindow';
import type { ChatMessage } from './chatMessage';

export interface WindowQuery {
  expected?: string;
  limit?: number;
  start?: number;
  end?: number;
  id?: number;
  query?: string;
  from?: number;
  backward?: boolean;
  countUsers?: boolean;
}

export interface MessageWindow {
  rows: ChatMessage[];
  start: number;
  total: number;
  version: string;
  match?: number | null;
  userCount?: number;
  focusId?: number;
}

export const WINDOW_SIZE = 96;
const pages = new WeakSet<readonly unknown[]>();

export function markPartialChat(rows: readonly unknown[]) {
  pages.add(rows);
}

// 普通发送还会读取最近八条消息、最近五段正文和演化调度指定的最近 N 回合。
export function canSendFromTail(rows: ChatMessage[], limit: number, reads: number[]): boolean {
  return Number.isSafeInteger(limit) && limit > 0 && rows.length >= Math.max(8, limit)
    && rows.filter(m => m.role !== 'system').length >= limit
    && rows.filter(m => m.role === 'assistant' && m.content).length >= Math.max(5, ...reads)
    && rows.some(m => m.role === 'user') && !rows.some(m => m.narrativeDraft);
}

// 任何不完整的页都不能当作整局写回，包括已切回完整模式后才结束的旧回调。
export function assertCompleteChat(rows: readonly unknown[]) {
  if (pages.has(rows)) throw new Error('当前仅载入了部分对话，已阻止用分页内容覆盖进度。');
}

const index = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export async function readMessageWindow(request: WindowQuery = {}): Promise<MessageWindow> {
  const limit = request.limit ?? WINDOW_SIZE;
  if (!index(limit) || !limit || limit > 128) throw new Error('对话分页大小无效');
  const page = isDesktop()
    ? await sqlite<MessageWindow>({ ...request, op: 'messageWindow', limit })
    : await readWebWindow(request, limit);
  if (!page || !Array.isArray(page.rows) || !index(page.total) || !index(page.start) ||
      typeof page.version !== 'string' || !page.version ||
      (request.expected != null && page.version !== request.expected) ||
      (request.expected == null && request.countUsers !== false && (!index(page.userCount) || page.userCount > page.total)) ||
      page.rows.length > limit || page.start + page.rows.length > page.total ||
      page.rows.some((row, i) => !Number.isSafeInteger(row?.id) || (i && row.id <= page.rows[i - 1].id))) {
    throw new Error('本机对话分页内容或版本异常，请重新读取。');
  }
  const locating = request.query !== undefined || request.id !== undefined;
  const end = page.start + page.rows.length;
  if (locating ? (page.match == null ? page.rows.length > 0 :
      !index(page.match) || page.match < page.start || page.match >= end ||
      (request.id != null && page.rows[page.match - page.start].id !== request.id))
    : request.start != null ? page.start !== Math.min(request.start, page.total) || (!page.rows.length && end < page.total)
    : end !== Math.min(request.end ?? page.total, page.total) || (!page.rows.length && end > 0)) {
    throw new Error('对话分页位置不连续，已停止读取。');
  }
  if (page.total !== page.rows.length) markPartialChat(page.rows);
  return page;
}
