import { ensureTrade, goodsEvidence, type Coin } from './tradeEvidence';

type Fact = ReturnType<typeof goodsEvidence>[number];
type Goods = { id: string; name: string; previous: number; quantity: number };
export type CashDeal = { kind: '出售' | '购买'; names: string[]; currency: Coin; amount: number };

function dispute(message: string): never {
  ensureTrade(false, '交易核对失败，' + message);
}

function checkIntent(facts: Fact[], name: string) {
  const matches = facts.filter(h => h.text.includes(name));
  const confirmed = matches.filter(h => !h.blocked && !h.handover);
  if (!confirmed.length) {
    if (matches.some(h => h.channel)) dispute(name + '已由其他渠道结算，不能重复收付');
    if (matches.at(-1)?.blocked) dispute(name + '只有意向、报价或未成交记录');
  }
  return confirmed;
}

// 明确的交易事件已经描述了钱货双方。仅拒绝与本轮同一商品有明确冲突的声明，
// 不能因正文没写商品全名、使用代词或省略了金额，就拒绝结构完整的账单。
export function reviewDeals(facts: Fact[], deals: CashDeal[]) {
  const linked = new Map<Fact, Set<CashDeal>>();
  for (const deal of deals) {
    for (const name of deal.names) {
      if (!name) continue;
      const matches = checkIntent(facts, name).filter(h => h.total && (h.generic || h.kind === deal.kind));
      if (matches.length !== 1) continue;
      const h = matches[0];
      if (!linked.has(h)) linked.set(h, new Set());
      linked.get(h)!.add(deal);
    }
  }
  for (const [h, group] of linked) {
    const entries = [...group];
    if (entries.length > 1 && !/合计|一共|共计|总价|总共|总计/.test(h.text)) continue;
    const total = h.total!;
    if (entries.some(d => d.currency !== total.currency) ||
        entries.reduce((sum, d) => sum + BigInt(d.amount), 0n) !== BigInt(total.amount)) {
      dispute(entries.flatMap(d => d.names).join('、') + '的成交总额或币种与正文不符');
    }
  }
}

// 旧格式直接改背包和钱包。先按同一币种汇总每笔有依据的成交，再与实际净变化核对。
// 不补写缺少的另一侧，也不把一次整笔收入重复记到多件物品上。
export function reviewDirect(facts: Fact[], inventory: Goods[], coins: Coin[], delta: (unit: Coin) => number) {
  const changed = inventory.filter(it => it.name && it.previous !== it.quantity);
  const wallets = coins.filter(c => delta(c) !== 0);
  const claimed = new Set<string>();
  const totals = new Map<Coin, bigint>();
  const deals: (CashDeal & { items: Goods[] })[] = [];
  if (!changed.length && !wallets.length) return deals;
  const missing = new Map<Coin, string>();
  for (const it of changed) {
    if (wallets.length || facts.some(h => h.channel && h.text.includes(it.name))) checkIntent(facts, it.name);
  }
  for (const h of facts) {
    if (h.handover) continue;
    const named = changed.filter(it => h.text.includes(it.name));
    const kind = h.generic ? (named.some(it => it.quantity > it.previous) ? '购买' : '出售') : h.kind;
    if (kind !== '出售' && kind !== '购买') continue;
    const sign = kind === '出售' ? 1 : -1;
    const items = named.filter(it => (it.previous - it.quantity) * sign > 0 && !claimed.has(it.id));
    if (!items.length) {
      if (!named.length && h.total) {
        const credited = delta(h.total.currency) * sign;
        const known = inventory.some(it => it.name && h.text.includes(it.name));
        if (credited > 0 && (known || (credited === h.total.amount && /你|我|主角/.test(h.text))))
          missing.set(h.total.currency, kind);
      }
      continue;
    }
    if (h.blocked) continue;
    const names = items.map(it => it.name);
    const unit = h.total?.currency ?? (wallets.length === 1 ? wallets[0] : undefined);
    if (!unit || (!h.total && delta(unit) * sign <= 0))
      dispute(names.join('、') + (sign > 0 ? '已交出，缺少货款到账记录' : '已收到，缺少付款记录'));
    const amount = h.total?.amount ?? Math.abs(delta(unit));
    totals.set(unit, (totals.get(unit) ?? 0n) + BigInt(amount) * BigInt(sign));
    for (const item of items) claimed.add(item.id);
    deals.push({ kind, names, items, currency: unit, amount });
  }
  for (const [currency, kind] of missing) {
    if (!totals.has(currency)) dispute(kind + '只有收支，缺少对应的物品交割');
  }
  for (const [unit, expected] of totals) {
    const actual = delta(unit);
    if (!Number.isSafeInteger(actual) || expected !== BigInt(actual)) dispute(unit + '应变动 ' + expected + '，实际变动 ' + actual +
      '。请核对货款到账、商品交付及其他收支');
  }
  return deals;
}
