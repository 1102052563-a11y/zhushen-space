import * as z from 'zod/mini';
import { ITEM_STACK_LIMIT, MAX_ITEM_GAIN, isStackableCat, useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { replayedSettlementGrant } from '../settlementReplay';
import { panelGuard } from '../panelGuard';
import { itemKey, line } from './inventory';
import { isRelaxedMvu } from './relaxed';
import { boundedNumber, mvuNumericInput } from './limits';
import { gearChest } from './chestPaths';
import { currencyOf, disputedLocalIncome, ensureTrade as check, goodsEvidence, transferRule, type Coin } from './tradeEvidence';
import { reviewDeals, reviewDirect, reviewOutgoingLots, type CashDeal, type OutgoingLot } from './tradeReview';
import { mirrorTransfer, transferBatch } from './tradeTransfer';
import { unacceptedOffer } from './handover';
import { deniedExpense, paymentDirection, paymentPurpose, paymentRules, paymentTypes } from './tradePayment';
import type { VerifiedPatch } from './protocol';

type Data = Record<string, unknown>;
type Bag = Record<string, Data>;
type Entry = { id: string; name: string; old?: Data; row: Data; previous: number; quantity: number };
// 协议层已经转正了纯整数文本。成交总价、交割数量不能靠四舍五入或把负值改成 1 来扣款。
const positive = z.number().check(z.int(), z.minimum(1));
const goods = z.optional(z.array(z.strictObject({ 编号: line(128), 数量: positive, 对方物品编号: z.optional(line(128)) })));
const events = z.array(z.strictObject({
  类型: z.enum(['出售', '购买', '交换', '赠送', '转移', ...paymentTypes]),
  交出: goods, 收到: goods, 金额: z.optional(positive), 货币: z.optional(line(24)), 对方: z.optional(line(64)), 用途: z.optional(line(128)),
}));

export function buildTrades() {
  const rules = [
    '  交易事件:', '    type: array', '    check:',
    '      - 只为本轮正文中主角已实际完成的交易 insert /交易事件/-。询价、挂单、口头承诺、任务预告和已由交易行或频道结算的交易不写。禁止重复增减同一笔钱和物品。',
    '      - 出售示例 {"类型":"出售","交出":[{"编号":"物品原编号","数量":1}],"金额":100,"货币":"乐园币"}。金额是整笔成交总价的正整数。货币为乐园币、灵魂钱币或当地货币。',
    paymentRules,
    '      - 已有物品与装备使用原编号。新买或换得的物品先 insert 到 /物品/- 或 /装备/-，再在收到中用 /物品/0 或 /装备/0 引用本轮插入的条目，序号从 0 开始。每个编号只用一次。',
    '      - 同名多组按各自编号和实交数量逐行列出，不合并到第一组。仅赠送、转移可在明细中另填对方物品编号，必须是对方背包内已有的原编号。不要重复修改对方库存。',
    '      - 对方只是把钱物递到面前，仍在等主角答复时，不写赠送、入库、入账或扣减。收到钱袋也不能按猜测的金额入账。',
    '      - 交换须同时填交出与收到。赠送、转移只填一个方向，并填对方的档案编号或姓名。已建档人物的交接由系统同步，勿再修改对方背包。三种均不填金额和货币。',
    '      - ' + transferRule,
  ].join('\n');
  return { data: { 交易事件: [] }, rules };
}

function goodsIndex(before: Data, after: Data) {
  const entries = new Map<string, Entry>();
  function register(id: string, row: Data, old?: Data, equipment = false) {
    const name = String((old ?? row).名称 ?? '');
    // 交易会回填成交后数量。核对原始申报值，不能先把超扣或小数改成合法的交割量。
    let quantity: number;
    if (old) {
      const amount = mvuNumericInput(row.数量);
      check(amount !== undefined && Number.isSafeInteger(amount) && amount >= 0, name + '数量越界或超出库存');
      quantity = amount;
    } else if (equipment && !gearChest(row)) {
      quantity = 1;
    } else {
      const amount = mvuNumericInput(equipment ? row.数量 ?? 1 : row.数量);
      const maximum = !equipment && isStackableCat(String(row.类型)) ? MAX_ITEM_GAIN : ITEM_STACK_LIMIT;
      check(amount !== undefined && Number.isSafeInteger(amount) && amount > 0 && amount <= maximum, name + '物品初始数量越界');
      quantity = amount;
    }
    check(!entries.has(id), '背包和装备编号重复，无法确认交付对象');
    entries.set(id, { id, name, old, row, previous: Number(old?.数量 ?? 0), quantity });
  }
  for (const group of ['背包', '装备']) {
    const updated = after[group] as Bag;
    for (const [id, old] of Object.entries((before[group] ?? {}) as Bag)) {
      check(updated && Object.hasOwn(updated, id) && updated[id], '不可直接删除整件物品，请按编号写数量');
      register(id, updated[id], old, group === '装备');
    }
  }
  for (const group of ['新增物品', '新增装备']) {
    const list = after[group];
    if (Array.isArray(list)) list.forEach((row, i) => register('/' + group + '/' + i, row, undefined, group === '新增装备'));
  }
  return entries;
}

const cashKind = (type: string) => type === '出售' || type === '购买';

// 校验前可能已按面板收据过滤过事件，或组内做过数组编辑。只有一一对应时才展示原指令序号。
function tradePositions(patch: VerifiedPatch | undefined, rows: unknown) {
  if (!patch || !Array.isArray(rows) || !rows.length) return;
  const positions: number[] = [];
  for (const [i, op] of patch.operations.entries()) {
    if (op.op === 'move') return;
    if (!op.path.startsWith('/交易事件')) continue;
    if (op.op !== 'insert' || op.path !== '/交易事件/-') return;
    positions.push((patch.indices?.[i] ?? i) + 1);
  }
  if (positions.length === rows.length) return positions;
}

// 只修改解析后的本轮候选数据。原有背包、物品锁、装备、NPC 和钱包校验仍须全部通过。
export function planTrades(before: Data, next: Data, narrative: string, facilityGranted: readonly string[] = [],
  patch?: VerifiedPatch, input = '') {
  const changes = new Map<Coin, bigint>();
  const summary: string[] = [];
  const soldIds = new Set<string>(), receivedIds = new Set<string>();
  const checks: (() => void)[] = [];
  const skipped: string[] = [];
  const reviewed = new Map<Coin, bigint>();
  const recipients = new Set<string>();
  const purchases = new Set<object>();
  const result = { summary, skipped, soldIds, receivedIds, recipients, purchases, verify() { for (const test of checks) test(); } };
  const positions = tradePositions(patch, next.交易事件);
  function location(indices: number[]) {
    return positions ? 'JSONPatch 第' + indices.map(i => positions[i]).join('、') + '条' :
      '第' + indices.map(i => i + 1).join('、') + '笔交易';
  }
  const parsed = events.safeParse(next.交易事件);
  if (!parsed.success) {
    const [index, ...fields] = parsed.error.issues[0]?.path ?? [];
    const at = typeof index === 'number' ? location([index]) + fields.map(f => '/' + String(f)).join('') : '交易事件';
    check(false, at + '格式不符。金额和数量须为正整数，物品写编号与数量，服务收支写用途、金额、货币');
  }
  const relaxed = isRelaxedMvu();
  const missing = parsed.data.flatMap((event, i) => event.类型 === '购买' && !event.收到?.length ? [i] : []);
  if (!relaxed) check(!missing.length, location(missing) + '（购买）缺少「收到」中的物品编号和数量。若实际为治疗、住宿等服务，改用「服务支出」并注明用途，不能关联免费物品');
  const local = String((next.世界 as Data).当地货币名 ?? '');
  // 宽松档保留旧价款协议，同时识别已结算渠道和明确未成交的商品。
  const facts = goodsEvidence(narrative, local);
  const offer = parsed.data.length === 1 ? parsed.data[0] : undefined;
  if (patch && offer?.类型 === '赠送' && offer.对方 && offer.收到?.length &&
      !offer.交出 && !offer.金额 && !offer.货币 && !offer.用途) {
    const waiting = unacceptedOffer(before, next, offer.对方, offer.收到, narrative, patch);
    if (waiting) {
      next.新增物品 = [];
      next.交易事件 = [];
      parsed.data.length = 0;
      skipped.push(waiting);
    }
  }
  const hints = facts.filter(h => !relaxed || h.channel);
  if (!parsed.data.length && !hints.length && !facts.length) return result;
  const inventory = goodsIndex(before, next);
  const deals: CashDeal[] = [];
  const outgoing: OutgoingLot[] = [];
  const spent = new Set<string>();
  const coins: Coin[] = ['乐园币', '灵魂钱币', ...(local ? ['当地货币' as const] : [])];
  const wallet = (view: Data, key: Coin) => (key === '当地货币' ? view.世界 : view.主角) as Data;
  const delta = (key: Coin) => Number(wallet(next, key)[key]) - Number(wallet(before, key)[key]);
  for (const key of coins) {
    if (Number(wallet(next, key)[key]) < 0 && (parsed.data.length || facts.some(h => h.kind === '购买')))
      check(false, key + '余额不足，无法完成交付');
  }
  function cash(key: Coin, amount: number) {
    // 合计后再处理上限，避免多笔大额扣款分别截断、实际少付。
    changes.set(key, (changes.get(key) ?? BigInt(0)) + BigInt(amount));
  }
  const receipts = new Set<string>();
  function move(entry: Entry, amount: number) {
    const { id, name, old, row, previous, quantity } = entry;
    check(name && amount && !spent.has(id), '同一物品不能重复成交或空发，' + id);
    spent.add(id);
    const final = previous + amount;
    check(Number.isSafeInteger(final) && final >= 0, name + '库存不足或数量越界');
    if (old) {
      check(!old.已锁定, name + '已锁定');
      check(amount > 0 || !old._已收纳, name + '已收纳，不能直接交出');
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
      check(!facilityGranted.some(g => itemKey(g) === key), name + '已由设施发放，不能重复购买');
      purchases.add(row);
    }
    // 同一笔购买可以补满旧行并生成多行。背包规划器逐编号验收，交易层另核本轮同名总量。
    if (amount > 0 && isStackableCat(String((old ?? row).类型)) && !id.startsWith('/新增装备/')) {
      if (receipts.has(name)) return;
      receipts.add(name);
      const group = [...inventory.values()].filter(it => it.name === name);
      checks.push(() => {
        const expected = group.reduce((sum, it) => sum + BigInt(it.old ? Number(it.row.数量) : it.quantity), 0n);
        const actual = useItems.getState().items.filter(it => it.name === name).reduce((sum, it) => sum + BigInt(it.quantity), 0n);
        check(actual === expected, name + '实际分组入库数量不符');
      });
      return;
    }
    checks.push(() => {
      const found = useItems.getState().items.filter(it => old ? it.id === id : itemKey(it.name) === itemKey(name));
      check(final === 0 ? !found.length : found.length === 1 && found[0].quantity === final, name + '实际交接数量不符');
    });
  }

  const payments = new Set<string>();
  const transfers = transferBatch();
  const panel = useItems.getState().panelEvents;
  const guard = panel?.length ? panelGuard(panel, input, narrative) : undefined;
  for (const [i, event] of parsed.data.entries()) {
    const { 类型: type, 金额: total, 货币: unit, 对方: partner, 交出: pay = [], 收到: get = [] } = event;
    const label = location([i]) + '（' + type + '）';
    const currency = unit && currencyOf(unit, local);
    // 旧卡会把住宿、诊金等写成只有金额的买卖。只记明确的一笔收支，
    // 不猜商品、不补造交接对象，仍与同币种钱包净额、重复事件及面板收据核对。
    const cashOnly = relaxed && cashKind(type) && !pay.length && !get.length;
    const direction = cashOnly ? (type === '购买' ? '服务支出' : '非实物收入') : paymentDirection(type);
    if (direction) {
      const purpose = paymentPurpose(type, event.用途) || (relaxed ? type + '（仅记金额）' : undefined);
      check(!pay.length && !get.length, label + '不能同时交割实物，请按买卖或转移填写');
      check(purpose, label + '缺少用途，请注明实际支付或入账的原因');
      check(currency && total, label + '必须填写正确的货币和整笔金额');
      const key = JSON.stringify([direction, currency, partner ?? '', purpose, total]);
      check(!payments.has(key), label + '疑似重复记账，请合并同一用途的款项或分别注明用途');
      payments.add(key);
      const expense = direction === '服务支出';
      if (expense && !relaxed) {
        const hero = String((before.主角 as Data)?.姓名 ?? '');
        check(!deniedExpense(narrative, hero, local, { amount: total, currency, purpose, partner }),
          '交易核对失败，' + label + '对应的费用在正文中明确未支付，请核对后再记账');
      }
      // 复述上次奖励时，模型可能同时写交易和钱包。用回归流水核对，保留同楼的新交易。
      if (!expense && !partner && !cashOnly && currency !== '当地货币' && replayedSettlementGrant({
        type: 'transferCurrency', data: { type: currency, amount: total, to: 'B1', reason: purpose }, raw: '',
      }, narrative, useMisc.getState().turnCount)) {
        reviewed.set(currency, (reviewed.get(currency) ?? BigInt(0)) + BigInt(total));
        cash(currency, 0);
        skipped.push('上次世界结算已到账，跳过重复更新 · ' + total + currency);
        continue;
      }
      check(!guard?.state({ key: currency, op: expense ? '-=' : '+=', value: total, raw: '' }, 0),
        label + '与面板已结算款项重合，请核对后再记账');
      cash(currency, expense ? -total : total);
      summary.push((cashOnly ? '仅记收支' : direction) + ' · ' + purpose + (partner ? '（' + partner + '）' : '') + ' · ' + total + unit);
      continue;
    }
    const money = cashKind(type);
    const gift = type === '赠送' || type === '转移';
    check(relaxed || !event.用途, label + '的用途字段仅用于服务支出或非实物收入');
    if (type === '出售') check(pay.length && !get.length, label + '须填写「交出」的物品编号和数量，不填「收到」');
    else if (type === '购买') check(!pay.length, label + '只填「收到」，不要填写「交出」');
    else if (gift) check((relaxed || partner) && !!pay.length !== !!get.length,
      label + (relaxed ? '只填「交出」或「收到」的一项' : '须指定对方并且只填「交出」或「收到」的一项'));
    else check(pay.length && get.length, label + '须同时填写「交出」和「收到」');
    const lines = [...pay.map(r => ({ ...r, out: true })), ...get.map(r => ({ ...r, out: false }))];
    const details: string[] = [];
    if (money) check(currency && total, label + '必须填写正确的货币和整笔金额');
    else check(!unit && !total, label + '不应附带货款');
    for (const { 编号: id, 数量, out, 对方物品编号 } of lines) {
      check(对方物品编号 === undefined || gift && partner && /^I_[CG]\d+_\d+$/.test(对方物品编号),
        label + '只有明确对方的赠送或转移能填写对方物品编号');
      const it = inventory.get(id);
      check(it && (!out || it.old), '交易编号或条目索引无效，' + id);
      check(!out || 数量 <= it.previous, label + '，' + it.name + ' ' + id + ' 库存不足，不能从同名其他组扣除');
      let n = 数量;
      if (!it.old) {
        const single = id.startsWith('/新增装备/') && !gearChest(it.row);
        const max = single ? 1 : id.startsWith('/新增物品/') && isStackableCat(String(it.row.类型)) ? MAX_ITEM_GAIN : ITEM_STACK_LIMIT;
        check(n <= max, '新收物品数量越界');
      } else if (!out) {
        const capacity = Number.MAX_SAFE_INTEGER - it.previous;
        check(n <= capacity && n <= MAX_ITEM_GAIN, it.name + '库存已满或接收数量越界');
      }
      if (gift && partner) {
        const transfer = mirrorTransfer(before, next, partner, it.old ?? it.row, n, out,
          !it.old && id.startsWith('/新增物品/'), transfers, 对方物品编号);
        check(对方物品编号 === undefined || transfer, label + '对方物品编号无法定位到交接对象');
        if (transfer) {
          n = transfer.amount;
          if (out) recipients.add(transfer.id);
          // 整件移交给已核实的在场对象后，背包不存在可写新备注的原件。保留移交前原始资料，
          // 不会把新备注抄给对方。部分移交、买卖、其他字段及锁定状态仍按原条件校验。
          if (relaxed && out && it.old && n === it.previous && it.quantity === 0 &&
              Object.hasOwn(it.old, '备注') && typeof it.row.备注 === 'string' && it.row.备注 !== it.old.备注) {
            it.row.备注 = it.old.备注;
            summary.push(it.name + '已整件交出，沿用原资料，忽略对空库存的备注');
          }
          checks.push(transfer.verify);
        }
      }
      move(it, out ? -n : n);
      if (out && (type === '出售' || gift)) outgoing.push({ id, name: it.name, quantity: n, sale: type === '出售' });
      const sameName = [...inventory.values()].some(v => v.id !== id && v.name === it.name);
      details.push((out ? '交出' : '收到') + it.name + '×' + n + (sameName ? '（' + id + '）' : ''));
    }
    if ((type === '出售' || type === '购买') && currency && total) {
      deals.push({ kind: type, names: lines.map(r => inventory.get(r.编号)!.name), ids: lines.map(r => r.编号), currency, amount: total });
      cash(currency, type === '出售' ? total : -total);
    }
    summary.push(type + ' · ' + details.join('、') + (money ? ' · ' + total + unit : ''));
  }

  // 宽松保留旧卡的成交价约定，但不能把明确未成交的同一件商品变成已成交。
  if (relaxed) reviewDeals(facts.filter(h => !h.channel).map(h => ({ ...h, total: undefined })), deals);
  reviewDeals(hints, deals);
  // 同楼的住宿费、转交等事件不能替另一笔直写库存的买卖作证。显式交易已认领的
  // 商品、钱包及对应成交句不再参与旧格式对账，重复声明统一由下方净额校验。
  const remaining = [...inventory.values()].filter(it => !spent.has(it.id));
  const registered = deals.flatMap(d => d.names);
  // 旧回复中有明确成交总价、直写原编号和货款的出售仍按交易转出，不能当作自用进入回收站。
  const stackSales = remaining.filter(it => it.old && it.quantity < it.previous && isStackableCat(String(it.old.类型)));
  const direct = (relaxed ? facts.filter(h => h.channel || !h.blocked && h.kind === '出售' && h.total &&
    stackSales.some(it => h.text.includes(it.name))) : hints).filter(h => {
    const ids = h.text.match(/\bI_B1_\d+\b/g);
    return ids ? !ids.some(id => spent.has(id)) : !registered.some(name => h.text.includes(name));
  });
  const freeCoins = coins.filter(c => !changes.has(c));
  // 旧格式同轮另付手续费时，正向流水核对卖价。净额及支付授权仍由 checkAction 核对。
  function directAmount(c: Coin) {
    if (changes.has(c)) return 0;
    const net = delta(c);
    if (!relaxed || !patch || !stackSales.length || !/另付|随后支付|另有支出|服务费|手续费|缴纳/.test(narrative)) return net;
    const path = c === '当地货币' ? '/世界/当地货币' : '/主角/' + c;
    let income = 0, expense = 0;
    for (const op of patch.operations) {
      if (op.op === 'move' || op.path !== path) continue;
      if (op.op !== 'delta' || typeof op.value !== 'number') return net;
      if (op.value > 0) income += op.value;
      else expense -= op.value;
    }
    return expense > 0 && income - expense === net ? income : net;
  }
  for (const { kind, items, amount, currency } of reviewDirect(direct, remaining, freeCoins, directAmount)) {
    for (const it of items) if (it.previous > 0) {
      (kind === '出售' ? soldIds : receivedIds).add(it.id);
      if (kind === '出售') outgoing.push({ id: it.id, name: it.name, quantity: it.previous - it.quantity, sale: true });
    }
    summary.push(kind + ' · ' + items.map(it => it.name + '×' + Math.abs(it.quantity - it.previous)).join('、') + ' · ' + amount + currency);
  }

  reviewOutgoingLots(outgoing, inventory, narrative, input);
  for (const [key, diff] of changes) {
    const initial = boundedNumber(wallet(before, key)[key], key + '原余额');
    const filled = boundedNumber(wallet(next, key)[key], key + '余额');
    // 旧格式会把本轮的独立收入写为一笔正 delta，把买到的实物逐笔列入交易。
    // 只认单向实物购买及超过整批支出的正增量，不能把反号的货款、余额或重复收入当本金。
    let credit = 0;
    if (key === '当地货币' && positions && diff < 0n && BigInt(filled - initial) > -diff) {
      const direct = patch?.operations.filter(op => op.op !== 'move' && op.path === '/世界/当地货币');
      const purchases = parsed.data.filter(e => e.货币 && currencyOf(e.货币, local) === key);
      if (direct?.length === 1 && direct[0].op === 'delta' && direct[0].value === filled - initial &&
          purchases.every(e => e.类型 === '购买' && e.收到?.length)) {
        credit = direct[0].value;
        check(!disputedLocalIncome(narrative, local, credit),
          key + '增量 ' + credit + ' 与正文中的余款或收支记录冲突，请核对实际到账金额');
        check(![key, local].some(name => guard?.state({ key: name, op: '+=', value: credit, raw: '' }, 0)),
          key + '增量 ' + credit + ' 与面板已结算款项重合，请核对后再记账');
        summary.push('当地货币单独入账 +' + credit + ' · 购买支出 ' + (-diff) + ' · 净增加 ' + (BigInt(credit) + diff));
      }
    }
    const expected = BigInt(initial) + BigInt(credit) + diff;
    check(expected >= 0n, key + '余额不足，原余额 ' + initial + '，交易净支出 ' + (-diff) +
      '。如有其他到账款项，请补齐同币种非实物收入事件');
    const total = boundedNumber(Number(expected), key + '余额');
    const prior = reviewed.get(key);
    const repeated = prior !== undefined && (BigInt(filled) === expected + prior || BigInt(filled) === BigInt(initial) + prior);
    // 老卡可能只直写实物成交净额，独立服务费用仍由交易事件补齐。
    const goods = deals.filter(d => d.currency === key);
    const merchandise = goods.reduce((sum, d) => sum + BigInt(d.kind === '出售' ? d.amount : -d.amount), BigInt(0));
    const oldGoods = payments.size > 0 && goods.length > 0 && BigInt(filled) === BigInt(initial) + merchandise;
    check(filled === initial + credit || filled === total || repeated || oldGoods, key + '变化与成交总价不符，事件净额为 ' + diff +
      '，钱包变化为 ' + (filled - initial) + '。请补齐同币种的服务支出或收入事件，勿重复修改钱包');
    wallet(next, key)[key] = total;
    checks.push(() => {
      const actual = key === '当地货币' ? useMisc.getState().localCurrency : useItems.getState().currency[key];
      check(actual === total, key + '实际余额不符，交易已撤回');
    });
  }
  return result;
}
