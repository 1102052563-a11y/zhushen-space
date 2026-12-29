import type { NpcRecord } from '../store/npcStore';
import { normWorldName } from '../store/worldRecordStore';
import { keyOf } from './mvu/castFields';
import { castNames } from './mvu/castScene';

export const PLAYER_NODE_ID = 'B1';

export function normalizeRelationName(name = ''): string {
  return keyOf(name.split('|')[0]);
}

// 长译名允许间隔点或空格分段，避免把旧档中的整句描述画成人物。
export function isRelationName(name: string): boolean {
  return name.length <= 24 && /^[\p{L}\p{M}\p{N} ·•・.－\-—_'’]+$/u.test(name)
    && /\p{L}/u.test(name) && !/\p{Script=Han}{13}/u.test(name);
}

// 编号直指档案。姓名和别名只作完整匹配，歧义时保留原名，避免串到另一世界。
export function createRelationResolver(records: readonly NpcRecord[], playerName = '') {
  const ids = new Set([PLAYER_NODE_ID]);
  const byName = new Map<string, Map<string, string>>();
  const player = normalizeRelationName(playerName);
  for (const rec of records) {
    if (!rec || rec.id === PLAYER_NODE_ID) continue;
    ids.add(rec.id);
    if (!rec.name) continue;
    for (const name of castNames(rec)) {
      const key = normalizeRelationName(name);
      if (!key) continue;
      const matches = byName.get(key) ?? new Map<string, string>();
      matches.set(rec.id, normWorldName(rec.worldName ?? ''));
      byName.set(key, matches);
    }
  }

  return (target: string, source?: Pick<NpcRecord, 'worldName'>): string | undefined => {
    const id = target.trim();
    if (ids.has(id)) return id;
    const key = normalizeRelationName(id);
    if (!key) return;
    if (key === player) return PLAYER_NODE_ID;
    const candidates = byName.get(key);
    if (!candidates) return;
    const world = normWorldName(source?.worldName ?? '');
    const matches = [...candidates].filter(([, w]) => !world || !w || w === world);
    if (matches.length === 1) return matches[0][0];
    const local = world && matches.filter(([, w]) => w === world);
    return local && local.length === 1 ? local[0][0] : undefined;
  };
}
