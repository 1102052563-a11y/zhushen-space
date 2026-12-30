import { useMisc } from '../store/miscStore';
import { useTeam } from '../store/adventureTeamStore';
import { useTerritory } from '../store/territoryStore';
import { useItems } from '../store/itemStore';
import { captureEvoSnapshot } from '../store/snapshotStore';
import { applyCombatVitals } from './combatHelpers';
import { runDispatchTick } from './dispatchEngine';
import { settleDeferredItems } from './evolutionSettlement';
import { pruneBlankDupItems, reconcilePlayerBag, snapshotPlayerBag } from './itemWatchdog';
import { healWatchdog } from './ledger/watchdog';
import {
  applyNarrativeAttrs, applyNarrativeNpcVitals, applyNarrativeVitals, ensureNpcLuck,
  ensureNpcVitalsCap, pruneGhostNpcs, reconcileScenePresence,
} from './narrativeVitals';
import { runNpcAutonomy } from './npcAutonomy';
import { onStateCommit, runStateTransaction } from './stateTransaction';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { enforceTurnConsistency, recordTurnDiff, sampleFieldHistory } from './turnConsistency';
import { tickTerritory } from './territoryIndustry';
import type { TurnSettlement } from './turnSettlement';
import { planRevealReconcile } from './worldEvent';
import { sameWorld } from './worldScope';

export interface NarrativeState {
  book: TurnSettlement;
  narrative: string;
  combat: Parameters<typeof applyCombatVitals>[0] | null;
  facilityGranted: string[];
  onTerritoryNotice(message: string): void;
  onItemNotice(message: string): void;
}

/* 领地仓库·白板重复清理（确定性护栏·每回合开头跑）：删掉"白板（只有名字、无品级/效果/简介/外观/分类等实质内容）
   且与主角背包同名"的仓库条目——这类几乎必是领地演化阶段误把主角获得的战利品镜像进仓库的空壳。
   正当的领地产出（带分类/品级/效果）有内容不会被误删；玩家手动存入的带完整快照(it.item)也一概不碰。返回清理件数。 */
function pruneBlankTerritoryDupes(): number {
  const T = useTerritory.getState();
  const store = T.storageItems ?? [];
  if (store.length === 0) return 0;
  const norm = (s?: string) => (s ?? '').replace(/[\s·•・\-—_,，.。、|｜【】（）()的之]/g, '').trim().toLowerCase();
  const bagNames = new Set(useItems.getState().items.map((it) => norm(it.name)));
  const isBlank = (it: any) =>
    !it.item                                 // 玩家存入的完整快照 → 不算白板，绝不动
    && !(it.gradeDesc ?? '').trim()
    && !(it.effect ?? '').trim()
    && !(it.desc ?? '').trim()
    && !(it.appearance ?? '').trim()
    && !(it.category ?? '').trim();
  const blanks = store.filter((it) => isBlank(it) && bagNames.has(norm(it.name)));
  for (const it of blanks) T.takeItem(it.id);
  if (blanks.length > 0) console.warn(`[Territory] 清理白板重复仓库条目 ${blanks.length} 件（与背包同名·无实质内容）：`, blanks.map((b) => b.name));
  return blanks.length;
}

// 在本轮世界事件演化之前核对上一轮已注入的候选，避免误计刚落幕的事件。
function reconcileReveals(narrative: string) {
  const state = useMisc.getState();
  const plan = planRevealReconcile(state.worldEvents, state.worldName || '', sameWorld, narrative);
  const events = new Map(state.worldEvents.map(event => [event.id, event]));
  for (const id of plan.deliver) {
    const reveal = events.get(id)?.reveal;
    if (reveal) state.updateWorldEvent(id, { reveal: { ...reveal, state: 'delivered' } });
  }
  for (const { id, attempts } of plan.bump) {
    const reveal = events.get(id)?.reveal;
    if (reveal) state.updateWorldEvent(id, { reveal: { ...reveal, attempts } });
  }
  for (const id of plan.shelve) {
    const reveal = events.get(id)?.reveal;
    if (reveal) state.updateWorldEvent(id, { reveal: { ...reveal, state: 'shelved' } });
  }
}

