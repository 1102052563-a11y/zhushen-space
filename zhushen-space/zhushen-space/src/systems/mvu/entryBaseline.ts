import { useItems } from '../../store/itemStore';
import type { WorldRecord } from '../../store/worldRecordStore';
import { previousSceneIds } from '../partyRoster';
import { hasVaultContents } from '../vaultVisibility';
import { object } from './contextRows';
import type { MvuBaseline } from './narrative';

// 旧存档可能在入场前留下了乐园现场。仅修正未应用的入场楼，不以当前背包或余额重建行动前快照。
export function legacyEntryView(before: MvuBaseline, record: WorldRecord | undefined) {
  if (!record || record.entryScoped || record.status !== 'active') return before;

  const data = { ...before.data };
  const roster = { ...object(data.在场NPC) };
  const outside = { ...object(data._离场NPC) };
  const pets = { ...object(data.宠物) };
  for (const id of previousSceneIds(record.name, record.cardSnapshot?.worldType === '休闲世界')) {
    const n = object(roster[id]);
    if (n.在场 && n.姓名) {
      outside[id] = n.姓名;
      delete roster[id];
    }
    if (object(pets[id]).在场) delete pets[id];
  }
  data.在场NPC = roster;
  data._离场NPC = outside;
  data.宠物 = pets;

  const { items, personalVault } = useItems.getState();
  if (personalVault.length) {
    const known = new Map(items.map(it => [it.id, it]));
    for (const group of ['背包', '装备']) {
      const rows = { ...object(data[group]) };
      for (const id of Object.keys(rows)) {
        const it = known.get(id);
        const row = { ...object(rows[id]) };
        if (!it || row.名称 !== it.name) continue;
        for (const key of ['外观', '简介']) {
          const value = row[key];
          if (typeof value === 'string' && hasVaultContents(it, value)) delete row[key];
        }
        rows[id] = row;
      }
      data[group] = rows;
    }
  }
  return { ...before, data };
}
