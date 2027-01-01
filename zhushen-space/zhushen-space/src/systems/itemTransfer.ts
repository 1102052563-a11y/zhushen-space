import { useItems, ITEM_CATEGORIES, type ItemCategory, type InventoryItem, heldSeal, heldMechanism } from '../store/itemStore';
import { useNpc, type NpcOwnedItem } from '../store/npcStore';
import { isLoanItem } from './mpExchangeGuard';

/* 主角 ⇄ NPC 储存空间·手动物品转移（确定性，AI 不参与）。
   - 整件（整堆）转移：扣源、入目标；目标侧同名可堆叠类自动累加（addItem/addNpcItem 内已处理）。
   - 装备中的物品需先卸下；NPC 不存在/物品找不到会返回 error。
   与 dmTrade.ts 的交易转账互不相干：这里是玩家在 NPC 详情页主动「给/取」。 */

export interface TransferResult { ok: boolean; error?: string; name?: string }

// NPC 储物沿用相同的单件堆叠规则。只传成机和拆下的原件，不传装备外接关系。
function serialParts(src: InventoryItem | NpcOwnedItem) {
  const { mechanic, mechPart } = src as InventoryItem;
  return { ...(mechanic && { mechanic }), ...(mechPart && { mechPart }) };
}

function normCat(c?: string): ItemCategory {
  const s = (c || '').trim();
  return (ITEM_CATEGORIES as readonly string[]).includes(s) ? (s as ItemCategory) : '其他物品';
}

/* 给 NPC 生成一个不与现有物品撞车的储存 id（沿用 I_<npcId>_NN_xxx 风格）*/
function newNpcItemId(npcId: string, existing: NpcOwnedItem[]): string {
  return `I_${npcId}_${(existing.length + 1).toString().padStart(2, '0')}_${Math.random().toString(36).slice(2, 5)}`;
}

/* 把主角储存空间的某件物品整堆转入指定 NPC 的储存空间。*/
export function movePlayerItemToNpc(npcId: string, playerItemId: string): TransferResult {
  const items = useItems.getState();
  const npc = useNpc.getState();
  const rec = npc.npcs[npcId];
  if (!rec) return { ok: false, error: '目标角色不存在' };
  const src = items.items.find((it) => it.id === playerItemId);
  if (!src) return { ok: false, error: '在你的储存空间里找不到该物品' };
  if (isLoanItem(src)) return { ok: false, error: '借入装备仅供本局穿戴，无法转交。' };
  if (heldSeal(src)) return {ok:false,error:'封具与在押物须从封印工坊交接。'};
  if (heldMechanism(src)) return {ok:false, error:'请先从机械工坊卸挂或撤回驻站。'};
  if ((src.mechanic || src.mechPart) && (src.locked || src.archived || src.quantity!==1)) return {ok:false, error:'请核对实物工号、单件数量和锁定状态。'};
  if (src.equipped) return { ok: false, error: `「${src.name}」正装备中，请先到「⚔ 装备」卸下再转移` };
  const qty = Math.max(1, src.quantity || 1);

  const owned: NpcOwnedItem = {
    ...serialParts(src),
    id: newNpcItemId(npcId, rec.items ?? []),
    name: src.name,
    category: src.category,
    gradeDesc: src.gradeDesc,
    effect: src.effect,
    quantity: qty,
    equipped: false,
    appearance: src.appearance,
    acquisition: `主角转交`,
    notes: src.notes,
    tags: src.tags,
    origin: src.origin, subType: src.subType, combatStat: src.combatStat, durability: src.durability,
    requirement: src.requirement, affix: src.affix, score: src.score, intro: src.intro, killCount: src.killCount,
    condBonus: src.condBonus, activeEffect: src.activeEffect, activeDuration: src.activeDuration,
    enhanceLevel: src.enhanceLevel, equipSet: src.equipSet,   // 套装归属随件走：NPC 穿齐同套即激活（与主角同口径）
    sockets: src.sockets, gems: src.gems, gemSlot: src.gemSlot, gemAttr: src.gemAttr, gemSet: src.gemSet,
    image: src.image, numeric: src.numeric,
    addedAt: Date.now(),
  };
  npc.addNpcItem(npcId, owned);     // 先入目标，再扣源（任一步异常都不会凭空蒸发物品）
  items.consumeItem(playerItemId, qty);
  return { ok: true, name: src.name };
}

/* 把某 NPC 储存空间的某件物品整堆转入主角储存空间。*/
export function moveNpcItemToPlayer(npcId: string, npcItemId: string): TransferResult {
  const items = useItems.getState();
  const npc = useNpc.getState();
  const rec = npc.npcs[npcId];
  if (!rec) return { ok: false, error: '目标角色不存在' };
  const src = (rec.items ?? []).find((it) => it.id === npcItemId);
  if (!src) return { ok: false, error: '该角色储存空间里找不到此物品' };
  if (src.equipped) return { ok: false, error: `「${src.name}」是 ${rec.name || '对方'} 的装备，请先到「🛡 装备」卸下再取走` };
  // 好感门禁：随意翻动他人储物既违和、又容易被联机房主当刷子（每回合扒一次 NPC 装备进货）。
  // 己方同伴（随从/宠物/召唤物）免门禁；其余角色需好感达标才肯让你取走。
  const FAVOR_TO_TAKE = 60;   // favor 区间 -100~100
  const isOwnCompanion = ['随从', '宠物', '召唤物'].includes(rec.npcTag || '');
  if (!isOwnCompanion && (rec.favor ?? 0) < FAVOR_TO_TAKE) {
    return { ok: false, error: `${rec.name || '对方'}对你好感不足（${rec.favor ?? 0}/${FAVOR_TO_TAKE}），不愿让你翻动其储物` };
  }
  const qty = Math.max(1, src.quantity || 1);

  items.addItem({
    ...serialParts(src),
    name: src.name,
    category: normCat(src.category),
    gradeDesc: src.gradeDesc,
    effect: src.effect,
    quantity: qty,
    equipped: false,
    tags: src.tags ?? [],
    appearance: src.appearance,
    notes: src.notes,
    acquisition: `取自 ${rec.name || '某契约者'} 的储存空间`,
    origin: src.origin, subType: src.subType, combatStat: src.combatStat, durability: src.durability,
    requirement: src.requirement, affix: src.affix, score: src.score, intro: src.intro, killCount: src.killCount,
    condBonus: src.condBonus, activeEffect: src.activeEffect, activeDuration: src.activeDuration,
    enhanceLevel: src.enhanceLevel, equipSet: src.equipSet,   // 取回时套装归属同样保留（来回搬不掉套）
    sockets: src.sockets, gems: src.gems, gemSlot: src.gemSlot, gemAttr: src.gemAttr, gemSet: src.gemSet,
    image: src.image, numeric: src.numeric,
  });
  npc.consumeNpcItem(npcId, npcItemId, qty);
  return { ok: true, name: src.name };
}
