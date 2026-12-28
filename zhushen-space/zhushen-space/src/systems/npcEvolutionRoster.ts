import { isPetLike } from './petEvolution';
import { usePetEvo } from '../store/petEvoStore';
import { type DriveCtx, driveOf } from './npcDrive';
import { useMisc } from '../store/miscStore';
import { sameWorld, scopeOfNpc } from './worldScope';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useNpcEvo, type NpcScheduling } from '../store/npcEvoStore';
import { type RosterGateItem, localNameScan, runRosterGate } from './rosterGate';
import { trimNarrative, getNpcApi } from './npcEvolutionHelpers';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { NPC_EVO_GATE_RULE } from '../promptRules';
import { reportConsistency } from './evoGuard';

/** 宠物/召唤物是否**已被分流**到独立的宠物演化：只有「宠物演化」真的启用了才算。
    关着时宠物仍留在 NPC 演化里兜底——否则「标成宠物 → 宠物演化没开 → 从此没任何阶段演化它」会是个静默陷阱。
    （🐾面板/宠物表按标签分，与本判定无关；这里只管"谁来演化它"。）*/
const petRoutedAway = (n: NpcRecord) => isPetLike(n) && usePetEvo.getState().settings.enabled;

// 筛选必须早于好友和离场名额分配。回包时也要重查，玩家可能已归档或切换世界。
export function availableNpc(n: NpcRecord | undefined): n is NpcRecord {
  return !!n && !n.archived && !n.isCanonLocked && n.frozenAt == null && !petRoutedAway(n) &&
    (scopeOfNpc(n) !== 'world' || !n.worldName || sameWorld(n.worldName, useMisc.getState().worldName));
}

/* 驱动力上下文：任务面板 + 当前世界的近期大事 + 最近正文。名字命中即算有关联（见 systems/npcDrive）。 */
function buildDriveCtx(narrative: string): DriveCtx {
  try {
    const M = useMisc.getState();
    const questText = (M.tasks ?? []).map((t) => `${t.name ?? ''} ${t.desc ?? ''} ${(t.rings ?? []).map((r) => r.goal ?? '').join(' ')}`).join('\n');
    const worldText = (M.worldEvents ?? [])
      .filter((e) => !e.worldName || sameWorld(e.worldName, M.worldName || ''))
      .slice(-5).map((e) => `${e.location ?? ''} ${e.desc ?? ''}`).join('\n');
    return { questText, worldText, narrative };
  } catch { return { questText: '', worldText: '', narrative: '' }; }
}

/* ─── 策略B 第二段：调度（计算重点演化列表）─── */
function passFrequency(rec: NpcRecord, turn: number, sch: NpcScheduling): boolean {
  const interval = Math.max(1, rec.freqInterval ?? sch.defaultFreqInterval ?? 1);
  // date 模式暂回落到 turn 行为（无稳定游戏日期源）
  const last = rec.lastEvolvedTurn ?? -Infinity;
  return (turn - last) >= interval;
}

