import type { CanonStation } from '../data/canonRouteTypes';
import type { CanonSuxiaoState, CanonStationProgress } from '../store/canonRouteStore';
import type { FactionRecord } from '../store/factionStore';
import type { InventoryItem } from '../store/itemStore';
import type { LocationNode } from '../store/locationStore';
import type { MiscTask, ArchivedTask, WorldEvent } from '../store/miscStore';
import type { NpcRecord } from '../store/npcStore';
import type { WorldRecord } from '../store/worldRecordStore';
import { narrativeEventView } from './worldEvent';
import { codexNorm, type CodexEntry } from './worldCodexContextEntries';

type RouteState = {
  station: CanonStation;
  phase?: number;
  actor?: CanonSuxiaoState;
  progress?: CanonStationProgress;
};

export interface CodexRun {
  name: string;
  record?: WorldRecord;
  current: boolean;
  repeated: boolean;
  route?: RouteState;
  npcs: Record<string, NpcRecord>;
  factions: Record<string, FactionRecord>;
  items: InventoryItem[];
  locations: LocationNode[];
  tasks: MiscTask[];
  frozen: MiscTask[];
  archived: ArchivedTask[];
  events: WorldEvent[];
}

const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');
const same = (a?: string, b?: string) => !!a && !!b && codexNorm(a) === codexNorm(b);
const tagged = (tag: string) => tag ? [tag] : [];
const target = (panel: NonNullable<CodexEntry['target']>['panel'], id: string, label: string) => ({ panel, id, label });

/** 记录 ID 优先。重复进入同名世界时，缺少 ID 的旧数据必须有能定位本次经历的时间证据。 */
function matchesRun(run: CodexRun, world?: string, owner?: string, frozen?: boolean, time?: number) {
  if (owner) return owner === run.record?.id;
  if (!same(world, run.name)) return false;
  if (frozen != null) return run.current ? !frozen : frozen && !run.repeated;
  if (!run.repeated) return true;
  const start = run.record?.entryTimestamp;
  const end = run.record?.departureTimestamp ?? (run.current ? Infinity : undefined);
  return !!(start && end && time && time >= start && time <= end);
}

function recordRows(r: WorldRecord): CodexEntry[] {
  const out: CodexEntry[] = [];
  const jump = target('worldRecord', r.id, '世界记录');
  const card = r.cardSnapshot;
  const entered = r.enteredAt;
  // 老档未必记录入场时对卡面的最后修改，不可将预览卡当成本局事实。
  const source = card ? r.entrySnapshot ? '入场卡' : '旧档世界卡 · 仅供参考' : '世界记录';
  const add = (part: string, title: string, body: string, extra: Partial<CodexEntry> = {}) => {
    if (!body.trim()) return;
    out.push({ id: 'record/' + r.id + '/' + part, key: 'run', title, body, source, target: jump, ...extra });
  };
  add('entry', '第' + (r.instanceId || 1) + '次进入 · ' + r.name, join(r.tier, entered?.worldTime,
    card?.region, card?.identity, card?.entryPoint) || '已入场', {
    category: '入场', turn: entered?.turn, messageId: r.entryMessageId,
  });
  if (card?.priorLegacy) add('legacy', '前人遗产', card.priorLegacy, { category: '混沌世界', sensitive: true });
  if (card?.plotDrift) add('drift', '入场时的剧情偏移', card.plotDrift, { category: '混沌世界', sensitive: true });
  if (r.status !== 'left') return out;
  const s = r.summary;
  const left = { source: '世界记录', category: '离场', turn: r.leftAt?.turn, messageId: r.departureMessageId };
  add('left', '离场记录', join(r.leftAt?.worldTime, !r.summaryText && s?.状态,
    !r.summaryText && s?.综合评价) || '已离场', left);
  if (r.summaryText) {
    add('summary', '离世总结', r.summaryText, { ...left, sensitive: true });
    return out;
  }
  if (!s) return out;
  if (s.世界线偏转) add('change', '世界线偏转', s.世界线偏转, { ...left, source: '离世总结', sensitive: true });
  if (Array.isArray(s.经历概述)) add('history', '本次经历', s.经历概述.join('\n'), left);
  if (Array.isArray(s.关键事件)) s.关键事件.forEach((e, i) => {
    if (e?.事件) add('event-' + i, e.事件, join(e.结果, e.影响) || e.事件, { ...left, category: '关键事件' });
  });
  if (Array.isArray(s.人物结局)) s.人物结局.forEach((p, i) => {
    if (p?.名称) add('npc-' + i, p.名称, join(p.结局, p.关系), { ...left, category: '人物结局', sensitive: true });
  });
  if (s.收获) {
    const goods = [s.收获.重要物品, s.收获.装备, s.收获.宝箱].filter(Array.isArray).flat();
    add('goods', '离场收获', goods.join('、'), left);
  }
  return out;
}

