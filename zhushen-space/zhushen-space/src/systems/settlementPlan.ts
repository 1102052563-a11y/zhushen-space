import { useMisc, type ArchivedTask, type MiscTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { normalizeTier, realmFromLevel, TIERS } from './derivedStats';
import { questRings } from './questRings';
import { isSuccessSettleStatus } from './questGuard';
import { isHomeWorld, sameWorld } from './worldScope';
import { currentSourceJournal, sameSourceWorld as sameRoot, type WorldSourceEntry } from './worldSource';

export interface SettlementInputs {
  worldName: string;
  lastWorldSettleAt: number;
  archivedTasks: readonly ArchivedTask[];
  tasks: readonly MiscTask[];
}

function visitFilter(world: string, boundary: number) {
  const records = useWorldRecord.getState();
  const current = records.getActive();
  const visit = current && sameRoot(current.name, world) ? current : undefined;
  const entered = visit?.entryTimestamp || 0;
  const previous = records.records.reduce((end, r) =>
    r.status === 'left' && sameRoot(r.name, world) ? Math.max(end, r.departureTimestamp || 0) : end, 0);
  const since = Math.max(boundary || 0, entered, previous);
  // 继承入场时，解封的未完成任务保留原接取时间。已归档任务仍只看本次完成时间。
  const inherited = visit?.fromInstance && records.getById(visit.fromInstance);
  return (task: MiscTask, settledAt?: number) => {
    const name = task.worldName?.trim();
    if (name && (isHomeWorld(name) || !sameRoot(name, world))) return false;
    const at = settledAt ?? task.addedAt;
    if (!since || at > since) return true;
    // 同毫秒入场和建档。MVU 同楼完成时 addedAt 至少为边界 + 1。
    if (at === since && (settledAt == null || task.addedAt > since)) return true;
    // 正式结算离场时，已达成的环已参与评分。重新解封不重复发奖，之后完成归档仍按本次完成时间计入。
    if (settledAt == null && inherited && inherited.departureMessageId == null && name && sameWorld(name, inherited.name) &&
        at >= (inherited.entryTimestamp || 0) && at <= (inherited.departureTimestamp || 0)) return true;
    // 没有行程记录的早期存档会在换地点时误刷边界。仅兼容地点别名，不能让同名旧档绕过时间检查。
    return !visit && !previous && /[·/、]/.test(world) &&
      (name ? !sameWorld(name, world) : settledAt == null);
  };
}

export function visitTasks({ worldName, lastWorldSettleAt, archivedTasks, tasks }: SettlementInputs) {
  const cur = worldName?.trim();
  if (!cur || isHomeWorld(cur)) return [];
  const inVisit = visitFilter(cur, lastWorldSettleAt);
  // 导入的旧档可能同时留有进行中的副本和已结案的同编号记录，优先本次最新结案。
  const unique = new Map<string, MiscTask>();
  const key = (t:MiscTask) => t.id + '\n' + t.name;
  for (const t of tasks) {
    if (t.frozenAt != null || t.frozenByRecord || !inVisit(t)) continue;
    const prev = unique.get(key(t));
    if (!prev || (!settlementComplete(prev) && settlementComplete(t))) unique.set(key(t),t);
  }
  for (const t of archivedTasks) {
    const prev = unique.get(key(t));
    if (inVisit(t, t.settledAt) && (!prev || !('settledAt' in prev) || Number(prev.settledAt) < t.settledAt)) unique.set(key(t),t);
  }
  return [...unique.values()];
}

export const settlementFailed = (t: MiscTask) => /失败|放弃|作废|取消/.test(t.status ?? '');
export function settlementComplete(task: MiscTask) {
  if (task.awaitingNextRing || settlementFailed(task)) return false;
  const finished = isSuccessSettleStatus(task.status) && !/未达成|未成功/.test(task.status);
  const required = questRings(task).filter(r => !r.optional);
  if (!required.length) return finished;
  // 旧版原生归档可保留未同步的首环状态，已确认的单环终态仍然有效。
  if (finished && !task.mvuChain && required.length === 1 && required[0].status !== 'skipped') return true;
  return required.some(r => r.status === 'done') && required.every(r => r.status === 'done' || r.status === 'skipped');
}

const grades = ['E','D','C','B','A','S','SS','SSS'] as const;
type Grade = typeof grades[number];
type Currency = '乐园币' | '灵魂钱币';
export type TaskReward = { taskId: string; taskName: string; ring?: number; reward: string };
export interface SettlementPlan {
  worldName: string;
  worldTier: string;
  playerTier: string;
  worldSource: number;
  mainDone: number;
  sideDone: number;
  hiddenDone: number;
  failed: number;
  complete: boolean;
  forced: boolean;
  tasks: MiscTask[];
  scores: { main: number | null; source: number; side: number | null; special: number | null };
  score: number;
  grade: Grade;
  base: number;
  multiplier: number;
  currency: Currency;
  amount: number;
  encounterAmount: number;
  attrPoints: number;
  realAttrPoints: number;
  skillPoints: number;
  goldSkillPoints: number;
  potential: number;
  levels: number;
  brandLevels: number;
  chest: string;
  crystal: { size: '小'|'中'|'大'; qty: number } | null;
  medal: boolean;
  promises: TaskReward[];
}

const gradeScores: Record<Grade, number> = { E:0, D:30, C:50, B:65, A:80, S:88, SS:94, SSS:100 };
const bases = [1000, 3500, 10000, 20000, 40000, 100, 500, 2000, 10000, 25000, 60000, 150000, 400000, 1000000];
const multipliers = [0, 0.5, 1, 1.3, 1.6, 2, 2.5, 3];
// 原奖励区间取中值，半点进一。升级附加点、任务约定和已领抵扣均由各自的入账逻辑处理。
const growth = [0, 2, 4, 8, 13, 18, 23, 28];
const gold = [0, 0, 0, 0, 2, 3, 4, 7];
const potential = [0, 2, 3, 5, 9, 13, 17, 23];
const levels = [0, 1, 1, 2, 2, 3, 3, 3];
const chests = ['', '残缺级','寻常级','精良级','稀有级','史诗级','史诗级','传说级'];
const tenth = (value: number) => Math.round(value * 10) / 10;
const average = (values: number[]) => values.length ? tenth(values.reduce((n,v) => n + v, 0) / values.length) : null;
function scoreOf(rating?: string) {
  const value = String(rating ?? '').trim().toUpperCase().replace(/级$/, '');
  return Object.hasOwn(gradeScores, value) ? gradeScores[value as Grade] : undefined;
}

function taskScore(task: MiscTask) {
  const required = questRings(task).filter(r => !r.optional && r.status !== 'skipped');
  const fallback = scoreOf(task.rating) ?? gradeScores.B;
  if (!required.length) return settlementComplete(task) ? fallback : 0;
  const cleared = settlementComplete(task);
  return average(required.map(r => r.status === 'done' ? scoreOf(r.rating) ?? fallback : cleared ? fallback : 0))!;
}

export function taskPromises(task: MiscTask): TaskReward[] {
  const rings = questRings(task);
  const id = { taskId: task.id, taskName: task.name };
  const valid = (s?: string) => typeof s === 'string' && !!s.trim() && !/^(?:无|暂无|无奖励|无额外奖励|待定|—|-)$/.test(s.trim());
  const complete = settlementComplete(task);
  // 兼容旧版已归档的单环任务，只有整条明确完成时才可兑现仍显示 active 的唯一必选环。
  const legacySingle = complete && !task.mvuChain && rings.length === 1 && !rings[0].optional;
  const rewards = rings.filter(r => (r.status === 'done' || legacySingle && r.status === 'active') && valid(r.reward))
    .map(r => ({ ...id, ring:r.idx, reward:r.reward!.trim() }));
  // 旧版把活动环奖励同步到任务顶层。只去掉镜像，两个独立环约定同额奖励仍分别保留。
  const key = (s?: string) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').replace(/[。；;，,]+$/, '');
  const line = task.contractReward || task.reward;
  if (complete && valid(line) && !rings.some(r => key(r.reward) === key(line)))
    return [...rewards, { ...id, reward: line.trim() }];
  return rewards;
}

export interface PlanFacts {
  worldName: string;
  worldTier: string;
  playerTier: string;
  worldSource: number;
  tasks: MiscTask[];
  journal?: readonly WorldSourceEntry[];
  forced?: boolean;
}

export function calculateSettlementPlan(facts: PlanFacts): SettlementPlan {
  const { tasks, worldName, worldTier, playerTier } = facts;
  const worldSource = Number.isFinite(facts.worldSource) ? Math.max(0, facts.worldSource) : 0;
  const mains = tasks.filter(t => t.kind === '主线');
  const extras = tasks.filter(t => t.kind !== '主线');
  const completed = extras.filter(settlementComplete);
  const mainDone = mains.filter(settlementComplete).length;
  const hiddenDone = completed.filter(t => t.hiddenQuest).length;
  const sideDone = completed.length - hiddenDone;
  const complete = mainDone > 0 && mainDone === mains.length;
  const forced = !complete && facts.forced === true;
  const failed = tasks.filter(settlementFailed).length;
  const paid = !forced && complete;
  const tier = (s: string) => Math.max(1, TIERS.findIndex(name => name === normalizeTier(s)) + 1);
  const player = tier(playerTier);
  const currency: Currency = player >= 6 ? '灵魂钱币' : '乐园币';
  const source = worldSource <= 0 ? 0 : worldSource < 30 ? 30 : worldSource < 55 ? 50 :
    worldSource < 80 ? 65 : worldSource < 100 ? 80 : worldSource < 120 ? 88 : worldSource < 145 ? 94 : 100;
  const specials = tasks.flatMap(t => questRings(t).filter(r => r.optional && r.status === 'done')
    .map(r => scoreOf(r.rating) ?? gradeScores.S));
  let encounterAmount = 0;
  const seen = new Set<string>();
  for (const event of facts.journal ?? []) {
    if (!event.key || seen.has(event.key)) continue;
    seen.add(event.key);
    if (event.kind === '战斗') {
      if (event.rank === '头目' && event.amount > 0) specials.push(gradeScores.S);
      const unpaid = event.unpaidCurrency;
      if (paid && event.currency === currency && unpaid && Number.isSafeInteger(unpaid) && unpaid > 0 &&
          Number.isSafeInteger(encounterAmount + unpaid)) encounterAmount += unpaid;
    }
    if (event.kind === '探索' && event.amount >= 3) specials.push(event.amount >= 10 ? gradeScores.SSS : gradeScores.A);
  }
  const scores = { main: average(mains.map(taskScore)), source, side: average(extras.map(taskScore)), special: average(specials) };
  const weights = { main: 40, source: 35, side: 15, special: 10 };
  let total = 0, weight = 0;
  for (const key of Object.keys(weights) as (keyof typeof weights)[]) {
    const value = scores[key];
    if (value == null) continue;
    total += value * weights[key];
    weight += weights[key];
  }
  const score = tenth(total / weight);
  const index = !paid ? 0 : score < 45 ? 1 : score < 60 ? 2 : score < 75 ? 3 : score < 85 ? 4 : score < 92 ? 5 : score < 97 ? 6 : 7;
  const base = bases[player - 1], multiplier = multipliers[index];
  const cap = Math.min(player, normalizeTier(worldTier) ? tier(worldTier) : player);
  const chest = chests[Math.min(index, cap === 1 ? 4 : cap <= 3 ? 5 : 7)];
  const crystal: SettlementPlan['crystal'] = index < 4 ? null : {
    size: index === 7 ? '大' : index === 6 ? '中' : '小', qty: index === 5 ? 2 : 1,
  };
  return { worldName, worldTier, playerTier, worldSource, mainDone, sideDone, hiddenDone, failed, complete, forced,
    tasks, scores, score, grade: grades[index], base, multiplier, currency, amount: Math.round(base * multiplier),
    encounterAmount, attrPoints: player < 4 ? growth[index] : 0, realAttrPoints: player >= 4 ? growth[index] : 0,
    skillPoints: growth[index], goldSkillPoints: gold[index], potential: potential[index], levels: levels[index],
    brandLevels: index >= 5 ? 2 : index >= 3 ? 1 : 0, chest, crystal, medal: index === 7,
    promises: forced ? [] : tasks.flatMap(taskPromises) };
}

export function buildSettlementPlan(forced = false): SettlementPlan {
  const world = useMisc.getState(), profile = usePlayer.getState().profile;
  return calculateSettlementPlan({
    worldName: world.worldName, worldTier: world.worldTier, worldSource: profile.worldSource ?? 0,
    playerTier: normalizeTier(profile.tier) || realmFromLevel(profile.level), tasks: visitTasks(world),
    journal: currentSourceJournal(), forced,
  });
}
