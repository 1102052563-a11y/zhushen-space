import { ensureTrade, goodsEvidence, type Coin } from './tradeEvidence';
import { cnNum } from '../calendar';

type Fact = ReturnType<typeof goodsEvidence>[number];
type Goods = { id: string; name: string; previous: number; quantity: number };
export type CashDeal = { kind: '出售' | '购买'; names: string[]; ids?: string[]; currency: Coin; amount: number };
export type OutgoingLot = { id: string; name: string; quantity: number; sale: boolean };

const idsIn = (line: string): string[] => line.match(/\bI_B1_\d+\b/g) ?? [];

// 同名物品按原编号核对交出量。只验证已经申报的交易，不用正文猜测缺少的编号或生成价款。
export function reviewOutgoingLots(lines: OutgoingLot[], stock: Map<string, Goods>, story: string, input: string) {
  const checked = new Set<string>();
  for (const { name, sale } of lines) {
    const key = JSON.stringify([name, sale]);
    if (checked.has(key)) continue;
    checked.add(key);
    const action = sale ? /卖出|出售|售出|卖掉|卖了|卖给|售给/ : /交给|交出|转交|赠送|赠给|赠予|赠与|送给|送出|移交|归还|转移/;
    const selected = lines.filter(line => line.name === name && line.sale === sale);
    const mentions = (text: string) => text.split(/[。！？!?；;，,\n]/u).flatMap(part => {
      if (!action.test(part) || /面板|回顾|昨日|上次|上轮|先前|此前|打算|计划|尚未|未能|拒绝|没有|不卖|不再|询价|报价|交易行/.test(part)) return [];
      const ids = idsIn(part).filter(id => stock.get(id)?.name === name);
      if (!part.includes(name) && !ids.length) return [];
      return [{ ids, text: part.replaceAll(name, '◆') }];
    });
    const facts = mentions(story);
    for (const source of [facts, mentions(input)]) {
      const ids = source.flatMap(f => f.ids);
      if (ids.length && source.every(f => f.ids.length) && selected.some(line => !ids.includes(line.id)))
        dispute('交出「' + name + '」的原编号与指定分组不符，请核对同名库存');
    }
    if (!facts.length) continue;
    const counts = facts.map(({ text }) => {
      const found = /(?:^|[^一二两三四五六七八九十百千万\d.])(\d+|[一二两三四五六七八九十]+)\s*(?:瓶|支|颗|份|枚|块|张|个|把|件|剂|包|粒|根|卷|片|株|袋|盒|条|罐)\s*[「【『]?◆/.exec(text);
      if (!found || /每|各|其中|一共.*(?:另|还)|◆.*◆|从.*(?:中|里)/.test(text)) return;
      const n = cnNum(found[1].replaceAll('两', '二'));
      return Number.isSafeInteger(n) && n > 0 ? n : undefined;
    });
    if (counts.some(n => n === undefined)) continue;
    // 多句只在每句单独指向不同编号时比较，防止把汇总、复述或分批说明再算一次。
    if (facts.length > 1 && (facts.some(f => f.ids.length !== 1) ||
        new Set(facts.flatMap(f => f.ids)).size !== facts.length)) continue;
    for (const [i, fact] of facts.entries()) {
      const total = selected.filter(line => !fact.ids.length || fact.ids.includes(line.id))
        .reduce((sum, line) => sum + line.quantity, 0);
      if (total !== counts[i]) dispute('「' + name + '」实际交出量与本轮明确数量不符，请按原编号逐组核对');
    }
  }
}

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
      const matches = checkIntent(facts, name).filter(h => {
        const ids = idsIn(h.text);
        return h.total && (h.generic || h.kind === deal.kind) &&
          (!ids.length || !deal.ids || deal.ids.some(id => ids.includes(id)));
      });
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
    const ids = idsIn(h.text);
    const named = changed.filter(it => ids.length ? ids.includes(it.id) : h.text.includes(it.name));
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
