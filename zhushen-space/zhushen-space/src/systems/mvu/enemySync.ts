import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, looksDead, useNpc, type NpcRecord } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { autoGenMissingAttrs, ensureNpcLuck, ensureNpcVitalsCap, npcPanelLimits } from '../narrativeVitals';
import { isCompanionTag } from '../petEvolution';
import { isTransientSummon } from '../summonIdentity';
import { availableMvuNpc, buildCast } from './cast';
import { keyOf } from './castFields';
import { profilePatch } from './castProfile';
import { castIdentities } from './castScene';
import { parseEnemyInfo, type EnemyInfo } from './enemyInfo';
import { withMvuBounds, withMvuScope } from './limits';
import { MvuValidationError } from './validation';
import type { MvuBaseline, MvuSettlement } from './narrative';

export function enemyRepairBaseline(anchor: MvuBaseline) {
  if (!anchor.pendingEnemies) return anchor.data;
  const present = { ...anchor.data.在场NPC as Record<string, unknown> };
  const outside = { ...anchor.data._离场NPC as Record<string, unknown> };
  for (const [id, row] of Object.entries(anchor.pendingEnemies)) {
    if (!/^[CG]\d+$/.test(id)) continue;
    present[id] = row;
    delete outside[id];
  }
  return { ...anchor.data, 在场NPC: present, _离场NPC: outside };
}