/** 当前阶段来自路线存档。它代表苏晓的参照进度，不能证明某件事在本局已经发生。 */
function routeRows({ station, phase, actor, progress }: RouteState): CodexEntry[] {
  const jump = target('canonRoute', station.id, '原著路线');
  const base = { source: '原著路线 · 第' + station.order + '站', target: jump };
  const prefix = 'route/' + station.id + '/';
  const rows: CodexEntry[] = [];
  if (station.world.era) rows.push({ ...base, id: prefix + 'era', key: 'world_summary', category: '入场时点',
    title: station.name, body: station.world.era });
  const off = actor && actor.state !== 'on-track';
  if (actor) {
    const text = { dead: '已死亡', derailed: '已脱轨', allied: '已结盟', 'on-track': '仍按原著轨道行动' }[actor.state];
    rows.push({ ...base, id: prefix + 'actor', key: 'run', title: '白夜 · 苏晓', category: '路线状态',
      body: join(text, actor.derailedAt), change: off ? '已改变' : '原著一致',
      comparison: '仅对照苏晓的路线状态，不代表整个世界的走向。' });
  }
  for (const [i, p] of station.suxiao.track.entries()) {
    const idx = i + 1;
    const reached = phase == null ? undefined : idx <= phase;
    const stage = phase == null ? '时点未确定' : idx < phase ? '已经发生' :
      idx === phase ? '当前阶段' : idx === phase + 1 ? '即将发生' : '远期未来';
    const conflict = off && phase != null && idx >= phase;
    const condition = p.note?.match(/(?:前置|前提|触发条件|条件)[：:]\s*([^。\n]+)/)?.[1];
    rows.push({ ...base, id: prefix + 'step/' + idx, key: 'key_plot_points', category: '白夜原著轨迹',
      title: p.title, body: join(p.chapters, p.note) || '第' + idx + '阶段 · 白夜原著轨迹',
      stage, phase: idx, reached, sensitive: !reached, condition,
      change: conflict ? '条件变化' : reached === false ? '尚未发生' : '无法判断',
      comparison: conflict ? '苏晓在本局的路线状态已改变，此后事件能否照常发生仍待确认。'
        : '阶段取自原著路线，本局结果以已公开的事件为准。' });
  }
  for (const [i, p] of (station.world.npcRoster ?? []).entries()) {
    rows.push({ ...base, id: prefix + 'person/' + i, key: 'canon_characters_bio', category: '原著同期人物',
      title: p.name, body: p.brief || '本卷出场人物', sensitive: true, tags: ['当前时期'] });
  }
  for (const [i, note] of (progress?.encounters ?? []).entries()) {
    rows.push({ ...base, id: prefix + 'encounter/' + i, key: 'run', category: '相遇记录',
      title: '白夜 · 相遇记录 ' + (i + 1), body: note });
  }
  return rows;
}

