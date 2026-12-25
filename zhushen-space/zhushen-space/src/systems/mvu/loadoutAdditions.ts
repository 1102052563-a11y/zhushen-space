import { useCharacters } from '../../store/characterStore';
import { ITEM_GRADES } from '../../store/itemStore';
import { isLockedKey, lkCharSkill, lkCharTrait, lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { normalizeEquipSlot, slotAcceptsCategory } from '../equipSlots';
import { check, equal, keyOf, line, rows, type Data, type Write } from './castFields';
import { loadoutKey } from './loadoutMinimum';
import { editableRows, planCastRows } from './castRows';

const groups = ['新增技能', '新增物品', '新增天赋', '新增称号'] as const;
function records(id: string, npc = useNpc.getState().npcs[id]) {
  const ch = useCharacters.getState().characters[id];
  return { 新增技能: ch?.skills ?? [], 新增物品: npc.items ?? [], 新增天赋: ch?.traits ?? [], 新增称号: ch?.titles ?? [] };
}

// 单人补录和批量补全共用追加、槽位保护和落库复查。
export function loadoutContext(id: string, actor: Data, npc = useNpc.getState().npcs[id]) {
  const autoEquip = useSettings.getState().allowAutoEquipNpc;
  const writable = groups.filter(k => !isLockedKey(lkNpcField(id, editableRows.get(k)!)));
  const old = records(id, npc);
  const occupied = new Set(old.新增物品.filter(it => it.equipped).map(it => normalizeEquipSlot(it.equipSlot, it.category)));
  return { id, actor, npc, autoEquip, writable, old, occupied };
}

export function planLoadoutAdditions(actor: Data, s: ReturnType<typeof loadoutContext>, story: string) {
  const change: Data = {}, writes: Write[] = [];
  const used = new Set(Object.values(s.old).flatMap(list => list.map(row => keyOf(row.name))));
  let wearing = s.old.新增称号.some(t => t.equipped);
  let count = 0;
  const added = new Map<typeof groups[number], Map<string, Data>>();
  for (const k of s.writable) {
    if (!Object.hasOwn(actor, k)) continue;
    const entries = rows(actor[k], loadoutKey(k));
    if (!entries.length) continue;
    const byName = new Map<string, Data>();
    for (const row of entries) {
      const name = line(row.名称, loadoutKey(k) + '名称', 80), key = keyOf(name);
      check(key && !used.has(key), '不可重复补录同名条目：' + name);
      used.add(key);
      byName.set(name, row);
      if (k === '新增技能' || k === '新增天赋') {
        const lock = k === '新增技能' ? lkCharSkill : lkCharTrait;
        check(!useLocks.getState().locksWithPrefix(lock(s.id, name, '')).length, name + '字段已锁定');
      } else if (k === '新增物品') {
        check(ITEM_GRADES.some(g => g === row.品级), name + '物品品级无效');
        const slot = line(row.槽位 ?? '', '槽位', 64, true);
        if (slot && s.autoEquip) {
          check(slotAcceptsCategory(slot, String(row.类型)) && !s.occupied.has(slot), '槽位无效或已占用：' + slot);
          s.occupied.add(slot);
        }
      } else if (row.已佩戴 === true) {
        check(!wearing, '不可替换已佩戴称号或同时佩戴多个称号');
        wearing = true;
      }
    }
    count += entries.length;
    added.set(k, byName);
    change[k] = entries;
  }
  if (!count) return { count };
  // 只复用子表规划，不走正常回合的登场、初印象、血蓝上限或其他结算。
  planCastRows(s.npc, s.actor, change, writes, story);
  return { count, apply() {
    for (const write of writes) write();
    const live = records(s.id);
    for (const [k, additions] of added) {
      const previous = live[k].filter(row => !additions.has(row.name));
      check(equal(previous, s.old[k]) && live[k].length === previous.length + additions.size, loadoutKey(k) + '未完整写入或改动了旧条目');
      for (const [name, row] of additions) {
        check(live[k].some(v => v.name === name), name + '未写入');
        if (k === '新增物品') {
          const item = live.新增物品.find(it => it.name === name)!;
          const slot = s.autoEquip ? String(row.槽位 ?? '').trim() : '';
          check(!useLocks.getState().locksWithPrefix(lkItemField(item.id, '')).length &&
            item.quantity === (row.数量 ?? 1) && !!item.equipped === !!slot && (item.equipSlot ?? '') === slot,
          name + '物品字段已锁定或穿戴、数量未按预期写入');
        }
        if (k === '新增称号') check(!!live.新增称号.find(t => t.name === name)?.equipped === !!row.已佩戴, name + '称号佩戴未生效');
      }
    }
    if (!s.old.新增物品.length && added.has('新增物品') && !s.npc.kitDone && !isLockedKey(lkNpcField(s.id, 'kitDone'))) {
      useNpc.getState().upsertNpc(s.id, { kitDone: true });
      check(useNpc.getState().npcs[s.id].kitDone, '人物初始物资标记未写入');
    }
  } };
}
