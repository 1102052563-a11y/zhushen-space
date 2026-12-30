import type { captureTurnValues } from '../turnChanges';
import { isTerminalTaskStatus } from '../questGuard';
import { confirmedHandover } from './handover';

type Snapshot = ReturnType<typeof captureTurnValues>;
const compact = (s: string) => s.normalize('NFKC').replace(/[\s*【】《》「」『』“”"‘’\[\]]/gu, '');
const hypothetical = /假如|如果|一旦|若是|假设|猜测|可能|或许|打算|计划|准备|试图|是否|能否|回忆|上次|先前|曾经|据说|传闻|预计|将会|即将|示例|[?？]/;

// 只认紧挨任务全名的本轮结论。任务名本身也可能是“拒绝招募”之类的动作。
function decision(text: string, name: string) {
  const title = compact(name);
  if (title.length < 2) return;
  let last: 'refused' | 'done' | 'unfinished' | 'accepted' | undefined;
  for (const raw of text.split(/[。！!；;\n]|(?<=[?？])/)) {
    if (!raw.includes(name) || hypothetical.test(raw) || /[“「『"](?:如果|假如|你要|你可以)/.test(raw)) continue;
    const part = compact(raw).replaceAll(title, '●');
    for (const clause of part.split(/[,，]|(?:但是|然而|不过)/)) {
      if (!clause.includes('●') || /并未|没有|未能|没能|并非|并不|不要|可以|只要|完成后|拒绝后/.test(clause)) continue;
      if (/(?:你|我|主角)(?:已|已经|正式|明确|当场|选择)?(?:拒绝|谢绝|拒绝接取)了?(?:该|这项|这份)?(?:支线|隐藏)?(?:任务|委托)?:?●$|(?:任务|委托):?●:?(?:已)?拒绝$/.test(clause)) last = 'refused';
      else if (/(?:你|我|主角)(?:改口|最终|已|已经|正式)?(?:接取|接受|接下|承接)了?(?:支线|隐藏)?(?:任务|委托)?[:]?●|●[:]?已接取/.test(clause)) last = 'accepted';
      else if (/(?:任务|委托|主线|支线)[:]?●[:]?((?:尚|仍|暂)?未完成|未达成|未通过验收)$/.test(clause)) last = 'unfinished';
      else if (/(?:任务|委托|主线|支线):?●:?已(?:全部|正式|最终|圆满)?(?:完成|达成|结算成功)$|(?:你|我|主角)(?:已|已经|终于)?完成了?(?:主线|支线|隐藏)?(?:任务|委托):?●$|(?:任务|委托)已?(?:完成|达成):●$/.test(clause)) last = 'done';
    }
  }
  return last;
}

// 只检查本轮新写的判断。不把“某人证实”前的“未、不能”或转折后的另一件事漏掉。
const unsure = /只当(?:作|是)?|只以为|只是?猜|说不准|不敢断定|不能确定|并不确定|不敢肯定|没(?:有)?看清|没(?:有)?亲眼|不清楚|没多(?:嘴)?问|只是听说|未能证实/;
const certainty = /证实|确认|查实|坐实|证明确系/;
const denial = /(?:未能|尚未|仍未|暂未|未|并未|没有|无法|不能|有待|还没|未经|难以)(?:得到|获得|被)?(?:证实|确认|查实|坐实)/;
function witnessCheck(progress: string, previous: string, text: string) {
  const claims = progress.split(/[，,。；;\n]|(?:但是|然而|不过|但|却)/);
  for (const claim of claims) {
    if (claim.length < 4 || previous.includes(claim) || !certainty.test(claim) ||
        denial.test(claim) || /[否不没未无待疑?？]|可能|推测|猜测|据说|有望/.test(claim.split(certainty)[0])) continue;
    const [source, fact] = claim.split(certainty);
    if (fact.length >= 3) {
      // 同句可能先说“未证实”，再由后续调查确认。只比较同一事实的最后一条明确表态。
      const topic = fact.slice(0, 8);
      const latest = text.split(/[，,。；;\n]|(?:但|却)/).reverse().find(line =>
        !hypothetical.test(line) && line.includes(topic) && certainty.test(line));
      if (latest && denial.test(latest)) return '正文仍标为未证实，进度写作已确认，请核对证据';
    }
    const who = source.replace(/(?:已经|已|当面|亲口|亲自|明确|最终|出面)+$/, '');
    if (!/^[\p{Script=Han}]{2,10}$/u.test(who) || !fact || !unsure.test(text)) continue;
    // 可用“车匠”对应“西棚车匠”。只匹配说话人位置，不把话中的第三人认成作证者。
    const alias = who.slice(-2);
    if (!text.includes(alias) || /^(?:情况|证据|消息|线索|调查|结果|已经|对方)$/.test(alias)) continue;
    const dialogue = new RegExp(alias + '[^。；！？“”「」\\n]{0,90}?(?:道|说|答|解释|表示|补充|直言|承认|[:：])[了着]?[:：]?\\s*[“「"]([^”」"\\n]{1,480})[”」"]', 'gu');
    const quotes = [...text.matchAll(dialogue)].map(m => m[1]);
    if (quotes.some(q => unsure.test(q)) && !quotes.some(q => /亲眼(?:看见|见到)|我能证明|我可以证明|我确定|我亲自|确实见过/.test(q)))
      return who + '的说法带有保留，任务进度写作证实，请区分亲见和推测';
  }
}

// 只读比较结算前后快照，同名物品拆堆、重新编号不改变合计。核对提示不参与放行或扣账。
export function consistencyChecks(before: Snapshot, after: Snapshot, data: Record<string, unknown>, narrative: string) {
  if (!narrative || before.worldName !== after.worldName) return [];
  const text = narrative.split(/<(?:UpdateVariable|state|choices|dnd-check|options)\b/i, 1)[0];
  const checks = new Set<string>();
  if (data.背包 && /还|递|交|送|赠|收下|接过/.test(text)) {
    const totals = (s: Snapshot) => {
      const counts = new Map<string, number>();
      for (const it of s.items) counts.set(it.name, (counts.get(it.name) ?? 0) + it.quantity);
      return counts;
    };
    const oldCounts = totals(before), newCounts = totals(after);
    for (const item of before.items) {
      if (item.quantity <= 0 || !item.name) continue;
      const qty = newCounts.get(item.name) ?? 0;
      if (qty <= 0 || qty < (oldCounts.get(item.name) ?? 0) || !confirmedHandover(data, item.id, text)) continue;
      checks.add('背包核对 · 正文提到交出「' + item.name.slice(0, 26) + '」，结算后仍有 ' + qty + ' 件，请核对去向与数量');
    }
  }
  const old = new Map(before.tasks.map(t => [t.id, t]));
  const archived = new Set(before.archivedTasks.map(t => t.id));
  const current = [...after.tasks, ...after.archivedTasks.filter(t => !archived.has(t.id))];
  for (const task of current) {
    const prior = old.get(task.id);
    if (!task.name || task.frozenAt != null || (task.worldName && task.worldName !== after.worldName)) continue;
    const label = '任务核对 · 「' + task.name.slice(0, 22) + '」';
    const fact = decision(text, task.name);
    const done = /^(?:已)?(?:完成|达成|成功)$/.test(task.status);
    const active = !isTerminalTaskStatus(task.status);
    if (fact === 'refused' && task.kind !== '主线' && !task.prof && !task.locked && (active || done))
      checks.add(label + '正文明确拒绝，任务仍为' + task.status + '，请核对接取记录');
    if (fact === 'done' && !done) checks.add(label + '正文标明任务完成，结算后仍为' + task.status);
    if (fact === 'unfinished' && done) checks.add(label + '正文标明尚未完成，任务已按完成结算');
    if (task.progress && task.progress !== prior?.progress) {
      const warning = witnessCheck(task.progress, prior?.progress ?? '', text);
      if (warning) checks.add(label + warning);
    }
  }
  return [...checks];
}
