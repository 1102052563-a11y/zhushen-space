import { MvuValidationError } from './validation';

export function ensureTrade(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 交易未结算，' + reason);
}

export type DealType = '出售' | '购买' | '赠送' | '转移' | '交换';
export type Coin = '乐园币' | '灵魂钱币' | '当地货币';
export type Payment = { currency: Coin; amount: number };
export const transferRule = '从在场人物取得实物，保留原交易对方、收到编号和数量，沿用原名、类型、品级与原效果。普通工具用 /物品/-，类型填工具，损坏或停用写在备注。系统同步扣减对方背包，不重复扣。';

const external = /交易频道|交易行|频道成交|托管|前端已(?:经)?(?:扣|收|结算|处理)|面板已(?:经)?(?:结算|扣|处理)|勿重复(?:结算|入账)/;
const pending = /假设|可能|假使|以为|欲将|想(?:卖|买|出售|购买)|不要|不能|打听|卖吗|买不买|是否|暂缓|不曾|放弃|商议|仍在|未(?:曾|能|收|付|结|成交|售出|出售|卖|买|交付|到账|完成)|没(?:有)?(?:成交|出售|卖|买|交付|收到|支付)|拒绝|取消|交易失败|不(?:会|再|想|能|打算|同意)?(?:卖|买|出售|成交)|假如|如果|(?:^|[“‘「『，,：:\s]|[你我他她])(?:要是|倘若|假使|若是).{0,32}(?:卖|买|售|购|成交)|卖不出去|等(?:把|我把)?.{0,14}(?:卖出去|卖出后|成交后)再|打算|计划|准备|预计|预告|预览|待付款|待收款|待成交|暂未|尚未|将要|即将|想要|拟以/;
const bargaining = /预订|预定|询问|询盘|商量|叫卖|议价|讨价还价|估价|能否|将以|正在出售|准备出售|愿以|询价|还价|报价|讨价|砍价|叫价|出价|开价|标价|要价|挂牌|挂单|寄售|谈价|愿意|意向|可以卖|能卖|是否|[?？]/;
const confirmed = /成交了|已成交|成交价|交易(?:成功|完成)|完成(?:了)?交易|成功(?:出售|购买|卖出|买入|成交)|已经?(?:支付|到账|售出|卖出|买下|收款|交付)|钱货两清|货款到账|达成交易/;
const sale = /卖了|卖掉|售给|卖价|售出|卖出|卖给|出售|出手了|被.{0,8}买走|(?:商[人贩]|买家|老板|店主|收购商).{0,24}(?:收购|收下|收走|买下|买走|接过|支付|付清|付了)|收到货款|收到了货款/;
const buy = /买走|购入|买下|购得|购买|买入|买到|买了|购进|买回|购置|你.{0,12}(?:支付|付[出款了])|花费.{0,20}获得/;
const gift = /赠予|赠与|赠给|赠送|送给|送出|送了|送你|获赠|交给|递给|交付|交还|归还|移交|转交|转移|转赠|交到|递来|交出|接过|给了|放入/;
const exchange = /交换|换得|换取|换来|换回|互换|易货|以物换物|换了/;
const paid = /支付|付款|付清|入账|进账|到账|成交|钱货两清|收款|交易完成|货款|卖得|获得|花费|扣除|收入/;

export const hasTransfer = (story: string) => gift.test(story) || exchange.test(story) || /取回|收下/.test(story);

export function currencyOf(name: string, local: string): Coin | undefined {
  if (name === '乐园币') return '乐园币';
  if (name === '灵魂钱币' || name === '魂币') return '灵魂钱币';
  if (local && (name === local || name === '当地货币' || name === '本地货币')) return '当地货币';
}

function price(text: string, local: string): Payment | undefined {
  const units = ['灵魂钱币', '乐园币', '魂币', ...(local ? [local, '当地货币', '本地货币'] : [])];
  const names = units.map(s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('|');
  const amount = '(?<![0-9.])([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,16})(?![0-9.])';
  const raw = text.normalize('NFKC').replace(/\s/g, '');
  const forward = new RegExp(amount + '(?:枚|点|个)?(' + names + ')').exec(raw);
  const reverse = forward ? null : new RegExp('(' + names + ')[:+\\-]?' + amount).exec(raw);
  const unit = forward?.[2] ?? reverse?.[1];
  if (!unit) return;
  const currency = currencyOf(unit, local);
  const total = Number((forward?.[1] ?? reverse![2]).replace(/[,，]/g, ''));
  if (currency && Number.isSafeInteger(total) && total > 0) return { currency, amount: total };
}

// 同批另有购买时，正增量不能是余款、购后净额、未兑现的收入或已结算的旧流水。
// 这里只否决有冲突的指令，从不根据正文猜收入金额。
export function disputedLocalIncome(story: string, local: string, amount: number) {
  const clauses = story.normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '').split(/[。!;,\n]/);
  for (const part of clauses) {
    if (!part.includes(String(amount))) continue;
    const money = price(part, local);
    if (money?.currency !== '当地货币' || money.amount !== amount) continue;
    if (external.test(part) || pending.test(part) || bargaining.test(part) ||
        /余额|余款|剩余|还剩|剩下|结余|净(?:额|增|收)|已结算|上次|上轮|此前|没到账|未入账|尚未|未兑现|未发放|支付|扣除|花费/.test(part))
      return true;
  }
  return false;
}

