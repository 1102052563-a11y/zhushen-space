import { row, type Data } from './nativePatch';
import { pendingHandoff } from './questChain';
import { isCosmosTaskCopy } from '../cosmosQuest';

// 个别模型按“剩余分环”编号，从 0 开始重写验收。只有当前环和紧邻后环
// 都已公开、顶层验收与下标回执一致时，才把这组更新折叠到完成本环。
export function normalizeRingReceipt(ops: unknown[], visible: Data, repairs: string[]) {
  const result = ops.slice();
  for (const [id, value] of Object.entries(row(visible.任务))) {
    const t = row(value), n = Number(t.当前环);
    if (!/^T_\d+$/.test(id) || t.类型 !== '主线' || t._锁定 || t._职业任务 ||
        !Number.isSafeInteger(n) || n < 2 || !Array.isArray(t.分环)) continue;
    const rings = t.分环.map(row);
    if (rings[n-1]?.状态 !== 'active' || rings[n-1]?.序号 !== n || rings[n]?.状态 !== 'planned' ||
        rings[n]?.序号 !== n+1 || rings[n]?.可选 || rings[0].状态 !== 'done') continue;
    const prefix = '/任务/' + id + '/';
    const fields = new Map<string,number>();
    let conflict = false;
    ops.forEach((entry,i) => {
      const op = row(entry);
      if (typeof op.path !== 'string' || !op.path.startsWith(prefix)) return;
      const key = op.path.slice(prefix.length);
      if (op.op !== 'replace' || fields.has(key) || (key.startsWith('分环') && !/^分环\/(0\/(状态|评级|总结)|1\/状态)$/.test(key))) conflict = true;
      fields.set(key,i);
    });
    const get = (k:string) => row(ops[fields.get(k)!]).value;
    const summary = get('本环总结'), progress = get('进度');
    if (conflict || get('当前环') !== n+1 || get('完成本环') !== false || get('分环/0/状态') !== 'done' ||
        get('分环/1/状态') !== 'active' || typeof summary !== 'string' || summary.trim().length < 4 ||
        typeof progress !== 'string' || progress === t.进度 || !pendingHandoff(progress, n) || !/第.+环已完成/.test(progress) ||
        (fields.has('分环/0/评级') && get('分环/0/评级') !== get('本环评级')) ||
        (fields.has('分环/0/总结') && typeof get('分环/0/总结') !== 'string')) continue;
    for (const [key,i] of fields) {
      if (key === '完成本环') result[i] = { ...row(ops[i]), value:true };
      if (key.startsWith('分环/')) result[i] = { ...row(ops[i]), path:prefix + key.replace(/^分环\/(\d)/, (_,j) => '分环/' + (n-1+Number(j))) };
    }
    repairs.push(id + ' 已按明确交接的环号校正相对序号，保留旧环回执');
  }
  return result;
}

