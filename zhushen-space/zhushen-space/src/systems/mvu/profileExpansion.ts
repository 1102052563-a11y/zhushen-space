import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkCharSkill, lkCharTrait, lkItemField, lkNpcField } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { check, equal, keyOf, line, plain, type Data, type Write } from './castFields';
import { effectRanges, effectiveLength, shortText, type DetailReport } from './detailLength';
import { isGearPiece } from './loadoutMinimum';

type Kind = keyof typeof effectRanges;
type Source = { name: string; effect?: string; effectDetail?: string };
type Target = { title: string; min: number; save: (text: string) => void };
export type ExpansionIndex = Map<string, Target>;

// 补充说明独立于原始效果，避免改写公式、技能标签、装备数值。编号只对该次请求有效。
export function expansionSlots(id: string, index: ExpansionIndex) {
  const npc = useNpc.getState().npcs[id], ch = useCharacters.getState().characters[id];
  const info: Data = {}, slots: Data = {};
  let seq = 0;
  function offer(kind: Kind, source: Source, lock: (key: string) => string,
    save: (text: string) => void, current: () => Source | undefined) {
    const min = effectRanges[kind][0];
    if (!source.name || source.effectDetail?.trim() || effectiveLength(source.effect ?? '') >= min ||
      isLockedKey(lock('effect')) || isLockedKey(lock('effectDetail'))) return;
    const key = 'E' + ++seq;
    const title = npc.name.split('|')[0] + ' · ' + kind + '「' + source.name + '」补充说明';
    info[key] = { 类别: kind, 名称: plain(source.name), 原效果: plain(source.effect), 最少字数: min };
    slots[key] = '';
    index.set('/在场NPC/' + id + '/补充说明/' + key, { title, min, save(text) {
      check(equal(current(), source), title + '所对应的条目已变化');
      save(text);
      check(equal(current(), { ...source, effectDetail: text }), title + '未完整写入');
    } });
  }
  const items = npc.items ?? [], skills = ch?.skills ?? [], traits = ch?.traits ?? [];
  if (!isLockedKey(lkNpcField(id, 'items'))) for (const it of items) {
    if (!it.id || !isGearPiece(it) || it.locked || items.filter(v => v.id === it.id).length !== 1) continue;
    offer('装备', it, key => lkItemField(it.id, key),
      effectDetail => useNpc.getState().updateNpcItem(id, it.id, { effectDetail }),
      () => useNpc.getState().npcs[id].items?.find(v => v.id === it.id));
  }
  if (!isLockedKey(lkNpcField(id, 'skills'))) for (const it of skills) {
    if (!it.id || skills.filter(v => v.id === it.id).length !== 1) continue;
    offer('技能', it, key => lkCharSkill(id, it.name, key),
      effectDetail => useCharacters.getState().updateSkill(id, it.id, { effectDetail }),
      () => useCharacters.getState().characters[id].skills.find(v => v.id === it.id));
  }
  if (!isLockedKey(lkNpcField(id, 'traits'))) for (const it of traits) {
    if (!keyOf(it.name) || traits.filter(v => keyOf(v.name) === keyOf(it.name)).length !== 1) continue;
    offer('天赋', it, key => lkCharTrait(id, it.name, key),
      effectDetail => useCharacters.getState().updateTrait(id, it.name, { effectDetail }),
      () => useCharacters.getState().characters[id].traits.find(v => v.name === it.name));
  }
  return seq ? { _待详述: info, 补充说明: slots } : {};
}

export function planExpansion(index: ExpansionIndex, path: string, value: unknown, report: DetailReport, writes: Write[]) {
  const target = index.get(path);
  if (!target) return false;
  index.delete(path);
  const text = line(value, target.title, 512);
  const short = shortText(target.title, text, target.min);
  if (short) report.skipped.push(short);
  else {
    report.expanded++;
    writes.push(() => target.save(text));
  }
  return true;
}
