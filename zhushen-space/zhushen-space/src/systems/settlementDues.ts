import { useMisc, type MiscTask } from '../store/miscStore';
import { isSuccessSettleStatus } from './questGuard';
import { questRings } from './questRings';
import { deliveryLines } from './taskDelivery';
import { isHomeWorld, sameWorld } from './worldScope';
import type { captureTurnValues } from './turnChanges';
import type { SettlementPlan } from './settlementPlan';

type Snapshot = ReturnType<typeof captureTurnValues>;
export type Payment = NonNullable<MiscTask['received']>;
type Kind = keyof Payment;
export const payoutKinds: Kind[] = ['乐园币', '灵魂钱币', '普通属性点', '真实属性点', '黄金技能点', '技能点', '潜能点'];
const label = '(黄金技能点|技能点|乐园币|灵魂钱币|魂币|普通属性点|真实属性点|自由属性点|属性点|潜能点)';
const number = '([1-9]\\d{0,9})';
const value = new RegExp(label + '\\s*(?:[+:×x*]\\s*)?' + number + '(?![\\d.%万亿~至到-])|(?<![\\d.%-])' +
  number + '\\s*(?:枚|点|个)?\\s*' + label, 'g');
const normalize = (s: string) => s.normalize('NFKC').replaceAll('**', '').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
const positive = (x: number) => Number.isSafeInteger(x) && x > 0;

// 只解析固定数量。不将浮动范围、条件、消耗、当地货币或模型举例当作兑现依据。
export function paymentTerms(text: string, real: boolean): Payment {
  const out: Payment = {};
  for (const part of normalize(text).split(/[。;\n|、,]/)) {
    if (/惩罚|扣除|扣减|花费|售价|价值|成本|预计|预估|待定|示例|随机|额外条件|可能|概率|视情况|任选|择一|或|失败|最多|至少|[负%~]|\d\s*[-至到]\s*\d/.test(part)) continue;
    for (const m of part.matchAll(value)) {
      const key = m[1] || m[4];
      const k: Kind = key === '魂币' ? '灵魂钱币' : /^(?:自由)?属性点$/.test(key) ? real ? '真实属性点' : '普通属性点' : key as Kind;
      const n = Number(m[2] || m[3]);
      if (positive(n)) out[k] = (out[k] ?? 0) + n;
    }
  }
  return out;
}

function creditDelta(before: Snapshot, after: Snapshot, k: Kind) {
  const levels = Math.max(0, after.profile.level - before.profile.level);
  if (k === '潜能点') return after.bonusPP - before.bonusPP;
  if (k === '普通属性点' || k === '真实属性点') {
    const key = k === '普通属性点' ? 'attrPoints' : 'realAttrPoints';
    return (after.profile[key] ?? 0) - (before.profile[key] ?? 0) - ((after.profile.level >= 31) === (key === 'realAttrPoints') ? 3 * levels : 0);
  }
  return after.currency[k] - before.currency[k] - (k === '技能点' ? levels : 0);
}

function totals(items: Snapshot['items'], name: string) {
  return items.reduce((n, item) => n + (item.name === name ? item.quantity : 0), 0);
}
function goods(t: MiscTask, reward: string) {
  return deliveryLines({ ...t, status: '已完成', receivedGoods: undefined,
    reward: normalize(reward).replace(/,(?!\d{3})/g, '、') });
}

const received = /已(?:经|锁定)?(?:入账|核发|发放|到账|支付|领取|交付|结清|实领|实收)|实际发放|奖励到账|核销发放|发给你|收入囊中|存入背包|放入背包|收入背包|收到|领到|签收/;
const uncertain = /未(?:发|领|到|交|入|支)|无奖励|尚未|没有|待(?:发|领|结|入)|回归后|将会|预计|预告|示例|拾取|买入|出售|售出|退还|购买|转账|花掉|扣除/;
const changed = (t: MiscTask, prior?: MiscTask) => {
  const done = isSuccessSettleStatus(t.status) && (!prior || !isSuccessSettleStatus(prior.status));
  const rings = questRings(t).filter(r => r.status === 'done' && !prior?.rings?.some(p => p.idx === r.idx && p.status === 'done'));
  return { done, rings, fresh: !!(done || rings.length) };
};

