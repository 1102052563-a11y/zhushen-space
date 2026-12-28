import { useTeam } from '../store/adventureTeamStore';
import { isLockedKey, lkNpcField } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { useNpc, hasRealNpcName, looksDead, type NpcRecord } from '../store/npcStore';
import { isHomeWorld, sameWorld, scopeOfNpc } from './worldScope';

export function eligibleHere(n: NpcRecord, world: string, away: readonly string[] = []) {
  return !n.isDead && !looksDead(n.status) && !n.archived && n.frozenAt == null && !away.includes(n.id)
    && (scopeOfNpc(n) !== 'world' || (n.worldName ? sameWorld(n.worldName, world) : !isHomeWorld(world)));
}

/** 候选、送往正文的名单和点数入账使用同一份有效档案，派遣者与封存者不参与。 */
export function settlementPool() {
  const away=useTeam.getState().dispatchActive?.memberIds;
  const world=useMisc.getState().worldName || '';
  return Object.values(useNpc.getState().npcs).filter(n =>
    eligibleHere(n,world,away) && !n.isCanonLocked && !n.inCombat && n.npcTag!=='竞技对手' && !n.assistCardId);
}

export function partyCandidate(n: NpcRecord, world: string, away?: readonly string[]) {
  return !!world && eligibleHere(n, world, away) && /^C\d+$/.test(n.id) && hasRealNpcName(n)
    && !!n.onScene && !n.isCanonLocked && !n.partyMember && !n.inCombat && !n.assistCardId
    && !/竞技对手|敌对|敌人|召唤物|宠物/.test(n.npcTag || '')
    && (!isHomeWorld(world) || /契约者|随从|伙伴/.test(n.npcTag ?? ''))
    && !isLockedKey(lkNpcField(n.id, 'partyMember'));
}

/** 手动确认已有约定，只改原角色的队伍关系，不自动交钱、刷好感或发放奖励。 */
export function registerPartyMember(id: string, expectedWorld: string, expectedName: string) {
  const npc = useNpc.getState();
  const n = npc.npcs[id], world = useMisc.getState().worldName?.trim() || '';
  if (!n || n.name !== expectedName || world !== expectedWorld ||
      !partyCandidate(n, world, useTeam.getState().dispatchActive?.memberIds)) return false;
  npc.upsertNpc(id, { partyMember: true, partyWorld: world, partyNextWorld: isHomeWorld(world), partyRole: n.profession || '' });
  return true;
}

export function preparedTeammates(world: string) {
  const away = useTeam.getState().dispatchActive?.memberIds;
  return Object.values(useNpc.getState().npcs).filter(n => n.partyMember && n.partyNextWorld &&
    isHomeWorld(n.partyWorld) && eligibleHere(n, world, away));
}

export function bindPreparedParty(world: string) {
  const next = world.trim();
  if (!next) return;
  for (const n of preparedTeammates(next)) {
    if (n.partyWorld === next) continue;
    useNpc.getState().upsertNpc(n.id, { partyWorld: next, partyNextWorld: isHomeWorld(next) });
  }
}

export function canCorrectScene(n: NpcRecord, world: string, away?: readonly string[]) {
  return eligibleHere(n, world, away) && !n.isCanonLocked && !n.inCombat && hasRealNpcName(n)
    && !n.assistCardId && n.npcTag !== '竞技对手' && !isLockedKey(lkNpcField(n.id, 'onScene'));
}

/** 战前只更新玩家点名的在场字段，角色更换、派遣或锁定后不能用旧弹窗召回。 */
export function correctScene(id: string, name: string, here: boolean, world: string, turn: number) {
  const npc = useNpc.getState(), state = useMisc.getState(), n = npc.npcs[id];
  if (!n || n.name !== name || !!n.onScene === here || state.turnCount !== turn ||
      (state.worldName || '') !== world || !canCorrectScene(n, world, useTeam.getState().dispatchActive?.memberIds)) return false;
  npc.setScene(id, here, turn);
  return true;
}
