import { useMisc, type ArchivedTask, type MiscTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { playerTeamPerkAbilities } from '../store/adventureTeamStore';
import { acceptedTask, creditedTask, countStages, mainRatingUnits, gradeRewards, isAtLeast, worldRating, settlementPerks, type Grade } from './settlementGrade';
import { useWorldRecord } from '../store/worldRecordStore';
import { normalizeTier, realmFromLevel, TIERS } from './derivedStats';
import { questRings } from './questRings';
import { isSuccessSettleStatus } from './questGuard';
import { isHomeWorld, sameWorld } from './worldScope';
import { responseFor } from './worldWill';
import { currentWorldWill, currentSourceJournal, usesMainBudget, sameSourceWorld as sameRoot, type WorldSourceEntry } from './worldSource';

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
  if (!acceptedTask(task) || task.awaitingNextRing || settlementFailed(task)) return false;
  const finished = isSuccessSettleStatus(task.status) && !/未达成|未成功/.test(task.status);
  const required = questRings(task).filter(r => !r.optional);
  if (!required.length) return finished;
  // 旧版原生归档可保留未同步的首环状态，已确认的单环终态仍然有效。
  if (finished && !task.mvuChain && required.length === 1 && required[0].status !== 'skipped') return true;
  return required.some(r => r.status === 'done') && required.every(r => r.status === 'done' || r.status === 'skipped');
}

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
  // R42 及更早的历史收据没有下列字段，按原面板读取，不重评或补发。
  effectiveCount?: number;
  mainStages?: number;
  mainRatingUnits?: number;
  mainStagesTotal?: number;
  greedDone?: number;
  baseGrade?: Grade;
  gradeReasons?: string[];
  worldChest?: boolean;
  materials?: {name:string;quantity:number}[];
  // 超脱世界独立结算通道预留。常规计划永不从模型文字填入。
  exclusiveGrade?: '轮回级' | '毁灭级';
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

export function taskPromises(task: MiscTask): TaskReward[] {
  const rings = questRings(task);
  const id = { taskId: task.id, taskName: task.name };
  const valid = (s?: string) => typeof s === 'string' && !!s.trim() && !/^(?:无|暂无|无奖励|无额外奖励|待定|—|-)$/.test(s.trim());
  const complete = settlementComplete(task);
  // 兼容旧版已归档的单环任务，只有整条明确完成时才可兑现仍显示 active 的唯一必选环。
  const legacySingle = complete && !task.mvuChain && rings.length === 1 && !rings[0].optional;
  const seen = new Set<number>();
  const rewards = rings.filter(r => {
    if (seen.has(r.idx) || !(r.status === 'done' || legacySingle && r.status === 'active') || !valid(r.reward)) return false;
    seen.add(r.idx);
    return true;
  })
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
  activeEffects?: readonly string[];
  sharedMain?: boolean;
}

// 旧档混入重复提交时以已结案和已实领记录优先。结案前改写的临时描述不另计。
function distinctTasks(tasks:MiscTask[]) {
  const normalize = (s:string) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const byId = new Map<string,MiscTask>();
  for (const task of tasks) {
    if (!acceptedTask(task)) continue;
    const id = task.id + ':' + normalize(task.name);
    const prior = byId.get(id);
    if (!prior || (!settlementComplete(prior) && settlementComplete(task)) ||
        (settlementComplete(prior) && settlementComplete(task) && !(prior.received || prior.receivedGoods) &&
          (task.received || task.receivedGoods))) byId.set(id, task);
  }
  const unique = new Map<string,MiscTask>();
  for (const task of byId.values()) {
    const label = normalize(task.name);
    // 新编号复制同一委托不能刷项。另一个未清目标也不能被同名已结案记录遮住。
    const route = task.kind === '主线' ? questRings(task).map(r => normalize(r.goal)).join('/') : '';
    const state = settlementComplete(task) ? '完成' : settlementFailed(task) ? '失败' : '进行';
    const key = [task.kind === '主线' ? '主线' : task.hiddenQuest ? '隐藏' : '支线', !!task.prof, label || task.id, route, state].join(':');
    const prior = unique.get(key);
    if (!prior || (!(prior.received || prior.receivedGoods) && (task.received || task.receivedGoods))) unique.set(key, task);
  }
  return [...unique.values()];
}

