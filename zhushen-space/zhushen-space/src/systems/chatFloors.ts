import type { ChatMessage } from './chatMessage';

export type FloorChange = (rows: ChatMessage[]) => ChatMessage[];

/** 页面编辑和分页数据库共用。改变行动后，旧检定与新行动无关。 */
export function replaceFloorText(row: ChatMessage, content: string) {
  if (row.role === 'assistant' && content !== row.content) delete row.dndChoices;
  if (row.role === 'user' && content !== row.content) {
    delete row.dice;
    delete row.diceBlock;
  }
  row.content = content;
  delete row.raw;
}

/** 只改目标楼。保留配图、选项等并发写入，丢掉会覆盖新文本的正则前原文。 */
export function editFloor(rows: ChatMessage[], id: number, content: string): ChatMessage[] {
  const index = rows.findIndex(row => row.id === id);
  if (index < 0) return rows;
  const row = rows[index];
  if (row.content === content && row.raw == null) return rows;
  const next = rows.slice();
  const edited = { ...row };
  replaceFloorText(edited, content);
  next[index] = edited;
  return next;
}

export function isLastInput(rows: ChatMessage[], id: number) {
  for (let i = rows.length - 1; i >= 0; --i) {
    if (rows[i].role === 'user') return rows[i].id === id;
  }
  return false;
}

interface ComicPage { url: string; prompt: string }

function validPage(page: unknown): page is ComicPage {
  return !!page && typeof page === 'object' &&
    'url' in page && typeof page.url === 'string' && !!page.url.trim() &&
    'prompt' in page && typeof page.prompt === 'string';
}

/** 事件可能在翻页、重新生成或编辑之后到达，不能把旧漫画附到另一段剧情上。 */
export function comicInsert(detail: unknown) {
  if (!detail || typeof detail !== 'object') return;
  const { msgId, pages, source } = detail as Record<string, unknown>;
  if (typeof msgId !== 'number' || !Number.isSafeInteger(msgId) || (source !== undefined && typeof source !== 'string') ||
      !Array.isArray(pages) || !pages.length || !pages.every(validPage)) return;
  const ts = Date.now();
  const images = pages.map(({ url, prompt }) => ({ anchor: '', url, prompt, nsfw: 'sfw', ts }));
  const change: FloorChange = rows => {
    const index = rows.findIndex(row => row.id === msgId);
    const row = rows[index];
    if (!row || row.role !== 'assistant' || (source !== undefined && row.content !== source)) return rows;
    const next = rows.slice();
    next[index] = { ...row, images: [...(row.images ?? []), ...images] };
    return next;
  };
  return { id: msgId, change };
}
