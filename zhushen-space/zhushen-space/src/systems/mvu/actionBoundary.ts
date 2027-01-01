import { paymentDirection } from './tradePayment';
import { isRealmOpening } from '../realmIdentity';
import { goodsEvidence, currencyOf } from './tradeEvidence';
import { row, type Data } from './nativePatch';
import type { VerifiedPatch } from './protocol';

const wallet = ['乐园币','灵魂钱币','当地货币'] as const;
type Coin = typeof wallet[number];
const balance = (data: Data, c: Coin) => Number(row(data[c==='当地货币'?'世界':'主角'])[c]);
function counts(data: Data) {
  const sum = new Map<string,number>();
  for (const key of ['背包','新增物品','装备','新增装备']) {
    const value = data[key];
    for (const it of Array.isArray(value) ? value : Object.values(row(value))) {
      const item = row(it), n = Number(item.数量 ?? 1);
      if (typeof item.名称 === 'string' && item.名称 && Number.isSafeInteger(n))
        sum.set(item.名称,(sum.get(item.名称)??0)+Math.max(0,n));
    }
  }
  return sum;
}
const question = /只(?:是)?(?:问|看|听|查|验|了解|打听|核对|询|确认|报价)|询价|问价|暂不决定|先不决定|等我(?:同意|确认)|听完.{0,9}再.{0,7}决定/;
const mandatory = /强制(?:扣|征|收|缴|支付)|罚没|惩罚|违约金|扣罚|强行扣|被抢|被盗|失窃|遭窃|任务失败.{0,12}扣/;
const noSale = /不(?:卖|出售|交易|成交|交货|交付|出手|抵押|典当)|只(?:问|询|估)价|暂不卖/;
const noBuy = /(?:[不未勿]|没同意)(?:要|准|会|允许)?(?:付款|付钱|支付|付费|扣钱|扣款|花钱|消费|购买|买|下单|成交|交易|兑换)/;
const signed = /(?:^|[。！,，；;])(?:我|本人|确认|当场|直接|然后|最后|再|就|决定|按约定)*(?:支付|付款|购买|买下|买一|花\d+|扣款|卖出|出售|卖给|卖掉|同意成交)/;
function guard(reason:string):never { throw Error('行动核对未通过 · '+reason); }

/** 技能树追踪与询价不会授予职业。只回退这一个字段，其余档案仍由原有规则校验。 */
export function preserveInquiryJob(input: string, story: string, before: Data, after: Data, repairs: string[]) {
  const previous = row(before.主角档案).职业;
  const profile = row(after.主角档案);
  if (typeof previous !== 'string' || typeof profile.职业 !== 'string' || previous === profile.职业) return;
  const action = input.split(/\n(?:【|<)/)[0].normalize('NFKC').replace(/\s/g, '');
  if (!question.test(action) && !/打听|请教|询问|查阅|核对|查看|请问/.test(action)) return;
  if (/(?:我|决定|确认|随后|接着|立即|正式|当场)(?:要|将|选择|进行|接受)?(?:转职|就职|任职|改行|获得职业|注销职业|解除职业|登记职业|补录职业|更正职业|改为|转为)/.test(action)) return;
  const job = profile.职业.trim();
  if (job && story.split(/[。！？；\n]/).some(line => line.includes(job) &&
      (/正式(?:就职|任职|转职)|转职成功|职业(?:已经|已)?变更为|(?:获得|解锁|授予)(?:了)?(?:永久|正式)?职业/.test(line) ||
        /正式(?:获得|解锁|授予)了?/.test(line) && line.replace(/[「」『』【】\s]/g, '').includes(job + '职业')) &&
      !/如果|若是|未来|将来|尚未|并未|没有|可(?:以)?(?:获得|解锁|转职)|条件|需要|才能/.test(line))) return;
  if (!job && /注销|解除.{0,8}职业|恢复.{0,5}未转职/.test(story)) return;
  profile.职业 = previous;
  repairs.push('本轮仅咨询或核对，未发生正式转职，保留主角原有职业栏');
}