export function buildCodexRun(run: CodexRun, library: CodexEntry[]): CodexEntry[] {
  const { record, route, current } = run;
  const rows = record ? recordRows(record) : [];
  const origin = [...(route ? routeRows(route) : []), ...library];
  const byName = new Map<string, CodexEntry[]>();
  const deaths = new Set<string>();
  const prefix = 'run/' + (record?.id || run.name) + '/';
  const register = (key: string, row: CodexEntry) => {
    const k = key + '/' + codexNorm(row.title);
    byName.set(k, [...(byName.get(k) ?? []), row]);
    rows.push(row);
  };
  for (const p of Object.values(run.npcs)) {
    if (!p?.name || p.id === p.name) continue;
    const currentVisitor = current && p.onScene && !p.frozenByRecord && !p.worldName && p.frozenAt == null;
    if (!currentVisitor && !matchesRun(run, p.worldName, p.frozenByRecord, p.frozenAt != null)) continue;
    const seen = p.onScene || p.lastSeenTurn != null;
    if (p.isCanonLocked && !seen) continue;
    if (p.isDead) deaths.add(p.id);
    const life = p.isDead ? '已死亡' : p.onScene && current ? '在场' : '已建档';
    register('canon_characters_bio', { id: prefix + 'person/' + p.id, key: 'run', title: p.name, category: '人物',
      body: join(life, p.npcTag, p.isFriend && '好友', p.partyMember && '队友'), source: '人物档案',
      tags: tagged(seen ? '已接触' : ''), turn: p.isDead ? p.deadTurn : p.lastSeenTurn, target: target('npc', p.id, '人物档案') });
  }
  for (const f of Object.values(run.factions)) {
    if (!f?.name || f.name === f.id || !matchesRun(run, f.worldName, f.frozenByRecord, !f.inCurrentWorld)) continue;
    register('factions', { id: prefix + 'faction/' + f.id, key: 'run', title: f.name, category: '势力',
      body: join(f.type, f.territory, f.isDestroyed ? '已覆灭' : f.status) || '已建档',
      source: '势力档案', turn: f.lastSeenTurn, target: target('faction', f.id, '势力档案') });
  }
  const namedAssets = new Set(origin.filter(e => e.key === 'unique_assets').map(e => codexNorm(e.title)));
  for (const it of current ? run.items : []) {
    if (!it?.name || !(it.quantity > 0)) continue;
    // 持有是当前背包事实。仅按同名关联，不推断产地或已完成任务。
    if (!namedAssets.has(codexNorm(it.name)) && !same(it.origin, run.name) &&
      !(record?.entryTimestamp && it.addedAt >= record.entryTimestamp)) continue;
    register('unique_assets', { id: prefix + 'item/' + it.id, key: 'run', title: it.name, category: '物品',
      body: join(it.category, '持有 ×' + it.quantity, it.equipped && '已装备', it.archived && '不常用空间'),
      source: '当前背包', tags: ['已持有'], target: target('backpack', it.id, '储存空间') });
  }
  const tasks = current ? run.tasks : run.frozen;
  const taskRow = (t: MiscTask, group: string) => {
    const kind = group === '已结算' ? 'closed' : group === '封存' ? 'frozen' : 'task';
    const ring = t.rings?.find(r => r.status === 'active');
    rows.push({ id: prefix + 'task/' + group + '/' + t.id, key: 'run', source: '任务记录', category: '任务',
      title: t.name, body: join(t.kind, group, t.status, ring?.goal, t.endTime && '截止 ' + t.endTime),
      target: target('misc', kind + ':' + t.id, '任务') });
  };
  for (const t of tasks) {
    if (t?.name && matchesRun(run, t.worldName, t.frozenByRecord, t.frozenAt != null)) taskRow(t, current ? '已接取' : '封存');
  }
  for (const t of run.archived) {
    if (t?.name && matchesRun(run, t.worldName, t.frozenByRecord, undefined, t.settledAt)) taskRow(t, '已结算');
  }
  for (const loc of run.locations) {
    if (!loc?.visits || !matchesRun(run, loc.world, undefined, undefined, loc.firstAt)) continue;
    rows.push({ id: prefix + 'location/' + loc.path, key: 'run', title: loc.name, body: join(loc.path, loc.note),
      category: '已探索地点', source: '足迹', turn: loc.lastTurn,
      target: current ? target('misc', 'place:' + loc.path, '地点') : undefined });
  }
  for (const e of run.events) {
    if (!e || !matchesRun(run, e.worldName) || e.knownBy?.trim()) continue;
    if (e.visibility && !['known', 'direct', 'trace'].includes(e.visibility)) continue;
    if (e.reveal && e.reveal.state !== 'delivered') continue;
    const view = narrativeEventView(e);
    if (!view) continue;
    rows.push({ id: prefix + 'event/' + e.id, key: 'run', title: view.trace ? '可见迹象' : e.name || '已知事件',
      body: view.text, category: '世界事件', source: '公开事件',
      target: view.trace ? undefined : target('misc', 'event:' + e.id, '世界大事（含幕后）') });
  }

  // 同名只建立对照入口，不把模糊姓名、同名物品、接触或持有认作原著事件成立。
  const evidence = rows.filter(r => r.category === '世界事件' || r.category === '关键事件' || r.category === '相遇记录');
  const compared = origin.map(e => {
    if (e.key === 'key_plot_points') {
      const match = evidence.find(v => e.title.length >= 4 && (same(e.title, v.title) || same(e.title, v.body)));
      if (match) {
        // 事件名相同但结果可能相反。只有结果原文也一致才给出肯定判断。
        const confirmed = e.body.length >= 6 && same(e.body, match.body);
        return { ...e, change: confirmed ? '原著一致' as const : '无法判断' as const,
          comparison: join(match.source, match.body, !confirmed && '同名记录，结果仍待核对。'),
          target: match.target, turn: match.turn, messageId: match.messageId };
      }
      // 仅对明确写出的、可由当前档案核对的单一生存条件作提示。禁止从姓名出现在故事中推测偏移。
      const prerequisite = e.condition?.match(/^(?:需要|需|要求)?\s*([^，；、或和]{2,20}?)\s*(?:仍然|必须|仍)?(?:存活|活着|在世)$/)?.[1];
      const people = prerequisite && byName.get('canon_characters_bio/' + codexNorm(prerequisite));
      if (people && people.length === 1 && deaths.has(people[0].target?.id || '')) {
        const person = people[0];
        return { ...e, change: '条件变化' as const, target: person.target, turn: person.turn,
          comparison: person.title + '在人物档案中已死亡。当前状态不符合前置条件，过去是否发生仍待确认。' };
      }
      return e;
    }
    const matches = byName.get(e.key + '/' + codexNorm(e.title));
    if (matches?.length !== 1) return e;
    const ref = matches[0];
    return { ...e, target: ref.target, comparison: ref.source + ' · 同名记录 · ' + ref.body, turn: ref.turn,
      tags: [...new Set([...(e.tags || []), ...(ref.tags || [])])] };
  });
  // 没有原著的世界也有概览。只汇总本次可见记录，绝不把预设剧情和未发布任务补进来。
  if (!compared.some(e => e.key === 'world_summary')) {
    const lines = [
      ['任务', '任务记录'], ['人物', '已建档人物'], ['势力', '已知势力'], ['已探索地点', '到访地点'],
    ].flatMap(([category, label]) => {
      const group = rows.filter(e => e.category === category && !e.sensitive);
      if (!group.length) return [];
      return [label + '（' + group.length + '）　' + group.slice(0, 4).map(e => e.title).join('、') + (group.length > 4 ? '…' : '')];
    });
    if (lines.length) rows.push({ id: prefix + 'summary', key: 'world_summary', category: '已知记录', source: '本局记录',
      title: current ? '本次探索' : '离场回顾', body: lines.join('\n'),
      target: record ? target('worldRecord', record.id, '世界记录') : undefined });
  }
  return [...compared, ...rows];
}
