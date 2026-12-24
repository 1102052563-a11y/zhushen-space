import { useItems, ITEM_CATEGORIES, splitAffixEntries, gradeToNum, type ItemCategory, type CurrencyWallet, type InventoryItem } from '../store/itemStore';
import { useChannel, type ChannelMessage, type ChannelQuote, type ChannelBundleEntry } from '../store/channelStore';
import { runStateTransaction } from './stateTransaction';
import { recordPanelFact } from './panelHistory';
import { addProduct, consumeMaterials, payManufacturing } from './manufacturingCommon';
import { pushSceneNotice } from './allocNotice';   // 场外操作通报：频道交易(卖/买/换)→ 正文前置须知，治"频道把东西卖了正文却不知道"OOC

/* 公共频道·交易确定性结算：点「购买」→ 代码扣货币 + 入背包 + 标记成交。AI 不参与金额。*/

type Money = '乐园币' | '灵魂钱币';
export function normChannelCurrency(c?: string, price?: string): Money {
  return /魂|soul/i.test(String(c || price || '')) ? '灵魂钱币' : '乐园币';
}
function validCurrency(c?: string, price?: string | number) {
  const unit = String(c ?? '').trim();
  const suffix = String(price ?? '').trim().match(/(乐园币|灵魂钱币|魂币)$/)?.[1];
  return (!unit || /^(?:乐园币|灵魂钱币|魂币|soul)$/i.test(unit)) &&
    (!suffix || !unit || normChannelCurrency(unit) === normChannelCurrency(suffix));
}

export function parseChannelPrice(p?: string | number): number {
  const raw = String(p ?? '').trim().replace(/\s*(?:乐园币|灵魂钱币|魂币)$/, '');
  if (!/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)$/.test(raw)) return 0;
  const n = Number(raw.replace(/[,，]/g, ''));
  return Number.isSafeInteger(n) ? n : 0;
}

function quantity(value?: number) {
  const n = Number(value ?? 1);
  if (!Number.isSafeInteger(n) || n < 1) throw Error('物品数量必须是正整数。');
  return n;
}

