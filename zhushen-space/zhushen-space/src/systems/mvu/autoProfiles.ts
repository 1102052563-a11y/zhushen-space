import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkCharSkill, lkCharTrait, lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { isMvuMode } from '../../store/variableMode';
import { isPetLike } from '../petEvolution';
import type { captureTurnValues } from '../turnChanges';
import { availableMvuNpc } from './cast';
import { equal, type Data, type Write } from './castFields';
import { castRows, planCastRows } from './castRows';
import { detailReport } from './detailLength';
import { loadoutContext } from './loadoutAdditions';
import { isGearPiece, minimumGroups, targets } from './loadoutMinimum';
import { withNpcLoadoutNumbers } from './loadoutNumbers';
import { completeNewNpcGear } from './newNpcGear';
import { fullNpcTier, tierForCast } from './npcTier';
import { onNpcLoadoutLoss } from './npcLoss';
import { minimumReport, planMinimum } from './profileLoadout';

type Snapshot = Pick<ReturnType<typeof captureTurnValues>, 'characters' | 'npcs'>;
type Ready = NonNullable<NpcRecord['mvuLoadoutReady']>;

// 两次正文之间的手动删除不会出现在本轮差异里。沿用各组原有标记，不为从未给过的组置位。
onNpcLoadoutLoss((id, group) => {
  if (!id.startsWith('C') || !isMvuMode() || !useSettings.getState().mvuContext.tieredNpcs) return;
  const n = useNpc.getState().npcs[id];
  if (!n || isPetLike(n) || n.mvuLoadoutReady?.[group] || isLockedKey(lkNpcField(id, 'mvuLoadoutReady'))) return;
  useNpc.getState().upsertNpc(id, { mvuLoadoutReady: { ...n.mvuLoadoutReady, [group]: true } });
});

// 旧存档第一次成功结算时，只为本轮未改动、未锁定的旧条目补空字段。
// 沿用 MVU 子表的编号、类型及数值校验，避免把内部字段或展示说明直接写回。
function planOldNumbers(n: NpcRecord, before: Snapshot, ready: Ready, story: string) {
  const { id } = n;
  const prev = before.characters[id], ch = useCharacters.getState().characters[id];
  const writes: Write[] = [];
  if (!before.npcs[id]) return writes;
  const view = castRows(n, ch), change: Data = {};
  const locked = (prefix: string) => useLocks.getState().locksWithPrefix(prefix).length > 0;
  function fill(group: '技能' | '天赋' | '背包', key: string) {
    const table = view[group] as Record<string, Data>;
    if (!Object.hasOwn(table, key)) return;
    const row = table[key];
    const next = withNpcLoadoutNumbers(group === '背包' ? '新增物品' : '新增' + group, row, n);
    if (equal(row, next)) return;
    const changed = (change[group] ??= { ...table }) as Record<string, Data>;
    changed[key] = next;
  }
  if (!ready.skills && !isLockedKey(lkNpcField(id, 'skills'))) {
    for (const s of ch?.skills ?? []) if (prev?.skills.includes(s) && !locked(lkCharSkill(id, s.name, ''))) fill('技能', s.id);
  }
  if (!ready.traits && !isLockedKey(lkNpcField(id, 'traits'))) {
    for (const t of ch?.traits ?? []) if (prev?.traits.includes(t) && !locked(lkCharTrait(id, t.name, ''))) fill('天赋', t.name);
  }
  if (!ready.gear && !isLockedKey(lkNpcField(id, 'items'))) {
    for (const it of n.items ?? []) if (isGearPiece(it) && !it.locked && before.npcs[id].items?.includes(it) &&
      !locked(lkItemField(it.id, ''))) fill('背包', it.id);
  }
  if (Object.keys(change).length) planCastRows(n, view, change, writes, story);
  return writes;
}

// 只在已通过验证的正文事务内执行。库存下降不是初始化缺口，尤其是旧档首次迁移的同一回合。
export function autoCompleteMvuProfiles(before: Snapshot, story: string,
  { recipients, native, opening }: { recipients?: ReadonlySet<string>; native?: boolean; opening?: boolean } = {}) {
  const changes: string[] = [], checks: string[] = [];
  const tiered = useSettings.getState().mvuContext.tieredNpcs;
  const { tasks, worldName } = useMisc.getState();
  const tier = tierForCast(tiered, tasks, worldName);
  for (const [id, record] of Object.entries(useNpc.getState().npcs)) {
    const fresh = !before.npcs[id];
    if (id !== record.id || !id.startsWith('C') || (!fresh && (native || (!record.onScene && !(tiered && before.npcs[id]?.onScene)))) ||
      !availableMvuNpc(record) || isPetLike(record)) continue;
    if (fresh) {
      const gear = completeNewNpcGear(record, !!opening || fullNpcTier(tier(record)), story);
      if (gear.summary) changes.push(gear.summary);
      if (gear.issue) checks.push(gear.issue);
    }
    // 原生模式只补新人的初始装备，其他档案和能力仍按模型原文写入。
    if (native || isLockedKey(lkNpcField(id, 'mvuLoadoutReady'))) continue;
    const n = useNpc.getState().npcs[id];
    // 已有人物本轮发生实物交接时不夹带初始化发放。下次普通建档仍可补齐。
    if (recipients?.has(id)) continue;
    const ready = { ...n.mvuLoadoutReady };
    if (ready.gear && ready.skills && ready.traits) continue;
    const { old } = loadoutContext(id, {});
    if (before.npcs[id]?.items?.some(it => isGearPiece(it) && !old.新增物品.some(o => o.id === it.id && isGearPiece(o)))) ready.gear = true;
    const prev = before.characters[id];
    if (prev?.skills.some(s => !old.新增技能.some(o => o.id === s.id))) ready.skills = true;
    if (prev?.traits.some(t => !old.新增天赋.some(o => o.name === t.name))) ready.traits = true;
    // 先记录本轮售出、遗忘、移除，含离场当轮。未出示过的组保持未初始化，日后参战才首次补缺。
    if (tiered && n.kitDone && !n.items?.length) ready.gear = true;
    if (minimumGroups.some(k => ready[targets[k]] && !n.mvuLoadoutReady?.[targets[k]]))
      useNpc.getState().upsertNpc(id, { mvuLoadoutReady: ready });
    if (!n.onScene || !fullNpcTier(tier(n))) continue;
    const label = n.name.split('|')[0];
    const issue = (e: unknown) => checks.push(label + ' · ' + (e instanceof Error ? e.message : '本地补齐未通过校验'));
    let updates: Write[] = [];
    try { updates = planOldNumbers(n, before, ready, story); }
    catch (e) { issue(e); }
    // 规划失败不会否决正文。任何实际写入失败仍须由外层事务整体回滚。
    for (const apply of updates) apply();
    if (updates.length) changes.push(label + ' · 补全旧档数值 ' + updates.length + ' 项');
    const report = minimumReport();
    let plan;
    try { plan = planMinimum(id, {}, story, report, detailReport()); }
    catch (e) { issue(e); continue; }
    plan.apply();
    if (plan.summary) changes.push(plan.summary);
    checks.push(...report.missing);
  }
  return { changes, checks };
}
