import { useItems, ITEM_CATEGORIES, type InventoryItem, type ItemCategory } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useShop, type ShopEntity, type ShopGood, type ShopSmith } from '../store/shopStore';
import { pushSceneNotice } from './allocNotice';
import { recordPanelFact } from './panelHistory';
import { runStateTransaction } from './stateTransaction';
import { addProduct, payManufacturing } from './manufacturingCommon';
import { OUTCOME_TEXT, applyEnhancementResult, canSelectEquipment, enhancementBaseScore } from './enhanceAttempt';
import { isEquipmentCurrent } from './equipmentSettlement';
import { resolveEnhance, enhanceCost, MAX_ENHANCE } from './enhanceEngine';
import { SOUL_TO_PARK } from './itemPricing';

type Report = (id: string, amount: number, currency: string) => void;
export function industryCurrency(c?: string) {
  return c === '魂币' || c === '灵魂钱币' || c === '魂' ? '灵魂钱币' : '乐园币';
}

// 只在本地事务提交后发送云端营收通知，不能在回滚时让店主获得本次消费。
function charge<T>(shop: ShopEntity, label: string, amount: number, reason: string, apply: () => T, report: Report) {
  if (!useShop.getState().shops.includes(shop)) throw Error('店铺信息已更新，请重新选择。');
  if (!Number.isSafeInteger(amount) || amount < 0) throw Error('店铺价格无效。');
  const currency = industryCurrency(shop.currency);
  let result!: T;
  runStateTransaction(label, () => {
    if (amount) payManufacturing(currency, -amount, '产业·' + shop.name + '·' + reason);
    result = apply();
    if (!shop.remote && amount) useShop.getState().earn(shop.id, amount, currency);
  });
  if (shop.remote && shop.marketId && amount) {
    try { report(shop.marketId, amount, currency); }
    catch (error) { console.warn('店铺营收通知发送失败', error); }
  }
  return result;
}

export function purchaseGoods(shop: ShopEntity, good: ShopGood, recruit: ((info: Record<string, unknown>) => void) | undefined, report: Report) {
  if (shop.type !== 'store' || !shop.goods?.includes(good) || !good.name?.trim()) throw Error('商品已更新，请重新选择。');
  if (good.stock === 0) throw Error('已售罄');
  if (good.stock != null && !Number.isSafeInteger(good.stock)) throw Error('商品库存无效。');
  const price = Math.round(good.price);
  const npc = good.kind === 'npc';
  const reason = (npc ? '招募' : '购买') + good.name;
  charge(shop, npc ? '产业招募' : '产业购买', price, reason, () => {
    const base = good.payload && typeof good.payload === 'object' ? good.payload : {};
    if (npc) {
      const before = useNpc.getState().npcs;
      recruit?.({ ...base, name: good.name });
      const added = Object.values(useNpc.getState().npcs).find(n => !before[n.id] && n.name === good.name.trim().slice(0, 24));
      if (!added) throw Error('随从未能入队。');
      recordPanelFact('产业招募', '随从「' + added.name + '」' + added.id + ' 已入队');
    } else {
      const category = [base.category, good.category].find(c => ITEM_CATEGORIES.includes(c as ItemCategory)) ?? '特殊物品';
      addProduct({ ...base, id: undefined, name: good.name, category, gradeDesc: base.gradeDesc ?? '',
        effect: base.effect ?? good.desc ?? '', quantity: 1, equipped: false, tags: Array.isArray(base.tags) ? base.tags : [],
        subType: base.subType ?? (good.category || undefined), origin: shop.name || '玩家产业', acquisition: (shop.name || '产业') + '·购买' });
    }
    if (good.stock != null && good.stock > 0) {
      useShop.getState().upsertGood(shop.id, { ...good, stock: good.stock - 1 });
      const live = useShop.getState().shops.find(s => s.id === shop.id)?.goods?.find(g => g.id === good.id);
      if (live?.stock !== good.stock - 1) throw Error('库存未能同步。');
    }
    pushSceneNotice('【场外·产业】在「' + shop.name + '」花 ' + price + ' ' + industryCurrency(shop.currency) + ' ' + reason + (npc ? '（已入队）' : '（已入背包）'));
  }, report);
}

export function smithPrice(smith: ShopSmith, item: InventoryItem, currency?: string) {
  const park = Math.round(enhanceCost(item.enhanceLevel ?? 0, smith.boss, item.gradeDesc, enhancementBaseScore(item)) * (smith.feeMul ?? 1));
  // 价表以乐园币计价。整枚结算的店铺先折算，不能把乐园币数字直接当成魂币扣。
  return industryCurrency(currency) === '灵魂钱币' ? Math.ceil(park / SOUL_TO_PARK) : park;
}

export function enhanceAtSmithy(shop: ShopEntity, item: InventoryItem, pity: number, report: Report) {
  const level = item.enhanceLevel ?? 0;
  const { smith } = shop;
  if (!smith || shop.type !== 'smithy' || !canSelectEquipment(item) ||
      !isEquipmentCurrent(item) || level >= MAX_ENHANCE)
    throw Error('强化状态已变化，请重新选择装备。');
  return charge(shop, '铁匠铺强化', smithPrice(smith, item, shop.currency), '强化 ' + item.name, () => {
    const result = resolveEnhance(level, smith.boss, { useProtect: false, useAmulet: false, pity });
    applyEnhancementResult(item, result);
    // 铁匠铺没有强化所的独立会话，失败不降级也要让刚消费的报价失效。
    if (result.toLevel === level) {
      useItems.setState(s => ({ items: s.items.map(row => row === item ? { ...row } : row) }));
    }
    const refund = item.gems?.length ? '，返还镶嵌宝石 ×' + item.gems.length : '';
    const fact = '「' + item.name + '」[' + item.id + ']' + OUTCOME_TEXT[result.outcome] + (result.destroyed ? '，装备已损毁' + refund : '，现为 +' + result.toLevel);
    recordPanelFact('铁匠铺强化', fact);
    pushSceneNotice('【场外·产业】在「' + shop.name + '」' + fact + '。费用及强化结果已结算。');
    return result;
  }, report);
}

export function payAdmission(shop: ShopEntity, report: Report) {
  const amount = Math.round(shop.entryFee ?? 0);
  if (!shop.remote || shop.type !== 'brothel' || amount <= 0) return;
  const currency = industryCurrency(shop.currency);
  if (useItems.getState().currency[currency] < amount) {
    pushSceneNotice('【场外·产业】「' + shop.name + '」门票 ' + amount + ' ' + currency + '，余额不足，本次免票。');
    return;
  }
  charge(shop, '产业门票', amount, '门票', () =>
    pushSceneNotice('【场外·产业】进入「' + shop.name + '」，已付门票 ' + amount + ' ' + currency), report);
}

export function collectIndustryRevenue(shop: ShopEntity) {
  if (shop.remote || !useShop.getState().shops.includes(shop)) throw Error('店铺已更新。');
  runStateTransaction('产业营收', () => {
    const got = useShop.getState().collectEarnings(shop.id);
    const parts: string[] = [];
    for (const [c, n] of Object.entries(got)) {
      if (!Number.isSafeInteger(n) || n <= 0) throw Error('待提取金额无效。');
      payManufacturing(industryCurrency(c), n, '产业·' + shop.name + '·营收提取');
      parts.push(n + ' ' + c);
    }
    if (parts.length) pushSceneNotice('【场外·产业】从「' + shop.name + '」提取营收 ' + parts.join(' / ') + '（已入储存空间）');
  });
}
