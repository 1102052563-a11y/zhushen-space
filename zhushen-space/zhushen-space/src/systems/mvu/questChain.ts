import type { MiscTask, QuestRing } from '../../store/miscStore';
import { cnNum } from '../calendar';
import { sameWorld } from '../worldScope';

export function hiddenQuestType(kind: unknown) {
  return kind === '隐藏' || kind === '隐藏任务';
}

export const questNameKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function sideQuestNames(world: string, boundary: number, tasks: MiscTask[],
  archive: (MiscTask & {settledAt: number})[]) {
  const local = (t: MiscTask) => t.kind !== '主线' && !t.prof && !t.frozenAt && !t.frozenByRecord &&
    (!t.worldName || sameWorld(t.worldName, world));
  return new Set([...tasks.filter(local), ...archive.filter(t => local(t) &&
    (!boundary || Math.max(t.settledAt, t.addedAt) > boundary))].map(t => questNameKey(t.name)));
}

// 只补写本次提交明确交接的相邻一环。单独的「已完成」、目标预告和旧进度都不算回执。
const hypothetical = /尚未|仍未|未能|未完成|未达成|未通过|未验收|并未|没有|未获|失败|一半|部分完成|示例|举例|例如|譬如|假设|如果|若|一旦|打算|预计|计划|预告|准备|将会|[?？]/;
const transition = /(?:^|[，,。；;：:])第([零一二两三四五六七八九十\d]+)环(?:已经|已)?(?:(?:点收|验收|审核)通过|完成|达成|通过)[，,。；;]?(?:已)?(?:进入|进|转入|开启|激活|解锁)第([零一二两三四五六七八九十\d]+)环(?=$|[，,。；;：:])/;

// 有的回包只写了当环 done 和总结，必须另有同一环的明确完成进度，不能仅凭一个状态改动验收。
export function confirmsRingSummary(idx: number, progress: string, summary: string) {
  if (summary.trim().length < 4 || hypothetical.test(progress + summary)) return false;
  return [...progress.normalize('NFKC').replace(/\s+/g, '').matchAll(
    /(?:^|[，,。；;：:])第([零一二两三四五六七八九十\d]+)环[^，,。；;：:未]{0,10}?(?:完成|达成|验收通过)(?=$|[，,。；;：:—])/g,
  )].some(match => cnNum(match[1]) === idx);
}

export function confirmsHandoff(current: number, progress: string, summary: string): boolean {
  if (!progress || hypothetical.test(progress + summary)) return false;
  const match = transition.exec(progress.normalize('NFKC').replace(/\s+/g, ''));
  if (!match || cnNum(match[1]) !== current || cnNum(match[2]) !== current + 1) return false;
  return /(?:验收|点收|审核|核验)(?:已)?通过|(?:已|成功)(?:交付|上交|移交|签收|点收|验收|核销|确认交接)/.test(progress + summary) ||
    /^(?:已经|已)(?:完成|达成|通过)[，,。；;：:、].+/.test(summary);
}

// 仅有一个已公开环并不代表有续篇。旧档没有明确待续信号时仍沿用原结算口径。
export function pendingHandoff(progress: string, idx: number): boolean {
  if (hypothetical.test(progress.replace(/(?:下一环|下环)尚未(?:发布|开启|解锁|公布|揭晓)/g, ''))) return false;
  const normalized = progress.normalize('NFKC').replace(/\s+/g, '');
  const match = transition.exec(normalized);
  return !!(match && cnNum(match[1]) === idx && cnNum(match[2]) === idx + 1) ||
    /(?:待|等待|等候)(?:发布|揭晓|开启|解锁|接取|公布)?(?:下一环|下环|后续任务)|(?:下一环|下环)(?:待|尚待|即将|尚未)(?:发布|开启|解锁|公布|揭晓)|主线未完待续/.test(normalized);
}

export function oldFirstRing(task: MiscTask): QuestRing {
  return { idx: 1, status: 'active', goal: task.desc || task.name, reward: task.reward, penalty: task.penalty,
    startTime: task.startTime, endTime: task.endTime };
}

export function mandatoryCleared(rings: QuestRing[]) {
  return rings.some(r => !r.optional) && rings.every(r => r.optional || r.status === 'done' || r.status === 'skipped');
}

// 刚建档就验收首环的回执也可能把末尾的贪婪环一并开启。让玩家先选择，保留已验收的主线。
export function markMainChain(task: MiscTask) {
  if (task.kind !== '主线' || task.prof || !task.rings || task.rings.length < 2) return;
  task.mvuChain = true;
  if (mandatoryCleared(task.rings) && task.rings.some(r => r.optional && r.status === 'active')) {
    task.rings = task.rings.map(r => r.optional && r.status === 'active' ? { ...r, status: 'planned' } : r);
    task.currentRing = undefined;
  }
}
