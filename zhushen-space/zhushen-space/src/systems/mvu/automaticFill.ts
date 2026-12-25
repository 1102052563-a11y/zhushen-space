import { useCharacters } from '../../store/characterStore';
import { useLocks } from '../../store/lockStore';
import type { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { runStateTransaction, StateTransactionError } from '../stateTransaction';
import { type Data } from './castFields';
import { publicMvuText } from './publicPaths';
import { planFallbackMinimum } from './fallbackMinimum';

type Actors = Record<string, Data>;

// 网络等待期间头像、时间戳、频道和后台任务常会替换整个 store。
// 按实际角色、装备和 E 编号校对，写入计划始终以返回时的档案与锁重新构建。
export function fillScope(actors: Actors) {
  const { turnCount, worldName, worldTier } = useMisc.getState();
  const ids = Object.keys(actors).sort();
  const identity: unknown[] = [turnCount, worldName, worldTier, usePlayer.getState().profile.name];
  const inventories = new Map<string, string>();
  for (const id of ids) {
    const n = useNpc.getState().npcs[id], ch = useCharacters.getState().characters[id];
    identity.push([id, n.name, n.mvuUid, n.ownerId, n.npcTag, n.onScene, !!n.isDead]);
    inventories.set(id, JSON.stringify([n.items ?? [], ch?.skills ?? [], ch?.traits ?? [], ch?.titles ?? [],
      n.mvuLoadoutReady, n.kitDone, n.profession, n.realm, actors[id]._待详述]));
  }
  return { identity: JSON.stringify(identity), inventories, autoEquip: useSettings.getState().allowAutoEquipNpc,
    locks: new Set(Object.keys(useLocks.getState().locks)) };
}

export function reconcileFill(start: ReturnType<typeof fillScope>, actors: Actors) {
  const latest = fillScope(actors);
  if (start.identity !== latest.identity) throw Error('回合、世界或在场人物身份已变化，已停止自动修复，未应用旧返回。');
  const protectedIds = new Set<string>();
  const skipped: string[] = [];
  for (const [id, inventory] of start.inventories) {
    // 不用旧的 E1 等序号修改新条目，也不重新发放等待期间失去的装备与能力。
    if (inventory !== latest.inventories.get(id) || start.autoEquip !== latest.autoEquip ||
        [...start.locks].some(k => !latest.locks.has(k) &&
          (k.startsWith('npc:' + id + ':') || k.startsWith('char:' + id + ':') || k.startsWith('item:I_' + id + '_')))) {
      protectedIds.add(id);
      skipped.push(id + ' 的装备、能力、职业或穿戴设置已变，保留当前条目，仅核对档案文字。');
    }
  }
  return { protectedIds, skipped, ids: [...start.inventories.keys()].filter(id => !protectedIds.has(id)) };
}

type Outcome = Omit<NonNullable<ReturnType<typeof useMvuRollFailure.getState>['fill']>, 'id'>;

// 只在规划时恢复格式或退回纯本地方案。实际事务失败绝不能二次落地。
export function finishAutomaticFill(raw: string, pending: string | undefined, story: string,
  scope: ReturnType<typeof reconcileFill>, unchanged: () => boolean, build: () => { commit(): Outcome }): Outcome {
  function check() {
    if (!unchanged()) throw Error('提交前人物或档案锁再次变化，已停止自动修复。');
  }
  check();
  let plan: { commit(): Outcome } | undefined;
  let reason = pending;
  if (!reason && !raw.trim()) reason = '补档接口返回为空。';
  if (!reason) {
    try { plan = build(); }
    catch (e) {
      if (e instanceof StateTransactionError || (e instanceof Error && e.name === 'AbortError')) throw e;
      reason = e instanceof Error ? e.message : '返回未通过补档校验。';
    }
  }
  let empty: Outcome | undefined;
  if (plan) {
    check();
    const result = plan.commit();
    const skipped = [...scope.skipped, ...(result.skipped ?? [])];
    const repaired = skipped.length || result.repairs?.length || result.detail?.skipped.length || result.loadout?.local;
    if (result.count || result.loadout)
      return { ...result, ...(skipped.length ? { skipped } : {}), ...(repaired ? { localRepair: true } : {}) };
    // 单人补录可能全是过短的条目或空数组，此时没有执行任何写入。
    empty = result;
    reason = result.detail?.skipped.length ? '所选人物的条目均未达到字数要求。' : '所选人物没有可追加的有效条目。';
  }

  check();
  const local = planFallbackMinimum(scope.ids, story);
  check();
  if (local.apply) runStateTransaction('MVU 自动补齐已有角色基础档案', local.apply);
  const skipped = [...scope.skipped, ...(empty?.skipped ?? []), ...local.skipped];
  return { ...empty, count: local.count, loadout: local.loadout, code: raw, localRepair: true,
    fallbackReason: reason ? publicMvuText(reason) : '没有通过校验的操作。', ...(skipped.length ? { skipped } : {}) };
}
