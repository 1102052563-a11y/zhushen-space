import { usePlayer } from '../store/playerStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { isLockedKey, lkPlayerField } from '../store/lockStore';
import { useWorldRecord, normWorldName } from '../store/worldRecordStore';
import { isHomeWorld, sameWorld } from './worldScope';
import { questRings } from './questRings';
import { isSuccessSettleStatus } from './questGuard';
import { captureTurnValues } from './turnChanges';
import { accountWill, loadWill } from './worldWill';
import { worldSourceEvents } from './worldSourceEvents';
import { acceptedTask } from './settlementGrade';

export interface WorldSourceEntry {
  key: string;
  visit: string;
  turn: number;
  kind: '期初' | '主线' | '终局' | '贪婪' | '支线' | '隐藏' | '战斗' | '探索' | '其他';
  label: string;
  amount: number;
  total: number;
  taskId?: string;
  ring?: number;
  rank?: '普通' | '精英' | '头目';
  distinction?: '重大隐藏' | '高难贪婪' | '改变世界命运';
  count?: number;
  unpaidCurrency?: number;
  currency?: '乐园币' | '灵魂钱币';
}
export type SourceChange = Omit<WorldSourceEntry, 'visit' | 'turn' | 'total'>;
type Snapshot = ReturnType<typeof captureTurnValues>;
type Phase = 'mvu' | 'quest' | 'story' | 'player' | 'world' | 'npc' | 'item';

// 旧档有时把同一世界内的地点附在世界名之后。
const root = (name?: string) => name?.trim().split(/[·\s/、]/)[0] ?? '';
export function sameSourceWorld(a?: string, b?: string) {
  if (sameWorld(a, b)) return true;
  const first = root(a);
  return first.length >= 2 && first === root(b);
}

export function sourceVisit(world: string, boundary: number, record?: { id: string; name: string }) {
  if (!world.trim() || isHomeWorld(world) || /乐园$/.test(world.trim())) return '';
  if (record?.id && sameSourceWorld(world, record.name)) return record.id;
  const name = root(world);
  return normWorldName(name.length >= 2 ? name : world) + ':' + (boundary || 0);
}

function visitKey() {
  const m = useMisc.getState();
  return sourceVisit(m.worldName, m.lastWorldSettleAt, useWorldRecord.getState().getActive());
}

/** 旧存档、重算和读档只看入场时已落盘的版本，不能按当前日期或已获得的数量推断。 */
export function currentWorldWill() { return loadWill(visitKey()); }

export function usesNewSourceRules(): boolean {
  const m = useMisc.getState();
  return m.sourceRulesAt != null && m.sourceRulesAt === m.lastWorldSettleAt && !!visitKey();
}

// 新规则只在正式入场时固定，不能按主线环数或当前余额切换版本。
export function usesMainBudget(): boolean {
  const m = useMisc.getState();
  return m.mainBudgetAt === m.lastWorldSettleAt && usesNewSourceRules();
}

export function currentSourceJournal(): WorldSourceEntry[] {
  const journal = usePlayer.getState().profile.sourceJournal;
  const visit = visitKey();
  if (!visit || !Array.isArray(journal)) return [];
  // 普通模式可先记任务，再由同楼的世界演化建立行程记录。
  const m = useMisc.getState();
  const fallback = sourceVisit(m.worldName, m.lastWorldSettleAt);
  const start = useWorldRecord.getState().getActive()?.enteredAt?.turn ?? 0;
  return journal.filter(e => e && (e.visit === visit || e.visit === fallback && e.turn >= start) &&
    typeof e.key === 'string' && Number.isFinite(e.amount) && Number.isFinite(e.total));
}

const tenth = (n: number) => Math.round(n * 10);
const complete = (t: MiscTask) => isSuccessSettleStatus(t.status) && !/未成功|未达成|未通过/.test(t.status);
const ended = (t: MiscTask) => {
  if (t.awaitingNextRing) return false;
  const required = questRings(t).filter(r => !r.optional);
  return required.length ? required.every(r => r.status === 'done') : complete(t);
};

