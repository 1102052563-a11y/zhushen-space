import { hasRealNpcName, isNpcId, type NpcRecord, useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { isPetLike } from './petEvolution';
import { runStateTransaction } from './stateTransaction';
import { cleanupEligible } from './npcEvolutionRoster';

export function removableRows(rows: NpcRecord[], pets: boolean) {
  return rows.filter(row => row.frozenAt == null && !row.archived && isNpcId(row.id) && hasRealNpcName(row) && isPetLike(row) === pets);
}

/** 只允许处理打开确认框时看到的那一批。替换、改名、转类、归档等均需重新确认。 */
export function clearRosterRows(rows: NpcRecord[], pets: boolean) {
  const { npcs, hardRemoveNpc } = useNpc.getState();
  if (!rows.length || removableRows(rows, pets).length !== rows.length ||
      rows.some(row => npcs[row.id] !== row)) return false;
  runStateTransaction('清空名册所选档案', () => {
    for (const row of rows) hardRemoveNpc(row.id);
  });
  return true;
}

/** 清理提醒中的归档与名册「归档」相同，保留角色及其技能、记忆等。 */
export function archiveInactive(rows: { id: string; name: string }[]) {
  const turn = useMisc.getState().turnCount ?? 0;
  const { npcs, upsertNpc } = useNpc.getState();
  runStateTransaction('归档长期未出场的 NPC', () => {
    for (const row of rows) {
      const n = npcs[row.id];
      if (!n || (n.name || n.id) !== row.name || !cleanupEligible(n, turn)) continue;
      upsertNpc(n.id, { onScene: false, archived: true });
    }
  });
}
