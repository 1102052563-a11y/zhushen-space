import { useCombat } from '../store/combatStore';
import { useArena } from '../store/arenaStore';
import { useNpc } from '../store/npcStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { runStateTransaction } from './stateTransaction';
import { validArenaEntry } from './arenaOpponents';
import { discardArenaFoe } from './arenaSettlement';
import type { ArenaDef, LadderEntry } from './arena';

type ArenaContext = {
  startCombatWithSelection(picks: { enemyIds: string[]; allyIds: string[] }): void;
};

export function discardArenaOpponent(cid: string) {
  const battle = useCombat.getState().battle;
  if (useArena.getState().pendingChallenge?.opponentCid === cid || (battle.active && battle.initialState[cid])) return;
  discardArenaFoe(cid);
}

export function sweepArenaOpponents() {
  const foes = Object.values(useNpc.getState().npcs).filter(n => n.npcTag === '竞技对手');
  for (const foe of foes) discardArenaOpponent(foe.id);
}

export function createArenaChallenges({ startCombatWithSelection }: ArenaContext) {
  function startArenaBattleWith(def: ArenaDef, entry: LadderEntry, cid: string) {
    if (useCombat.getState().battle.active) throw Error('请先结束上一场战斗。');
    const npc = useNpc.getState().npcs[cid];
    const route = useCanonRoute.getState();
    const original = route.enabled && entry.name === '白夜' && route.suxiao.npcId === cid;
    if (!validArenaEntry(def, entry) || !npc || (!original && (npc.npcTag !== '竞技对手' || npc.name !== entry.name))) {
      throw Error('对手或榜单已更新，请重新选择。');
    }
    runStateTransaction('竞技场开战', () => {
      const previous = useArena.getState().pendingChallenge;
      if (previous && previous.opponentCid !== cid) discardArenaFoe(previous.opponentCid);
      useArena.getState().setPendingChallenge({
        arenaId: def.id, arenaName: def.name, opponentCid: cid, targetRank: entry.rank,
        opponent: { name: entry.name, tier: entry.tier, job: entry.job, strength: entry.strength, persona: entry.persona, rank: entry.rank },
      });
      startCombatWithSelection({ enemyIds: [cid], allyIds: [] });
      const battle = useCombat.getState().battle;
      if (!battle.active || !battle.initialState[cid]) throw Error('开战失败，请重新选择对手。');
    });
  }

  return { startArenaBattleWith };
}
