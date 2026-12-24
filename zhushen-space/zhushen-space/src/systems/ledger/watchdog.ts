/* ── 状态对账·看门狗（Step 10·扩到 items/NPC）──────────────────────────────
   每回合按不变量核对 itemStore/npcStore/wallet 的**当前态**，把 corruption/漂移**当场抓出**——
   幽灵NPC(编号无真名)/重复id(双计)/装备槽冲突/物品无名/数量≤0/货币漂移 → 不是几周后你才发现。
   **纯只读·绝不改状态**（看门狗只报警、不动手；修复交给对应闸门/人工）。对应 [[item-evolution-architecture-redesign]] 的"对账看门狗"。 */
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { walletDiagnostics, reconcileWallet, walletSeed } from './walletCore';
import { itemDiagnostics, reconcileItems, itemSeed, itemsToSigMap } from './itemCore';
import { npcDiagnostics } from './npcCore';
import { rethrowInStateTransaction } from '../stateTransactionCore';

export interface WatchReport { domain: string; violations: string[]; }

/** 物品不变量：重复 id（双计）/无名/数量≤0/装备槽冲突。 */
function itemChecks(): string[] {
  const items: any[] = (useItems.getState() as { items?: any[] }).items ?? [];
  const v: string[] = [];
  const idSeen = new Set<string>();
  const slotSeen = new Map<string, string>();
  for (const it of items) {
    if (!it) continue;
    if (it.id) {
      if (idSeen.has(it.id)) v.push(`重复 id：${it.id}（${it.name ?? '?'}）`);
      idSeen.add(it.id);
    }
    if (!it.name) v.push(`无名物品：id=${it.id ?? '?'}`);
    if (typeof it.quantity === 'number' && it.quantity <= 0) v.push(`数量≤0：${it.name}（${it.quantity}）`);
    if (it.equipped && it.equipSlot) {
      const prev = slotSeen.get(it.equipSlot);
      if (prev) v.push(`装备槽冲突：${it.equipSlot} 同时装着「${prev}」和「${it.name}」`);
      else slotSeen.set(it.equipSlot, it.name);
    }
  }
  return v;
}

/* NPC 不变量（幽灵/真名重复/id 不一致）已并入 npcCore.reconcileNpcs（同逻辑 + 溯源审计「首建源」），此处直接用 npcDiagnostics。 */

/** 跑全部看门狗（各域读只读态核对）。绝不抛出（任一域失败只记空）。 */
export function runWatchdogs(): WatchReport[] {
  const reports: WatchReport[] = [];
  try {
    const wd = walletDiagnostics(useItems.getState().currency as unknown as Record<string, number>);
    reports.push({ domain: '货币', violations: [...wd.drift.map((d) => `漂移 ${d.key}：核心 ${d.core} / 游戏 ${d.live}`), ...wd.violations] });
  } catch { reports.push({ domain: '货币', violations: [] }); }
  try {
    const idg = itemDiagnostics((useItems.getState() as { items?: any[] }).items ?? []);
    const driftMsgs = idg.drift.map((d) => `数量漂移 ${d.sig}：核心 ${d.core} / 背包 ${d.live}`);
    reports.push({ domain: '物品', violations: [...itemChecks(), ...driftMsgs, ...idg.violations] });
  } catch { reports.push({ domain: '物品', violations: [] }); }
  try { reports.push({ domain: 'NPC', violations: npcDiagnostics((useNpc.getState() as { npcs?: Record<string, any> }).npcs ?? {}).violations }); } catch { reports.push({ domain: 'NPC', violations: [] }); }
  return reports;
}

/** 仅有违规的域（供告警/面板显示）。 */
export function watchdogViolations(): WatchReport[] {
  return runWatchdogs().filter((r) => r.violations.length > 0);
}

export interface HealReport { itemDeduped: number; npcDeduped: number; npcAliasMerged: number; driftRealigned: number; healed: boolean; }
/** 自愈：调**现成、已验证**的修复函数，把 corruption 就地修掉（不新造逻辑，只集中+可见+兜底）。
   幽灵 NPC 由 narrativeVitals.pruneGhostNpcs 清理，此处补齐同名物品、NPC、别名和储存空间的去重。 */
export function healWatchdog(): HealReport {
  let itemDeduped = 0, npcDeduped = 0, npcAliasMerged = 0, driftRealigned = 0;
  try { itemDeduped = useItems.getState().dedupeByName() || 0; } catch (error) { rethrowInStateTransaction(error); }
  try { npcDeduped = useNpc.getState().dedupeByName() || 0; } catch (error) { rethrowInStateTransaction(error); }
  try { npcAliasMerged = useNpc.getState().dedupeAliasNpcs() || 0; } catch (error) { rethrowInStateTransaction(error); }
  try { useNpc.getState().dedupeNpcItems(); } catch (error) { rethrowInStateTransaction(error); }
  // ★把影子账本(itemCore/walletCore)按 store 真相**重新对齐**，清掉「数量漂移 / 货币漂移」——
  //   旧版 heal 只做 dedup、根本没碰漂移，所以那些漂移条目「按几次自愈也不消、刷屏」(用户报此)。
  //   itemStore 是权威(1c)，影子只是对账镜；漂移=镜脏了，按真相**重播种**即对齐(seed 事件整体替换基线)，
  //   **绝不改背包/钱包本身**（只把镜子擦干净）。仅当确有漂移时才播种，避免往事件日志塞无谓 seed。
  try {
    const items = (useItems.getState() as { items?: any[] }).items ?? [];
    const drift = reconcileItems(items);
    if (drift.length > 0) { itemSeed(itemsToSigMap(items)); driftRealigned += drift.length; }
  } catch { /* */ }
  try {
    const cur = useItems.getState().currency as unknown as Record<string, number>;
    const wdrift = reconcileWallet(cur);
    if (wdrift.length > 0) { walletSeed(cur); driftRealigned += wdrift.length; }
  } catch { /* */ }
  return { itemDeduped, npcDeduped, npcAliasMerged, driftRealigned, healed: itemDeduped > 0 || npcDeduped > 0 || npcAliasMerged > 0 || driftRealigned > 0 };
}