// 同一楼的多笔任务须各有归属，累计分项与实际净增吻合才写凭据；重放相同快照不能累加。
export function rememberTaskPayments(before: Snapshot, after: Snapshot, text: string, input = '') {
  if (!sameWorld(before.worldName, after.worldName) || isHomeWorld(after.worldName)) return;
  const m = useMisc.getState();
  if (m.tasks !== after.tasks || m.archivedTasks !== after.archivedTasks) return;
  const lines = normalize(text.split(/<(?:UpdateVariable|state|upstore|choices|edit)\b/i)[0]).split(/[。;\n]/).filter(Boolean);
  const real = before.profile.level >= 31;
  const previous = new Map([...before.tasks, ...before.archivedTasks].map(t => [t.id, t]));
  const candidates = [...after.tasks, ...after.archivedTasks].filter(t =>
    !t.frozenAt && !t.frozenByRecord && (!t.worldName || sameWorld(t.worldName, after.worldName)) &&
    (!('settledAt' in t) || Number(t.settledAt) > before.world.lastWorldSettleAt)).map(t => {
    const prior = previous.get(t.id);
    const delta = changed(t, prior);
    const mentions = (s: string) => (t.name && s.includes(normalize(t.name))) ||
      (/^T_\d+$/.test(t.id) && new RegExp('\\b' + t.id + '(?!\\d)').test(s));
    const relevant = lines.filter(mentions);
    const proof = relevant.length || mentions(input);
    // 进行中的主线常和支线同时验收。提及主线名不能把终局总价算成当前环的应收款。
    const rewards = [...delta.rings.map(r => r.reward ?? ''), ...(isSuccessSettleStatus(t.status) ? [t.contractReward || t.reward] : [])].filter(Boolean);
    return { t, prior, ...delta, relevant, proof, rewards, mentions };
  }).filter(c => c.fresh || (c.proof && isSuccessSettleStatus(c.t.status)));
  if (!candidates.length) return;
  const edits = new Map<string, Partial<MiscTask>>();
  const eligible = (line: string) => received.test(line) && !uncertain.test(line);
  const unique = candidates.length === 1;
  const claims = candidates.map(c => {
    const cited = c.relevant.filter(line => eligible(line) && candidates.filter(o => o.mentions(line)).length === 1);
    const evidence = unique && c.proof ? lines.filter(eligible) : cited;
    const declared = paymentTerms(evidence.join('。'), real);
    const terms = paymentTerms([...new Set(c.rewards)].join('。'), real);
    // 刚结案时，任务总价和分环合计可能用不同文字复述同一笔报酬。
    if (c.done && c.rings.length) {
      const full = paymentTerms(c.t.contractReward || c.t.reward, real);
      const rings = paymentTerms(questRings(c.t).filter(r => r.status === 'done').map(r => r.reward).join('。'), real);
      for (const k of payoutKinds) if (full[k] && full[k] === rings[k]) {
        terms[k] = Math.max(0, full[k]! - (c.prior?.received?.[k] ?? 0));
      }
    }
    return { ...c, declared, terms, evidence };
  });
  for (const k of payoutKinds) {
    const net = creditDelta(before, after, k);
    if (!positive(net)) continue;
    const amounts = claims.map(c => {
      if ((c.t.received?.[k] ?? 0) !== (c.prior?.received?.[k] ?? 0)) return 0;
      const cited = c.declared[k] ?? 0;
      if (positive(cited)) return cited;
      // 当轮验收且对价恰好到账，即使叙事漏写金额，也能通过原任务约定核账。
      return c.fresh && c.terms[k] && !lines.some(s => uncertain.test(s) && (c.mentions(s) || s.includes(k))) ? c.terms[k]! : 0;
    });
    const total = amounts.reduce((a,b) => a+b, 0);
    // 同楼另有非任务收入时，只冲抵能逐项对应的实领金额，不能把余款分给另一个任务。
    if (total !== net && !(total > 0 && total < net &&
        claims.every((c,i) => !amounts[i] || (c.declared[k] === amounts[i] && c.terms[k] === amounts[i] &&
          c.evidence.some(s => c.mentions(s) && paymentTerms(s,real)[k] === amounts[i]))))) continue;
    claims.forEach(({t}, i) => {
      if (!amounts[i]) return;
      const patch = edits.get(t.id) ?? {};
      patch.received = { ...t.received, ...patch.received, [k]: (t.received?.[k] ?? 0) + amounts[i] };
      edits.set(t.id, patch);
    });
  }
  const goodsByName = new Map<string, Map<MiscTask, number>>();
  for (const c of claims) {
    for (const reward of new Set(c.rewards)) for (const item of goods(c.t, reward)) {
      if (!c.fresh && !c.evidence.some(s => s.includes(item.name))) continue;
      if (lines.some(s => uncertain.test(s) && s.includes(item.name))) continue;
      const group = goodsByName.get(item.name) ?? new Map<MiscTask, number>();
      group.set(c.t, (group.get(c.t) ?? 0) + item.expected);
      goodsByName.set(item.name, group);
    }
  }
  for (const [name, group] of goodsByName) {
    const delta = totals(after.items, name) - totals(before.items, name);
    if (!positive(delta) || delta > [...group.values()].reduce((a,b) => a+b, 0) ||
        (group.size > 1 && delta !== [...group.values()].reduce((a,b) => a+b, 0))) continue;
    for (const [t,qty] of group) {
      const patch = edits.get(t.id) ?? {};
      const recorded = patch.receivedGoods ?? t.receivedGoods ?? [];
      const n = recorded.find(g => g.name === name)?.qty ?? 0;
      patch.receivedGoods = [...recorded.filter(g => g.name !== name), { name, qty: n + Math.min(qty, delta) }];
      edits.set(t.id, patch);
    }
  }
  if (edits.size) useMisc.setState({
    tasks: m.tasks.map(t => edits.has(t.id) ? { ...t, ...edits.get(t.id) } : t),
    archivedTasks: m.archivedTasks.map(t => edits.has(t.id) ? { ...t, ...edits.get(t.id) } : t),
  });
}