export function calculateSettlementPlan(facts: PlanFacts) {
  const { worldName, worldTier, playerTier } = facts;
  const tasks = distinctTasks(facts.tasks);
  const worldSource = Number.isFinite(facts.worldSource) ? Math.max(0, facts.worldSource) : 0;
  const included = tasks.filter(creditedTask);
  const mains = included.filter(t => t.kind === '主线' && !t.prof);
  const extras = included.filter(t => t.kind !== '主线' || t.prof);
  const completed = extras.filter(settlementComplete);
  const mainDone = mains.filter(settlementComplete).length;
  const hiddenDone = completed.filter(t => t.hiddenQuest).length;
  const sideDone = completed.length - hiddenDone;
  const complete = mainDone > 0 && mainDone === mains.length;
  const forced = !complete && facts.forced === true;
  const failed = included.filter(settlementFailed).length;
  const tier = (s: string) => Math.max(1, TIERS.findIndex(name => name === normalizeTier(s)) + 1);
  const player = tier(playerTier), world = normalizeTier(worldTier) ? tier(worldTier) : player;
  const currency: Currency = player >= 6 ? '灵魂钱币' : '乐园币';
  let encounterAmount = 0;
  const seen = new Set<string>();
  const journal:WorldSourceEntry[] = [];
  for (const event of facts.journal ?? []) {
    if (!event.key || seen.has(event.key)) continue;
    seen.add(event.key);
    journal.push(event);
    if (event.kind !== '战斗') continue;
    const unpaid = event.unpaidCurrency;
    if (complete && event.currency === currency && unpaid && Number.isSafeInteger(unpaid) && unpaid > 0 &&
        Number.isSafeInteger(encounterAmount + unpaid)) encounterAmount += unpaid;
  }
  const stages = countStages(mains,settlementComplete,journal, facts.sharedMain);
  const mainUnits = facts.sharedMain ? mainRatingUnits(stages,complete) : stages.mainStages;
  const effectiveCount = mainUnits + stages.greedDone + completed.length;
  const perfect = hiddenDone > 0 && failed === 0 && extras.length === completed.length &&
    stages.mainStages === stages.mainStagesTotal && mains.every(t => questRings(t).every(r => r.optional || r.status !== 'skipped'));
  const specialChallenge = journal.some(e =>
    (e.kind === '隐藏' && (e.distinction === '重大隐藏' || e.amount === 20) &&
      completed.some(t => t.hiddenQuest && t.id === e.taskId)) ||
    (e.kind === '贪婪' && mains.some(t => t.id === e.taskId &&
      questRings(t).some(r => r.idx === e.ring && r.status === 'done' && r.optional &&
        (e.distinction === '高难贪婪' || e.amount === 20 && /^(?:【)?(?:高危|高难度?|重大|史诗|世界级)(?:贪婪|任务|[·：:】\s])/.test(r.goal))))));
  const worldImpact = journal.some(e => e.kind === '探索' && e.distinction === '改变世界命运' && e.amount > 0);
  const higherTier = world > player && !!normalizeTier(playerTier) && (specialChallenge || worldImpact ||
    journal.some(e => e.kind === '战斗' && e.rank === '头目' && e.amount > 0));
  const { gradeUp, gold } = settlementPerks(facts.activeEffects ?? []);
  const rating = worldRating({worldSource,complete,forced,effectiveCount,perfect,specialChallenge,worldImpact,higherTier,gradeUp});
  if (facts.sharedMain) rating.gradeReasons.unshift(
    '主线验收 ' + stages.mainStages + '/' + stages.mainStagesTotal + ' 环，评级折算 ' + mainUnits +
    ' 项。必选主线全部完成共计 30% 世界之源、折算 4 项，支线、隐藏和贪婪另计。');
  const rewards = gradeRewards(rating.grade,player,world);
  const goldSkillPoints = isAtLeast(rating.grade,'S') ? gold : 0;
  if (goldSkillPoints) rating.gradeReasons.push('已生效的结算条款奖励黄金技能点 +' + goldSkillPoints);
  // 对旧展示保留完成率和档位序位。这些数值不再做任何加权。
  const scores = { main: mains.length ? Math.round(100*mainDone/mains.length) : null, source:Math.min(worldSource,100),
    side:extras.length ? Math.round(100*completed.length/extras.length) : null,
    special:isAtLeast(rating.grade,'S+') ? 100 : null };
  return {worldName,worldTier,playerTier,worldSource,mainDone,sideDone,hiddenDone,failed,complete,forced,
    tasks,scores, ...stages, ...(facts.sharedMain && {mainRatingUnits:mainUnits}), effectiveCount,...rating,...rewards,currency,encounterAmount,goldSkillPoints,
    promises:complete ? tasks.flatMap(taskPromises) : []} satisfies SettlementPlan;
}

export function buildSettlementPlan(forced = false) {
  const world = useMisc.getState(), profile = usePlayer.getState().profile;
  const actor = useCharacters.getState().characters.B1;
  const activeEffects = [
    ...(actor?.titles ?? []).filter(t=>t.equipped).flatMap(t=>[t.effect,t.bonusEffect]),
    ...(actor?.traits ?? []).map(t=>t.effect),
    ...(actor?.skills ?? []).filter(s=>s.skillType === '被动').map(s=>s.effect),
    ...useItems.getState().items.filter(i=>i.equipped && i.quantity > 0 && !i.condBonus).map(i=>i.effect),
    ...playerTeamPerkAbilities().map(p=>p.effect),
  ].filter((s):s is string => typeof s === 'string');
  const result = calculateSettlementPlan({
    worldName: world.worldName, worldTier: world.worldTier, worldSource: profile.worldSource ?? 0,
    playerTier: normalizeTier(profile.tier) || realmFromLevel(profile.level), tasks: visitTasks(world),
    journal: currentSourceJournal(), sharedMain:usesMainBudget(), forced, activeEffects,
  });
  const w=currentWorldWill();
  if(w?.history.length) result.gradeReasons.push('世界稳定度 '+w.stability+'% · '+responseFor(w).level+
    ' · 当地警觉 '+w.alert+'% · '+w.history.at(-1)!.label+'。影响已记入世界档案，沿用原有评级条款。');
  return result;
}
