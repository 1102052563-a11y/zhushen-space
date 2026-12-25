import { quality } from '../equipmentLooks/ranks';
import type { RelicIdentity } from './weaponKind';

export type RelicItem = RelicIdentity & NonNullable<Parameters<typeof quality>[0]> & {
  image?: string;
  intro?: string;
  notes?: string;
  effect?: unknown;
  affix?: unknown;
};

// 始终使用同一组输入，防止背包、装备格和大图从同一物品推断出不同的款式。
export function relicProps(item: RelicItem) {
  const { category, name, equipSlot, subType, appearance } = item;
  const description = [item.intro, item.description, item.notes, item.effect]
    .filter(x => typeof x === 'string').join(' ');
  return { grade: quality(item), category, name, equipSlot, subType, appearance, description };
}