export function computeFocusList(createdIds: Set<string>, turn: number, narrative: string): string[] {
  const { npcs } = useNpc.getState();
  const { scheduling } = useNpcEvo.getState().settings;
  const eligible = (n?: NpcRecord) => availableNpc(n) && (scheduling.skipDead === false || !n.isDead);

  // 手动模式：只推进「手动重点列表」（+本轮新登场，确保新角色至少建档一次）
  if (scheduling.targetMode === 'manual') {
    const ids = new Set<string>([...createdIds, ...(scheduling.manualFocusIds ?? [])]);
    return [...ids].filter(id => eligible(npcs[id]));
  }

  const must = new Set<string>();
  createdIds.forEach(id => { if (eligible(npcs[id])) must.add(id); });
  const candidates = Object.values(npcs).filter(eligible);
  for (const n of candidates) if (n.onScene) must.add(n.id);

  // 驱动力闸门（systems/npcDrive）：离场角色必须至少有一项行动驱动力（羁绊/任务/局势/社交），
  // 三无 → 判定【静滞】，本轮不花演化 API（他仍然跑轨道A 零 API 自治，不会被冻住）。
  const driveCtx = buildDriveCtx(narrative);
  const staticIds: string[] = [];
  const offCands = candidates
    .filter(n => !n.onScene && !must.has(n.id))
    .filter((n) => { if (driveOf(n, driveCtx) != null) return true; staticIds.push(n.id); return false; })
    .filter((n) => passFrequency(n, turn, scheduling))
    .sort((a, b) => {
      const aB = /B1/.test(a.relations) ? 1 : 0;
      const bB = /B1/.test(b.relations) ? 1 : 0;
      if (aB !== bB) return bB - aB;
      return (b.lastSeenTurn ?? 0) - (a.lastSeenTurn ?? 0);
    })
    .slice(0, Math.max(0, scheduling.offSceneQuota))
    .map((n) => n.id);

  // 好友栏：处于好友栏的契约者每回合优先演化（与在场/离场配额独立，按"最久未演化"轮换）
  const friendsPerTurn = Math.max(0, scheduling.friendsPerTurn ?? 3);
  const friendIds = friendsPerTurn > 0
    ? candidates
        .filter(n => n.isFriend && !must.has(n.id))
        .sort((a, b) => (a.lastEvolvedTurn ?? 0) - (b.lastEvolvedTurn ?? 0))
        .slice(0, friendsPerTurn)
        .map((n) => n.id)
    : [];

  if (staticIds.length) console.log(`[驱动力] ⏸ 本轮静滞 ${staticIds.length} 人（无羁绊/任务/局势关联·不花演化API，仍走轨道A）`);
  return [...new Set([...must, ...friendIds, ...offCands])];
}

export function cleanupEligible(n: NpcRecord | undefined, turn: number) {
  const { scheduling } = useNpcEvo.getState().settings;
  return scheduling.cleanupEnabled && availableNpc(n) && !n.onScene && !n.isBond && !n.keepForever && !n.isDead
    && (turn - (n.lastSeenTurn ?? 0)) >= scheduling.cleanupCycle * 2;
}

/* ─── 策略B 第四段：清理提醒（本地启发式建议）─── */
export function maybeAskCleanup(turn: number, setCleanupNpcs: (rows: { id: string; name: string }[]) => void) {
  const { scheduling } = useNpcEvo.getState().settings;
  if (!scheduling.cleanupEnabled) return;
  if (turn % Math.max(1, scheduling.cleanupCycle) !== 0) return;
  const { npcs } = useNpc.getState();
  const stale = Object.values(npcs).filter(n => cleanupEligible(n, turn));
  if (stale.length > 0) {
    console.log('[NPC] 长期不出场建议清理:', stale.map((n) => `${n.id}(${n.name})`).join(', '));
    setCleanupNpcs(stale.map((n) => ({ id: n.id, name: n.name || n.id })));  // 弹出清理提示框
  }
}

/* ─── 死亡 NPC 自动硬删（延迟扫描·带护栏）───
   每回合扫描：① 复活的清空 deadTurn；② 首次发现死亡的盖回合戳（给"误判复活纠偏"留窗口）；
   ③ 死亡满 deadPurgeDelay 回合、且非羁绊/非保留 → hardRemoveNpc 物理删除（连同 characterStore 档案）。
   默认关闭；强死亡证据(isDead 已经过 looksDead 严判)才会触发。 */
export function maybePurgeDead(turn: number) {
  const { scheduling } = useNpcEvo.getState().settings;
  if (!scheduling.autoPurgeDead) return;
  const delay = Math.max(0, scheduling.deadPurgeDelay ?? 3);
  const N = useNpc.getState();
  for (const n of Object.values(N.npcs)) {
    if (!availableNpc(n)) continue;
    if (!n.isDead) {
      if (n.deadTurn != null) N.upsertNpc(n.id, { deadTurn: undefined });  // 复活/误判纠偏 → 清计时
      continue;
    }
    if (n.isBond || n.keepForever) continue;                                // 护栏：羁绊/手动保留不删
    if (n.deadTurn == null) { N.upsertNpc(n.id, { deadTurn: turn }); continue; }  // 首次盖戳，下回合起计延迟
    if (turn - n.deadTurn >= delay) {
      console.log(`[NPC] 死亡满 ${delay} 回合自动清除: ${n.id}(${n.name || ''})`);
      N.hardRemoveNpc(n.id);
    }
  }
}

