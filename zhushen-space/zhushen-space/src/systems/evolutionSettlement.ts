import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer, type PlayerAttrs } from '../store/playerStore';
import { ATTR_LABEL } from './attrBonus';
import {
  applyCharacterCommands, applyItemCommands, deferredCreateSkipReason, parseAllCharCommands,
  parseAllStateUpdates,
} from './stateParser';
import { runStateTransaction, onStateRollback } from './stateTransaction';
import { captureTurnValues, recordTurnChanges, recordTurnNotice } from './turnChanges';
import type { TurnSettlement } from './turnSettlement';

export function settlePlayerReply(book: TurnSettlement, reply: string, narrative: string, evidence: string, latestNarrative?: string) {
  return runStateTransaction('主角演化', () => {
    const turn = book.turn;
    const guard = book.panelGuard(narrative);
    // 正文发布后面板凭据已从待处理列表移除，本轮主角演化仅使用该回合登记的凭据。
    const latest = book.rawNarrative && book.rawNarrative !== narrative ? book.panelGuard() : undefined;
    if (!book.mvuMode) reply = reply.replace(/(^|[>\n;；])([ \t]*)character\.B1\.attrs\.(str|agi|con|int|cha)\s*(\+=|=)\s*(\d+)(?=\s*(?:$|[<\n;；]|#|\/\/))/g,
      (line, start: string, _space: string, field: keyof PlayerAttrs, op: string, value: string) => {
        const current = usePlayer.getState().profile.attrs[field];
        const proposed = Number(value) + (op === '+=' ? current : 0);
        if (!guard.allocation(turn, ATTR_LABEL[field], current, proposed) ||
            (latest && !latest.allocation(turn, ATTR_LABEL[field], current, proposed))) return line;
        recordTurnNotice({ turn, source: 'player-phase', status: 'skipped', eventId: 'allocation:' + turn + ':' + field,
          reason: '面板已结算，跳过重复加点 · ' + ATTR_LABEL[field] });
        return start;
      });
    book.apply(reply, 'player-phase', { narrative, latest: latestNarrative });
    const commands = parseAllCharCommands(reply).filter(c => c.charId === 'B1' && !guard.character(c));
    const before = captureTurnValues();
    applyCharacterCommands(commands, evidence, { source: 'player-phase', turn });
    recordTurnChanges(before, { turn, source: 'player-phase', eventId: 'player-skills:' + turn, reason: '主角演化 · 角色指令' });
    // 沿用原统计字段。attributes 包括赋值、旧列、限时状态和声誉，skills 也包括记忆、事迹等角色指令。均为解析数。
    const profileCalls = reply.match(/(?:<upstore>|^)\s*(?:add|addStatus|deStatus|repute)\(/gm)?.length ?? 0;
    return { attributes: parseAllStateUpdates(reply).length + profileCalls, skills: commands.length };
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
