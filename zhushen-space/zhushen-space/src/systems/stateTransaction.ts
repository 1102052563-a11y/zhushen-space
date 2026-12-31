import type { PersistStorage } from 'zustand/middleware';
import { useArena } from '../store/arenaStore';
import { useCraft } from '../store/craftStore';
import { useChest } from '../store/chestStore';
import { useEquipSets } from '../store/equipSetStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { useEnhance } from '../store/enhanceStore';
import { useDm } from '../store/dmStore';
import { useShop } from '../store/shopStore';
import { useJoy } from '../store/joyStore';
import { useChannel } from '../store/channelStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useCombat } from '../store/combatStore';
import { useTeam } from '../store/adventureTeamStore';
import { useFaction } from '../store/factionStore';
import { useTerritory } from '../store/territoryStore';
import { useCosmos } from '../store/cosmosStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useCalendar } from '../store/calendarStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { useOutfits } from '../store/outfitStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useSkillTree } from '../store/skillTreeStore';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { useTurnChanges } from '../store/turnChangesStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useTurnReport } from '../store/turnReportStore';
import { useVariables } from '../store/variableStore';
import { useLedger } from './ledger/ledgerStore';
import { capturePanelFacts, panelDelta, panelSources } from './panelHistory';
import { savePanelChange } from './panelAutoSave';
import { checkpointNotices } from './allocNotice';
import { getSettlementWhitelist, setSettlementWhitelist } from './settlementSelection';
import { commitStateBatch, onStateRollback, stageStateWrite } from './stateTransactionCore';

export { onStateRollback, onStateCommit, StateTransactionError } from './stateTransactionCore';

// 仅登记结算会改动的游戏域。Zustand 以不可变更新替换根节点，保留引用即可，
// 不复制整套世界数据、图片和函数。用户设置、对话与网络状态不随单次写入回退。
interface Participant {
  getState(): unknown;
  setState(value: unknown, replace: true): void;
  persist?: unknown;
}
function participants(): Participant[] {
  return [
    useLedger, useTurnChanges, useTurnReport, useTurnInsight,
    useCalendar, useCanonRoute, useOutfits, useSkillTree,
    useResource, useVariables, useCharacters, useSubProfTree, useTeam, useTerritory, useFaction, useCosmos,
    useMisc, usePlayer, useGame, useNpc, useItems, useArena, useCombat,
    useCraft, useChest, useEquipSets, useEquipCraft, useEnhance, useDm, useJoy, useChannel, useShop, useWorldRecord,
  ];
}

type Storage = PersistStorage<unknown>;
type Persistence = {
  getOptions(): { storage?: Storage };
  setOptions(options: { storage: Storage }): void;
};

// 暂存 partialize 后的最终值。原适配器仍负责 JSON、压缩、合并写盘和 SQLite 排程。
// 失败时不会把中间状态送到适配器，也不会覆盖本批开始前尚未刷盘的上一笔。
function prepare(restoreStore: (fn: () => void) => void, cleanup: (fn: () => void) => void) {
  onStateRollback(checkpointNotices());
  const selection = getSettlementWhitelist();
  onStateRollback(() => setSettlementWhitelist(selection));
  for (const store of participants()) {
    const previous = store.getState();
    restoreStore(() => {
      // 异构 store 列表的快照只传回产生它的同一个 store。
      if (store.getState() !== previous) store.setState(previous, true);
    });
    if (!('persist' in store) || !store.persist) continue;
    const persist = store.persist as Persistence;
    const storage = persist.getOptions().storage;
    if (!storage) continue;
    const staged: Storage = {
      getItem: name => storage.getItem(name),
      setItem: (name, value) => stageStateWrite(store, () => storage.setItem(name, value)),
      removeItem: name => stageStateWrite(store, () => storage.removeItem(name)),
    };
    cleanup(() => persist.setOptions({ storage }));
    persist.setOptions({ storage: staged });
  }
}

/** 只包住同步落地部分。多次调用 apply 及外围的掉落、技能、对账共用最外层检查点。 */
export function runStateTransaction<T>(label: string, write: () => T & (T extends PromiseLike<unknown> ? never : unknown)): T {
  if (!panelSources.has(label)) return commitStateBatch(label, write, prepare);
  return commitStateBatch(label, () => {
    const before = useItems.getState();
    const snapshot = captureTurnValues();
    return capturePanelFacts<T>(label, before, write, facts => {
      const entry = panelDelta(label, before, useItems.getState(), facts);
      if (entry) {
        useItems.setState(s => ({ panelEvents: [...(s.panelEvents ?? []).slice(-127), entry] }));
        // 合成预览会话不随读档恢复，等确认入库后再保存材料、费用和产物。
        if (label !== '合成开炉') savePanelChange();
        if (entry.coins.length || entry.items.length || snapshot.localCurrency !== useMisc.getState().localCurrency) {
          recordTurnChanges(snapshot, { turn: snapshot.world.turnCount, source: 'panel', eventId: entry.id, reason: label + ' · 面板已入账' });
        }
      }
    });
  }, prepare);
}
