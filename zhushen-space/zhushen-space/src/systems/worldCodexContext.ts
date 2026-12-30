import { useEffect, useMemo, useState } from 'react';
import { CANON_STATIONS } from '../data/canonRoute';
import type { CanonStation } from '../data/canonRouteTypes';
import { useCanonRoute } from '../store/canonRouteStore';
import { useFaction } from '../store/factionStore';
import { useItems } from '../store/itemStore';
import { useLocations } from '../store/locationStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useWorldEdit } from '../store/worldEditStore';
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore';
import { isHomeWorld } from './worldScope';
import { getBaseWorldDetail, getCachedDetail, loadWorldIndex } from './worldDetail';
import { codexLibraryEntries, codexNorm, matchCodexWork, type CodexEntry } from './worldCodexContextEntries';
import { buildCodexRun } from './worldCodexContextRun';

export { visibleCodexEntries, type CodexEntry, type CodexVisibility } from './worldCodexContextEntries';

const canonTitle = (s: CanonStation) => s.id.replace(/-第[一二三四五六七八九十\d]+卷再入$/, '');
const equals = (a?: string, b?: string) => !!a && !!b && codexNorm(a) === codexNorm(b);

type VisitInput = {
  records: WorldRecord[];
  activeId: string | null;
  world: string;
  recordId?: string;
  work?: string;
  liveStation?: CanonStation;
};

/** 世界记录决定第几次入场。仅作品资料能跨入场复用，不借用其他存档或同名世界的活动状态。 */
export function codexVisit(input: VisitInput) {
  const { activeId, world, recordId, liveStation } = input;
  const history = input.records.filter(r => r?.name && (r.status === 'active' || r.status === 'left'));
  const selected = history.find(r => r.id === activeId && r.status === 'active');
  // 老档中地点有时追加到当前世界名，不能仅凭前缀把「最终幻想10」认作「最终幻想1」。
  const stationName = (name: string) => liveStation &&
    (equals(name, liveStation.name) || equals(name, canonTitle(liveStation)));
  const follows = selected && (!world?.trim() || equals(selected.name, world) ||
    (stationName(selected.name) && stationName(world)) ||
    (world.startsWith(selected.name) && /^[·・｜|—\s]/.test(world.slice(selected.name.length))));
  const active = follows ? selected : history.find(r => r.status === 'active' && equals(r.name, world));
  const follow = !recordId;
  const record = follow ? (isHomeWorld(world) ? undefined : active) : history.find(r => r.id === recordId);
  const worldName = (record?.name || (follow ? world : '')).trim();
  const current = !!worldName && !isHomeWorld(worldName) && (follow || (!!active && record?.id === active.id));
  const card = record?.cardSnapshot;
  const chaos = !!(card?.priorLegacy || card?.plotDrift || /混沌世界/.test(card?.worldType || ''));
  const original = /原创|原生世界|自创/.test(card?.worldType || '');
  const explicitStation = /原著路线/.test(card?.worldType || '');
  const live = current && !chaos && !original && stationName(worldName) ? liveStation : undefined;
  const station = live ?? (explicitStation && !chaos ?
    CANON_STATIONS.find(s => equals(s.name, worldName)) : undefined);
  const home = !record && (!worldName || isHomeWorld(worldName));
  const defaultWork = station ? canonTitle(station) : home ? '' : worldName;
  const workName = input.work?.trim() || defaultWork;
  const related = !home && (equals(workName, defaultWork) || equals(workName, worldName));
  const records = history.map(r => ({ id: r.id, name: r.name, status: r.status, instanceId: r.instanceId || 1 }))
    .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
  const repeated = history.filter(r => equals(r.name, worldName)).length > 1;
  return { record, records, worldName, current, home, chaos, original, station, live, workName, related, repeated };
}

type LibraryResult = { detailName: string; workCandidates: string[]; library: CodexEntry[]; unavailable?: boolean };
const empty: LibraryResult = { detailName: '', workCandidates: [], library: [] };

