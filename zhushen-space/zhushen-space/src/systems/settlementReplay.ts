import { useMisc } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { walletLedger } from './ledger/walletCore';
import { playerCurrencyGrantAmount, stripStateBlocks, type ItemCommand } from './stateParser';
import { transferCurrencyType } from './transferCurrency';
import { isHomeWorld } from './worldScope';

const prior = /(?:上次|上轮|上一次|上一轮|上个|上一个|此前|先前|之前|前次)(?:的)?(?:任务世界|世界|副本|任务)结算/;
const paid = /(?:早已|已经|已)(?:发放|到账|入账|领取)/;
const review = /查阅|查询|查看|回看|翻看|回顾|回忆|复核|核对|记录|明细|流水/;
const ambiguous = /补发|另付|另获|新发放|未到账|未发放|未入账|尚未|并非|再次|交易|卖出|出售|成交|报酬|赏金|掉落|开箱|转账/;

/** 核对常规模式误将上次世界结算的查账记录写成新收入。只读已有凭据，不按余额或同额去重。 */
export function replayedSettlementGrant(cmd: ItemCommand, story: string, turn: number) {
  if (cmd.type !== 'transferCurrency' && cmd.type !== 'transferSpiritStones') return false;
  const d = cmd.data ?? {};
  const reason = String(d.reason ?? d.note ?? '').replace(/[\s（）()【】·，,。]/g, '');
  if (d.from != null || d.eventId || !prior.test(reason) || !paid.test(reason)) return false;
  // 指令若还包含交易、补发或其他独立缘由，不能只凭其中提及的旧结算作废。
  if (!/^(?:奖励|货币|收益|款项)?$/.test(reason.replace(prior, '').replace(paid, ''))) return false;
  const amount = playerCurrencyGrantAmount(cmd);
  const currency = transferCurrencyType(d.type, d.grade);
  if (!amount || !(d.type ?? d.grade) || (currency !== '乐园币' && currency !== '灵魂钱币')) return false;
  return stripStateBlocks(story).split(/[。！？!?；;\n]/).some(line => {
    const old = reviewedGrant(line, turn);
    return old?.type === currency && old.delta === amount;
  });
}

/** 漏登核对同样不能把已到账的旧奖励当作本轮新增。仅从核对副本去掉该句，其他收入仍逐项核对。 */
export function withoutReviewedGrant(story: string, turn: number) {
  if (!prior.test(story) || !paid.test(story)) return story;
  return story.replace(/[^。！？!?；;\n]+/g, line => reviewedGrant(line, turn) ? '' : line);
}

function reviewedGrant(line: string, turn: number) {
  if (!review.test(line) || !prior.test(line) || !paid.test(line) || ambiguous.test(line)) return;
  const text = line.normalize('NFKC').replace(/[ \t*]/g, '').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  const matches = [...text.matchAll(/(?<![\d.\-])(\d+)枚?(乐园币|灵魂钱币|魂币)/g)];
  if (matches.length !== 1) return;
  const amount = Number(matches[0][1]);
  const currency = matches[0][2] === '魂币' ? '灵魂钱币' : matches[0][2];
  const current = useMisc.getState();
  const { activeId, records } = useWorldRecord.getState();
  if (!isHomeWorld(current.worldName) || activeId || current.turnCount !== turn || !current.lastWorldSettleAt) return;

  // 结算开始时盖戳，正式回归结束时写离场时间和消息编号。两者之间的入账才是本次奖励。
  const visits = records.filter(r => r.status === 'left' && (r.departureTimestamp ?? 0) >= current.lastWorldSettleAt);
  const visit = visits[0];
  const left = visit?.leftAt?.turn, end = visit?.departureTimestamp;
  if (visits.length !== 1 || visit.departureMessageId == null || !left || left >= turn || !end) return;
  // 回归后立刻卖出物品可能与正式回款处于同一回合、同一毫秒，商店本身的收据不计入结算。
  const entries = walletLedger(currency).filter(tx => tx.turn === left && tx.ts >= current.lastWorldSettleAt &&
    tx.ts <= end && tx.kind === 'adjust' && tx.delta > 0 && /^(?:正文入账|世界结算发放)$/.test(tx.reason));
  if (entries.length === 1 && entries[0].delta === amount) return entries[0];
}