/** 先结算离场人物，再封存到期派遣。派遣归来的成员到下一回合才参与自治。 */
export function prepareEvolution({ narrative, combat, book: { turn, mvu, powerVitals }, onTerritoryNotice }: NarrativeState, presence?: string) {
  const before = captureTurnValues();
  const report = runStateTransaction('离场角色与冒险团派遣', () => {
    runNpcAutonomy(turn, !!mvu);
    const result = runDispatchTick(turn);
    return useTeam.getState().dispatchReportAuto ? result.sealed?.id : undefined;
  });
  // 基线读的是已提交的数据，不能在暂存写入的事务中读取。
  const baseline = captureEvoSnapshot(turn);
  return runStateTransaction('正文人物和世界状态', () => {
    if (!mvu) applyNarrativeAttrs(narrative);
    if (!mvu?.native) ensureNpcLuck();
    // MVU 已按装备和技能加成计算上限，新建人物也已初始化。基础六维上限会截掉加成。
    if (!mvu) ensureNpcVitalsCap(undefined, false);
    if (combat) applyCombatVitals(combat);
    else if (!mvu) { applyNarrativeVitals(narrative, powerVitals); applyNarrativeNpcVitals(narrative); }
    if (!mvu) reconcileScenePresence(narrative, turn, presence);
    if (!mvu?.native) {
      pruneGhostNpcs();
      healWatchdog();
    }
    const removed = mvu?.native ? 0 : pruneBlankTerritoryDupes();
    if (removed) onStateCommit(() => onTerritoryNotice(`🧹 已清理 ${removed} 件领地白板重复条目`));
    // MVU 正文没有收到待显露事件，不能消耗它们的尝试次数。
    if (!mvu) reconcileReveals(narrative);
    recordTurnChanges(before, { turn, source: 'settlement', eventId: 'vitals:' + turn, reason: '人物面板与正文状态结算' });
    return { bag: snapshotPlayerBag(), report, baseline };
  });
}

/** 物品阶段没接住的正文奖励先补建，再找回误删物品、合并空壳、核对生命和字段锁。 */
export function finishEvolution(ctx: NarrativeState, prepared: ReturnType<typeof prepareEvolution>) {
  const { book, combat, narrative, onItemNotice } = ctx;
  const turn = book.turn;
  runStateTransaction('回合收尾', () => {
    const made = book.mvu?.native ? [] : settleDeferredItems(book, ctx.facilityGranted);
    const before = captureTurnValues();
    const rec = book.mvu?.native ? { restored: 0, names: [] } : reconcilePlayerBag(prepared.bag);
    const pb = book.mvu?.native ? { removed: 0, names: [] } : pruneBlankDupItems();
    onStateCommit(() => {
      if (made.length) onItemNotice(`🛟 物品守护：正文给的 ${made.length} 件物品没被物品阶段接住，已按正文补进背包 —— ${made.map(r => r.ref).filter(Boolean).slice(0, 6).join('、')}`);
      if (rec.restored > 0) onItemNotice(`🛟 物品守护：本回合演化中有 ${rec.restored} 件物品异常消失（未进「最近删除」），已自动找回 —— ${rec.names.join('、')}`);
      if (pb.removed > 0) onItemNotice(`🧹 物品守护：清理了 ${pb.removed} 条重复的空壳条目（同名已有完整档）—— ${pb.names.slice(0, 6).join('、')}`);
    });
    if (combat) applyCombatVitals(combat);
    else if (!book.mvu) { applyNarrativeVitals(narrative, book.powerVitals); applyNarrativeNpcVitals(narrative); }
    if (!book.mvu?.native) enforceTurnConsistency(narrative, prepared.baseline, !!book.mvu);
    if (!book.mvu?.pending && useTerritory.getState().unlocked) tickTerritory();
    recordTurnChanges(before, { turn, source: 'settlement', eventId: 'check:' + turn, reason: '最终状态和防漂校验' });
  });
  if (prepared.baseline) recordTurnDiff(prepared.baseline);
  sampleFieldHistory(turn);
}
