import * as z from 'zod/mini';
import { isStackableCat, useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { itemKey, line } from './inventory';
import { currencyOf, ensureTrade as check, tradeEvidence, type Coin, type DealType } from './tradeEvidence';
import { mirrorTransfer } from './tradeTransfer';

type Data = Record<string, unknown>;
type Bag = Record<string, Data>;
type Entry = { id: string; name: string; old?: Data; row: Data; previous: number; quantity: number };
const positive = z.number().check(z.int(), z.minimum(1));
const goods = z.optional(z.array(z.strictObject({ 编号: line(128), 数量: positive })).check(z.maxLength(24)));
const events = z.array(z.strictObject({
  类型: z.enum(['出售', '购买', '交换', '赠送', '转移']),
  交出: goods, 收到: goods, 金额: z.optional(positive), 货币: z.optional(line(24)), 对方: z.optional(line(64)),
})).check(z.maxLength(16));

export function buildTrades() {
  const rules = [
    '  交易事件:', '    type: array', '    check:',
    '      - 只为本轮正文中主角已实际完成的交易 insert /交易事件/-。询价、挂单、口头承诺、任务预告和已由交易行或频道结算的交易不写。禁止重复增减同一笔钱和物品。',
    '      - 出售示例 {"类型":"出售","交出":[{"编号":"物品原编号","数量":1}],"金额":100,"货币":"乐园币"}。购买改为类型购买并用收到替代交出。金额是整笔成交总价的正整数。货币为乐园币、灵魂钱币或当地货币。',
    '      - 已有物品与装备使用原编号。新买或换得的物品先 insert 到 /物品/- 或 /装备/-，再在收到中用 /物品/0 或 /装备/0 引用本轮插入的条目，序号从 0 开始。每个编号只用一次。',
    '      - 交换须同时填交出与收到。赠送、转移只填一个方向，并填对方的在场编号或正文中的姓名。已建档人物的交接由系统同步，勿再修改对方背包。三种均不填金额和货币。',
  ].join('\n');
  return { data: { 交易事件: [] }, rules };
}

function goodsIndex(before: Data, after: Data) {
  const entries = new Map<string, Entry>();
  function register(id: string, row: Data, old?: Data, equipment = false) {
    const name = String((old ?? row).名称 ?? '');
    const quantity = !old && equipment ? 1 : Number(row.数量);
    check(!entries.has(id), '背包和装备编号重复，无法确认交付对象');
    entries.set(id, { id, name, old, row, previous: Number(old?.数量 ?? 0), quantity });
  }
  for (const group of ['背包', '装备']) {
    const updated = after[group] as Bag;
    for (const [id, old] of Object.entries((before[group] ?? {}) as Bag)) {
      check(updated && Object.hasOwn(updated, id) && updated[id], '不可直接删除整件物品，请按编号写数量');
      register(id, updated[id], old);
    }
  }
  for (const group of ['新增物品', '新增装备']) {
    const list = after[group];
    if (Array.isArray(list)) list.forEach((row, i) => register('/' + group + '/' + i, row, undefined, group === '新增装备'));
  }
  return entries;
}

const cashKind = (type: DealType) => type === '出售' || type === '购买';

// 只修改解析后的本轮候选数据。原有背包、物品锁、装备、NPC 和钱包校验仍须全部通过。
export function planTrades(before: Data, next: Data, narrative: string, facilityGranted: readonly string[] = []) {
  const changes = new Map<Coin, number>();
  const summary: string[] = [];
  const soldIds = new Set<string>(), receivedIds = new Set<string>();
  const checks: (() => void)[] = [];
  const result = { summary, soldIds, receivedIds, verify() { for (const test of checks) test(); } };
  const parsed = events.safeParse(next.交易事件);
  check(parsed.success, '请按交易事件格式填写物品编号、数量和成交总价');
  const local = String((next.世界 as Data).当地货币名 ?? '');
  const hints = tradeEvidence(narrative, local);
  if (!parsed.data.length && !hints.length) return result;
  const inventory = goodsIndex(before, next);
  const all = [...inventory.values()];
  const spent = new Set<string>();
  const coins: Coin[] = ['乐园币', '灵魂钱币', ...(local ? ['当地货币' as const] : [])];
  const wallet = (view: Data, key: Coin) => (key === '当地货币' ? view.世界 : view.主角) as Data;
  const delta = (key: Coin) => Number(wallet(next, key)[key]) - Number(wallet(before, key)[key]);
  function cash(key: Coin, amount: number) {
    const diff = (changes.get(key) ?? 0) + amount;
    check(Number.isSafeInteger(diff), '交易金额超限');
    changes.set(key, diff);
  }
  function move(entry: Entry, amount: number) {
    const { id, name, old, row, previous, quantity } = entry;
    check(name && amount && !spent.has(id), '同一物品不能重复成交或空发，' + id);
    spent.add(id);
    const final = previous + amount;
    check(Number.isSafeInteger(final) && final >= 0, name + '库存不足或数量越界');
    if (old) {
      check(!old.已锁定, name + '已锁定');
      check(amount < 0 || isStackableCat(String(old.类型)), name + '不可堆叠，不能直接增加数量');
      check(quantity === previous || quantity === final, name + '交易数量与背包变更冲突');
      check(Object.keys(old).every(k => k === '数量' || (k === '槽位' && amount < 0 && row[k] === '') ||
        JSON.stringify(old[k]) === JSON.stringify(row[k])), name + '交易时不能改写物品详情');
      if (amount < 0 && old.已装备) row.槽位 = '';
      row.数量 = final;
      (amount < 0 ? soldIds : receivedIds).add(id);
    } else {
      check(amount > 0 && quantity === amount, name + '新物品与成交数量不符');
      const key = itemKey(name);
      check(!facilityGranted.some(g => {
        const known = itemKey(g);
        return known === key || (known.length >= 2 && key.length >= 2 && (known.includes(key) || key.includes(known)));
      }), name + '已由设施发放，不能重复购买');
    }
    checks.push(() => {
      const found = useItems.getState().items.filter(it => old ? it.id === id : itemKey(it.name) === itemKey(name));
      check(final === 0 ? !found.length : found.length === 1 && found[0].quantity === final, name + '实际交接数量不符');
    });
  }

  const usedHints = new Set<typeof hints[number]>();
  for (const event of parsed.data) {
    const { 类型: type, 金额: total, 货币: unit, 对方: partner, 交出: pay = [], 收到: get = [] } = event;
    const money = cashKind(type);
    const gift = type === '赠送' || type === '转移';
    check(money ? type === '出售' ? pay.length && !get.length : get.length && !pay.length :
      gift ? partner && !!pay.length !== !!get.length : pay.length && get.length, type + '的交出、收到或对方不完整');
    const lines = [...pay.map(r => ({ ...r, out: true })), ...get.map(r => ({ ...r, out: false }))];
    const details: string[] = [];
    const receipts = new Set<typeof hints[number]>();
    const currency = unit && currencyOf(unit, local);
    if (money) check(currency && total, type + '必须填写正确的货币和整笔金额');
    else check(!unit && !total, type + '不应附带货款');
    for (const { 编号: id, 数量: n, out } of lines) {
      const it = inventory.get(id);
      check(it && (!out || it.old), '交易编号或条目索引无效，' + id);
      const evidence = hints.find(h => !h.blocked && !usedHints.has(h) && (h.kind === (gift ? '赠送' : type) || (money && h.generic)) &&
        (h.text.includes(it.name) || h.text.includes(it.id)) && (!money || h.explicit));
      check(evidence, it.name + '缺少本轮已成交或交接的正文依据');
      if (money && evidence.money) {
        check(evidence.money.currency === currency && evidence.money.amount === total, it.name + '货币或总价与正文不符');
      }
      receipts.add(evidence);
      move(it, out ? -n : n);
      if (gift) {
        const verify = mirrorTransfer(before, next, partner!, evidence.text, it.old ?? it.row, n, out);
        if (verify) checks.push(verify);
      }
      details.push((out ? '交出' : '收到') + it.name + '×' + n);
    }
    for (const h of receipts) usedHints.add(h);
    if (money && currency && total) cash(currency, type === '出售' ? total : -total);
    summary.push(type + ' · ' + details.join('、') + (money ? ' · ' + total + unit : ''));
  }

  // 兼容旧版直接写两端的补丁，但绝不猜价格或用正文替模型自动扣款。
  for (const h of hints) {
    if (usedHints.has(h)) continue;
    const named = all.filter(it => it.name && h.text.includes(it.name));
    const touched = named.filter(it => it.quantity !== it.previous && !spent.has(it.id));
    if (h.blocked) {
      check(!touched.length && !(h.money && delta(h.money.currency) && !changes.has(h.money.currency) &&
        Math.abs(delta(h.money.currency)) === h.money.amount), '报价、预告或渠道已结算的交易不能再次扣货或收付');
      continue;
    }
    if (!h.explicit || (!touched.length && named.some(it => spent.has(it.id)))) continue;
    const anyMoney = coins.some(c => delta(c) !== 0);
    if (!touched.length && !anyMoney) continue;
    const kind = h.generic ? (touched.some(it => it.quantity > it.previous) ? '购买' : '出售') : h.kind;
    if (!kind || !cashKind(kind)) continue;
    const sale = kind === '出售', sign = sale ? 1 : -1;
    const wallets = coins.filter(c => delta(c) * sign > 0);
    const targets = touched.filter(it => (it.previous - it.quantity) * sign > 0);
    if (!named.length && !h.money && !/你|主角|我/.test(h.text)) continue;
    check(targets.length, kind + '只变更了货款或物品方向错误，缺少' + (sale ? '扣除' : '收到') + '对应物品');
    const unit = h.money?.currency ?? (wallets.length === 1 ? wallets[0] : undefined);
    check(unit && delta(unit) * sign > 0, kind + '只变更了物品，缺少' + (sale ? '到账货款' : '扣款'));
    const amount = h.money?.amount ?? Math.abs(delta(unit));
    cash(unit, amount * sign);
    for (const it of targets) move(it, it.quantity - it.previous);
    summary.push(kind + ' · ' + targets.map(it => it.name + '×' + Math.abs(it.quantity - it.previous)).join('、') + ' · ' + amount + unit);
  }

  for (const [key, diff] of changes) {
    const total = Number(wallet(before, key)[key]) + diff;
    check(Number.isSafeInteger(total) && total >= 0, key + '余额不足或金额越界');
    check(delta(key) === 0 || delta(key) === diff, key + '变化与成交总价不符');
    wallet(next, key)[key] = total;
    checks.push(() => {
      const actual = key === '当地货币' ? useMisc.getState().localCurrency : useItems.getState().currency[key];
      check(actual === total, key + '实际余额不符，交易已撤回');
    });
  }
  return result;
}
