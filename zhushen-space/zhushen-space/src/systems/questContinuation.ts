import type { MiscTask, QuestRing, useMisc } from '../store/miscStore';
import { cnNum } from './calendar';
import { compareWorldTimes } from './evoGuard';
import { parseQuestCommand } from './questCommands';
import { gateRingAdvance, isTerminalTaskStatus } from './questGuard';
import { isHomeWorld, sameWorld } from './worldScope';

type Misc = ReturnType<typeof useMisc.getState>;
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const stamp = /^(?:\d{1,4}年(?:0?[1-9]|1[0-2])月(?:0?[1-9]|[12]\d|3[01])日|第[一二两三四五六七八九十\d]+[日天])\s*(?:[01]?\d|2[0-3])[:：][0-5]\d(?!\d)/;
const heading = /^主线任务[（(]第([一二两三四五六七八九十\d]+)环(?:[·・，,、]([^）)]+))?[）)]\s*[：:]\s*(.+)$/;

// 只有同一份正式任务公告中的环号、标题、目标、上一环验收和绝对时限可补入路线图。
// 旧环的奖励不复制到新环，进度中的奖励预览也不触发任何发放。
function issuedRing(narrative: string, progress: string, task: MiscTask, recovering = false): QuestRing | undefined {
  const issued = /^主线(?:任务)?第([一二两三四五六七八九十\d]+)环「([^」\n]+)」已(?:由(?:烙印|乐园|系统))?(?:正式)?(?:发布|开启|下达)(?:[：:，,。；;]|$)/.exec(progress.trim());
  if (!issued || /预告|预览|尚未发布|暂未发布|模拟发布/.test(progress)) return;
  const idx = cnNum(issued[1]);
  if (!(idx >= 2 && idx <= 12)) return;
  const lines = narrative.split(/\r?\n/).map(s => s.replace(/\*\*/g, '').replace(/^[\s>]+/, '').trim()).filter(Boolean);
  const headers = lines.flatMap((s, i) => /^主线任务[（(]/.test(s) ? [i] : []);
  if (!headers.length || headers.length > 2) return;
  const start = headers.at(-1)!;
  const header = heading.exec(lines[start]);
  if (!header || cnNum(header[1]) !== idx || header[3] !== issued[2]) return;
  // 两张卡之间可能有长段对白。只看各自的公告引导语，不能按叙事长短猜测是否属于这次发布。
  const lead = (i: number) => lines.slice(Math.max(0, i - 2), i).join('\n');
  if (headers.some(i => /预告|预览|假设|假如|示例|模拟|即将|尚未/.test(lead(i)))) return;
  const previous = task.rings?.find(r => r.idx === idx - 1);
  if (!previous) return;
  if (headers.length === 2) {
    // 连续两张卡分别写验收和发布。旧环总结通常只写已经做完的事，直接核对落库的原环标题。
    const old = heading.exec(lines[headers[0]]);
    if (!old || cnNum(old[1]) !== idx - 1 ||
        !/^已(?:验收)?(?:完成|达成|通过)$/.test(old[2] ?? '') ||
        !/^(?:已)?(?:正式)?(?:开启|发布|下达)$/.test(header[2] ?? '') ||
        !previous.goal.startsWith('「' + old[3] + '」')) return;
  } else {
    const accepted = /第([一二两三四五六七八九十\d]+)环(?:「[^」]+」)?已(?:验收)?(?:完成|达成|通过)/.exec(header[2] || lead(start));
    if (!accepted || cnNum(accepted[1]) !== idx - 1 ||
        (recovering && !previous.summary?.includes('「' + header[3] + '」'))) return;
  }
  const card: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^(?:【.*任务.*】|(?:主线|支线|隐藏)任务[（(:：]|世界之源\s*[：:])/.test(line)) break;
    card.push(line);
  }
  const goals = card.filter(s => /^任务目标\s*[：:]/.test(s));
  const limits = card.filter(s => /^任务期限\s*[：:]/.test(s));
  if (goals.length !== 1 || limits.length !== 1) return;
  const goal = goals[0].replace(/^任务目标\s*[：:]\s*/, '');
  const deadline = limits[0].replace(/^任务期限\s*[：:]\s*/, '');
  const endTime = stamp.exec(deadline)?.[0];
  const startTime = stamp.exec(deadline.split('自')[1] ?? '')?.[0];
  const claimed = stamp.exec(progress.split(/(?:期限|截止时间)\s*[：:]?\s*/)[1] ?? '')?.[0];
  if (!goal || !endTime || !claimed || compact(endTime) !== compact(claimed) ||
      (startTime && compareWorldTimes(startTime, endTime) !== 'forward')) return;
  return { idx, status: 'active', goal: '「' + header[3] + '」' + goal, endTime, ...(startTime ? { startTime } : {}) };
}