/* ─── 演化预筛 Gate（借鉴 SoulLink 思想·systems/rosterGate.ts·默认 off）───
   只裁「在场·非新建」的焦点：正文没写到实际变化的在场 NPC 本轮跳过大演化调用——
   省调用之外，更是从源头减少"没变化硬编变化"的防漂压力（与下游成长闸门互补）。
   ⚠ 边界钉死：新建必过（必须建档）；离场目标是驱动力闸门/好友轮换选出的后台自转，不归 Gate 管；
     Gate 失败/解析失败一律 fail-open 全跑；每 N 回合强制全量一轮，防「沉默变化」漏更累积。 */
export async function gateFocusIds(focusIds: string[], narrative: string, createdIds: Set<string>, turn: number,
  current: () => boolean, beforeRequest?: () => boolean): Promise<string[]> {
  const sched = useNpcEvo.getState().settings.scheduling;
  const mode = sched.evoGateMode ?? 'off';
  if (mode === 'off') return focusIds;
  const forceEvery = sched.evoGateForceFullEvery ?? 4;
  if (forceEvery > 0 && turn > 0 && turn % forceEvery === 0) {
    console.log(`[NPC预筛] 第 ${turn} 回合强制全量（每 ${forceEvery} 回合防漏更）`);
    return focusIds;
  }
  const { npcs } = useNpc.getState();
  const gateable = focusIds.filter((id) => npcs[id]?.onScene && !createdIds.has(id));
  if (gateable.length === 0) return focusIds;
  const roster: RosterGateItem[] = gateable.map((id) => ({
    id, name: npcs[id].name,
    hint: [npcs[id].npcTag, npcs[id].profession].filter(Boolean).join('·') || undefined,
  }));
  const trimmed = trimNarrative(narrative).slice(-6000);   // Gate 是轻量调用，正文只喂尾段
  let selected: Set<string>;
  if (mode === 'local') {
    selected = localNameScan(roster, trimmed);   // 零 API：名字出现在正文即入选（抓不到沉默目击者）
  } else {
    // 独立接口槽 npcGate；未配置路由则沿用 NPC 演化接口链
    const gateRouteIds = useSettings.getState().apiRoutes?.['npcGate'] ?? [];
    const chain = gateRouteIds.length ? resolveApiChain('npcGate', getNpcApi()) : resolveApiChain('npc', getNpcApi());
    if (beforeRequest && !beforeRequest()) return focusIds;
    const res = await runRosterGate({ chain, criteria: NPC_EVO_GATE_RULE, roster, narrative: trimmed, label: 'NPC演化预筛Gate' });
    if (!current()) return [];
    if (!res.ok) {
      reportConsistency('evo-gate', `预筛 Gate 失败→本轮回退全量演化：${(res.error ?? '未知').slice(0, 120)}`);
      return focusIds;
    }
    selected = res.selected;
    if (selected.size === 0) {
      // 0 入选可审计（安静回合是合法结果，但要留原文供排查漏选）
      reportConsistency('evo-gate', `预筛 0 入选（在场 ${roster.length} 人未见变化）·Gate 原文：${res.raw.slice(0, 160) || '（空）'}`);
    }
    const unmatched = res.rawNames.length - selected.size;
    if (unmatched > 0) console.warn(`[NPC预筛] Gate 输出 ${unmatched} 个名单外/对不上的名字（已忽略）：`, res.rawNames.join('、'));
  }
  const skipped = gateable.filter((id) => !selected.has(id));
  if (skipped.length) console.log(`[NPC预筛] ⏸ 本轮跳过在场 ${skipped.length} 人（${mode === 'local' ? '正文未点名' : '判定无实际变化'}）：${skipped.map((id) => npcs[id]?.name || id).join('、')}`);
  return focusIds.filter((id) => !npcs[id]?.onScene || createdIds.has(id) || selected.has(id));
}
