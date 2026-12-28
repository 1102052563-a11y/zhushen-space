import { MvuValidationError } from './validation';

export function ensureTrade(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 交易未结算，' + reason);
}

export type DealType = '出售' | '购买' | '赠送' | '转移' | '交换';
export type Coin = '乐园币' | '灵魂钱币' | '当地货币';
export type Payment = { currency: Coin; amount: number };

const external = /交易频道|交易行|频道成交|托管|前端已(?:经)?(?:扣|收|结算|处理)|面板已(?:经)?(?:结算|扣|处理)|勿重复(?:结算|入账)/;
const pending = /假设|可能|假使|以为|欲将|想(?:卖|买|出售|购买)|不要|不能|打听|卖吗|买不买|是否|暂缓|不曾|放弃|商议|仍在|未(?:曾|能|收|付|结|成交|售出|出售|卖|买|交付|到账|完成)|没(?:有)?(?:成交|出售|卖|买|交付|收到|支付)|拒绝|取消|交易失败|不(?:会|再|想|能|打算|同意)?(?:卖|买|出售|成交)|假如|如果|打算|计划|准备|预计|预告|预览|待付款|待收款|待成交|暂未|尚未|将要|即将|想要|拟以/;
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

// 费用必须已实付，不能从报价、待付或已由界面处理的记录重复记账。
export function paidService(text: string, local: string, purpose: string, currency: Coin, amount: number) {
  // 一次实付分句只能被使用一次，同一费用的简称和全名不能分别入账。
  const sentences = text.split(/(?<=[。！？!?；;\n])/u);
  for (const [i, sentence] of sentences.entries()) {
    if (!sentence.includes(purpose) || external.test(sentence) || pending.test(sentence) ||
        bargaining.test(sentence) || /未支?付|不必|无需|需要|须付|应付|将付|得付|需(?:要)?(?:支|另)?付|已含|包含|含在/.test(sentence)) continue;
    let self = false;
    const clauses = sentence.split(/，|,(?!\d{3})/u);
    for (const [j, line] of clauses.entries()) {
      if (/你|我|主角|契约者/.test(line)) self = true;
      if (!self || !line.includes(purpose) || /买|购|卖|售|货款|他付|她付|替你|帮你/.test(line) ||
          !/(?:你|我|主角|契约者|^)(?:又|已|随后|再|另外|并|还|已经|额外)*(?:支付|付清|另付|付了|缴纳|交了|花费)/.test(line)) continue;
      const payment = price(line, local);
      if (payment?.currency === currency && payment.amount === amount) return i + '/' + j;
    }
  }
}

// 只用明确的成交事实核对补丁，不从正文直接增减钱货。
export function tradeEvidence(text: string, local: string) {
  const sentences = text.split(/(?<=[。！？!?；;\n])/u).map(s => s.trim()).filter(Boolean);
  return sentences.flatMap((line, i) => {
    const selfBuy = /(?:你|我|主角).{0,16}(?:买下|购得|购买了|买走)|卖给(?:了)?(?:你|我|主角)/.test(line);
    // 纯服务付费没有实物交割，不能要求新增一件商品。
    if (!selfBuy && !/买|购|售|卖|交换|成交|货款/.test(line) && /登记费|车费|过路费|入城费|入场费|服务费|住宿费|诊金|路费|手续费/.test(line)) return [];
    const generic = /完成了?交易|交易完成|交易成功|成交价|成交[了。，！]|已成交/.test(line);
    const kind: DealType | undefined = exchange.test(line) ? '交换' : selfBuy ? '购买' : sale.test(line) ? '出售'
      : buy.test(line) ? '购买' : gift.test(line) ? '赠送' : undefined;
    if (!kind && !external.test(line) && !generic && !bargaining.test(line)) return [];
    const blocked = external.test(line) || pending.test(line) || /[?？]/.test(line) ||
      (bargaining.test(line) && !confirmed.test(line.replace(/成交价/g, '')));
    let money = price(line, local);
    const following = sentences[i + 1] ?? '';
    if (!money && paid.test(following) && !sale.test(following) && !buy.test(following) &&
        !/费|诊金/.test(following) && !pending.test(following) && !external.test(following) && !bargaining.test(following)) money = price(following, local);
    return [{ kind, generic: !kind && generic, text: line, blocked, money, explicit: confirmed.test(line) || paid.test(line) ||
      /卖了|卖掉|卖出|售出|卖给|售给|购得|买入|买下|买到|买了|购买了|出售了/.test(line) || !!money }];
  });
}
