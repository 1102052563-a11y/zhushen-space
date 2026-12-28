import { saveDb } from '../../systems/saveDb';
import { AUTOSNAP_PREFIX } from '../../systems/turnAutoSave';
import type { SlotMeta } from '../../systems/saveManager';

// Match saveManager.listSlots without pulling the game's state into the desktop cover.
// A pending undo or a rolling recovery backup must never become a Continue target.
export function ordinarySave(id: string) {
  return typeof id === 'string' && !!id.trim() && id !== 'undo-point' && !id.startsWith(AUTOSNAP_PREFIX);
}

export function mostRecent(meta: readonly SlotMeta[]) {
  let result: SlotMeta | undefined;
  for (const row of meta) {
    if (!ordinarySave(row?.id) || !Number.isFinite(row.updatedAt)) continue;
    if (!result || row.updatedAt > result.updatedAt) result = row;
  }
  return result;
}

export async function latestSave() {
  return mostRecent(await saveDb.allMeta<SlotMeta>(ordinarySave));
}
