import { useItems, ITEM_CATEGORIES, type ItemCategory, type CurrencyWallet, type InventoryItem, heldSeal, heldMechanism } from '../store/itemStore';
import { useNpc, type NpcOwnedItem } from '../store/npcStore';
import { reportFacilityOutcome } from './facilityBridge';
import { useDm, type DmDeal, type DmDealItem, type DmThread } from '../store/dmStore';
import { onStateCommit, runStateTransaction } from './stateTransaction';
import { recordDmPartner } from './panelHistory';

/* 私信交易·确定性结算：玩家点「成交」→ 代码扣货币/物品、给货币/物品、对方收到的物品入其储存空间。AI 不参与转账。*/

export function normCur(c?: string): keyof CurrencyWallet {
  const s = (c || '').trim();
  if (/魂|灵魂|soul/i.test(s)) return '灵魂钱币';
  return '乐园币';
}
function normCat(c?: string): ItemCategory {
  const s = (c || '').trim();
  return (ITEM_CATEGORIES as readonly string[]).includes(s) ? (s as ItemCategory) : '其他物品';
}

// 禁止把已售物品替换成背包里的另一件。兼容没有编号的旧卡时，须能唯一定位。
function findPlayerItem(items: InventoryItem[], offer: DmDealItem): InventoryItem | undefined {
  const candidates = items.filter(it =>
    (!offer.itemId || it.id === offer.itemId) && (offer.addedAt == null || it.addedAt === offer.addedAt) &&
    it.name === offer.name && (!offer.gradeDesc || it.gradeDesc === offer.gradeDesc) &&
    (!offer.category || it.category === offer.category));
  return candidates.length === 1 ? candidates[0] : undefined;
}

function total(items: readonly { quantity: number }[]) {
  return items.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
}

function settleAmount(transfer: NonNullable<DmDeal['giveCurrency']>, direction: 1 | -1) {
  const cur = normCur(transfer.type);
  const before = useItems.getState().currency[cur];
  const delta = direction * transfer.amount;
  if (!Number.isSafeInteger(before + delta) || before + delta < 0) throw Error('交易金额无效。');
  useItems.getState().adjustCurrency(cur, delta, direction < 0 ? '私信交易·付款' : '私信交易·收款');
  if (useItems.getState().currency[cur] !== before + delta) throw Error('交易金额未正确入账。');
}

function infoFields(o: DmDealItem) {
  return {
    origin: o.origin || undefined, subType: o.subType || undefined,
    combatStat: o.combatStat || undefined, durability: o.durability || undefined,
    requirement: o.requirement || undefined, affix: o.affix || undefined,
    score: o.score != null && o.score !== '' ? String(o.score) : undefined,
    appearance: o.appearance || undefined, intro: o.intro || undefined,
  };
}

/* 把玩家交出的物品放进对方（NPC）的储存空间。
   src=背包里那件**真身**（谈判条目 DmDealItem 只有 AI 谈出来的摘要字段）：强化等级/镶嵌宝石/套装归属这些
   只存在于真身上，不带过去的话「送出去的强化装/套装部件」到对方手里就变成一件白板（NPC 套装/宝石永不生效）。 */
function addToNpcBag(npcId: string, item: DmDealItem, fromPlayerName: string, src?: InventoryItem) {
  const npc = useNpc.getState();
  const rec = npc.npcs[npcId];
  const existing = npc.npcs[npcId]?.items ?? [];
  const owned: NpcOwnedItem = {
    id: `I_${npcId}_${(existing.length + 1).toString().padStart(2, '0')}_${Math.random().toString(36).slice(2, 5)}`,
    name: item.name, category: item.category || '其他物品', gradeDesc: item.gradeDesc || '',
    effect: item.effect || src?.effect || '', quantity: Math.max(1, item.qty || 1), equipped: false,
    acquisition: `主角私下赠予/交易（来自 ${fromPlayerName || '主角'}）`,
    tags: item.tags ?? ['私下交易'],
    origin: item.origin, subType: item.subType, combatStat: item.combatStat, durability: item.durability,
    requirement: item.requirement, affix: item.affix, score: item.score, intro: item.intro, appearance: item.appearance,
    // 真身携带的机械字段（谈判条目没有，只能从背包原件带）——强化/套装/镶嵌一并过户
    enhanceLevel: src?.enhanceLevel, equipSet: src?.equipSet,
    sockets: src?.sockets, gems: src?.gems, gemSlot: src?.gemSlot, gemAttr: src?.gemAttr, gemSet: src?.gemSet,
    numeric: src?.numeric,
    ...(src?.mechanic && { mechanic:src.mechanic }),
    ...(src?.mechPart && { mechPart:src.mechPart }),
    addedAt: Date.now(),
  };
  if (!rec) throw Error('交易对象不存在。');
  const count = total(existing);
  npc.addNpcItem(npcId, owned);
  if (total(useNpc.getState().npcs[npcId]?.items ?? []) !== count + owned.quantity) throw Error('对方未收到物品。');
}

