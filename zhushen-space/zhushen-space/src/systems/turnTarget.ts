import type { ChatMessage } from './chatMessage';
import { lastRow } from './recentNarrative';

export type ConfirmAction = { title: string; desc: string; run(reminder?: string): void;
  mvuReroll?: 'whole' | 'module';
  preview?: { fixes: string[]; updates: string[]; skipped?: string[]; refinement?: boolean };
};
export type TurnConfirmation = ConfirmAction & { turn: number; current(): boolean };

function sameRow(a?: ChatMessage, b?: ChatMessage) {
  if (!a || !b) return a === b;
  if (a.id !== b.id || a.role !== b.role || a.raw !== b.raw || a.content !== b.content ||
      a.narrativeDraft !== b.narrativeDraft) return false;
  const images = a.inputImages ?? [], other = b.inputImages ?? [];
  return images.length === other.length && images.every((v, i) => v === other[i]);
}

/** 绑定末楼和最近的行动。补齐配图、记忆和选项不改变正文，也不妨碍从分页展开整局。 */
export function captureTurnTarget(rows: () => ChatMessage[], active: () => boolean) {
  const initial = rows();
  const tip = initial.at(-1);
  const input = lastRow(initial, row => row.role === 'user');
  return () => {
    if (!active()) return false;
    const live = rows();
    if (!sameRow(tip, live.at(-1))) return false;
    return !input || sameRow(input, lastRow(live, row => row.role === 'user'));
  };
}

export function confirmTurn(action: ConfirmAction, turn: number, current: () => boolean, changed: () => void): TurnConfirmation {
  let consumed = false;
  return {
    ...action, turn, current,
    run(reminder) {
      if (consumed) return;
      consumed = true;
      if (!current()) return changed();
      if (action.mvuReroll) action.run(reminder?.trim() || undefined);
      else action.run();
    },
  };
}