const compact = (s: string) => s.normalize('NFKC').replace(/[\s【】《》「」『』“”"‘’\[\]*:]/g, '');
const pending = /^(?:(?:隐藏|支线)?(?:任务|委托))?(?:(?:尚未|还未|暂未|未|待|可)(?:正式)?(?:接取|接受|承接|接单|接下|领取任务|解锁|触发|发布)|待选择|待确认|已?拒绝|已撤销|预告|仅发现线索)/;
const explicit = /(?:拒绝|谢绝|放弃接取|暂不接受|不接受|是否接受|是否接取|要不要接下|尚未接取|尚未接受|未接取|未接受|待接取|可接取|已撤销|尚未发布|预告|传闻)|((?:已|正式|成功|选择|确认|改口|决定|我|你)(?:接取|接受|接下|承接)|接下了|接取了|接受了|承接了)/g;
const link = /^(?:了|该|这|那|份|个|项|条|本|新|的|是|状态|目前|已|尚|暂|支线|隐藏|任务|委托|,)*$/;

// 仅看紧挨任务名的决定。先遮掉标题，避免把《拒绝招募》本身识别成拒绝操作。
function decision(text: string, name: string): boolean | undefined {
  if (!name || !text.includes(name)) return;
  let result: boolean | undefined;
  for (const line of text.replaceAll(name, '○').split(/[。!?；;\n]/)) {
    if (!line.includes('○')) continue;
    for (const hit of line.matchAll(explicit)) {
      const before = line.slice(0, hit.index), after = line.slice(hit.index + hit[0].length);
      const left = before.lastIndexOf('○'), right = after.indexOf('○');
      const gap = before.slice(left + 1);
      const suffix = left >= 0 && link.test(gap) && (!gap.includes(',') || !after || after.startsWith(','));
      if (!suffix && (right < 0 || !link.test(after.slice(0, right)))) continue;
      if (/(?:如果|假如|假设|可能|还没|没有|并未|尚未|未能|不曾|没|未|听说|传闻|预告|回忆中)(?:你|我)?$/.test(before)) continue;
      result = !!hit[1];
    }
  }
  return result;
}

export function acceptedQuest(story: string, name: string) {
  return decision(compact(story), compact(name)) === true;
}

// 只补一个遗漏的布尔标记。必须同时有本次进度、实名验收公告、明确成果和原定相邻目标。
// 不从普通叙述猜测达标，也不用引号中的假设、行动指令或回忆代替任务回执。
function recoverHandoffs(old: Data, tasks: Data, story: string, repairs: string[]) {
  if (!story.includes('已开启') || !story.includes('已完成')) return;
  const lines = story.replaceAll('**', '').split(/\r?\n/).map(s => s.trim());
  const uncertain = /示例|预告|回忆|假如|如果|尚未|未能|未完成|未达成|未通过|失败|仍缺|未验收|[?？]/;
  for (const [id, value] of Object.entries(old)) {
    const prior = row(value), next = row(tasks[id]);
    if (prior.类型 !== '主线' || prior._锁定 || prior._职业任务 || !prior.名称 ||
        next.完成本环 !== false || next.状态 !== prior.状态 || next.名称 !== prior.名称 ||
        !next.进度 || prior.进度 === next.进度 || typeof next.进度 !== 'string' ||
        uncertain.test(next.进度 + String(next.本环总结 || '')) || !Array.isArray(prior.分环)) continue;
    const n = Number(prior.当前环);
    const current = row(prior.分环[n - 1]), following = row(prior.分环[n]);
    if (current.状态 !== 'active' || following.状态 !== 'planned' || following.可选 ||
        following.序号 !== n + 1 || !following.目标) continue;
    const title = '主线《' + prior.名称 + '》第' + n + '环已完成';
    const receipts = lines.filter(line => line.startsWith(title));
    if (receipts.length !== 1 || uncertain.test(receipts[0])) continue;
    const match = /^[：:]\s*([^。！？\n]{4,160})。\s*第(\d+)环已开启[：:]\s*(.+)$/.exec(receipts[0].slice(title.length));
    if (!match || Number(match[2]) !== n + 1 || !match[3].includes(String(following.目标))) continue;
    next.完成本环 = true;
    repairs.push(id + ' 已按本轮实名验收公告和原定目标补记完成本环');
  }
}

// 保留 checkAction 已有的整组拦截。这里只在审核通过后处理工作副本，绝不移除已有任务。
export function filterQuestReceipts(before: Data, after: Data, input: string, story: string, repairs: string[]) {
  const old = row(before.任务), tasks = row(after.任务);
  recoverHandoffs(old, tasks, story, repairs);
  const fresh = Object.keys(tasks).filter(key => !Object.hasOwn(old, key));
  const additions = Array.isArray(after.新增任务) ? after.新增任务 : [];
  if (!fresh.length && !additions.length) return;
  const action = compact(input.split(/\n(?:【(?:本轮判定|检定|行动检定|系统盲骰|D20|骰点)|<dice\b)/i)[0]);
  const narrative = compact(story);
  // 世界选择卡的支线栏仅供预览。入场时，模型可能将尚未出现的候选任务和主线一起提交。
  const previews = /^【进入世界[：:]/.test(input.trimStart()) && /(?:^|\n)支线任务[：:]/.test(input);
  const optional = (q: Data) => !q._职业任务 && !/主线|强制|职业|紧急/.test(String(q.类型 ?? '') + String(q.状态 ?? ''));
  const names = new Set([...additions, ...fresh.map(k => tasks[k])].map(row).filter(optional).map(q => q.名称));
  const singleRefusal = names.size === 1 && /^(?:我|我决定)?(?:拒绝|谢绝)(?:这|那|该)?(?:份|个|项|条)?(?:隐藏|支线)?(?:任务|委托)(?:[,。!]|$)/.test(action)
    && !/(?:接受|接下|承接|接取)/.test(action);
  function keep(item: unknown, key = '') {
    const q = row(item);
    const name = typeof q.名称 === 'string' ? q.名称 : key;
    if (isCosmosTaskCopy(name, q.描述, true)) {
      repairs.push('虚空委托由万族记录，已跳过重复任务「' + name.slice(0, 46) + '」');
      return false;
    }
    const label = compact(name);
    if (!label || !optional(q)) return true;
    if (previews && q.类型 === '支线' && !narrative.includes(label) &&
        !/(?:已接取|已接受|已承接|已接下|接受了|接下了|承接了|接取了)(?:该|这项|此)?(?:支线|委托)/.test(narrative)) {
      repairs.push('入场支线仍在预览，正文没有接取记录，未加入任务栏');
      return false;
    }
    const choice = decision(action, label);
    if (!singleRefusal && !pending.test(compact(String(q.状态 ?? ''))) &&
        choice !== false && decision(narrative, label) !== false) return true;
    const shown = action.includes(label) || narrative.includes(label);
    repairs.push('本轮未接取' + (shown ? '「' + name.slice(0, 46) + '」' : '该委托') + '，未加入任务栏');
    return false;
  }
  if (additions.length) after.新增任务 = additions.filter(item => keep(item));
  for (const key of fresh) if (!keep(tasks[key], key)) delete tasks[key];
}