export interface DmSettleResult { ok: boolean; error?: string; npcId?: string; summary?: string }

/* 结算一笔已敲定的私信交易。
   - 若交易涉及"对方收到物品"且对方尚未建档，会就地建一个离场契约者档案（让物品有归属），返回其 C-id。*/
export function settleDmDeal(thread: DmThread, deal: DmDeal): DmSettleResult {
  const dm = useDm.getState();
  const th = dm.threads[thread.id];
  const card = th?.messages.find(m => m.deal?.id === deal.id)?.deal;
  if (!th || th.kind === 'group' || th !== thread || deal !== card || card.status !== 'pending') {
    return { ok: false, error: '该交易已失效或已完成。' };
  }
  if ((deal.targetName && deal.targetName !== th.targetName) || (deal.targetId && deal.targetId !== th.targetId)) {
    return { ok: false, error: '原报价的交易对象已改变，请重新询价。' };
  }
  const npc = th.targetId ? useNpc.getState().npcs[th.targetId] : undefined;
  if (th.targetId && (!npc || npc.isDead || npc.archived ||
      (npc.name && npc.name !== th.targetName && npc.name !== th.targetName.trim().slice(0, 24)))) {
    return { ok: false, error: '交易对象已改变，无法成交。' };
  }
  const malformed = (deal.kind === 'transfer' && (!deal.giveCurrency || !deal.giveCurrency.amount || deal.getCurrency || deal.getItem || deal.giveItem)) ||
    (deal.kind === 'sell' && !deal.giveItem) || ((deal.kind === 'buy' || deal.kind === 'request') && !deal.getItem) ||
    (deal.kind === 'barter' && (!deal.giveItem || !deal.getItem)) ||
    [deal.giveItem, deal.getItem].some(it => it && (!it.name || !Number.isSafeInteger(it.qty) || it.qty < 1)) ||
    [deal.giveCurrency, deal.getCurrency].some(c => c && (!Number.isSafeInteger(c.amount) || c.amount < 0));
  if (malformed) return { ok: false, error: '交易数量或金额有误，请重新报价。' };
  const items = useItems.getState();

  // ① 校验：玩家支付的货币是否足够
  if (deal.giveCurrency && deal.giveCurrency.amount > 0) {
    const cur = normCur(deal.giveCurrency.type);
    const have = items.currency[cur] ?? 0;
    if (have < deal.giveCurrency.amount) return { ok: false, error: `${cur}不足：需 ${deal.giveCurrency.amount}，现有 ${have}` };
  }
  // ② 校验：玩家交出的物品是否在背包、未装备、数量够
  let consume: { id: string; qty: number; src: InventoryItem } | undefined;   // src=背包原件（强化/镶嵌/套装等机械字段随货过户）
  if (deal.giveItem) {
    const it = findPlayerItem(items.items, deal.giveItem);
    if (!it || it.locked || it.archived) return { ok: false, error: '原物品已改变、被锁定或无法唯一确认，请重新选择。' };
    if (heldSeal(it)) return {ok:false,error:'封具与在押物须从封印工坊交接。'};
  if (heldMechanism(it)) return {ok:false,error:'请先从机械工坊卸挂或撤回驻站。'};
    if (it.equipped) return { ok: false, error: `「${it.name}」正装备中，请先卸下再交易` };
    const need = Math.max(1, deal.giveItem.qty || 1);
    if (!Number.isSafeInteger(it.quantity) || it.quantity < need) return { ok: false, error: `「${it.name}」数量不足：需 ${need}，现有 ${it.quantity}` };
    consume = { id: it.id, qty: need, src: it };
  }

  try {
    return runStateTransaction('私信成交', () => {
      // 先占用原卡，重复点击或仓库更新回调均不能再结算。任意一步失败时整笔撤销。
      dm.updateDeal(thread.id, deal.id, { status: 'done' });
      if (useDm.getState().threads[thread.id]?.messages.find(m => m.deal?.id === deal.id)?.deal?.status !== 'done') {
        throw Error('未能确认交易状态。');
      }
      const result = transferDeal(thread, deal, consume);
      if (result.npcId && !thread.targetId) dm.patchThread(thread.id, { targetId: result.npcId, archived: true });
      dm.addMsg(thread.id, { from: 'system', text: result.summary });
      return result;
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '交易未完成，请检查存储空间。' };
  }
}

function transferDeal(thread: DmThread, deal: DmDeal, consume?: { id: string; qty: number; src: InventoryItem }) {
  const items = useItems.getState();
  // ③ 若对方将收到物品但尚未建档 → 就地建离场契约者档案
  let npcId = thread.targetId;
  if (deal.giveItem && !npcId) {
    npcId = useNpc.getState().createArchivedContractor({
      name: thread.targetName, tier: thread.targetTier, job: thread.targetJob,
      persona: thread.targetPersona, strength: thread.targetStrength, tag: thread.targetTag,
    });
  }

  // ④ 执行转账（确定性）
  if (deal.giveCurrency?.amount) settleAmount(deal.giveCurrency, -1);
  if (deal.getCurrency?.amount) settleAmount(deal.getCurrency, 1);
  if (consume && deal.giveItem) {
    items.consumeItem(consume.id, consume.qty);
    const after = useItems.getState().items.find(it => it.id === consume.id)?.quantity ?? 0;
    if (after !== consume.src.quantity - consume.qty || !npcId) throw Error('交易物品未正确扣除。');
    addToNpcBag(npcId, deal.giveItem, '主角', consume.src);
  }
  if (deal.getItem) {
    const before = total(useItems.getState().items);
    items.addItem({
      name: deal.getItem.name, category: normCat(deal.getItem.category), gradeDesc: deal.getItem.gradeDesc || '',
      effect: deal.getItem.effect || '', quantity: Math.max(1, deal.getItem.qty || 1), equipped: false,
      tags: deal.getItem.tags ?? ['私下交易'],
      acquisition: `私信·向 ${thread.targetName} ${deal.kind === 'request' ? '索取' : deal.kind === 'barter' ? '换得' : '购得'}`,
      ...infoFields(deal.getItem),
    });
    if (total(useItems.getState().items) !== before + deal.getItem.qty) throw Error('未收到交易物品。');
  }

  if (deal.giveItem || deal.getItem) recordDmPartner(npcId);
  onStateCommit(() => reportFacilityOutcome({
    source: '私信交易',
    summary: `主角与「${thread.targetName}」私下成交：${dealSummary(deal, thread.targetName)}`,
    granted: deal.getItem ? [deal.getItem.name] : undefined,
    guard: deal.giveItem ? '交出的物品已离开主角背包、归对方所有；数值已由前端结算，勿重复交割' : undefined,
  }));

  return { ok: true, npcId, summary: dealSummary(deal, thread.targetName) };
}

/* 交易摘要（成交后写一条系统消息）*/
export function dealSummary(deal: DmDeal, npcName: string): string {
  const gives: string[] = [];
  const gets: string[] = [];
  if (deal.giveItem) gives.push(`${deal.giveItem.name}${(deal.giveItem.qty ?? 1) > 1 ? `×${deal.giveItem.qty}` : ''}`);
  if (deal.giveCurrency && deal.giveCurrency.amount > 0) gives.push(`${deal.giveCurrency.amount} ${normCur(deal.giveCurrency.type)}`);
  if (deal.getItem) gets.push(`${deal.getItem.name}${(deal.getItem.qty ?? 1) > 1 ? `×${deal.getItem.qty}` : ''}`);
  if (deal.getCurrency && deal.getCurrency.amount > 0) gets.push(`${deal.getCurrency.amount} ${normCur(deal.getCurrency.type)}`);
  const giveStr = gives.length ? gives.join(' + ') : '（无）';
  const getStr = gets.length ? gets.join(' + ') : '（无）';
  return `已与 ${npcName} 成交：你交出 ${giveStr}，获得 ${getStr}。`;
}