type Terms = SettlementPlan['promises'];
export function taskDues(plan: SettlementPlan, legacy: Map<string, Payment>, real: boolean) {
  const due: Payment = {}, goodsDue = new Map<string, number>(), tracked = new Set<string>();
  const attributes = { paid:0, extraPaid:0, includedDue:0 };
  const paidLines: string[] = [], dueLines: string[] = [], unknown: string[] = [];
  const byTask = new Map<string, Terms>();
  for (const p of plan.promises) {
    const key = p.taskId + '\n' + p.taskName;
    const group = byTask.get(key) ?? [];
    group.push(p);
    byTask.set(key, group);
  }
  for (const t of plan.tasks) {
    const parts = byTask.get(t.id + '\n' + t.name) ?? [];
    const paid = t.received ?? legacy.get(t.id) ?? {};
    const rings: Payment = {}, total: Payment = {}, additional:Payment = {};
    const ringItems = new Map<string, number>(), totalItems = new Map<string, number>();
    for (const part of parts) {
      const p = paymentTerms(part.reward, real);
      const g = goods(t, part.reward);
      if (!Object.keys(p).length && !g.length && part.reward && !/^(无|无奖励|待定|未定|暂无)$/.test(part.reward))
        unknown.push(t.id + ' ' + part.reward.slice(0, 120));
      const sums = part.ring ? rings : total, items = part.ring ? ringItems : totalItems;
      for (const k of payoutKinds) if (p[k]) {
        if (k.endsWith('属性点') && /另奖|单独发放|额外|另加|独立发放/.test(part.reward))
          additional[k] = (additional[k] ?? 0) + p[k]!;
        else sums[k] = (sums[k] ?? 0) + p[k]!;
      }
      for (const { name, expected } of g) items.set(name, (items.get(name) ?? 0) + expected);
    }
    const extra = parts.some(p => !p.ring && /另奖|单独发放|额外|另加/.test(p.reward));
    const combine = (base = 0, ring = 0) => extra ? base + ring : Math.max(base, ring);
    const line = (name: string, expected: number, credited = 0) => {
      const got = positive(credited) ? credited : 0;
      if (got) paidLines.push(t.id + ' ' + t.name + ' · ' + name + ' ×' + got);
      const left = Math.max(0, expected - got);
      if (left) dueLines.push(t.id + ' ' + t.name + ' · ' + name + ' ×' + left);
      return left;
    };
    for (const k of payoutKinds) {
      const isAttr = k === '普通属性点' || k === '真实属性点';
      const ordinary = isAttr ? Math.max(total[k] ?? 0,rings[k] ?? 0) : combine(total[k], rings[k]);
      const left = line(k, ordinary + (additional[k] ?? 0), paid[k]);
      if (isAttr && !plan.forced) {
        const got = Math.max(0,paid[k] ?? 0);
        attributes.paid += got;
        attributes.extraPaid += Math.min(additional[k] ?? 0,Math.max(0,got-ordinary));
        attributes.includedDue += Math.max(0,ordinary-got);
      }
      if (left) due[k] = (due[k] ?? 0) + left;
    }
    for (const name of new Set([...ringItems.keys(), ...totalItems.keys()])) {
      tracked.add(name);
      const left = line(name, combine(totalItems.get(name), ringItems.get(name)), t.receivedGoods?.find(g => g.name === name)?.qty);
      if (left) goodsDue.set(name, (goodsDue.get(name) ?? 0) + left);
    }
  }
  return { due, goodsDue, tracked, paidLines, dueLines, unknown, attributes };
}