// 常规任务可能逐环发布。只认同一任务的推进和进度，不从历史 progress 猜测，也不改已有计划或玩家锁定的任务。
export function publishedContinuation(m: Misc, lines: string[], narrative?: string) {
  if (!narrative || !m.turnCount || !m.worldName || isHomeWorld(m.worldName) ||
      !/主线任务[（(]/.test(narrative) || !lines.some(s => /^ringAdvance\s*\(/i.test(s))) return;
  const commands = lines.map(parseQuestCommand);
  const progress = commands.filter(c => c?.op === 'add' && typeof c.data.progress === 'string' && /主线(?:任务)?第/.test(c.data.progress));
  const update = progress[0];
  if (!update || progress.length !== 1) return;
  const task = m.tasks.find(t => t.id === update.id);
  if (!task || task.kind !== '主线' || task.locked || task.prof || isTerminalTaskStatus(task.status) ||
      !sameWorld(task.worldName, m.worldName) || !task.rings?.length) return;
  const advance = commands.find(c => c?.id === task.id && c.op === 'ringAdvance');
  if (!advance || gateRingAdvance(task, { summary: String(advance.data.summary ?? ''),
    evidence: String(advance.data.evidence ?? '') }, narrative)) return;
  const ring = issuedRing(narrative, String(update.data.progress), task);
  if (!ring?.endTime) return;
  const previous = task.rings.find(r => r.idx === ring.idx - 1);
  if (!previous || previous.optional || task.rings.some((r, i) => r.idx !== i + 1 ||
    (r.idx < previous.idx && r.status !== 'done' && r.status !== 'skipped'))) return;
  // 旧公告重放不应把已补上的环再次验收，也不能用旧进度覆盖玩家后来的行动。
  const added = task.rings.find(r => r.idx === ring.idx);
  if (previous.status === 'done' && added?.goal === ring.goal && added.endTime === ring.endTime)
    return { id: task.id, ring, replay: true, duplicate: true };
  const replay = previous.status === 'done' && task.miscAdvanceTurn === m.turnCount;
  if (task.rings.at(-1) !== previous || (!replay && previous.status !== 'active') ||
      compareWorldTimes(m.worldTime, ring.endTime) !== 'forward' ||
      (task.endTime && compareWorldTimes(task.endTime, ring.endTime) === 'backward')) return;
  return { id: task.id, ring, replay };
}

function withPublishedRing(task: MiscTask, ring: QuestRing): MiscTask {
  return { ...task, rings: [...task.rings!, ring], currentRing: ring.idx, desc: ring.goal,
    endTime: ring.endTime!, ...(ring.startTime ? { startTime: ring.startTime } : {}) };
}

// 旧版已验收、漏建下一环时，只用推进当楼落库的原公告、总结、评级、进度。自动演化仅回查紧邻上一楼。
// 先把补记后的任务展示给本次杂项请求，实际写入仍与本轮任务共用事务。
export function previousPublishedTask(m: Misc, turn: number, previousStory?: () => string | undefined, sameTurn = false) {
  if (!previousStory || turn < 2 || m.turnCount !== turn || !m.worldName || isHomeWorld(m.worldName) ||
      m.settings.questEnabled === false || m.settings.questAdvanceGate === false) return;
  const mains = m.tasks.filter(t => t.kind === '主线' && sameWorld(t.worldName, m.worldName));
  const task = mains[0];
  if (mains.length !== 1 || !task || task.locked || task.prof || isTerminalTaskStatus(task.status) ||
      task.miscAdvanceTurn !== (sameTurn ? turn : turn - 1) || !task.progress || !task.rings?.length ||
      task.addedAt <= m.lastWorldSettleAt || task.rings.some((r, i) => r.idx !== i + 1)) return;
  const tail = task.rings.at(-1)!;
  const present = sameTurn && tail.status === 'active';
  const done = present ? task.rings.slice(0, -1) : task.rings;
  const last = done.at(-1);
  if (!last || last.optional || last.status !== 'done' || task.currentRing !== tail.idx || !last.summary || !last.rating ||
      done.some(r => r.status !== 'done' && r.status !== 'skipped')) return;
  const story = previousStory();
  if (!story) return;
  const ring = issuedRing(story, task.progress, task, true);
  if (!ring?.endTime || ring.idx !== last.idx + 1 ||
      compareWorldTimes(m.worldTime, ring.endTime) !== 'forward' ||
      (task.endTime && compareWorldTimes(task.endTime, ring.endTime) === 'backward')) return;
  if (present) {
    if (tail.goal !== ring.goal || tail.endTime !== ring.endTime) return;
    return { story, task, sameTurn, present };
  }
  return { story, task: withPublishedRing(task, ring), sameTurn, present };
}

export function appendPublishedRing(m: Misc, plan: NonNullable<ReturnType<typeof publishedContinuation>>) {
  const task = m.tasks.find(t => t.id === plan.id), { ring } = plan;
  if (!task?.rings || task.locked || task.miscAdvanceTurn !== m.turnCount || task.rings.length !== ring.idx - 1 ||
      task.rings.at(-1)?.status !== 'done') return false;
  // 仅在已验证的旧环后追加这一条。普通 updateTask 的 mergeRings 会丢弃所有新序号。
  m.editTask(task.id, withPublishedRing(task, ring));
  return true;
}
