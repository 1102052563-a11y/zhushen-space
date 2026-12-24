import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import {
  applyCharacterCommands, applyItemCommands, deferredCreateSkipReason, parseAllCharCommands,
  parseAllStateUpdates,
} from './stateParser';
import { runStateTransaction, onStateRollback } from './stateTransaction';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import type { TurnSettlement } from './turnSettlement';

export function settlePlayerReply(book: TurnSettlement, reply: string, narrative: string, evidence: string) {
  return runStateTransaction('主角演化', () => {
    const turn = book.turn;
    book.apply(reply, 'player-phase', { narrative });
    const guard = book.panelGuard(narrative);
    const commands = parseAllCharCommands(reply).filter(c => c.charId === 'B1' && !guard.character(c));
    const before = captureTurnValues();
    applyCharacterCommands(commands, evidence, { source: 'player-phase', turn });
    recordTurnChanges(before, { turn, source: 'player-phase', eventId: 'player-skills:' + turn, reason: '主角技能和天赋' });
    return { attributes: parseAllStateUpdates(reply).length, skills: commands.length };
  });
}

export function settleItemReply(book: TurnSettlement, reply: string, granted: string[], retry = false) {
  return runStateTransaction(retry ? '物品纠错' : '物品演化', () => {
    const result = book.apply(reply, retry ? 'item-phase-retry' : 'item-phase', { suppressCreateNames: granted });
    useItems.getState().dedupeByName();
    useNpc.getState().dedupeNpcItems();
    return result;
  });
}

/** 物品阶段没有接住的正文奖励，补建时仍按设施、账本和背包同名规则判重。 */
export function settleDeferredItems(book: TurnSettlement, suppressNames: string[]) {
  if (!book.deferred.length) return [];
  return runStateTransaction('补建物品', () => {
    const pending = book.deferred;
    onStateRollback(() => { book.deferred = pending; });
    const todo = pending.filter(c => !deferredCreateSkipReason(c, { suppressNames, turn: book.turn }));
    book.deferred = [];
    if (!todo.length) return [];
    const before = captureTurnValues();
    const made = applyItemCommands(todo, { source: 'item-reconcile', turn: book.turn }).filter(r => r.ok && !r.skipped);
    recordTurnChanges(before, { source: 'item-phase', turn: book.turn, eventId: 'recover:' + book.turn, reason: '补建正文已确认的物品' });
    return made;
  });
}
