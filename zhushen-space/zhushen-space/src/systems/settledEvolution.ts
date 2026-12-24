import { useTurnChanges, type TurnChange } from '../store/turnChangesStore';
import type { EvolutionContext } from './evolutionSchedule';
import { stripStateBlocks } from './stateParser';
import type { TurnSettlement } from './turnSettlement';

// 只识别能与实收流水一一对上的简单句。未能解释的叙事仍交由正常演化处理。
const resource: Record<string, string> = {
  hp: '主角 HP', 生命: '主角 HP', 生命值: '主角 HP', 血量: '主角 HP',
  mp: '主角 MP（EP）', ep: '主角 MP（EP）', 法力: '主角 MP（EP）', 法力值: '主角 MP（EP）',
  乐园币: '乐园币', 灵魂钱币: '灵魂钱币', 魂币: '灵魂钱币',
};
const delta = /^(获得|得到|收到|领取|恢复|回复|增加|支付|花费|扣除|消耗|损失|减少|失去)(?:了)?(\d+)(?:点|枚|个)?(HP|EP|MP|生命值?|法力值?|血量|乐园币|灵魂钱币|魂币)$/i;
const marked = /^(HP|EP|MP|生命值?|法力值?|血量|乐园币|灵魂钱币|魂币)([+＋\-－])(\d+)(?:点|枚|个)?$/i;
const spent = /^(?:使用|消耗|用掉)(?:了)?(?:「([^」]+)」|([^×*]+?))[×*x](\d+)$/i;

function matches(clause: string, change: TurnChange) {
  if (typeof change.before !== 'number' || (typeof change.after !== 'number' && change.after !== null)) return false;
  const amount = (change.after ?? 0) - change.before;
  if (!Number.isSafeInteger(amount) || !amount) return false;
  const text = clause.replace(/[\s【】]/g, '').replace(/^(?:主角|你|我|B1)的?/, '');
  const n = delta.exec(text);
  if (n) return resource[n[3].toLowerCase()] === change.label &&
    amount === Number(n[2]) * (/获得|得到|收到|领取|恢复|回复|增加/.test(n[1]) ? 1 : -1);
  const m = marked.exec(text);
  if (m) return resource[m[1].toLowerCase()] === change.label && amount === Number(m[3]) * (/[+＋]/.test(m[2]) ? 1 : -1);
  const item = spent.exec(text);
  return !!item && amount === -Number(item[3]) && change.label.startsWith((item[1] || item[2]) + ' · ') && change.label.endsWith(' 数量');
}

function covered(raw: string, changes: TurnChange[]) {
  if (!changes.length || changes.length > 8) return false;
  const clauses = stripStateBlocks(raw).split(/[，,。；;！!\n]/).map(c => c.trim()).filter(Boolean);
  if (clauses.length !== changes.length) return false;
  const left = [...changes];
  for (const clause of clauses) {
    const i = left.findIndex(change => matches(clause, change));
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

/** 额度、计划或命令本身均不能证明写入成功。还要核实本次正文收据、实际增减及所有叙事条款。 */
export function settledLocally(book: TurnSettlement, ctx: EvolutionContext) {
  if (!ctx.smart || !ctx.plan || !book.narrativeCommitted || book.needsReview || book.deferred.length || !ctx.raw || book.rawNarrative !== ctx.raw) return false;
  const receipts = book.narrativeReceipts;
  if (!receipts.length || receipts.length > 8) return false;
  const row = useTurnChanges.getState().records.find(r => r.id > book.narrativeStart && r.source === 'narrative' && r.turn === book.turn);
  if (!row || row.status !== 'applied' || row.omitted || row.changes.length !== receipts.length) return false;
  const blocks = [...ctx.raw.matchAll(/<(state|edit|upstore)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  if (blocks.length !== (ctx.raw.match(/<(state|edit|upstore)\b/gi) ?? []).length) return false;
  const commands = blocks.flatMap(b => b[2].split('\n')).filter(s => s.trim() && !/^\s*(?:evolve|presence)\s*=/i.test(s));
  if (commands.length !== receipts.length) return false;
  // 临界值截断、多个相同字段合并或物品归属不明均需保留核查。
  for (const { key, id } of receipts) {
    if (!row.evidence?.includes(id + ' ')) return false;
    const p = key.split('|');
    let label: string | undefined;
    let amount: number;
    if (p[0] === 'state' && /^(hp|mp)$/.test(p[1]) && /^[+-]=$/.test(p[2])) {
      label = resource[p[1]];
      amount = Number(p[3]) * (p[2] === '+=' ? 1 : -1);
    } else if (p[0] === 'money') {
      label = resource[p[1]];
      amount = Number(p[2]);
    } else if (p[0] === 'consumeItem' && p[1] === 'B1' && !p[2] && p.length === 5) {
      label = row.changes.find(c => c.label.endsWith(' · ' + p[3] + ' 数量'))?.label;
      amount = -Number(p[4]);
    } else return false;
    const c = row.changes.find(c => c.label === label);
    if (!c || typeof c.before !== 'number' || Number(c.after) - c.before !== amount) return false;
  }
  return covered(ctx.raw, row.changes);
}