function settleListing(source: string, post: ChannelMessage, quote: ChannelQuote | undefined, write: () => BuyResult): BuyResult {
  const matches = useChannel.getState().messages.filter(m => m.id === post.id);
  const live = matches[0];
  // 弹窗可能跨过刷新、读档或另一笔成交。只接受仍在频道中的同一份挂单和报价。
  if (matches.length !== 1 || live.offer !== post.offer || !live.offer || live.kind !== post.kind ||
      live.channel !== 'trade' || live.postedAt !== post.postedAt || !!live.byPlayer !== !!quote ||
      live.traded || live.fulfilled || (quote && (!live.quotes?.includes(quote) || quote.accepted))) {
    return { ok: false, error: '挂单或报价已失效，请刷新频道。' };
  }
  try {
    return runStateTransaction(source, () => {
      const result = write();
      if (!result.ok) return result;
      const channel = useChannel.getState();
      if (quote) channel.markFulfilled(post.id);
      else channel.markTraded(post.id);
      const saved = useChannel.getState().messages.find(m => m.id === post.id);
      if (!(quote ? saved?.fulfilled : saved?.traded)) throw Error('成交状态未能保存。');
      recordPanelFact(source, '交易对象「' + (quote?.fromName || post.authorName) + '」');
      return result;
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '频道交易未能完成。' };
  }
}

function normCategory(c?: string): ItemCategory {
  const s = (c || '').trim();
  return (ITEM_CATEGORIES as readonly string[]).includes(s) ? (s as ItemCategory) : '其他物品';
}

/* 从 offer/quote 提取「固定格式」字段，拼成 addItem 可接受的扩展字段（购买入背包时一并带入）*/
function infoFields(o: any) {
  return {
    origin: o?.origin || undefined, subType: o?.subType || undefined,
    combatStat: o?.combatStat || undefined, durability: o?.durability || undefined,
    requirement: o?.requirement || undefined,
    // affix 归一成干净字符串再入库：AI 常把词缀写成对象/数组(如三分 {name,effect:{...}})，裸存会让详情显示成 [object Object]，
    // 且喂给强化/对账 AI 的 `${item.affix}` 也会变 [object Object]。splitAffixEntries 已能吃任意形态 → join 成多行文本。
    affix: o?.affix != null && o.affix !== '' ? (splitAffixEntries(o.affix).join('\n') || undefined) : undefined,
    score: o?.score != null && o.score !== '' ? String(o.score) : undefined,
    appearance: o?.appearance || undefined,
    killCount: o?.killCount != null && o.killCount !== '' ? String(o.killCount) : undefined,
  };
}

/* 该帖是否可一键购买（交易频道·出售帖·有明确正价·未成交）*/
export function isBuyable(msg: ChannelMessage): boolean {
  return msg.channel === 'trade' && msg.kind === 'sell' && !!msg.offer
    && !msg.traded && !msg.byPlayer && !msg.fulfilled && typeof msg.offer.itemName === 'string' && !!msg.offer.itemName.trim()
    && validCurrency(msg.offer.currency, msg.offer.price) && parseChannelPrice(msg.offer.price) > 0;
}

export interface BuyResult { ok: boolean; error?: string; price?: number; currency?: keyof CurrencyWallet }

export function buyFromListing(msg: ChannelMessage): BuyResult {
  return settleListing('频道购买', msg, undefined, () => purchase(msg));
}

function purchase(msg: ChannelMessage): BuyResult {
  if (!msg.offer || msg.channel !== 'trade' || msg.kind !== 'sell') return { ok: false, error: '该帖子不是可购买的出售帖' };
  if (msg.traded) return { ok: false, error: '该商品已成交' };
  const price = parseChannelPrice(msg.offer.price);
  const currency = normChannelCurrency(msg.offer.currency, msg.offer.price);
  if (!isBuyable(msg)) return { ok: false, error: '商品名称、售价或币种不明确，无法购买。' };

  const items = useItems.getState();
  const have = items.currency[currency] ?? 0;
  if (have < price) return { ok: false, error: `${currency}不足：需 ${price}，现有 ${have}`, price, currency };

  const qty = quantity(msg.offer.qty);
  // ① 扣货币（确定性，AI 不报金额）
  payManufacturing(currency, -price, `频道交易·购买 ${msg.offer.itemName || '物品'}`);
  // ② 入背包（带入完整固定格式字段）
  addProduct({
    name: msg.offer.itemName || '频道购得物品',
    category: normCategory(msg.offer.category),
    gradeDesc: msg.offer.gradeDesc || '',
    effect: msg.offer.effect || '',
    quantity: qty,
    equipped: false,
    tags: Array.isArray(msg.offer.tags) ? msg.offer.tags : ['频道交易'],
    acquisition: `公共频道·向 ${msg.authorName} 购买（${price} ${currency}）`,
    intro: msg.offer.intro || msg.content,
    ...infoFields(msg.offer),
  });
  // 场外通报 → 正文前置须知：让正文知晓这笔频道购买（否则正文不知道主角多了这件东西，且物品演化会把它当"来路不明"乱改）
  pushSceneNotice(`【场外·频道交易】你在契约者广场向「${msg.authorName}」买下【${msg.offer.itemName || '物品'}】${qty > 1 ? `×${qty}` : ''}，付 ${price} ${currency}（已入背包）。正文据此知晓即可，勿重复发放/扣款，也**勿改写这件物品的名称与效果**。`);
  return { ok: true, price, currency };
}

/* ════════════ 玩家发帖：求购 / 出售 ════════════ */

/* 玩家发【求购帖】：求 itemName，预算 budget。等契约者报价后点成交。*/
export function postWantToBuy(p: {
  itemName: string; category?: string; gradeDesc?: string; qty?: number;
  budget?: number; currency?: keyof CurrencyWallet; note?: string; gameTime?: string;
}): string {
  const budgetStr = p.budget ? String(p.budget) : '';
  const content = `【求购】${p.itemName}${p.gradeDesc ? `（${p.gradeDesc}）` : ''}${p.qty && p.qty > 1 ? ` ×${p.qty}` : ''}` +
    `${p.budget ? `，预算 ${p.budget} ${p.currency ?? '乐园币'}` : '，价格面议'}` +
    `${p.note ? `。${p.note}` : '。有货的滴我。'}`;
  return useChannel.getState().addPlayerPost({
    channel: 'trade', kind: 'buy', authorName: '我',
    content,
    offer: { itemName: p.itemName, category: p.category, gradeDesc: p.gradeDesc, qty: p.qty ?? 1, price: budgetStr, currency: p.currency ?? '乐园币', note: p.note },
    gameTime: p.gameTime,
  });
}

/* 玩家发【出售帖】：卖背包里的某件物品 invItem，期望售价 askPrice。等契约者出价后点成交。*/
export function postSellItem(invItem: InventoryItem, p: {
  qty?: number; askPrice?: number; currency?: keyof CurrencyWallet; note?: string; gameTime?: string;
}): string {
  const qty = Math.max(1, Math.min(Number(p.qty) || 1, invItem.quantity || 1));
  const content = `【出售】${invItem.name}${invItem.gradeDesc ? `（${invItem.gradeDesc}）` : ''}${qty > 1 ? ` ×${qty}` : ''}` +
    `${p.askPrice ? `，期望 ${p.askPrice} ${p.currency ?? '乐园币'}` : '，价格面议'}` +
    `${p.note ? `。${p.note}` : '。有意者出价。'}`;
  return useChannel.getState().addPlayerPost({
    channel: 'trade', kind: 'sell', authorName: '我',
    content,
    offer: {
      itemId: invItem.id, addedAt: invItem.addedAt, itemName: invItem.name, category: invItem.category, gradeDesc: invItem.gradeDesc,
      qty, price: p.askPrice ? String(p.askPrice) : '', currency: p.currency ?? '乐园币', note: p.note,
      // 带上背包物品的完整固定格式字段，供频道详情展示
      origin: invItem.origin, subType: invItem.subType, combatStat: invItem.combatStat, durability: invItem.durability,
      requirement: invItem.requirement, affix: invItem.affix, score: invItem.score, intro: invItem.intro,
      appearance: invItem.appearance, effect: invItem.effect, killCount: invItem.killCount, tags: invItem.tags,
    },
    gameTime: p.gameTime,
  });
}

/* 玩家发【套装出售帖】：一次打包多件（每件按 qty，通常 1 件），整套一口价 askPrice。成交时逐件扣除。*/
export function postSellBundle(entries: { item: InventoryItem; qty: number }[], p: {
  askPrice?: number; currency?: keyof CurrencyWallet; note?: string; gameTime?: string;
}): string {
  const list = entries.filter((e) => e.item);
  const label = (e: { item: InventoryItem; qty: number }) =>
    `${e.item.name}${e.item.gradeDesc ? `（${e.item.gradeDesc}）` : ''}${e.qty > 1 ? `×${e.qty}` : ''}`;
  const names = list.map(label);
  const summary = names.length <= 3 ? names.join(' + ') : `${names.slice(0, 2).join(' + ')} 等${list.length}件`;
  const content = `【出售·套装】${summary}（共 ${list.length} 件）` +
    `${p.askPrice ? `，整套期望 ${p.askPrice} ${p.currency ?? '乐园币'}` : '，整套价格面议'}` +
    `${p.note ? `。${p.note}` : '。打包出，有意者出价。'}`;
  // 代表品质取套装内最高档，用于卡片配色
  const topGrade = list.slice().sort((a, b) => gradeToNum(b.item.gradeDesc) - gradeToNum(a.item.gradeDesc))[0]?.item.gradeDesc;
  const bundle: ChannelBundleEntry[] = list.map((e) => ({
    itemId: e.item.id, addedAt: e.item.addedAt, itemName: e.item.name, category: e.item.category, gradeDesc: e.item.gradeDesc, qty: e.qty,
    origin: e.item.origin, subType: e.item.subType, combatStat: e.item.combatStat, durability: e.item.durability,
    requirement: e.item.requirement, affix: e.item.affix, score: e.item.score, intro: e.item.intro,
    appearance: e.item.appearance, effect: e.item.effect, killCount: e.item.killCount, tags: e.item.tags,
  }));
  return useChannel.getState().addPlayerPost({
    channel: 'trade', kind: 'sell', authorName: '我',
    content,
    offer: {
      itemName: `套装（${list.length}件）：${summary}`, category: '套装', gradeDesc: topGrade,
      qty: list.length, price: p.askPrice ? String(p.askPrice) : '', currency: p.currency ?? '乐园币', note: p.note,
      bundle,
    },
    gameTime: p.gameTime,
  });
}

/* 该出售帖报价是否为「以物换物」：买家拿出 itemName 那件物品来换。
   判定：仅出售帖；有 itemName；且（显式 barter 标记 或 提供的物品名与玩家出售物不同名）。*/
export function isBarterQuote(post: ChannelMessage, quote: ChannelQuote): boolean {
  if (post.kind !== 'sell') return false;
  const offered = typeof quote.itemName === 'string' ? quote.itemName.trim() : '';
  if (!offered) return false;
  const playerItem = typeof post.offer?.itemName === 'string' ? post.offer.itemName.trim() : '';
  return quote.barter === true || offered !== playerItem;
}

/* 接受某条报价/出价 → 确定性结算。
   - 玩家求购帖(kind=buy)：接受卖家报价 → 扣 quote.price，得 quote 物品。
   - 玩家出售帖(kind=sell)：接受买家出价 → 扣自己 offer.itemId 物品，得 quote.price（纯现金）
       或「以物换物」→ 扣自己物品，收下买家的 quote 物品 + 额外找补现金 price。*/
export function acceptQuote(post: ChannelMessage, quote: ChannelQuote): BuyResult {
  const source = post.kind === 'buy' ? '频道求购' : isBarterQuote(post, quote) ? '频道换物' : '频道出售';
  return settleListing(source, post, quote, () => settleQuote(post, quote));
}

function settleQuote(post: ChannelMessage, quote: ChannelQuote): BuyResult {
  if (!post.byPlayer || post.fulfilled) return { ok: false, error: '该帖不可成交或已成交' };
  const items = useItems.getState();
  const price = parseChannelPrice(quote.price);
  const currency = normChannelCurrency(quote.currency);
  if (!validCurrency(quote.currency, quote.price) || !Number.isSafeInteger(quote.price) || quote.price < 0)
    return { ok: false, error: '报价金额或货币类型不明确。' };
  const barter = isBarterQuote(post, quote);
  if (price <= 0 && !barter) return { ok: false, error: '该报价无有效金额' };

  if (post.kind === 'buy') {
    // 玩家求购 → 向卖家买：扣钱、入背包
    const have = items.currency[currency] ?? 0;
    if (have < price) return { ok: false, error: `${currency}不足：需 ${price}，现有 ${have}`, price, currency };
    const qty = quantity(quote.qty ?? post.offer?.qty);
    if (!(quote.itemName || post.offer?.itemName)?.trim()) throw Error('缺少成交物品名称。');
    const src: any = { ...(post.offer ?? {}), ...quote };   // 报价覆盖求购帖（卖家提供的实际物品）
    payManufacturing(currency, -price, `频道交易·求购成交（${quote.itemName || post.offer?.itemName || '物品'}）`);
    addProduct({
      name: quote.itemName || post.offer?.itemName || '频道购得物品',
      category: normCategory(quote.category || post.offer?.category),
      gradeDesc: quote.gradeDesc || post.offer?.gradeDesc || '',
      effect: src.effect || '', quantity: qty, equipped: false,
      tags: Array.isArray(src.tags) ? src.tags : ['频道交易'],
      acquisition: `公共频道·求购成交，向 ${quote.fromName} 购买（${price} ${currency}）`,
      intro: src.intro || quote.note || post.content,
      ...infoFields(src),
    });
    pushSceneNotice(`【场外·频道交易】你在契约者广场求购成交，向「${quote.fromName}」买下【${quote.itemName || post.offer?.itemName || '物品'}】${qty > 1 ? `×${qty}` : ''}，付 ${price} ${currency}（已入背包）。正文据此知晓即可，勿重复发放/扣款，也**勿改写这件物品的名称与效果**。`);
  } else if (post.kind === 'sell') {
    // 玩家出售 → 卖给买家：扣物品(单件或套装)、收钱
    const list = post.offer?.bundle ?? (post.offer ? [post.offer] : []);
    const paidDesc = list.length > 1 ? '套装（' + list.length + '件）' : list[0]?.itemName ?? '';
    // 先汇总并核实所有挂单物品，再统一扣除。锁定、归档和换档后同编号的新物品不可卖出。
    consumeMaterials(list.map(line => {
      const owned = items.items.find(it => it.id === line.itemId);
      if (!owned || !line.itemName || (line.addedAt != null && line.addedAt !== owned.addedAt))
        throw Error('出售物品已变化，请重新挂单。');
      return { itemId: owned.id, name: line.itemName, gradeDesc: line.gradeDesc,
        category: line.category, qty: quantity(line.qty) };
    }), false);
    if (barter) {
      // 以物换物：收下买家拿来交换的物品（带完整固定格式字段）；price>0 视为买家额外找补的现金
      addProduct({
        name: (quote.itemName || '换购物品').trim(),
        category: normCategory(quote.category),
        gradeDesc: quote.gradeDesc || '',
        effect: quote.effect || '',
        quantity: quantity(quote.qty),
        equipped: false,
        tags: Array.isArray(quote.tags) ? quote.tags : ['频道交易', '以物换物'],
        acquisition: `公共频道·以物换物，与 ${quote.fromName} 互换（付出「${paidDesc}」${price > 0 ? `+对方找补 ${price} ${currency}` : '·平换'}）`,
        intro: quote.intro || quote.note,
        ...infoFields(quote),
      });
    }
    // 场外通报 → 正文前置须知：让正文知晓主角已把东西卖/换出去（治"频道把物品卖了、正文却不知道还当它在身上"OOC）
    pushSceneNotice(barter
      ? `【场外·频道交易】你在契约者广场以物换物：交出【${paidDesc}】，换得【${(quote.itemName || '换购物品').trim()}】${price > 0 ? `，对方另找补 ${price} ${currency}` : '（平换）'}（背包已相应增减）。正文据此知晓，**勿把已交出的物品再写回背包**、勿重复结算。`
      : `【场外·频道交易】你在契约者广场卖出【${paidDesc}】${price > 0 ? `，得 ${price} ${currency}` : ''}（已出背包）。正文据此知晓，**勿把已卖出的物品再写回背包**、勿重复结算。`);
    if (price > 0) payManufacturing(currency, price, `频道交易·出售 ${paidDesc}`);
  } else {
    return { ok: false, error: '未知帖子类型' };
  }
  return { ok: true, price, currency };
}