// 独立交易无需逐字复述正文。这里只提取可用于核对的线索，不能据此生成货款或交付物品。
export function tradeEvidence(text: string, local: string) {
  const sentences = text.split(/(?<=[。！？!?；;\n])/u).map(s => s.trim()).filter(Boolean);
  return sentences.flatMap((line, i) => {
    const selfBuy = /(?:你|我|主角).{0,16}(?:买下|购得|购买了|买走)|卖给(?:了)?(?:你|我|主角)/.test(line);
    // 纯服务付费没有实物交割，不能要求新增一件商品。
    if (!selfBuy && !/买|购|售|卖|交换|成交|货款/.test(line) && /车费|过路费|入城费|入场费|服务费|住宿费|诊金|路费|手续费/.test(line)) return [];
    const generic = /完成了?交易|交易完成|交易成功|成交价|成交[了。，！]|已成交/.test(line);
    const kind: DealType | undefined = exchange.test(line) ? '交换' : selfBuy ? '购买' : sale.test(line) ? '出售'
      : buy.test(line) ? '购买' : gift.test(line) ? '赠送' : undefined;
    if (!kind && !external.test(line) && !generic && !bargaining.test(line) &&
        !(pending.test(line) && /买|卖|购|售|成交/.test(line))) return [];
    const blocked = external.test(line) || pending.test(line) || /[?？]/.test(line) ||
      (bargaining.test(line) && !confirmed.test(line.replace(/成交价/g, '')));
    let money = price(line, local);
    const following = sentences[i + 1] ?? '';
    if (!money && paid.test(following) && !sale.test(following) && !buy.test(following) &&
        !pending.test(following) && !external.test(following) && !bargaining.test(following)) money = price(following, local);
    return [{ kind, generic: !kind && generic, text: line, blocked, money, explicit: confirmed.test(line) || paid.test(line) ||
      /卖了|卖掉|卖出|售出|卖给|售给|购得|买入|买下|买到|买了|购买了|出售了/.test(line) || !!money }];
  });
}

// 单价、多个金额或余额不能当成整笔成交总额。只有明确的实物买卖才能要求钱货同时出现。
export function goodsEvidence(story: string, local: string) {
  // 同一句的还价和最终成交分别核对，避免把先前的报价当成实付。
  const terms = tradeEvidence(story.replace(/[，,](?=(?:最后|最终|随后|后来|结果|转而|谈妥后)(?:你|我|主角)?(?:已|付|支付|收|买|卖|购|以|成交))/g, '。'), local);
  return terms.flatMap(h => {
    const s = h.text;
    // 问价后可能隔几段才付清、拿到商品。这类交付仅用于排除误拦，不能自行触发买卖。
    const handover = h.kind === '赠送' && !h.blocked && /接过|交付|递给|递来|交到/.test(s);
    const channel = external.test(s) && /已(?:经)?(?:售|卖|买|收|付|扣|成交|结算|处理)|成交|勿重复/.test(s);
    const intent = (pending.test(s) || bargaining.test(s)) && /购|买|卖|售|报价|出价|询价|还价|成交/.test(s);
    const goods = /买|卖|购|售|货款|交割|成交|交易完成|完成了?交易|(?:商人|店主|买家|老板).{0,20}(?:收走|接过|收下)/.test(s);
    // “在交易行附近”不代表面板代为结算。单独的问句也不作为成交依据。
    const blocked = channel || (h.blocked && intent && !external.test(s));
    if (!handover && !blocked && (/[?？]/.test(s) || !goods || !h.explicit)) return [];
    const total = /单价|每(?:件|个|把|枚|株|瓶|份|块|卷|只)|一(?:件|个|把|株|瓶|份|卷)要|余额|还剩|找零|另付|另收/.test(s) ||
      (s.normalize('NFKC').replace(/\bI_B1_\d+\b/g, '').replace(/\d+\s*(件|把|株|瓶|份|块|卷|只|个)/g, '').match(/\d+(?:,\d{3})*(?:\.\d+)?/g)?.length ?? 0) > 1
      ? undefined : h.money;
    return [{ ...h, total, blocked, channel, handover }];
  });
}