// 一个世界的主线必选环共 70 点。后面的环权重较高，先算累计再取差，避免逐环舍入损失。
// 新揭晓的短链与旧档首环不能一次取走全部预算。已领的环永远不追溯重算。
function mainShare(position: number, count: number, partial: boolean) {
  if (partial || count <= 1) return 140;
  const through = (n: number) => Math.round(700 * (n * (4 * count + n - 1)) / (count * (5 * count - 1)));
  return through(position + 1) - through(position);
}

const exceptional = /(?:重大|重要|高危|高难(?:度)?|史诗|传奇|世界级|传说)(?:[·：:】\s]|支线|隐藏|任务|委托|贪婪)/;

// 上一版在途行程按十分之一百分点结算。3～7 环的普通环 5%、关键环 8%、终局 12%。
// 长线压缩普通环，给终局保留独立额度。仅按真实验收付费，追加新环不追改旧流水。
function stageShare(position: number, count: number, partial: boolean, goal: string) {
  if (partial) return 50;
  if (count <= 7) return position === count - 2 || exceptional.test(goal) ? 80 : 50;
  const important = Math.max(30, Math.min(80, 330 - (count - 2) * 30));
  if (position === count - 2) return important;
  const through = (n: number) => Math.round(n * (330 - important) / (count - 2));
  return through(position + 1) - through(position);
}

// 按十分之一百分点计算。必选主线全程 30%，阶段预付不超过 18%。
// 四环及更短的任务保留原阶段手感；长线平分阶段预算，累计取整后再作差。
const MAIN_TOTAL = 300, ADVANCE_LIMIT = 180;
function advanceShare(position: number, count: number, partial: boolean, goal: string) {
  if (partial || count <= 4) return stageShare(position, count, partial, goal);
  const through = (n: number) => Math.round(ADVANCE_LIMIT * n / (count - 1));
  return through(position + 1) - through(position);
}

