import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { hasDivinationLeak, scrubDivination } from './divination';
import { stepIndex } from './economy';
import { useLedger } from './ledger/ledgerStore';
import { prepareQuestEvolution, settleQuestEvolution } from './questSettlement';
import { applyMiscCommands } from './miscParser';
import { checkCombos } from './reputation';
import { compressRumor, latestNode, needsCompress, pruneRumors, shouldPromote } from './rumor';
import { runStateTransaction } from './stateTransaction';
import { captureTurnValues, recordTurnChanges, recordTurnNotice } from './turnChanges';
import type { ActionClock, Clocks } from './worldClock';
import { statusClockMinutes, statusClockShift } from './gameClock';
import { expireStatuses } from './statusCommands';
import { extractWeatherFxCss, sanitizeWeatherCss } from './weatherFx';
import { activeEvents, overflowIds } from './worldEvent';
import { isHomeWorld, sameWorld } from './worldScope';
import { recordFirstWorldVisit } from './standardWorldVisit';

interface WorldRequest {
  guard: { turn: number; current(): boolean };
  worldName: string;
  playerTier: string;
  round: number;
  worldEnabled?: boolean;
  quest?: ReturnType<typeof prepareQuestEvolution>;
  narrative?: string;
  actionClock?: ActionClock;
  clockBefore?: Clocks & { lastWorldSettleAt: number };
  previousStory?: () => string | undefined;
}

// 升格后的传闻从列表移出，超出维护上限的世界事件只标记为湮灭。
function reconcileRumors() {
  const M = useMisc.getState();
  if (!M.rumors?.length) return;
  // 旧世界的传闻仍在同一存档中，不能参与本世界的升格、压缩和数量裁剪。
  const local = M.rumors.filter(r => !r.worldName || sameWorld(r.worldName, M.worldName));
  if (!local.length) return;
  const rows = local.map(r => needsCompress(r) ? compressRumor(r) : r);
  for (const r of rows.filter(shouldPromote)) {
    const n = latestNode(r);
    M.addWorldEvent({ time: n?.date || M.worldTime || '', location: r.scope || '', desc: `【传世】${r.name}：${n?.told || ''}` });
  }
  const { kept } = pruneRumors(rows.filter(r => !shouldPromote(r)));
  const byId = new Map(kept.map(r => [r.id, r]));
  M.setRumors(M.rumors.flatMap(r => {
    if (r.worldName && !sameWorld(r.worldName, M.worldName)) return [r];
    const current = byId.get(r.id);
    return current ? [current] : [];
  }));
}

export function reconcileWorldEvents() {
  const M = useMisc.getState();
  for (const ev of M.worldEvents) {
    if (ev.worldName && !sameWorld(ev.worldName, M.worldName)) continue;
    if (hasDivinationLeak(ev.desc)) M.updateWorldEvent(ev.id, { desc: scrubDivination(ev.desc) || ev.desc });
  }
  reconcileRumors();
  const events = useMisc.getState().worldEvents;
  const overflow = overflowIds(activeEvents(events, M.worldName || '', sameWorld));
  for (const id of overflow) M.settleWorldEvent(id, 'faded', '（超出本世界事件维护上限，就此淡出）');

  const repute = usePlayer.getState().profile.repute;
  if (!repute) return;
  for (const combo of checkCombos(repute)) {
    const name = `名声所致·${combo.label}`;
    if (useMisc.getState().worldEvents.some(e => e.name === name && !e.settledAt &&
      (!e.worldName || sameWorld(e.worldName, M.worldName)))) continue;
    M.addWorldEvent({
      time: M.worldTime || '', location: '', desc: combo.hint, name,
      scope: 'region', settleCond: '该名声组合被打破，或相应的招揽/清算落定',
      chain: [{ date: M.worldTime || '', text: combo.hint }],
    });
  }
}


export function settleWorldEvolution(request: WorldRequest, reply: string) {
  const { guard, round, worldName, playerTier } = request;
  const M = useMisc.getState();
  if (!guard.current() || M.worldRevision + 1 !== round || M.worldName !== worldName) return;
  const anchor = request.clockBefore;
  if (anchor && (anchor.lastWorldSettleAt !== M.lastWorldSettleAt || anchor.worldTime !== M.worldTime ||
      anchor.paradiseTime !== M.paradiseTime)) return;

  if (request.quest && !request.quest.current()) return;
  return runStateTransaction('杂项演化', () => {
    M.bumpWorldRevision();
    const applied = request.worldEnabled === false ? 0 : settleWorld(request, reply);
    if (!request.quest) return applied;
    let quest = request.quest;
    const now = useMisc.getState();
    if (!quest.current()) {
      // 同一份正式回复从枢纽进入任务世界，先建立边界，再将新任务登记在新世界。
      // 不把原世界已有任务、事件的更新带入另一个任务世界。
      if ((worldName && !isHomeWorld(worldName)) || !now.worldName || isHomeWorld(now.worldName)) return applied;
      quest = { ...prepareQuestEvolution(guard, quest.previous), derivations: [], playerTier };
    }
    const tasks = settleQuestEvolution(quest, reply, request.narrative ?? '');
    if (request.worldEnabled !== false && tasks != null)
      recordFirstWorldVisit(M, guard.turn, request.narrative ?? '', request.previousStory);
    return applied + (tasks ?? 0);
  });
}

function settleWorld({ guard, worldName, playerTier, narrative, actionClock }: WorldRequest, reply: string) {
  const M = useMisc.getState();
  const before = captureTurnValues();
  if (!isHomeWorld(worldName) && !M.worldTier && playerTier) M.setWorldTier(playerTier);
  const notes: string[] = [];
  const applied = applyMiscCommands(reply, { domain: 'world', narrative, actionClock, clockNotes: notes });
  for (const reason of notes) recordTurnNotice({ source: 'misc', turn: guard.turn,
    status: 'skipped', eventId: 'world:' + guard.turn, reason });
  reconcileWorldEvents();
  const now = useMisc.getState();
  if (now.worldTime !== M.worldTime || now.paradiseTime !== M.paradiseTime) {
    const entering = M.worldName !== now.worldName && !sameWorld(M.worldName, now.worldName);
    expireStatuses(undefined, statusClockMinutes(M.worldTime, M.paradiseTime), statusClockShift(M, now, entering));
  }
  const ec = now.economy;
  if (ec && ec.updatedTurn !== guard.turn) {
    now.patchEconomy({ index: stepIndex(ec.index, ec.phase, guard.turn, ec.worldName || 'w'), updatedTurn: guard.turn });
  }
  const css = sanitizeWeatherCss(extractWeatherFxCss(reply));
  if (css) now.setWeatherFx(now.weather, css);
  recordTurnChanges(before, { source: 'misc', turn: guard.turn, eventId: 'world:' + guard.turn, reason: '世界与时间演化' });
  if (applied > 0) useLedger.getState().append({
    turn: guard.turn, source: 'misc-phase', entity: 'misc', op: 'apply', ref: '杂项', outcome: 'applied', detail: `${applied} 项`,
  });
  return applied;
}
