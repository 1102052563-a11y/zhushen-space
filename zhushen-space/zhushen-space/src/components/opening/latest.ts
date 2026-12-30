import { saveDb } from '../../systems/saveDb';
import { ordinarySave } from '../../systems/turnAutoSave';
import type { SlotMeta } from '../../systems/saveManager';

export { ordinarySave };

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
