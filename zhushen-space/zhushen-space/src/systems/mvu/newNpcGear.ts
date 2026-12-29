import { isLockedKey, lkItemField, lkNpcField } from '../../store/lockStore';
import { useNpc, type NpcOwnedItem, type NpcRecord } from '../../store/npcStore';
import { preferredEquipSlot, slotAcceptsCategory } from '../equipSlots';
import { check, keyOf, type Data } from './castFields';
import { itemKey } from './inventory';
import { isBrokenDurability } from './itemLifecycle';
import { loadoutContext, planLoadoutAdditions } from './loadoutAdditions';
import { baselineOptions } from './loadoutDefaults';
import { isGearPiece, MINIMUM, NEW_NPC_GEAR_MIN } from './loadoutMinimum';

const nameKey = (name: string) => itemKey(keyOf(name));
const usable = (item: NpcOwnedItem) => isGearPiece(item) && !isBrokenDurability(item.durability);
const distinct = (items: NpcOwnedItem[]) => new Set(items.filter(usable).map(it => nameKey(it.name)).filter(Boolean)).size;

// 仅为本轮新建的人物执行。先保留模型指定的穿戴，再给无槽位的装备找空位，绝不换下已有装备。
export function completeNewNpcGear(n: NpcRecord, full: boolean, story: string) {
  const { id } = n, label = n.name.split('|')[0] + '（' + id + '）';
  const s = loadoutContext(id, {});
  const items = s.old.新增物品;
  const target = full ? MINIMUM.gear : NEW_NPC_GEAR_MIN;
  const need = Math.max(0, target - distinct(items));
  if (!s.writable.includes('新增物品')) return { issue: need ? label + ' · 装备已锁定，缺' + need + '件' : undefined };

  const reserved = new Set(s.occupied);
  function available(name: string, category: string) {
    const slot = preferredEquipSlot(name, category, reserved);
    if (reserved.has(slot) || !slotAcceptsCategory(slot, category)) return;
    reserved.add(slot);
    return slot;
  }
  const api = useNpc.getState();
  for (const it of items) {
    if (!usable(it) || it.locked || isLockedKey(lkItemField(it.id, 'equipped')) || isLockedKey(lkItemField(it.id, 'equipSlot'))) continue;
    if (!s.autoEquip) {
      // 原生写入可能仍带槽位，建档同样遵守玩家关闭自动穿戴的选择。
      if (it.equipped) api.unequipNpcItem(id, it.id);
    } else if (!it.equipped && !it.equipSlot) {
      const slot = available(it.name, it.category);
      if (slot) api.equipNpcItem(id, it.id, slot);
    }
  }

  const extra: Data[] = [];
  if (need) {
    const used = new Set(Object.values(s.old).flatMap(list => list.map(it => nameKey(it.name))));
    const spare: Data[] = [];
    for (const row of baselineOptions(n).新增物品) {
      const name = String(row.名称), key = nameKey(name);
      if (used.has(key)) continue;
      used.add(key);
      const slot = s.autoEquip && available(name, String(row.类型));
      if (s.autoEquip && !slot) spare.push(row);
      else extra.push(slot ? { ...row, 槽位: slot } : row);
      if (extra.length === need) break;
    }
    extra.push(...spare.slice(0, need - extra.length));
    // 穿戴可能已改变物品对象，以最新背包为校验基准。统一分配编号、补数值并检查落库结果。
    const plan = planLoadoutAdditions({ 新增物品: extra }, loadoutContext(id, {}), story);
    plan.apply?.();
  }
  const live = useNpc.getState().npcs[id], count = distinct(live.items);
  check(count >= target, label + ' 没有足够的不同装备');
  if (!live.kitDone && !isLockedKey(lkNpcField(id, 'kitDone'))) api.upsertNpc(id, { kitDone: true });
  // 日常人物将来升为主要人物时，仍可补第三件。出售或移除由原有的丢失标记保护。
  if (count >= MINIMUM.gear && !live.mvuLoadoutReady?.gear && !isLockedKey(lkNpcField(id, 'mvuLoadoutReady')))
    api.upsertNpc(id, { mvuLoadoutReady: { ...live.mvuLoadoutReady, gear: true } });
  return { summary: extra.length ? label + ' · 本地补齐' + extra.map(row => '装备「' + row.名称 + '」').join('、') : undefined };
}