function questChanges(before: Snapshot, after: Snapshot, history: WorldSourceEntry[], modern: boolean) {
  const changes: SourceChange[] = [];
  const archived = new Set(before.archivedTasks.map(t => t.id));
  const tasks = new Map(before.tasks.map(t => [t.id, t]));
  const world = after.worldName;
  const shared = modern && usesMainBudget();
  const settled = shared && history.some(e => e.kind === '终局' || e.key === 'finale');
  const paid = history.reduce((n,e) => n + (e.kind === '主线' ? Math.max(0,tenth(e.amount)) : 0), 0);
  let remaining = settled ? 0 : Math.max(0,(shared ? ADVANCE_LIMIT : modern ? 330 : 700) - paid);
  const seen = new Set(history.map(e => e.key));
  let finale: SourceChange | undefined;
  for (const t of [...after.archivedTasks, ...after.tasks]) {
    const prior = tasks.get(t.id);
    const local = t.worldName ? sameSourceWorld(t.worldName, world)
      : prior && sameSourceWorld(before.worldName, world) && (!before.world.lastWorldSettleAt || t.addedAt >= before.world.lastWorldSettleAt);
    if (prior === t || archived.has(t.id) || !local || t.prof || t.frozenAt != null || t.frozenByRecord ||
        (shared && !acceptedTask(t)) ||
        (prior?.worldName && !sameSourceWorld(prior.worldName, world)) || /失败|放弃|作废|取消/.test(t.status)) continue;
    const name = t.name.slice(0, 64);
    const base = { taskId: t.id, label: name };
    if (t.kind !== '主线') {
      if (!ended(t) || (prior && ended(prior))) continue;
      const subject = modern ? prior ?? t : t;
      const rule = modern ? exceptional : /(?:重大|重要|高危|史诗|传奇|世界级|传说)[·：:】\s]|(?:重大|重要)(?:支线|隐藏|任务|委托)/;
      const special = rule.test(subject.name + ' ' + (subject.finale ?? ''));
      const hidden = !!t.hiddenQuest;
      changes.push({ ...base, key: 'quest:' + t.id, kind: hidden ? '隐藏' : '支线',
        ...(modern && hidden && special && { distinction: '重大隐藏' as const }),
        amount: hidden ? (special ? 20 : 12) : modern ? (special ? 8 : 3) : (special ? 10 : 5) });
      continue;
    }
    const rings = questRings(t);
    const required = rings.filter(r => !r.optional);
    const old = questRings(prior ?? {});
    const partial = !!t.awaitingNextRing || !!prior?.awaitingNextRing || !!prior && old.length < rings.length;
    const terminal = modern && ended(t) && (required.length > 1 || complete(t));
    // 路线逐环公开后，最后一环只可结清本次从第一环就有流水的路线。旧档不追发之前的环。
    const canClosePool = !partial && required.length > 1 && ended(t) && old.every(r =>
      r.optional || r.status !== 'done' || history.some(e => e.key === 'ring:' + t.id + ':' + r.idx));
    for (const r of rings) {
      if (r.status !== 'done' || old.some(p => p.idx === r.idx && (p.status === 'done' || p.status === 'skipped'))) continue;
      const key = 'ring:' + t.id + ':' + r.idx;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = name + ' · 第' + r.idx + '环';
      if (r.optional) {
        const challenge = old.find(p => p.idx === r.idx && p.optional) ?? r;
        const high = modern && exceptional.test(challenge.goal + ' ' + (challenge.hint ?? ''));
        changes.push({ ...base, key, kind: '贪婪', label, ring: r.idx, amount: modern && !high ? 15 : 20,
          ...(high && { distinction: '高难贪婪' as const }) });
      } else if (modern) {
        // 最后一环自身就是终局，不重复发一笔普通环。尚未揭晓终局时只给验收的阶段奖励。
        if (terminal && r === required.at(-1)) continue;
        const share = shared ? advanceShare : stageShare;
        const amount = Math.min(remaining, share(required.indexOf(r), required.length, partial, r.goal));
        if (amount <= 0) continue;
        remaining -= amount;
        changes.push({ ...base, key, kind: '主线', label, ring: r.idx, amount: amount / 10 });
      } else {
        const share = mainShare(required.indexOf(r), required.length, partial);
        const amount = canClosePool && r === required.at(-1) ? remaining
          : Math.min(share, partial ? Math.ceil(remaining / 3) : remaining);
        if (amount <= 0) continue;
        remaining -= amount;
        changes.push({ ...base, key, kind: '主线', label, ring: r.idx, amount: amount / 10 });
      }
    }
    if (modern) {
      if (terminal && !(prior && ended(prior) && (complete(prior) || old.filter(r => !r.optional).length > 1))) {
        const last = required.at(-1);
        if (shared) {
          // 同一旅程最多一个终局。先收齐这一轮的所有阶段预付，再统一结清差额。
          if (!settled) finale = { ...base, key:'finale', kind:'终局', ring:last?.idx, amount:0,
            label: last ? name + ' · 第' + last.idx + '环' : name };
          continue;
        }
        // 同一环先验收后才确认是终局时，只结余款。逐环揭晓最多补齐 3%，防止反复追加套取整池。
        const prepaid = last && history.find(e => e.key === 'ring:' + t.id + ':' + last.idx);
        const target = required.length < 2 ? 120 : Math.min(450, 100 + required.length * 50);
        const paid = prepaid ? tenth(prepaid.amount) : 0;
        const previousStages = 330 - remaining - paid;
        const amount = Math.min(150, Math.max(120, target - previousStages)) - paid;
        if (amount > 0) changes.push({ ...base, key: 'finale', kind: '终局', ring: last?.idx,
          label: last ? name + ' · 第' + last.idx + '环' : name, amount: amount / 10 });
      }
      continue;
    }
    // 已完成的旧档不追发。仅完成最后公开的一环时，若仍在等待续环，不把它当作终局。
    const closed = complete(t) || (required.length > 1 && !partial);
    if (closed && ended(t) && !(prior && ended(prior) && (complete(prior) || old.filter(r => !r.optional).length > 1)))
      changes.push({ ...base, key: 'finale', kind: '终局', amount: 20 });
  }
  // 多主线导入档可能已将失败或跳过的路线移入归档。只检查本次行程，不能让上一次到访挡住本次结清。
  const pendingMain = (t: MiscTask) => t.kind === '主线' && !t.prof && acceptedTask(t) && !t.frozenByRecord && t.frozenAt == null &&
    (!t.worldName || sameSourceWorld(t.worldName,world)) && (/失败|放弃|作废|取消/.test(t.status) || !ended(t));
  if (finale && !after.tasks.some(pendingMain) &&
      !after.archivedTasks.some(t => t.settledAt > after.world.lastWorldSettleAt && pendingMain(t))) {
    const prepaid = changes.reduce((sum,c) => c.kind === '主线' ? sum + tenth(c.amount) : sum, 0);
    const due = MAIN_TOTAL - paid - prepaid;
    if (due > 0) changes.push({...finale, amount: due / 10});
  }
  return changes;
}

