import { cnNum } from '../calendar';
import { currencyOf, hasTransfer, type Payment } from './tradeEvidence';

// 只有明确声明的收支可以不交割实物。缺少「收到」的购买不能按金额或正文猜成服务。
const specificFees = ['治疗', '诊疗', '治疗费', '诊金', '住宿', '住宿费', '车费', '路费', '过路费', '入城费', '手续费'] as const;
const expenses = ['服务支出', '服务消费', '服务', '服务费', '非实物支出', '支出', '支付', ...specificFees] as const;
const incomes = ['非实物收入', '服务收入', '收入', '收款'] as const;
export const paymentTypes = [...expenses, ...incomes] as const;

export function paymentDirection(type: string) {
  if (expenses.some(v => v === type)) return '服务支出';
  if (incomes.some(v => v === type)) return '非实物收入';
}

export function paymentPurpose(type: string, purpose?: string) {
  return purpose ?? specificFees.find(v => v === type);
}

const unpaid = /^(?:尚未|仍未|还未|并未|未曾|未|还没(?:有)?|没有|没)(?:向(.{1,64}?))?(?:支付|缴纳|交纳|缴付|补缴|补交|交付|付)(.+)$/;
const paid = /支付|[已后再]付|付[了款给出清]|交[了清纳钱]|缴[纳清付]|补[交缴齐足上]|结清|结账|扣除|扣款|收讫|收款|还清|还款|转账/;

// 不要求正文复述账单。只认主角本人、收款方和整笔费用都能对应的明确否定。
// 另有付款线索时可能是先欠后付或同额多笔，不能拿其中一句否定整笔交易。
export function deniedExpense(story: string, hero: string, local: string,
  bill: Payment & { purpose: string; partner?: string }) {
  const normalize = (s: string) => s.normalize('NFKC').replace(/[ \t*]/g, '');
  const purpose = normalize(bill.purpose);
  const fees = purpose.endsWith('费') ? [purpose] : [purpose, purpose + '费'];
  const subjects = ['你', '主角', '玩家', normalize(hero)].filter(Boolean);
  const partner = normalize(bill.partner ?? '');
  const sameFee = (text: string) => fees.some(fee => {
    const price = text.endsWith(fee) ? text.slice(0, -fee.length).replace(/的$/, '') :
      text.startsWith(fee) ? text.slice(fee.length).replace(/^[:为]/, '') : '';
    const match = /^(\d{1,16}|[一二两三四五六七八九十]{1,3})(?:枚|点|个)?(.+)$/.exec(price);
    return match && cnNum(match[1]) === bill.amount && currencyOf(match[2], local) === bill.currency;
  });
  let denied = false;
  for (const sentence of normalize(story).split(/[。!;\n]/)) {
    if (/[?]|如果|假如|假设|要是|以为|回忆|想起|昨日|昨天|当时|此前|上次/.test(sentence)) continue;
    for (const part of sentence.split(',')) {
      const actor = subjects.find(name => part.startsWith(name));
      const denial = actor && unpaid.exec(part.slice(actor.length));
      if (denial && (denial[1] ?? '') === partner && sameFee(denial[2])) {
        denied = true;
        continue;
      }
      // 只递交回执或证件不表示已经补足费用。
      const money = /钱|款|币|费用/.test(part) || (local && part.includes(local));
      if (paid.test(part) || (money && (hasTransfer(part) || /递[出上去过]|收走/.test(part)))) return false;
    }
  }
  return denied;
}

export const paymentRules = [
  '      - 购买实物必须写收到，例如 {"类型":"购买","收到":[{"编号":"/物品/0","数量":1}],"金额":12,"货币":"当地货币"}。免费发放、拾取和击杀掉落只新增物品并写明获得途径，不用作付款的收到项。',
  '      - 治疗、住宿、通行等没有实物入库的付款写 {"类型":"服务支出","用途":"住宿","金额":4,"货币":"当地货币"}。已到账的纯货币收入写 {"类型":"非实物收入","用途":"劳务报酬","金额":8,"货币":"当地货币"}。两者都须写用途，可写对方，不填交出、收到。未兑现的悬赏不计收入。',
  '      - 同轮既有实物买卖又有其他收支时，逐笔 insert /交易事件/-，同一币种全部由前端合计。先收到钱再买东西时，单列非实物收入和各笔购买，不再用 delta 或 replace 写钱包、净额或余款。相同用途、对方和金额的多笔服务请合计总价或写清各笔用途。',
].join('\n');
