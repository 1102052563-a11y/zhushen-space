import { usePlayer } from '../store/playerStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { isLockedKey, lkPlayerField } from '../store/lockStore';
import { useWorldRecord, normWorldName } from '../store/worldRecordStore';
import { isHomeWorld, sameWorld } from './worldScope';
import { questRings } from './questRings';
import { isSuccessSettleStatus } from './questGuard';
import { captureTurnValues } from './turnChanges';
import { worldSourceEvents } from './worldSourceEvents';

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

function questChanges(before: Snapshot, after: Snapshot, history: WorldSourceEntry[]) {
  const changes: SourceChange[] = [];
  const archived = new Set(before.archivedTasks.map(t => t.id));
  const tasks = new Map(before.tasks.map(t => [t.id, t]));
  const world = after.worldName;
  let remaining = 700 - history.reduce((n, e) => n + (e.kind === '主线' ? tenth(e.amount) : 0), 0);
  for (const t of [...after.archivedTasks, ...after.tasks]) {
    const prior = tasks.get(t.id);
    const local = t.worldName ? sameSourceWorld(t.worldName, world)
      : prior && sameSourceWorld(before.worldName, world) && (!before.world.lastWorldSettleAt || t.addedAt >= before.world.lastWorldSettleAt);
    if (prior === t || archived.has(t.id) || !local || t.prof || t.frozenAt != null || t.frozenByRecord ||
        (prior?.worldName && !sameSourceWorld(prior.worldName, world)) || /失败|放弃|作废|取消/.test(t.status)) continue;
    const name = t.name.slice(0, 64);
    const base = { taskId: t.id, label: name };
    if (t.kind !== '主线') {
      if (!ended(t) || (prior && ended(prior))) continue;
      const special = /(?:重大|重要|高危|史诗|传奇|世界级|传说)[·：:】\s]|(?:重大|重要)(?:支线|隐藏|任务|委托)/.test(t.name + ' ' + (t.finale ?? ''));
      const hidden = !!t.hiddenQuest;
      changes.push({ ...base, key: 'quest:' + t.id, kind: hidden ? '隐藏' : '支线',
        amount: hidden ? (special ? 20 : 12) : (special ? 10 : 5) });
      continue;
    }
    const rings = questRings(t);
    const required = rings.filter(r => !r.optional);
    const old = questRings(prior ?? {});
    const partial = !!t.awaitingNextRing || !!prior?.awaitingNextRing || !!prior && old.length < rings.length;
    // 路线逐环公开后，最后一环只可结清本次从第一环就有流水的路线。旧档不追发之前的环。
    const canClosePool = !partial && required.length > 1 && ended(t) && old.every(r =>
      r.optional || r.status !== 'done' || history.some(e => e.key === 'ring:' + t.id + ':' + r.idx));
    for (const r of rings) {
      if (r.status !== 'done' || old.some(p => p.idx === r.idx && (p.status === 'done' || p.status === 'skipped'))) continue;
      const key = 'ring:' + t.id + ':' + r.idx;
      if (history.some(e => e.key === key)) continue;
      const label = name + ' · 第' + r.idx + '环';
      if (r.optional) {
        changes.push({ ...base, key, kind: '贪婪', label, ring: r.idx, amount: 20 });
      } else {
        const share = mainShare(required.indexOf(r), required.length, partial);
        const amount = canClosePool && r === required.at(-1) ? remaining
          : Math.min(share, partial ? Math.ceil(remaining / 3) : remaining);
        if (amount <= 0) continue;
        remaining -= amount;
        changes.push({ ...base, key, kind: '主线', label, ring: r.idx, amount: amount / 10 });
      }
    }
    // 已完成的旧档不追发。仅完成最后公开的一环时，若仍在等待续环，不把它当作终局。
    const closed = complete(t) || (required.length > 1 && !partial);
    if (closed && ended(t) && !(prior && ended(prior) && (complete(prior) || old.filter(r => !r.optional).length > 1)))
      changes.push({ ...base, key: 'finale', kind: '终局', amount: 20 });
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
  const changes = phase === 'quest' || phase === 'mvu' ? questChanges(before, after, history) : [];
  if (phase !== 'quest') changes.push(...worldSourceEvents(before, after, story, phase === 'npc'));
  let mobs = history.reduce((n, e) => n + (e.turn === turn && e.rank === '普通' ? tenth(e.amount) : 0), 0);
  for (const change of changes) {
    if (keys.has(change.key)) continue;
    let amount = tenth(change.amount);
    if (change.rank === '普通') {
      amount = Math.min(20 - mobs, amount);
      mobs += amount;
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