/** 打开面板只读现成的资料。未预取时仅加载静态清单和分片，不发起模型或社区查询。 */
export async function readCodexLibrary(work: string, edit?: string): Promise<LibraryResult> {
  if (!work) return empty;
  if (edit?.trim()) return { ...empty, detailName: work, library: codexLibraryEntries(edit, work, '资料库 · 本机修订') };
  const cached = getCachedDetail(work);
  if (cached?.name === work) return { ...empty, detailName: work, library: codexLibraryEntries(cached.plot, work) };
  const names = await loadWorldIndex();
  if (!names.length) return { ...empty, unavailable: true };
  const { name, suggestions } = matchCodexWork(names.map(n => n.name), work);
  if (!name) return { ...empty, workCandidates: suggestions };
  const revised = useWorldEdit.getState().edits[name]?.plot;
  const detail = revised ? { name, plot: revised } : getCachedDetail(name) ?? await getBaseWorldDetail(name);
  if (detail?.name !== name) return { ...empty, unavailable: true };
  return { ...empty, detailName: name, library: codexLibraryEntries(detail.plot, name, revised ? '资料库 · 本机修订' : '世界资料库') };
}

function useLibrary(work: string) {
  const edit = useWorldEdit(s => s.edits[work]?.plot);
  const [result, setResult] = useState<{ work: string; edit?: string; data: LibraryResult }>();
  useEffect(() => {
    if (!work) return;
    let live = true;
    readCodexLibrary(work, edit).catch(() => ({ ...empty, unavailable: true })).then(data => {
      if (live) setResult({ work, edit, data });
    });
    return () => { live = false; };
  }, [work, edit]);
  // 切换作品的第一帧也必须清空旧资料，不能等 effect 跑完才清。
  const match = !!work && result?.work === work && result.edit === edit;
  return { ...(match ? result.data : empty), loading: !!work && !match };
}

export function useCodexContext(recordId?: string, work?: string) {
  const history = useWorldRecord(s => s.records);
  const activeId = useWorldRecord(s => s.activeId);
  const world = useMisc(s => s.worldName);
  const index = useCanonRoute(s => s.enabled ? s.stationIndex : -1);
  const actor = useCanonRoute(s => s.suxiao);
  const routePhase = useCanonRoute(s => s.worldPhase);
  const progress = useCanonRoute(s => s.stations);
  const visit = useMemo(() => codexVisit({ records: history, activeId, world, recordId, work, liveStation: CANON_STATIONS[index] }),
    [history, activeId, world, recordId, work, index]);
  const { worldName, current, workName, related, home, records, record, station, repeated } = visit;
  const card = record?.cardSnapshot;
  const phase = related && visit.live && routePhase > 0 && routePhase <= visit.live.suxiao.track.length ? routePhase : undefined;
  const query = related && (visit.original || visit.chaos) ? '' : workName;
  const { detailName, workCandidates, library, loading, unavailable } = useLibrary(query);
  const canon = (related && !visit.original && (station || /同人|衍生/.test(card?.worldType || '')))
    || detailName || (!related && workName);
  const kind: 'canon' | 'original' | 'chaos' = related && visit.chaos ? 'chaos' : canon ? 'canon' : 'original';

  const npcs = useNpc(s => s.npcs);
  const factions = useFaction(s => s.factions);
  const items = useItems(s => s.items);
  const locations = useLocations(s => s.nodes);
  const playerLocation = usePlayer(s => s.profile.location);
  const tasks = useMisc(s => s.tasks);
  const archived = useMisc(s => s.archivedTasks);
  const frozen = useMisc(s => s.frozenTasks);
  const events = useMisc(s => s.worldEvents);
  const entries = useMemo(() => {
    if (!related) return library;
    const route = station ? { station, phase, actor: visit.live ? actor : undefined,
      progress: visit.live && !repeated ? progress[station.id] : undefined } : undefined;
    return buildCodexRun({ name: worldName, record, current, repeated, route, npcs, factions, items, locations,
      tasks, archived, frozen: frozen ?? [], events }, library);
  }, [visit.live, actor, progress, phase, station, current, worldName, record, related, repeated,
    npcs, factions, items, locations, tasks, archived, frozen, events, library]);

  const anchor = related ? card?.entryPoint || station?.world.era || record?.enteredAt?.worldTime || '' : '';
  const region = related ? (current && playerLocation || card?.region || '') : '';
  const notice = !related && workName ? '独立查阅作品，不关联本局经历。' :
    unavailable ? '暂时无法读取资料库，仍可查阅本局记录。' :
    kind === 'chaos' ? '前人遗产和偏移取自入场卡，不代表已经获得物品。' :
    kind === 'canon' && !phase ? '原著时点尚未确认，按进度阅读时仅展示已知内容。' :
    kind === 'original' && !home && !loading ? '暂未匹配原著，当前展示本局已知记录。' : '';
  return { worldName, workName, recordId: record?.id || '', home, current, related, records, kind, anchor, region,
    entries, phase, detailName, workCandidates, loading, notice };
}
