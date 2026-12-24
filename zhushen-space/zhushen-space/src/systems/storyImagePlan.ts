import type { ChatMessage } from './chatMessage';
import type { StoryImage } from './narrativeHtml';

export type StorySpec = Pick<StoryImage, 'prompt' | 'anchor' | 'nsfw'>;
export type StoryShot = StorySpec & { id: string };
export interface PendingStoryImage extends StoryShot {
  /** 该镜头之前已完成的图片数。补更靠前的图时随之更新。 */
  before: number;
}
export type StoryImageAction = { kind: 'retry'; ids: string[] } | { kind: 'dismiss'; id: string };

// 兼容旧存档。只允许玩家明确选中的有效计划发起生图，忽略损坏的导入记录。
export function pendingShots(row: ChatMessage): PendingStoryImage[] {
  if (!Array.isArray(row.pendingImages)) return [];
  const seen = new Set<string>();
  return row.pendingImages.filter(p => {
    if (!p || typeof p.id !== 'string' || !p.id || seen.has(p.id) ||
      typeof p.prompt !== 'string' || !p.prompt.trim() || typeof p.anchor !== 'string' ||
      typeof p.nsfw !== 'string' || !Number.isSafeInteger(p.before) || p.before < 0) return false;
    seen.add(p.id);
    return true;
  });
}

export function sameShot(a: StoryShot, b: StoryShot) {
  return a.id === b.id && a.prompt === b.prompt && a.anchor === b.anchor && a.nsfw === b.nsfw;
}

export function planShots(row: ChatMessage, specs: StoryShot[]): ChatMessage {
  const before = row.images?.length ?? 0;
  return { ...row, pendingImages: [...pendingShots(row), ...specs.map(s => ({ ...s, before }))] };
}

/** 原子地消费计划。成功图始终按提词顺序排列，早先失败的图补回后仍处在原位置。 */
export function finishShot(row: ChatMessage, shot: StoryShot, image?: StoryImage): ChatMessage {
  const pending = pendingShots(row);
  const i = pending.findIndex(p => sameShot(p, shot));
  if (i < 0) return row;
  const next = { ...row };
  const [removed] = pending.splice(i, 1);
  if (image) {
    next.images = (row.images ?? []).slice();
    next.images.splice(removed.before, 0, image);
    for (let j = i; j < pending.length; j++) pending[j] = { ...pending[j], before: pending[j].before + 1 };
  }
  if (pending.length) next.pendingImages = pending;
  else delete next.pendingImages;
  return next;
}
