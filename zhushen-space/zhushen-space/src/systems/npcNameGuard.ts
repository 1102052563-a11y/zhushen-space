// NPC 名字守卫（约束生成试点·治重名/ghost）—— 建在通用 [[aliasGuard]] 之上
// ───────────────────────────────────────────────────────────────────────────
// 本回合正文若冒出一个「新 NPC」，用动态 enum（现有在场 NPC 名 + __NEW__）约束模型裁决它是不是某现有 NPC 的别名/错字，
// 是则改名到规范名 → 复用现成 `dedupeByName`（留信息最全的、并入其余·装备/唯一物不误吞）完成合并。直击 [[evolution-store-name-and-ghost-bugs]]。
// 模型判断失败只跳过该项。改名和合并集中在所有判断结束后同步执行，写入失败由屏障接收。

import type { ApiConfig } from '../store/settingsStore';
import { useNpc, hasRealNpcName, type NpcRecord } from '../store/npcStore';
import { runAliasGuard } from './aliasGuard';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { runStateTransaction } from './stateTransaction';

// 对既有引用/单测保持稳定：纯逻辑助手从通用核心再导出
export { buildAliasSchema, shouldMerge, type AliasDecision } from './aliasGuard';

/** 对本回合新出现的 NPC 逐个做别名裁决，命中则改名并入现有档。返回合并掉的数量。
 *  @param chain        resolveApiChain('npc', ...) 得到的接口链
 *  @param beforeIds    AI 演化「之前」已存在的 NPC id 集合（识别本回合新建的）
 *  @param onSceneNames 演化之前在场的真实 NPC 名（enum 基准 = 模型能引用的名单）
 *  @param narrativeTail 本回合正文尾段（判断上下文，调用方自行裁剪长度） */
export async function reconcileNewNpcNames(
  chain: ApiConfig[],
  beforeIds: Set<string>,
  onSceneNames: string[],
  narrativeTail = '',
  isCurrent: () => boolean = () => true,
  turn?: number,
  beforeRequest?: () => boolean,
): Promise<number> {
  const existing = Array.from(new Set(onSceneNames.filter(Boolean)));
  const fresh = (Object.values(useNpc.getState().npcs) as NpcRecord[])
    .filter((r) => !beforeIds.has(r.id) && !r.isDead && hasRealNpcName(r) && !existing.includes(r.name));

  const aliases: { id: string; original: string; target: string }[] = [];
  await runAliasGuard<NpcRecord>({
    chain, kind: 'NPC', existingNames: existing, fresh, narrativeTail, label: 'npcAliasGuard', isCurrent, beforeRequest,
    describe: (n) => `「${n.name}」（阶位：${n.realm || '未知'}；性格：${n.personality || '未知'}；背景：${(n.background || '未知').slice(0, 120)}）`,
    onAlias: (n, target) => { aliases.push({ id: n.id, original: n.name, target }); },
  });
  if (!aliases.length || !isCurrent()) return 0;
  return runStateTransaction('NPC 别名核对', () => {
    const before = turn == null ? undefined : captureTurnValues();
    let renamed = 0;
    for (const { id, original, target } of aliases) {
      const { npcs, upsertNpc } = useNpc.getState();
      if (npcs[id]?.name !== original || npcs[id].isDead) continue;
      if (!Object.values(npcs).some(n => n.id !== id && n.name === target && !n.isDead)) continue;
      upsertNpc(id, { name: target });
      renamed++;
    }
    if (!renamed) return 0;
    const count = useNpc.getState().dedupeByName();
    if (before && turn != null) recordTurnChanges(before, { turn, source: 'npc-phase', eventId: 'npc-merge:' + turn, reason: '核对别名与合并重复 NPC' });
    return count || renamed;
  });
}
