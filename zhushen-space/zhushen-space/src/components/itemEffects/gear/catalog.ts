import { normalizeEquipSlot } from '../../../systems/equipSlots';
import type { RelicIdentity } from '../weaponKind';
import { accessory } from './accessory';
import { arms } from './arms';
import { belt } from './belt';
import { feet } from './feet';
import { hands } from './hands';
import { head } from './head';
import { inner } from './inner';
import { lower } from './lower';
import { shoulder } from './shoulder';
import { upper } from './upper';
import { vehicle } from './vehicle';
import type { GearStyle } from './shared';

export const gearCatalog = { upper, inner, lower, head, shoulder, hands, arms, belt, feet, accessory, vehicle };
export type GearPart = keyof typeof gearCatalog;
const armorParts = ['head','feet','arms','hands','shoulder','belt','lower','inner','upper'] as const;
type ArmorPart = typeof armorParts[number];
const generic: Record<ArmorPart, RegExp> = {
  head: /头部|头饰|头甲|帽|盔(?!甲)|冠|头巾|头环|头箍|护目|面具|头带|面罩|头戴|headgear/i,
  feet: /鞋|靴|足甲|脚部|足部|足具|履|footwear/i,
  arms: /臂|护腕|腕甲|腕部|腕带|腕轮|套袖|护袖|腕$|bracers?/i,
  hands: /手部|手甲|手套|拳套|护手|拳甲|指虎|gloves?/i,
  shoulder: /肩|斗篷|披风|斗蓬|肩饰|shoulder/i,
  belt: /腰|束带|皮带|带$|belt/i,
  lower: /下衣|下装|下身|腿部|腿甲|护腿|裤|裙|袴|护膝|胫|bottoms?|legwear/i,
  inner: /内衣|内搭|内衬|贴身|内甲|衬甲|里衣|底衫|内层|内穿|衬衣|打底|underwear|lining/i,
  upper: /上衣|上装|上身|外衣|外套|胸甲|战甲|护甲|盔甲|衣|甲|袍|衫|衣装|服装|服$|外层|胸部|躯干|outerwear/i,
};
const blocked = /宝箱|礼盒|装备箱|补给箱|秘匣|宝匣|盲盒|图纸|碎片|碎屑|残片|配方|零件|技能书|卷轴|秘籍|药剂|药水/;
const clean = (s?: string) => typeof s === 'string'
  ? s.slice(0,650).normalize('NFKC').trim().replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1') : '';
const broadType = /^(?:防具[·/: -]?)?(?:头盔|护臂|臂甲|手甲|拳套|肩甲|护肩|披风|战靴|护腿|内甲|背心|长裤|胸甲|腰封|护腕|战甲|轻甲|重甲|手套|靴子|鞋子|皮带|斗篷)$/;

interface GearMatch { part: GearPart; style: GearStyle }
function matchStyle(text: string, parts: readonly GearPart[]): GearMatch | undefined {
  if (!text) return;
  // 比较具体词长，让「长筒靴」优先于「靴」，同长度时保留图集声明顺序。
  let best: GearMatch | undefined, length = 0;
  for (const part of parts) {
    for (const style of gearCatalog[part]) {
      const hit = style.match.exec(text);
      if (hit && hit[0].length > length) {
        best = { part, style };
        length = hit[0].length;
      }
    }
  }
  return best;
}

function coarsePart(text: string) {
  return armorParts.find(part => generic[part].test(text));
}

/** 只读展示。具体细分与名称优先；只有部位时，用外观和简介在同部位中细分。 */
export function detectGear(item: RelicIdentity): GearMatch | undefined {
  const cat = clean(item.category), name = clean(item.name), type = clean(item.subType);
  const slot = normalizeEquipSlot(clean(item.equipSlot));
  if (/材料|宝石|消耗品|丹药|灵药|功法|符箓|技能书|工具|阵具/.test(cat) || blocked.test(name)) return;
  const fixed = cat === '饰品' || slot.startsWith('accessory:') ? 'accessory'
    : cat === '载具' || slot.startsWith('vehicle:') ? 'vehicle' : undefined;
  const armor = cat === '防具' || slot.startsWith('armor:');
  if (!fixed && !armor && cat === '武器') return;
  // 通用盾牌沿用独立的盾形，护臂或护肩上的盾饰跟随部位。
  if (!fixed && /盾|圆牌/.test(name + type) && !/[臂腕手肩]盾/.test(name + type)) return;
  const parts: readonly GearPart[] = fixed ? [fixed] : armor ? armorParts : [...armorParts,'accessory'];
  const typed = matchStyle(type, parts);
  if (typed && !broadType.test(type)) return typed;
  const named = matchStyle(name, typed ? [typed.part] : parts);
  if (named) return named;
  const slotPart = armorParts.find(part => 'armor:' + part === slot);
  const part = fixed ?? typed?.part ?? slotPart ?? coarsePart(type) ?? coarsePart(name) ?? coarsePart(cat);
  if (!armor && !part) return;
  const candidates: readonly GearPart[] = part ? [part] : armorParts;
  const detail = matchStyle(clean(item.appearance), candidates) ?? matchStyle(clean(item.description), candidates);
  if (detail) return detail;
  if (typed) return typed;
  const fallback = part ?? coarsePart(clean(item.appearance)) ?? 'upper';
  return { part: fallback, style: gearCatalog[fallback][0] };
}
