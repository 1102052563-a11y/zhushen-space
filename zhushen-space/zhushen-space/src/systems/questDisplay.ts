import type { MiscTask } from '../store/miscStore';
import { currentQuestRing, questRings, ringLabel } from './questRings';

export function questTypeLabel(t: Pick<MiscTask, 'kind' | 'prof' | 'hiddenQuest'>) {
  return t.prof ? '职业' : t.kind === '主线' ? '主线' : t.hiddenQuest ? '隐藏' : '支线';
}

export function questProgressLabel(t: MiscTask, archived = false) {
  const rings = questRings(t);
  const idx = archived ? undefined : currentQuestRing(t)?.idx;
  if (!archived && t.awaitingNextRing && !idx) {
    const done = rings.filter(r => r.status === 'done').length;
    return done ? `已达成 ${done} 环 · 等待下一环` : '等待下一环';
  }
  return ringLabel(rings, idx);
}