/** 在已有结算事务的工作副本上核对。只拦下不相容的更新组，不补写价款、商品或任务。 */
export function checkAction(input: string, story: string, before: Data, after: Data, patch: VerifiedPatch) {
  const opening = isRealmOpening(input);
  const action = opening ? '' : input.split(/\n(?:【(?:本轮判定|检定|行动检定|系统盲骰|D20|骰点)|<dice\b)/i)[0]
    .normalize('NFKC').replace(/\s+/g,'').slice(0,3500);
  const asking = question.test(action) && !signed.test(action);
  const forced = mandatory.test(story);
  // 建角资料只介绍天赋。未点用、不存在强制耗能时，不能替玩家试用天赋。
  if (!forced && (opening || /不(?:再|要|会|用|能)?(?:发动|动用|开动|施放|使用|开启)(?:天赋|技能|能力)|不消耗(?:能量|法力)/.test(action))
      && Number(row(before.主角).法力值) > Number(row(after.主角).法力值)
      && !/被.{0,10}(?:抽取|吸取|抽干|吸走|夺走)|(?:受击|中毒|诅咒|环境|负面状态).{0,12}(?:流失|扣除|损失)/.test(story))
    guard('没有选择发动能力，保留原能量。');
  if (!forced && (asking || /不(?:签|接取|接下|接单|领任务|接受委托|接受任务|承诺)/.test(action)) &&
      !/(?:^|[，,。])(?:我|再|确认|选择|同意|决定)*(?:接下|接取|承接|接受委托)/.test(action)) {
    const added=after.新增任务;
    if (Array.isArray(added)) for (const value of added) {
      const q=row(value), label=String(q.类型??'')+String(q.状态??'');
      if (q.名称 && !/主线|强制|失败|完成|未接|待接|可接|预告/.test(label))
        guard('本轮未同意接取「'+String(q.名称).slice(0,46)+'」，任务没有写入。');
    }
  }
  const local=String(row(before.世界).当地货币名??'');
  const caps = new Map<Coin,number>();
  for (const match of action.matchAll(/(?:最多|至多|上限(?:为|是)?|(?:不(?:能|可|要|得)?)超过|只付|预算(?:是|为)?)(?:花费?|支付|付|出|用)?(\d{1,9})(?:枚|点)?/g)) {
    const rest = action.slice(match.index + match[0].length);
    const currency = wallet.find(c=>c==='当地货币' ? local && rest.startsWith(local) : rest.startsWith(c));
    if (currency) caps.set(currency, Number(match[1]));
  }
  const inquiry = asking || noSale.test(action) || noBuy.test(action);
  const events = Array.isArray(after.交易事件) ? after.交易事件.map(row) : [];
  // 按币种分别核算。收入和支出不能互相遮住，事件与直写流水也不能相加两遍。
  const flow = (coin: Coin, direction: 1|-1) => {
    const path = coin==='当地货币'?'/世界/当地货币':'/主角/'+coin;
    const direct = patch.operations.reduce((total,op)=>op.op==='delta' && op.path===path && direction*Number(op.value)>0
      ? total + direction*Number(op.value) : total, 0);
    const ledger = events.reduce((total,ev)=>{
      if (currencyOf(String(ev.货币),local)!==coin) return total;
      const kind = String(ev.类型);
      const relevant = direction<0 ? kind==='购买'||paymentDirection(kind)==='服务支出'
        : kind==='出售'||paymentDirection(kind)==='非实物收入';
      return relevant && Number.isSafeInteger(Number(ev.金额)) && Number(ev.金额)>0 ? total + Number(ev.金额) : total;
    },0);
    return Math.max(direct,ledger);
  };
  for (const coin of wallet) {
    if (forced) break;
    if (coin==='当地货币' && (!local || row(after.世界).名称!==row(before.世界).名称 || row(after.世界).当地货币名!==local)) continue;
    const paid = Math.max(balance(before,coin)-balance(after,coin), flow(coin,-1));
    if (!Number.isFinite(paid) || paid<=0) continue;
    const label = coin==='当地货币'?local:coin;
    const cap = caps.get(coin);
    if (cap!==undefined && paid>cap) guard('拟扣 '+paid+' '+label+'，超过你给出的 '+cap+' 上限。');
    if (opening || noBuy.test(action) || (asking && !/(?:购买|买下|按价付款|同意支付|付清|当场买|同意扣款|支付\d+)/.test(action)))
      guard('本轮没有授权支付 '+paid+' '+label+'，保留原余额。');
  }
  if (!events.length && !patch.operations.some(op=>/^\/(?:背包|物品|装备)\//.test(op.op==='move'?op.from:op.path))) return;
  const sales=goodsEvidence(story,local).filter(line=>line.kind==='出售' && !line.blocked && line.explicit && line.total);
  if (!opening && !inquiry && !sales.length) return;
  const traded = new Set(events.filter(ev=>ev.类型==='出售').flatMap(ev=>Array.isArray(ev.交出) ? ev.交出.map(line=>{
    const id=String(row(line).编号 ?? row(line).名称 ?? '');
    return String(row(row(before.背包)[id] ?? row(before.装备)[id]).名称 ?? id);
  }) : []));
  const post=counts(after);
  for (const [name,n] of counts(before)) {
    const sold=n-(post.get(name)??0);
    if (sold<=0) continue;
    const sale=sales.find(line=>line.text.includes(name))?.total;
    const label='「'+name+'」减少 '+sold+' 件';
    if (!forced && !/损毁|破碎|被夺|收缴|被偷|已经消耗/.test(story) &&
        ((opening && (sale || /抵押|暂押|典当|作押|借款/.test(story))) ||
        ((asking || noSale.test(action)) && (sale || traded.has(name) || (action.includes(name) && /询价|问价|估价|出售|交易|卖|交货/.test(action))))))
      guard(label+'，你未确认交货，已保留库存。');
    if (!sale) continue;
    const {currency,amount}=sale;
    const unit=currency==='当地货币'?local:currency;
    if (!unit || (currency==='当地货币' && (row(after.世界).名称!==row(before.世界).名称 || row(after.世界).当地货币名!==local))) continue;
    const net=balance(after,currency)-balance(before,currency);
    if (!Number.isFinite(net) || net>=amount) continue;
    // 同一轮另有明确支出时，正向流水足额也算已收。不能按净差额虚构欠款。
    const income=flow(currency,1);
    if (income>=amount && net===income-flow(currency,-1) &&
        (traded.has(name) || /另付|随后支付|买下|购买|另有支出|服务费|手续费|缴纳/.test(story))) continue;
    guard(label+'，正文货款 '+amount+' '+unit+'，本轮余额'+(net===0?'未变':'净变动 '+(net>0?'+':'')+net)+'。保留原库存和余额，未自动补款。');
  }
}
