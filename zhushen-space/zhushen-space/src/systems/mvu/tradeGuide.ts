import { buildTrades } from './trades';

// 仅精简发给模型的交易说明，成交及数量、金额校验仍由原交易流程处理。
const shortGuide = [
  '  交易事件:', '    type: array', '    check:',
  '      - 主角本轮实际成交才逐笔 insert /交易事件/-。询价、未兑现、面板、交易行或频道已结算的不写，不重复改钱包或物品。',
  '      - 必填类型。购买填收到，出售填交出，格式 [{"编号":"原编号","数量":1}]。新物品先插入再引用 /物品/0 或 /装备/0。交换填交出和收到，赠送、转移填单向及对方。',
  '      - 买卖和收支写金额（正整数总价）和货币。无实物用 {"类型":"服务支出","用途":"住宿","金额":4,"货币":"当地货币"}，纯货币到账用非实物收入。两者必填用途，不写交出、收到。',
].join('\n');

const commerce = /交易|买|卖|购|售|成交|商店|商铺|店铺|商人|摊主|摊位|摆摊|市集|集市|市场|拍卖|挂单|价格|价钱|[询问报议还砍标开出要]价|多少钱|打折|折扣|便宜点|兑换|租赁/;
const transfer = /交换(?!眼神|意见|情报|位置)|换取|换得|换回|换来|互换|易货|以物换物|赠[送与予给]|转赠|获赠|送给|送出|送你|赠礼|交给|交出|交付|交还|移交|转交|转移(?!视线|目光|话题|注意|阵地|位置)|归还|递给|接过|收下|取回|转账|夺下|夺取|抢走|抢到/;
const payment = /支付|付[款清了钱费给]|付(?:我|你|他|她)[一二三四五六七八九十百千万两半\d]|收[款钱费]|交钱|缴费|结账|(?<!时间|状态|成长|击杀)结算|[进入到]账|工钱|工资|薪酬|报酬|酬金|赏金|货款|定金|押金|欠款|还款|退款|扣款|花费|消费|服务支出|非实物收入|服务收入|服务费|治疗费|治疗服务|诊疗|诊金|住宿|住店|开房|车费|路费|通行费|入场费|入城费|手续费|乐园币|灵魂钱币|魂币|当地货币|[金银铜]币/;
const continues = /^(?:好[的吧啊]?|行|可以|同意|接受|继续|确认|答应|点头|照办|就这样|都要)[。！!，,\s]*$|再来一|就(?:要|选|按|照|给我)?[这那]|按[他她你]说的|照价|一手交钱|钱货两清/;

// 固定时间、状态等标题不是买卖证据。同一段里的付款和工资等提示仍要逐一识别，不能整行跳过。
const relevant = (text: string) => commerce.test(text) || transfer.test(text) || payment.test(text) ||
  /递到[^，。\n]{0,12}(?:面前|眼前|跟前)/u.test(text);

export function needsTradeGuide(input: string, story: string, recent: string): boolean {
  // “就按这个来”可能在承接上一轮报价，普通行动无需附带早先的交易示例。
  return relevant(input) || relevant(story) || continues.test(input.trim()) && relevant(recent.slice(-450));
}

export function tradeGuide(part: string, input: string, story: string, recent: string): string {
  // 不覆盖旧档的不同规则或已精简的片段。
  if (part.replaceAll('\r\n', '\n') !== buildTrades().rules) return part;
  return needsTradeGuide(input, story, recent) ? part : shortGuide;
}
