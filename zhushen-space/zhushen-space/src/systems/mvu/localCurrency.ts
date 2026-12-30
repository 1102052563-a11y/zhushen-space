import { isHomeWorld } from '../worldScope';
import type { VerifiedPatch } from './protocol';
import { currencyOf, tradeEvidence } from './tradeEvidence';
import { paymentDirection } from './tradePayment';
import { MvuValidationError } from './validation';
import { boundedNumber } from './limits';

type Data = Record<string, unknown>;
export const isMvuHub = (name: string) => !name.trim() || isHomeWorld(name) || /乐园$/.test(name.trim());
const placeholder = (s: string) => !s ||
  /^(?:无|暂无|未知|未定|待定|未设置|未设定|未命名|(?:当地|本地)货币(?:名|名称|余额)?|无货币|null|none|n\/a|[-—]+)$/i.test(s);
export const invalidCurrency = (s: string) => placeholder(s) || /乐园币|灵魂钱币|魂币|属性点|技能点|主神奖励点/.test(s);

export const currencyRule = '乐园币、灵魂钱币分别用 /主角/乐园币、/主角/灵魂钱币。乐园内、未入场和任务预告禁止写当地货币名和余额，连 0、空值也省略。仅在任务世界（含本轮已确认抵达并正式发任务）币名为空且币种明确时 replace /世界/当地货币名，限 16 字。已有币名不改。入场余额从 0 起，只按实际收支 delta /世界/当地货币，余额为非负整数。交易事件已记的款项不重复写。';

function fail(reason: string): never {
  throw new MvuValidationError('MVU 游戏变量更新失败：' + reason);
}