/** 在当前回合事务内按真实变更记账。模型旧版累计只用于核对，不能和同一事件叠加。 */
export function settleWorldSource(before: Snapshot, turn: number, story: string, phase: Phase) {
  const after = captureTurnValues();
  const player = usePlayer.getState();
  const visit = visitKey();
  const entries: WorldSourceEntry[] = [];
  const current = after.profile.worldSource ?? 0;
  const entered = !sameSourceWorld(before.worldName, after.worldName);
  if (!visit) {
    if (after.worldName?.trim() && (current || after.profile.sourceJournal))
      player.setProfile({ worldSource: 0, sourceJournal: undefined });
    return { entries };
  }
  const modern = usesNewSourceRules();
  const events = phase === 'quest' ? [] : worldSourceEvents(before, after, story, phase === 'npc', modern);
  if (!entered && phase!=='quest') accountWill(before,after,story,visit,turn,events);
  if (isLockedKey(lkPlayerField('worldSource'))) {
    if (current !== before.profile.worldSource) player.setProfile({ worldSource: before.profile.worldSource });
    return { entries };
  }
  // 从同一旧快照重复回调时不覆盖已经提交的新流水。重算须恢复行动前余额和流水。
  if (before.profile.sourceJournal !== after.profile.sourceJournal && after.profile.sourceJournal?.length) return { entries };
  let history = entered ? [] : currentSourceJournal();
  // 旧档把地点写入世界名时，早期版本可能刷新了结算时间。同一回合内只迁移原边界下的流水。
  if (!entered && !history.length && before.worldName !== after.worldName && !useWorldRecord.getState().getActive() &&
      Array.isArray(before.profile.sourceJournal)) {
    const previous = sourceVisit(before.worldName, before.world.lastWorldSettleAt);
    history = before.profile.sourceJournal.filter(e => e?.visit === previous).map(e => ({ ...e, visit }));
  }
  const moved = history.some(e => e.visit !== visit) || !!history.length && before.worldName !== after.worldName;
  const stale = !!after.profile.sourceJournal?.length && !history.length;
  const opening = entered || stale ? 0 : before.profile.worldSource || 0;
  let total = Math.max(0, tenth(opening));
  const keys = new Set(history.map(e => e.key));
  const changes = phase === 'quest' || phase === 'mvu' ? questChanges(before, after, history, modern) : [];
  changes.push(...events);
  let mobs = 0, visitMobs = 0;
  for (const e of history) if (e.rank === '普通') {
    visitMobs += tenth(e.amount);
    if (e.turn === turn) mobs += tenth(e.amount);
  }
  for (const change of changes) {
    if (keys.has(change.key)) continue;
    let amount = tenth(change.amount);
    if (change.rank === '普通') {
      amount = Math.max(0, modern ? Math.min(10 - mobs, 50 - visitMobs, amount) : Math.min(20 - mobs, amount));
      mobs += amount;
      visitMobs += amount;
    }
    if (amount <= 0 || !Number.isSafeInteger(total + amount)) continue;
    keys.add(change.key);
    total += amount;
    entries.push({ ...change, amount: amount / 10, total: total / 10, visit, turn });
  }
  if (entries.length && !history.length && opening > 0) history.push({
    visit, key: 'opening', turn, kind: '期初', label: '本次行程已有累计', amount: opening, total: opening,
  });
  if (entries.length || moved || stale || current !== total / 10) {
    if (moved) history = history.map(e => e.visit === visit ? e : { ...e, visit });
    player.setProfile({ worldSource: total / 10, sourceJournal: history.length || entries.length ? [...history, ...entries] : undefined });
  }
  const warning = current !== opening && current !== total / 10
    ? '世界之源以本次行程的实绩为准，保留累计 ' + total / 10 + '%，未重复累计模型报数。' : undefined;
  return { entries, warning };
}
