import { replayWorldEntry } from './worldEntry';
import { setLastUserMessage } from '../store/promptOverrideStore';
import type { TextGenPreset } from '../store/settingsStore';
import type { ChatMessage } from './chatMessage';
import { parseNarrativeReply } from './narrativeOutput';
import type { createNarrativePublication } from './narrativePublication';
import type { NarrativeState } from './narrativeState';
import type { createNarrativeViews } from './narrativeViews';
import type { TurnManager } from './turnManager';
import type { readRecalculation } from './turnReplay';
import type { useTurnSaves } from './useTurnSaves';

type Session = {
  state: Pick<NarrativeState, 'invalidateReplay' | 'turnCountRef' | 'lastUserInputRef' | 'advanceTurnCount'>;
  turns: Pick<TurnManager, 'beginTurn'>;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'resumeReplay'>;
  msgId: { current: number };
  preset: TextGenPreset | undefined;
  applyRegex: ReturnType<typeof createNarrativeViews>['applyRegex'];
  prepareTurnState(): void;
  append(row: ChatMessage): void;
  publish: ReturnType<typeof createNarrativePublication>['publishNarrative'];
};

/** 变量重算复用原文、附件、检定与掉落。开始新回合前完成解析及旧版输入显示转换。 */
export function replayNarrative(ctx: Session, data: ReturnType<typeof readRecalculation>, started: () => void) {
  const { state, preset, msgId } = ctx;
  const { narrative, input, drops, user, point } = data;
  if (point && point.before !== state.turnCountRef.current) throw Error('重算前回合已变化，已取消重算。');
  const parsed = parseNarrativeReply(narrative, data.mvu);
  const inputId = msgId.current + 1;
  let row: ChatMessage | undefined;
  if (user) row = { ...user, id: inputId, role: 'user' };
  else if (input) {
    const content = ctx.applyRegex(input, preset, 'display', { target: 'user', depth: 0, quiet: true });
    row = { id: inputId, role: 'user', content, ...(content !== input ? { raw: input } : {}) };
  }

  if (data.entry) replayWorldEntry(data.entry, inputId);
  started();
  state.invalidateReplay();
  // 首轮重算恢复到零楼。复用已核对的开局快照，旧档没有时再重建。
  const opening = !!data.mvu?.reroll && state.turnCountRef.current === 0 && inputId === 1 && !point;
  if (!opening) ctx.saves.resumeReplay(point);
  ctx.turns.beginTurn(state.turnCountRef.current + 1, inputId);
  if (opening) state.advanceTurnCount(data.originalOpening ?? input);
  else state.advanceTurnCount();
  state.lastUserInputRef.current = input;
  setLastUserMessage(input);
  ctx.prepareTurnState();
  // 带备份的重 Roll 拒绝后会立即读档。提前排队的玩家楼可能在读档期间才写入，导致恢复令牌失效。
  const replayUser = data.mvu && row ? { row, pending: !!data.mvu.reroll?.checkpoint } : undefined;
  if (row) {
    msgId.current = inputId;
    if (!replayUser?.pending) ctx.append(row);
  }
  ctx.publish(parsed, preset, { id: ++msgId.current, replayUser, ...(data.landReceipt && { landReceipt: data.landReceipt }) }, undefined, drops);
}