/** 只处理正文明确给出的资料。先按本回合实际档案合并别名、重复行，再各写一次。 */
export function syncEnemyInfo(story: string, turn: number, before: Record<string, NpcRecord>, mvu?: MvuSettlement, input = '') {
  const rows = parseEnemyInfo(story);
  if (!rows.length) return [];
  const { npcs, upsertNpc } = useNpc.getState();
  const people = Object.values(npcs);
  const names = castIdentities(people, usePlayer.getState().profile.name);
  const used = new Set([...Object.keys(npcs), ...Object.keys(useCharacters.getState().characters),
    ...people.map(n => n.ownerId)]);
  const grouped = new Map<string, EnemyInfo>();
  let next = 1;
  for (const row of rows) {
    const key = keyOf(row.name);
    let id = names.get(key);
    if (!key || id === null) continue; // 玩家、同名歧义都不能凭正文挑选编号
    if (id === undefined) {
      if (isTransientSummon({ name: row.name }, story)) continue;
      while (used.has('C' + next) || useLocks.getState().locksWithPrefix('npc:C' + next + ':').length) next++;
      id = 'C' + next++;
      names.set(key, id);
    }
    const prev = grouped.get(id);
    grouped.set(id, prev ? { ...prev, ...row, name: prev.name } : row);
  }
  const notes: string[] = [];
  const changed = new Set<string>();
  const initialize = new Set<string>();
  for (const [id, row] of grouped) {
    const n = npcs[id], old = before[id];
    const locked = (field: keyof NpcRecord) => isLockedKey(lkNpcField(id, field));
    // 保护死亡、归档、跨世界、派遣和玩家锁定。不能用遭遇时的表格撤销本楼的离场。
    if (n && (!availableMvuNpc(n) || isCompanionTag(n) || !n.onScene && (locked('onScene') || old?.onScene !== false))) continue;
    const patch: Partial<NpcRecord> = n ? {} : {
      name: row.name, profession: '敌对生物', npcTag: '土著', worldName: useMisc.getState().worldName,
      unitType: '凶兽魔兽', relations: 'B1:敌对',
    };
    if (!locked('onScene')) patch.onScene = true;
    if (!locked('lastSeenTurn')) patch.lastSeenTurn = turn;
    if (!locked('inCombat') && !(old?.inCombat && !n?.inCombat)) patch.inCombat = true;
    if (row.count != null && !locked('enemyCount')) patch.enemyCount = row.count;
    // 同一行的状态只描述观察结果，死亡和离场仍由正式结算判定。
    if (row.status && !looksDead(row.status) && !locked('status') &&
        (!n || (old ? n.status === old.status : !n.status || n.status === '一切正常'))) patch.status = row.status;
    // 同楼刚建档或已由 MVU 改动的栏优先。其余正文观测沿用正式档案的阶位、强度窗口和单次成长限制。
    const tier = row.tier && !locked('realm') && (!n || (old ? n.realm === old.realm : !n.realm));
    const strength = row.strength && !locked('bioStrength') && (!n || (old ? n.bioStrength === old.bioStrength : !n.bioStrength));
    if (tier || strength) {
      const change = { ...(tier && { 阶位: row.tier }), ...(strength && { 生物强度: row.strength }) };
      try {
        const result = withMvuBounds(notes, () => withMvuScope(id, () =>
          profilePatch(n ?? defaultNpcRecord(id), change, story, !n)));
        const role = n?.profession || patch.profession;
        if (result.realm) patch.realm = result.realm + (role && !result.realm.includes('|') ? '|' + role : '');
        if (result.bioStrength) patch.bioStrength = result.bioStrength;
      } catch (error) {
        if (!(error instanceof MvuValidationError)) throw error;
        notes.push(id + ' 的敌方阶位或生物强度格式不正确，已保留原值');
      }
    }
    if ((row.traits || row.weakness) && !locked('extra')) {
      patch.extra = { ...n?.extra };
      if (row.traits) patch.extra.敌方特征 = row.traits;
      if (row.weakness) patch.extra.弱点 = row.weakness;
    }
    if (row.traits) {
      if (!locked('appearanceDetail') && (!n?.appearanceDetail || n.appearanceDetail === n.extra?.敌方特征))
        patch.appearanceDetail = row.traits;
    }
    const stats = { ...n?.enemyStats };
    const canSet = !locked('enemyStats') && !n?.attrsLocked;
    if (canSet && row.attack != null) stats.patk = row.attack;
    if (canSet && row.defense != null) stats.pdef = row.defense;
    // MVU 同楼已经结算的伤害、消耗优先。只有当前值时保留上限，不能把受伤误当成降上限。
    for (const [key, limit, field, value, max, ratio] of [
      ['hp', 'maxHp', 'maxHp', row.hp, row.maxHp, n?.hpRatio],
      ['mp', 'maxMp', 'maxEp', row.ep, row.maxEp, n?.epRatio],
    ] as const) {
      if (value == null || locked(key) || locked(limit)) continue;
      if (canSet && max != null && !Object.keys(ratio ?? {}).length) stats[field] = max;
      const settled = n?.[key] != null && (old ? n[key] !== old[key] : n[key] !== n[limit]);
      patch[key] = settled ? n[key] : value;
      if (stats[field] != null && !Object.keys(ratio ?? {}).length) patch[limit] = stats[field];
    }
    if (canSet && Object.keys(stats).length) patch.enemyStats = stats;
    if (n?.attrs) {
      const limits = npcPanelLimits({ ...n, ...patch });
      if (patch.hp != null) patch.hp = Math.min(limits.maxHp, patch.hp);
      if (patch.mp != null) patch.mp = Math.min(limits.maxMp, patch.mp);
    } else if (!n?.attrsLocked && !locked('attrs')) initialize.add(id);
    upsertNpc(id, patch);
    changed.add(id);
    notes.push((n ? '敌方信息同步' : '敌方信息自动建档') + ' · ' + id + ' ' + row.name);
  }
  if (initialize.size) {
    const fresh = (id: string) => initialize.has(id);
    autoGenMissingAttrs(fresh);
    ensureNpcLuck(fresh);
    ensureNpcVitalsCap(fresh);
  }
  if (changed.size && mvu?.plan.pending && mvu.before) {
    const present = buildCast(input).data.在场NPC as Record<string, unknown>;
    const pendingEnemies = Object.fromEntries(Object.entries(present).filter(([id]) => changed.has(id)));
    mvu.before = { ...mvu.before, pendingEnemies };
  }
  return notes;
}