const namePath = '/世界/当地货币名';
const balancePath = '/世界/当地货币';
const walletPath = (s: string) => s === namePath || s === balancePath || s === '/世界';
const concrete = (s: string) => s.length <= 16 && !invalidCurrency(s) &&
  !/[\p{Cc}\p{Cf}\u2028\u2029<>"\\={}]|[A-Za-z_]\w*\s*\(/u.test(s);
type Operation = VerifiedPatch['operations'][number];
const at = (op: Operation, path: string) => op.op !== 'move' && op.path === path;

// 只纠正一笔确证的主角收支。币种、方向、金额必须一致，报价、奖励预告及已结算的面板流水均不能借此入账。
function confirmedCoin(story: string, delta: number) {
  const matches: string[] = [];
  for (const line of story.normalize('NFKC').split(/[。!;\n]/)) {
    if (/[?]|交易行|频道|面板|托管|已结算|重复|预告|预计|预览|将会|即将|尚未|未能|没有|假如|如果|假设|要是|若|只要|一旦|可能|可获得|报价|标价|任务奖励/.test(line)) continue;
    const fact = /(?:你|主角|玩家)(?:已经|已|成功)?(获得|得到|收到|领取|支付|花费|付出|消耗|扣除)(?:了)?\s*(\d+)\s*(?:枚|点|个)?(乐园币|灵魂钱币|魂币)/.exec(line);
    if (!fact) continue;
    const sign = /获得|得到|收到|领取/.test(fact[1]) ? 1 : -1;
    if (sign * Number(fact[2]) === delta) matches.push(fact[3] === '魂币' ? '灵魂钱币' : fact[3]);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

// 交易事件仍须通过 planTrades 的原始商品、数量、实际成交及交付校验。
// 只修正独立追加且明确写了通用别名的事件，收支由该事件一次性结算。
function repairTradeUnit(next: Data, patch: VerifiedPatch, story: string, notes: string[], declared?: string) {
  if (!Array.isArray(next.交易事件) || !next.交易事件.length) return;
  const rows = patch.operations.filter(op => op.op !== 'move' && op.path.startsWith('/交易事件'));
  if (rows.length !== next.交易事件.length || rows.some(op => op.op !== 'insert' || op.path !== '/交易事件/-')) return;
  const facts = tradeEvidence(story, '').filter(h => !h.blocked && h.explicit && h.money);
  for (const [i, event] of next.交易事件.entries()) {
    if (!event || !['当地货币', '本地货币'].includes(event.货币) || !['购买', '出售'].includes(event.类型)) continue;
    const matching = facts.filter(h => (h.kind === event.类型 || h.generic) && h.money?.amount === event.金额);
    const op = rows[i];
    if (matching.length !== 1 || op.op !== 'insert' || !op.value || typeof op.value !== 'object') continue;
    const unit = matching[0].money!.currency;
    if (declared && currencyOf(declared, '') !== unit) continue;
    event.货币 = unit;
    op.value = { ...op.value, 货币: unit };
    notes.push('第' + (i + 1) + '笔交易按正文成交币种使用' + unit + '，由交易事件统一记账');
  }
}

// 先核对整批操作的币种，再处理余额。未启用的钱包不接受写入，也不影响其他合法变量。
// 不删交易事件或商品，避免丢掉付款一侧后发出免费商品。修复预览保留原始操作序号。
export function prepareLocalCurrency(before: Data, next: Data, entering: boolean, patch: VerifiedPatch, notes: string[], story = '') {
  const old = before.世界 as Data;
  const world = next.世界 as Data;
  const base = entering ? { ...old, 当地货币名: '', 当地货币: 0 } : old;
  const name = base.当地货币名 as string;
  const hub = !entering && isMvuHub(old.名称 as string);
  const operations: VerifiedPatch['operations'] = [], indices: number[] = [];
  const declared = new Set(patch.operations.flatMap(op =>
    op.op === 'replace' && op.path === namePath && typeof op.value === 'string' ? [op.value.trim()] : []));
  const localNames = [...declared].filter(concrete);
  const official = [...declared].filter(s => currencyOf(s, ''));
  const trades = Array.isArray(next.交易事件) ? next.交易事件 : [];
  const conflict = localNames.length > 1 || (!!name && localNames.some(s => s !== name));
  const wrongCoin = [...declared].some(s => !placeholder(s) && !concrete(s));
  let unit = name, balance = base.当地货币 as number;
  // 任务世界首笔交易有时只在交易事件写出了具体币名。采用本轮交易唯一明确的币种。
  if (!hub && !name && !wrongCoin && !localNames.length) {
    const currencies = new Set<string>(trades.flatMap(e => e && (['购买', '出售'].includes(e.类型) || paymentDirection(e.类型)) &&
      typeof e.货币 === 'string' && e.货币.trim() === e.货币 && concrete(e.货币) ? [e.货币] : []));
    const [candidate] = currencies;
    if (currencies.size === 1) {
      unit = candidate;
      operations.push({ op: 'replace', path: namePath, value: unit });
      const i = patch.operations.findIndex(op => at(op, '/交易事件/-'));
      indices.push(patch.indices?.[i] ?? Math.max(i, 0));
      notes.push('已按本轮交易币种登记当地货币「' + unit + '」');
    }
  }
  const unavailable = hub ? '未在任务世界' : conflict ? '本轮币名与当前钱包不一致'
    : wrongCoin ? '填写的币种不属于本地钱包' : !concrete(unit) && !localNames.length ? '尚无明确的本地币种' : '';
  const canIdentify = !!unavailable && (!name || official.length === 1) && official.length <= 1 &&
    [...declared].every(s => placeholder(s) || currencyOf(s, ''));
  if (canIdentify) repairTradeUnit(next, patch, story, notes, official[0]);
  const oneAmount = patch.operations.filter(op => at(op, balancePath)).length === 1;
  for (const [i, item] of patch.operations.entries()) {
    const index = patch.indices?.[i] ?? i;
    const note = (message: string) => notes.push('第' + (index + 1) + '条：' + message);
    if (item.op === 'move' ? walletPath(item.from) || walletPath(item.to) : item.path === '/世界')
      fail('请按字段修改世界，不能整体覆盖或移动当地货币');
    if (item.op !== 'move' && item.path === namePath) {
      if (item.op !== 'replace' || typeof item.value !== 'string') {
        note('已跳过无效的当地货币名，保留当前钱包');
        continue;
      }
      const value = item.value.trim();
      if (value === unit) {
        note('币名未变化，跳过重复登记');
        continue;
      }
      if (unavailable || unit || !concrete(value)) {
        note((unit ? '本世界币名已是「' + unit + '」' : unavailable || '币名为占位词') + '，已跳过当地货币名');
        continue;
      }
      if (value !== item.value) note('已去除当地货币名首尾空格');
      unit = value;
      operations.push({ ...item, value });
    } else if (item.op !== 'move' && item.path === balancePath) {
      if (unavailable) {
        const amount = item.op === 'delta' || item.op === 'replace' ? item.value : undefined;
        if (canIdentify && oneAmount && !trades.length && item.op === 'delta' && item.value && Number.isSafeInteger(item.value)) {
          const coin = confirmedCoin(story, item.value);
          const hero = next.主角 as Data;
          if (coin && (!official.length || coin === currencyOf(official[0], '')) &&
            !patch.operations.some(op => at(op, '/主角/' + coin)) && typeof hero[coin] === 'number') {
            const original = hero[coin] as number;
            const total = boundedNumber(original + item.value, coin + '余额');
            hero[coin] = total;
            operations.push({ ...item, path: '/主角/' + coin, value: total - original });
            indices.push(index);
            note('已按正文的币种、方向和金额将误填的当地货币增量改记主角' + coin + ' ' + (total - original));
            continue;
          }
        }
        note(unavailable + '，已跳过当地货币' + (Number.isSafeInteger(amount) ? (item.op === 'delta' ? '增量 ' : '余额 ') + amount : '操作') + '，未改动本地钱包');
        continue;
      }
      if (item.op !== 'replace' && item.op !== 'delta') fail('当地货币须用整数余额或整数增量');
      // 一笔独立收入可能是本轮实物购买的资金来源。不能靠取整或上限截断把错误金额变成可用余额。
      if (item.op === 'delta' && item.value > 0 &&
          (!Number.isSafeInteger(item.value) || !Number.isSafeInteger(balance + item.value)) &&
          trades.some(e => e?.类型 === '购买' && currencyOf(e.货币, unit || localNames[0]) === '当地货币'))
        fail('购买同轮的当地货币收入及入账后余额必须为安全整数');
      const requested = item.op === 'delta'
        ? boundedNumber(item.value, '当地货币增量', Number.MIN_SAFE_INTEGER)
        : boundedNumber(item.value, '当地货币余额');
      const total = item.op === 'delta' ? boundedNumber(balance + requested, '当地货币余额') : requested;
      if (total === balance) {
        note('当地货币余额未变化，跳过重复记账');
        continue;
      }
      operations.push({ ...item, value: item.op === 'delta' ? total - balance : total });
      balance = total;
    } else operations.push(item);
    indices.push(index);
  }
  world.当地货币名 = unit;
  world.当地货币 = balance;
  return { tradeBase: entering ? { ...before, 世界: base } : before, patch: { operations, indices } };
}
