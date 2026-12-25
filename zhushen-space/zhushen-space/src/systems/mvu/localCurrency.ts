import { isHomeWorld } from '../worldScope';
import type { VerifiedPatch } from './protocol';
import { MvuValidationError } from './validation';

type Data = Record<string, unknown>;
export const isMvuHub = (name: string) => !name.trim() || isHomeWorld(name) || /乐园$/.test(name.trim());
export const invalidCurrency = (s: string) => !s || /乐园币|灵魂钱币|魂币|属性点|技能点|主神奖励点/.test(s)
  || /^(?:无|暂无|未知|未定|待定|未设置|未设定|未命名|当地货币名?|本地货币|无货币|null|none|n\/a|[-—]+)$/i.test(s);

export const currencyRule = '仅在任务世界（含本轮已确认抵达并正式发任务）首次明确币种且币名为空时 replace /世界/当地货币名，限 16 字。乐园内、预告、未知或已有币名时不填，不用乐园币、灵魂钱币或占位词。入场余额从 0 起，只按实际收支 delta /世界/当地货币，余额为非负整数。交易事件已记的款项不重复写。';

function fail(reason: string): never {
  throw new MvuValidationError('MVU 游戏变量更新失败：' + reason);
}

const namePath = '/世界/当地货币名';
const balancePath = '/世界/当地货币';
const walletPath = (s: string) => s === namePath || s === balancePath || s === '/世界';

// 在入场证据核验后、计算交易前统一钱包口径。只过滤确定无收支的冗余操作，保留原始序号供本地修复核对。
export function prepareLocalCurrency(before: Data, next: Data, entering: boolean, patch: VerifiedPatch, notes: string[]) {
  const old = before.世界 as Data;
  const world = next.世界 as Data;
  const base = entering ? { ...old, 当地货币名: '', 当地货币: 0 } : old;
  const name = base.当地货币名 as string;
  const hub = !entering && isMvuHub(old.名称 as string);
  const operations: VerifiedPatch['operations'] = [], indices: number[] = [];
  let unit = name, balance = base.当地货币 as number;
  let ignored: string | undefined;
  let hasBalanceChange = false;
  for (const [i, item] of patch.operations.entries()) {
    const index = patch.indices?.[i] ?? i;
    const note = (message: string) => notes.push('第' + (index + 1) + '条：' + message);
    if (item.op === 'move' ? walletPath(item.from) || walletPath(item.to) : item.path === '/世界')
      fail('请按字段修改世界，不能整体覆盖或移动当地货币');
    if (item.op !== 'move' && item.path === namePath) {
      if (item.op !== 'replace' || typeof item.value !== 'string' || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(item.value))
        fail('当地货币名只允许用 replace 填写单行文本');
      const value = item.value.trim();
      if (value === unit) {
        note('币名未变化，跳过重复登记');
        continue;
      }
      if (hub || unit || invalidCurrency(value)) {
        ignored = hub ? '当前未进入任务世界' : unit ? '本世界币名已是「' + unit + '」' : '币名为占位词或非当地货币';
        note(ignored + '，已忽略多余的当地货币名');
        continue;
      }
      if (value !== item.value) note('已去除当地货币名首尾空格');
      unit = value;
      operations.push({ ...item, value });
    } else if (item.op !== 'move' && item.path === balancePath) {
      if ((item.op !== 'replace' && item.op !== 'delta') || !Number.isSafeInteger(item.value))
        fail('当地货币须用整数余额或整数增量');
      const total = item.op === 'delta' ? balance + item.value : item.value as number;
      if (!Number.isSafeInteger(total) || total < 0) fail('当地货币余额不足或金额越界');
      if (total === balance) {
        note('当地货币余额未变化，跳过重复记账');
        continue;
      }
      balance = total;
      hasBalanceChange = true;
      operations.push(item);
    } else operations.push(item);
    indices.push(index);
  }
  const hasPayment = Array.isArray(next.交易事件) && next.交易事件.some(e =>
    e && (e.类型 === '购买' || e.类型 === '出售') && !['乐园币', '灵魂钱币', '魂币'].includes(e.货币));
  if (hasBalanceChange || hasPayment) {
    if (hub) fail('当前未确认进入任务世界，不能结算当地货币。乐园币请写 /主角/乐园币');
    if (ignored) fail(ignored + '，本轮另有收支，无法确认币种。请核对币名与金额');
    if (!unit || invalidCurrency(unit)) fail('有当地收支但缺少有效币名，请同时填写 /世界/当地货币名');
  }
  world.当地货币名 = unit;
  world.当地货币 = balance;
  return { tradeBase: entering ? { ...before, 世界: base } : before, patch: { operations, indices } };
}
