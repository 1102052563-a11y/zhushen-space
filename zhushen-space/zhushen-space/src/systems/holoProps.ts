/**
 * 从「物品 / NPC」对象构造全息卡检视弹层(HoloInspector)的 props。
 * 供全局 HoloViewer（holoViewerStore.showItem/showNpc）与各面板缩略图点击复用。
 */
import { attributeBonus, ATTR_KEYS, ATTR_LABEL } from './attrBonus';
import { splitAffixEntries, asText, equipmentGradeNumber, ITEM_GRADES } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import type { NpcRecord } from '../store/npcStore';
import type { PlayerAttrs } from '../store/playerStore';
import { lvFromRealm, normalizeTier } from './derivedStats';
import { bioInnate, bioPower, bioStrengthLabel } from './bioStrength';
import { npcCombatStats } from './combatStats';

export interface HoloViewProps {
  img?: string;
  name?: string;
  badge?: string;
  grade?: string;
  tier?: string;
  rows?: { label: string; value: string }[];
  power?: { label?: string; value: string };
}

/** 物品检视展示自身常驻加成，保留百分比，穿戴后再结合持有者的基础值换算。 */
export function holoItemProps(item: any): HoloViewProps {
  const { flat, pct } = attributeBonus({
    ...item,
    effect: asText(item?.effect),
    affix: typeof item?.affix === 'string' ? item.affix : splitAffixEntries(item?.affix).join('\n'),
  }, true);
  const signed = (n?: number, suffix = '') => n ? (n > 0 ? '+' : '') + n + suffix : '';
  const rows = ATTR_KEYS.filter(k => flat[k] || pct[k]).map(k => ({
    label: ATTR_LABEL[k], value: [signed(flat[k]), signed(pct[k], '%')].filter(Boolean).join(' '),
  }));
  const scoreNum = (String(item?.score ?? '').match(/\d+/) || [])[0];
  const power = scoreNum ? { label: '评分', value: scoreNum } : undefined;
  const grade = ITEM_GRADES[equipmentGradeNumber(item)-1];
  return { img: item?.image, name: item?.name, grade, badge: grade || item?.gradeDesc || undefined, rows, power };
}

/** NPC → 全息卡 props：阶位出箔纸色，六维入面板，生物强度入顶部徽标。 */
export function holoNpcProps(npc: NpcRecord, resolved?: PlayerAttrs): HoloViewProps {
  const abilities = useCharacters.getState().characters[npc.id];
  const attrs = npc.attrs ? (resolved ?? npcCombatStats(npc, abilities?.skills, abilities?.traits).attrs) : undefined;
  const rows = attrs ? ATTR_KEYS.map(k => ({ label: ATTR_LABEL[k], value: String(attrs[k]) })) : [];
  const level = lvFromRealm(npc.realm);
  const strength = attrs
    ? bioStrengthLabel(bioInnate(npc.attrs, npc.realm, level), bioPower(attrs, npc.realm, level))
    : npc.bioStrength;
  const power = strength ? { label: '强度', value: strength } : undefined;
  const tierName = normalizeTier(npc?.realm) || undefined;
  return { img: npc?.avatar, name: npc?.name, tier: npc?.realm, badge: tierName, rows, power };
}
