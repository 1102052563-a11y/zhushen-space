import { saveDb } from './saveDb';
import { assertCompleteChat, readMessageWindow } from './messageWindow';
import { isDesktop } from '../platform';
import { isStoryImagePlaceholder, isStoryImageToken, materializeStoryImages } from '../platform/storyImages';
import { gameStorage, commitGameRestore } from '../platform/gameStorage';
import { sqlite, type Changes } from '../platform/sqlite';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import { resumePersistWrites } from './compressedStorage';
import {
  commitChatRestore, commitNativeRestore, currentChatRows, liveChatVersion, replaceAll as replaceChat,
  loadAll as loadChat, loadForDisplay, loadArchive, replaceArchive, clearArchive, type ArchivedMsg,
} from './chatDb';
import { isRecord, portableSlot } from './portableSecrets';
import { PENDING_STARTED_KEY, setResumeFlag } from './resumeFlag';
import { decompressMaybe, compressWithMark, isCompressed, flushPersistWrites, suspendPersistWrites } from './compressedStorage';   // drpg-misc 压缩存：mergeKeepApi 需解压再合并；flush/suspend=合并写盘下快照读最新值、读档防延迟写盖档
import { bulkPutImg, clearImagesWhere } from './imageDb';
import { snapshotImages, isSnapshotImageKey, clearSnapshotDomainImages, flushImageSync, suspendImageSync, resumeImageSync } from './imageSync';
import { flushLibrary } from './wbDb';
import { useGame } from '../store/gameStore';
import { useSettings } from '../store/settingsStore';
import { useItems } from '../store/itemStore';
import { usePlayer, DEFAULT_PLAYER_PROFILE } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useVariables } from '../store/variableStore';
import { useTables } from '../store/tableStore';
import { useTableJournal } from '../store/tableJournalStore';
import { walletReset } from './ledger/walletCore';   // Step 10 货币事件核心（drpg-wallet·自管 localStorage）
import { itemCoreReset } from './ledger/itemCore';   // Step 10 物品事件核心（drpg-items-core·现搬 IndexedDB）
import { npcCoreReset } from './ledger/npcCore';   // Step 10 NPC 事件核心（drpg-npc-core·现搬 IndexedDB）
import { flagCoresReseed } from './ledger/preloadCores';   // 阶段1：读档/新游戏 reload 前标记事件核心重播
import { resetEventCoresIdb } from './ledger/coreKv';       // 阶段1：清空事件核心 IDB（clearProgress 用·awaitable）
import { useNpc } from '../store/npcStore';
import { useNpcChat } from '../store/npcChatStore';
import { useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useFaction } from '../store/factionStore';
import { useFactionEvo } from '../store/factionEvoStore';
import { useTerritory } from '../store/territoryStore';
import { useTeam } from '../store/adventureTeamStore';
import { useImageGen } from '../store/imageGenStore';
import { useComic } from '../store/comicStore';
import { useOutfits } from '../store/outfitStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useWorldNews } from '../store/worldNewsStore';
import { AGENT_RUN_KEY, agentProgress, useAgentRun } from '../store/agentRunStore';
import { useAgentSkills } from '../store/agentSkillStore';
import { useCharacters } from '../store/characterStore';
import { useMemory } from '../store/memoryStore';
import { useMisc } from '../store/miscStore';
import { useCalendar } from '../store/calendarStore';
import { useLocations } from '../store/locationStore';
import { useMap } from '../store/mapStore';
import { useInterviews } from '../store/interviewStore';
import { useBioCycle } from '../store/bioCycleStore';
import { useTraining } from '../store/trainingStore';
import { useAdvisor } from '../store/advisorStore';
import { useBookmarks } from '../store/bookmarkStore';
import { useTheater } from '../store/theaterStore';
import { useStickers } from '../store/stickerStore';
import { useRowScope } from '../store/rowScopeStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useChannel } from '../store/channelStore';
import { useCosmos } from '../store/cosmosStore';
import { useWorldCodex } from '../store/worldCodexStore';
import { useDm } from '../store/dmStore';
import { useFanfic } from '../store/fanficStore';
import { useFact } from '../store/factStore';
import { useCombat } from '../store/combatStore';
import { useArena } from '../store/arenaStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useCasino } from '../store/casinoStore';
import { useAbyss } from '../store/abyssStore';
import { useCraft } from '../store/craftStore';
import { useEquipSets } from '../store/equipSetStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { useChronicle } from '../store/chronicleStore';
import { useLedger } from './ledger/ledgerStore';
import { useLocks } from '../store/lockStore';
import { useFieldHistory } from '../store/fieldHistoryStore';
import { useLoadout } from '../store/loadoutStore';
import { useShop } from '../store/shopStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { useArc } from '../store/arcStore';   // 🧭 故事弧线（借鉴story-oracle）：长线引导进度
import { clearJoySessions } from '../store/joyStore';
import { useDbAdvance } from '../store/dbAdvanceStore';   // 数据库推进桌面态现已持久化 → 新游戏须显式清运行态
import { DBADV_KEY, mergeDbAdvanceRuntime } from './dbAdvanceRuntime';   // 读档/回退只回滚推进「运行态」(桌面态/stage/scene/recall)，预设+开关保当前
import { logWarn } from '../utils/log';
import { writeB1Mirror, clearB1Mirror } from './b1Mirror';
import { isFolderBackupSupported, folderAutoEnabled, checkPermission as fbCheckPermission, writeFile as fbWriteFile, FOLDER_AUTOSAVE_FILE, noteAutoBackupError } from './folderBackup';

/* ── 持久化 store 单一注册表 ──────────────────────────────────────────────
   一份清单同时驱动「存档快照」(snapshotStores/loadSlot 读写 key 的 localStorage JSON)
   与「新游戏清空」(clearProgress 调 clear)。加新 store 只改这一处,不再两份清单漂移。
   - key：必须与各 store persist 的 name 一致(gameStore 例外,用自定义 writeSave 键)。
   - clear：新游戏要清的「进度」store 才给；不给 clear 的=「配置/预设」store(settings/各 evo 预设/
     image-gen/memory)→ 自动随新游戏保留。clear 即原 clearProgress 里对该 store 的那步,语义不变。 */
const STORES: { key: string; api: any; clear?: () => void }[] = [
  { key: 'zhushen-save-v1', api: useGame, clear: () => useGame.getState().hardReset() },   // gameStore(主角HP/EP/atk/def…)用自定义 writeSave 持久化到 zhushen-save-v1(非 drpg-save)——键必须真实,否则存档抓不到主角血蓝(2026-06-19 修)
  { key: 'drpg-settings',   api: useSettings },   // 配置：新游戏保留
  { key: 'drpg-items',      api: useItems, clear: () => useItems.getState().clearAll() },
  { key: 'drpg-ledger',     api: useLedger, clear: () => useLedger.getState().clear() },   // 演化账本(物品闸门审计)：进度数据,新游戏清空、随存档快照
  { key: 'drpg-locks',      api: useLocks, clear: () => useLocks.getState().clearLocks() },   // 字段级锁定(Pin)：按实体id锁,随存档走、新游戏清空
  { key: 'drpg-field-history', api: useFieldHistory, clear: () => useFieldHistory.getState().clear() },   // 字段历史趋势(六维/阶位/等级逐回合采样)：进度数据,随存档、新游戏清空


  { key: 'drpg-player-evo', api: usePlayer, clear: () => { usePlayer.getState().setProfile({ ...DEFAULT_PLAYER_PROFILE }); usePlayer.setState({ achievements: [] }); } },
  { key: 'drpg-npc',        api: useNpc, clear: () => useNpc.getState().clearAll() },
  { key: 'drpg-npc-chat',   api: useNpcChat, clear: () => useNpcChat.getState().clearAll() },
  { key: 'drpg-npc-evo',    api: useNpcEvo },     // 预设：保留
  { key: 'drpg-pet-evo',    api: usePetEvo },     // 宠物/召唤物演化·预设/配置：保留（不给 clear，随新游戏保留）
  { key: 'drpg-faction',    api: useFaction, clear: () => useFaction.getState().clearAll() },
  { key: 'drpg-faction-evo', api: useFactionEvo }, // 预设：保留
  { key: 'drpg-territory',   api: useTerritory, clear: () => useTerritory.getState().clearTerritory() },
  { key: 'drpg-team',        api: useTeam, clear: () => useTeam.getState().clearTeam() },
  { key: 'drpg-image-gen',   api: useImageGen },   // 配置：保留（图片走 IndexedDB 单独清）
  { key: 'drpg-comic',       api: useComic },      // 漫画工坊配置：保留（漫画本体在 IndexedDB drpg-comics，库房性质·不进快照不随新游戏清）
  { key: 'drpg-outfit',      api: useOutfits, clear: () => useOutfits.getState().clearAll() },   // 👗衣柜（穿搭绑定本存档角色·进度）：随存档快照、新游戏清空
  { key: 'drpg-turn-insight', api: useTurnInsight, clear: () => useTurnInsight.getState().clear() },
  { key: 'drpg-worldnews',   api: useWorldNews, clear: () => useWorldNews.getState().clearAll() },   // 🌍 世界见闻快照（P2·进度）：随存档快照、新游戏清空

  // 数据库推进(Stitches)：**只有运行态**(桌面态/stage/scene/recall)随存档快照回滚——预设/开关属全局配置，
  //   读档时由 restoreStores 的 DBADV 分支保留当前值（见 mergeDbAdvanceRuntime）。不给 clear：新游戏由
  //   clearProgress 末尾的显式 clearRuntime() 清运行态、留预设。
  { key: 'drpg-dbadvance',  api: useDbAdvance },
  { key: AGENT_RUN_KEY,     api: useAgentRun, clear: () => useAgentRun.getState().clearAll() },   // Agent 日志与分支记忆是进度，预设和技能另存
  { key: 'drpg-agentskills', api: useAgentSkills },   // Agent 技能/子代理资产库（预设内嵌导入）：配置类，新游戏保留

  { key: 'drpg-characters', api: useCharacters, clear: () => useCharacters.setState({ characters: {} }) },
  { key: 'drpg-memory',     api: useMemory },      // 保留
  { key: 'drpg-misc',       api: useMisc, clear: () => { const m = useMisc.getState(); m.clearMisc(); m.clearNarrativeFacts(); m.setTime({ paradiseTime: '', worldTime: '', worldName: '' }); m.setWeather(''); } },
  { key: 'drpg-calendar',   api: useCalendar, clear: () => useCalendar.getState().clearAll() },   // 世界历(节日/生日/纪念日)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-locations',  api: useLocations, clear: () => useLocations.getState().clearAll() }, // 🗺 已探索地点树(足迹+纪要·借鉴V3.2)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-map',        api: useMap, clear: () => useMap.getState().clearAll() },             // 🧭 小地图(世界分桶节点图·区域/场所/迷雾/足迹)：进度数据,随存档快照、新游戏清空；settings 也随档走(与图强耦合)
  { key: 'drpg-interviews', api: useInterviews, clear: () => useInterviews.getState().clearAll() }, // 🎤 大采访成品(聊的是本档人物·借鉴V3.2)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-biocycle',   api: useBioCycle, clear: () => useBioCycle.getState().clearAll() },     // 🌸 生理周期(锚点绑本档时间线·借鉴V3.2)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-training',   api: useTraining, clear: () => useTraining.getState().clearAll() },     // 🔗 调教系统(名册+对话·聊的是本档人物)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-advisor',    api: useAdvisor, clear: () => useAdvisor.getState().clear() },        // 🧭 参谋对话：聊的是本档剧情,进度数据,随存档快照、新游戏清空
  { key: 'drpg-arc',        api: useArc, clear: () => useArc.getState().clearAll() },             // 🧭 故事弧线（长线引导进度·借鉴story-oracle）：随存档快照、新游戏清空；并进 ROLLBACK_KEYS（判定挂杂项阶段会漂移）
  { key: 'drpg-bookmarks',  api: useBookmarks, clear: () => useBookmarks.getState().clear() },    // ⭐ 坐标(收藏楼层·含正文快照)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-theater',    api: useTheater },   // 🎭 小剧场·花样模板：玩家资产(非本档进度)→**不给 clear**,随新游戏保留
  { key: 'drpg-stickers',   api: useStickers },  // 😊 表情包库(名称→URL·借鉴Abstract外置手机)：玩家资产→**不给 clear**,随新游戏保留
  { key: 'drpg-row-scope',  api: useRowScope, clear: () => useRowScope.getState().clearRowScopes() },   // 🌍 表行世界归属索引(伏笔)：本档进度,必须随存档快照——不然读档后索引丢光,旧世界伏笔全变"无索引"又冒回来
  { key: 'drpg-channel',    api: useChannel, clear: () => useChannel.getState().clearChannel() },
  { key: 'drpg-cosmos',     api: useCosmos, clear: () => useCosmos.getState().clearCosmos() },
  { key: 'drpg-world-codex', api: useWorldCodex, clear: () => useWorldCodex.getState().clearAll() },
  { key: 'drpg-dm',         api: useDm, clear: () => useDm.getState().clearAll() },
  { key: 'drpg-fanfic',     api: useFanfic, clear: () => useFanfic.getState().clearAll() },
  { key: 'drpg-fact',       api: useFact, clear: () => useFact.getState().clearAll() },
  { key: 'drpg-combat',     api: useCombat, clear: () => useCombat.getState().clearCombat() },
  { key: 'drpg-arena',      api: useArena, clear: () => useArena.getState().clearArena() },
  { key: 'drpg-resource',   api: useResource, clear: () => useResource.getState().clearResources() },   // 自定义能量条（定义+当前值随存档；新游戏清空）
  { key: 'drpg-variables',  api: useVariables, clear: () => useVariables.getState().resetAll() },   // 自定义变量（透明引用）：定义+当前值随存档；新游戏只清零值、保留定义（便于二创导入的变量过新游戏不丢）
  { key: 'drpg-tables',     api: useTables, clear: () => useTables.getState().resetAll() },   // ACU 表格数据库（游戏状态表·主角/背包/NPC…）：进度数据，随存档快照，新游戏重置为默认表
  { key: 'drpg-table-journal', api: useTableJournal, clear: () => useTableJournal.getState().clear() },   // 表编辑日志（幂等摘要+流水+删除找回）：随存档快照（回退点恢复=摘要一并回卷，重放不误拦），新游戏清空
  // 三事件核心（阶段1 已搬 IndexedDB drpg-core-kv·不再占 localStorage）：snapshotStores 读 localStorage 为空即跳过（不随存档快照），
  //   读档/新游戏经 flagCoresReseed→preloadEventCores 清 IDB 后从现场 store 重播影子基线；此处仅保留 clear 供 clearProgress 复位。
  { key: 'drpg-wallet',     api: { setState: () => {} }, clear: () => walletReset() },   // Step 10 货币事件核心（IndexedDB·非 zustand 故 api 占位·不进 ROLLBACK_KEYS）
  { key: 'drpg-items-core', api: { setState: () => {} }, clear: () => itemCoreReset() },   // Step 10 物品事件核心（IndexedDB·api 占位）
  { key: 'drpg-npc-core',   api: { setState: () => {} }, clear: () => npcCoreReset() },   // Step 10 NPC 事件核心（溯源审计·IndexedDB·api 占位）
  // 全局交易行·本机托管（tradeClient 自管 localStorage）：挂牌托管物 / 出价托管币 —— 随存档快照 + 新游戏/读档缺失即清，
  //   杜绝"交易行的托管物/币跨存档泄漏进当前背包"。成交去重键 drpg-trade-applied 刻意**不**纳入（保持全局·防跨档重复交付）。
  { key: 'drpg-trade-escrow',      api: { setState: () => {} }, clear: () => { try { gameStorage.removeItem('drpg-trade-escrow'); } catch { /* */ } } },
  { key: 'drpg-trade-coin-escrow', api: { setState: () => {} }, clear: () => { try { gameStorage.removeItem('drpg-trade-coin-escrow'); } catch { /* */ } } },
  { key: 'drpg-skilltree',  api: useSkillTree, clear: () => useSkillTree.setState({ progress: {} }) },
  { key: 'drpg-subproftree', api: useSubProfTree, clear: () => useSubProfTree.setState({ progress: {} }) },
  { key: 'drpg-casino',     api: useCasino, clear: () => useCasino.getState().clearCasino() },
  { key: 'drpg-craft',      api: useCraft, clear: () => useCraft.getState().clearCraft() },   // 合成工坊：配置/图鉴/API 保留，会话+已发现配方随新游戏清空
  { key: 'drpg-equipsets',  api: useEquipSets, clear: () => useEquipSets.getState().clearAll() },   // 装备套装定义（套装锻造产出·与 drpg-items 部件强耦合）：随存档快照，新游戏清空
  { key: 'drpg-equipcraft', api: useEquipCraft, clear: () => useEquipCraft.getState().clearCraftProgress() },   // 装备工艺：精髓图鉴（拆自本档装备）随存档快照、新游戏清空；工艺库是配置，clear 不动（照 drpg-skilltree 口径）
  { key: 'drpg-abyss',      api: useAbyss, clear: () => useAbyss.getState().clearAbyss() },
  { key: 'drpg-worldrecord', api: useWorldRecord, clear: () => useWorldRecord.getState().clearAll() },   // 世界记录/世界志（世界观骨架+离世总结·随存档快照；新游戏清空）
  { key: 'drpg-chronicle',  api: useChronicle, clear: () => useChronicle.getState().clearChronicle() },   // 📜 编年史：纪要行分卷索引 + AI 编纂的正史。都是本存档进度，随快照/新游戏清空（丰碑是账号级、另存，不在此列）
  { key: 'drpg-loadout',    api: useLoadout, clear: () => useLoadout.getState().clearBench() },   // 体系/流派：clear 只清替补席+激活态；模板 builds[] 像技能树定义一样跨新游戏保留（照 drpg-skilltree 口径）
  { key: 'drpg-shop',       api: useShop, clear: () => useShop.getState().clearShopRun() },   // 玩家产业：店铺定义随存档快照/新游戏保留，clear 只清经营进度(earnings/visits)
  { key: 'drpg-canon-route', api: useCanonRoute, clear: () => useCanonRoute.getState().clearAll() },   // 原著路线进度（站序/偏差/苏晓轨道态）：随存档快照，新游戏清空（是否启用由创建流程重新勾选）
];

/* 「回滚本回合演化改动」（数据库引入②）——把**演化变量域** store 整体还原到某份快照（in-place setState，
   无需 reload、不会被踢回 StartScreen）。只动会被演化漂移的进度域；gameStore(HP/EP·自定义持久化) 与各类
   配置/预设 store 不动；账本**不回滚**（保留审计），并补一条 rollback 事件。返回已还原的 store key 列表。 */
const ROLLBACK_KEYS = new Set([
  'drpg-items', 'drpg-player-evo', 'drpg-npc', 'drpg-faction', 'drpg-territory',
  'drpg-team', 'drpg-characters', 'drpg-misc', 'drpg-cosmos', 'drpg-loadout',   // loadout 必须跟 drpg-characters 一起回滚，否则「出战∪替补」不变量错位
  'drpg-map',   // 🧭 小地图随演化漂移（地图演化阶段写传闻节点），必须跟 drpg-misc 一起回卷，否则地图与世界大事脱节
  'drpg-arc',   // 🧭 故事弧线：过拍判定挂杂项阶段（随演化漂移），必须跟 drpg-misc 一起回卷，否则「正文回退了、拍却过了」
]);
export function rollbackEvoDomains(snap: { turn: number; stores: Record<string, string> }): string[] {
  const restored: string[] = [];
  for (const { key, api } of STORES) {
    if (!ROLLBACK_KEYS.has(key)) continue;
    const raw = decompressMaybe(snap.stores[key]);
    if (!raw) continue;
    try {
      const o = JSON.parse(raw);
      const st = o?.state ?? o;
      if (st && typeof st === 'object') { (api as any).setState(st); restored.push(key); }
    } catch { /* 跳过坏档 */ }
  }
  try { useLedger.getState().append({ turn: snap.turn, source: 'rollback', entity: 'misc', op: 'rollback', outcome: 'applied', detail: `回滚到第 ${snap.turn} 回合演化前（${restored.length} 个变量域）` }); } catch { /* */ }
  return restored;
}

export interface SlotPreview { turn: number; playerName: string; location: string; lastText: string }
/* 分支槽元数据（🌿楼层分支树）：挂在 SaveSlot 顶层而非 data 里——`allMeta` 游标会剥掉 data，
   放顶层才能在不载入任何存档数据的前提下画整棵树。 */
export interface BranchMeta {
  origin: 'regen' | 'rollback' | 'manual';   // 弃稿(重生成) / 弃稿(回退) / 玩家主动埋点
  parentMsgId: number;                       // 分叉点 = 这条楼层之后分出去（-1 = 开局前）
  pinned?: boolean;                          // 收藏：不被 BRANCH_KEEP 裁剪
  note?: string;
}
export interface SaveSlot {
  id: string;
  name: string;
  appVersion: string;
  createdAt: number;
  updatedAt: number;
  preview: SlotPreview;
  /** 本槽对话末端的楼层 id——分支树靠它把任意存档挂到主干的对应位置（旧档无此值 → 树上不显示跳转点）。*/
  tipMsgId?: number;
  /** 仅分支槽（id 以 BRANCH_PREFIX 开头）有 */
  branch?: BranchMeta;
  data: {
    stores: Record<string, string>;
    messages: any[];
    images?: Record<string, string>;
    // 随档嵌入的「过往世界正文归档」：仅手动存档(含图)携带；读档时还原成当前归档，让「导出全部正文」跨存档/跨人物也正确。
    narrativeArchive?: ArchivedMsg[];
    // 随档嵌入的「上一回合结束态」回退点(不含图片)。读档时还原成 UNDO_ID 槽，让读档后能立刻
    // 「回退上一回合/重新生成」**本档时间线**的上一回合（旧档无此字段，读档退回删旧回退点的老行为）。
    undo?: { stores: Record<string, string>; messages: any[] };
  };
}
export type SlotMeta = Omit<SaveSlot, 'data'>;

const APP_VERSION = 'V0.0.1';

/* 读取所有 store 当前持久化的原始 JSON 字符串 */
function snapshotStores(): Record<string, string> {
  flushPersistWrites();   // 合并写盘下 localStorage 可能落后 live state ≤300ms：先强制落盘，快照才不缺最后几笔演化
  const out: Record<string, string> = {};
  for (const { key } of STORES) {
    const v = gameStorage.getItem(key);
    if (v != null) out[key] = v;
  }
  return out;
}

function buildPreview(messages: any[], fromLive: boolean): SlotPreview {
  let last = '';
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') { last = messages[i].content ?? ''; break; }
  }
  return {
    // 回合数 = 本存档**累计总回合数**（持久化 miscStore.turnCount，跨任务世界不归零，与状态栏 turnCountRef 同源）；
    // 旧档无此值则回退"对话用户消息数"。不能只用对话里的用户消息数——进入世界会清空对话，会把回合数重置成新世界局部数。
    // 分页时旧档缺少累计值，交给原生端在写入整局的同一事务中统计。
    turn: useMisc.getState().turnCount || (fromLive ? 0 : messages.reduce((n, m) => n + Number(m.role === 'user'), 0)),
    playerName: usePlayer.getState().profile.name || '主角',
    location: useMisc.getState().worldName || '',
    lastText: String(last).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 90),
  };
}

// 保留对话配图的会话引用，避免读档、改名或复制回退点时往返传输全部图片。
const localSlot = (id: string) => saveDb.get<SaveSlot>(id, { deferImages: true });

async function previousCreatedAt(id: string) {
  if (!isDesktop()) return (await saveDb.get<SaveSlot>(id))?.createdAt;
  return (await saveDb.allMeta<SlotMeta>()).find(s => s.id === id)?.createdAt;
}

const embedsUndo = (id: string) => id !== UNDO_ID && !id.startsWith(AUTOSNAP_PREFIX);

/* 分页时只提供预览与状态，版本匹配后由 SQLite 将完整正文和回退点写入槽中。 */
async function buildSlot(id: string | null, name: string, messages: any[], includeImages = true, fromLive = false): Promise<SaveSlot> {
  if (!fromLive) assertCompleteChat(messages);
  // 未结算预览只对应本机当前检查点，不能混入分支、回退点或迁移包。
  if (messages.some(m => m?.role === 'assistant' && m.agentDraft)) {
    messages = messages.filter(m => m?.role !== 'assistant' || !m.agentDraft);
  }
  const now = Date.now();
  const realId = id ?? `slot_${now}`;
  const createdAt = id ? await previousCreatedAt(id) : undefined;
  // 把「当前回退点」(=上一回合结束态)随档嵌入，让读档后能回退/重新生成属于**本档时间线**的上一回合，
  // 而不必删掉回退点（删掉=读档后回退/重生按钮置灰，正是本次要修的）。嵌入快照不含图片→体积小。
  // 例外：① UNDO_ID 槽自身不嵌（避免 undo-in-undo 套娃）；② 滚动备份(autosnap)按设计保持轻量、不嵌。
  let undo: SaveSlot['data']['undo'];
  if (!fromLive && embedsUndo(realId)) {
    try {
      const up = await localSlot(UNDO_ID);
      // 仅当回退点**有真实对话**才嵌入：空回退点(开局/进入世界时 messagesRef 尚空所记)一旦被读档还原+回退，
      // 会把聊天清空成空白（"回退后清屏"的根因之一）→ 宁可不带，也不带一个会清屏的空回退点。
      if (up?.data && up.data.messages && up.data.messages.length > 0) undo = { stores: up.data.stores, messages: up.data.messages };
    } catch (e) { logWarn('saveManager.saveSlot.embedUndo', e); }
  }
  // 过往世界正文归档：仅手动存档(含图)随身带，读档可还原 → 导出全部正文跨存档也对；自动档/回退点不带(省体积，同一时间线靠全局归档即可)。
  const narrativeArchive = includeImages ? await loadArchive() : undefined;
  const slot: SaveSlot = {
    id: realId,
    name: name.trim() || `存档 ${new Date(now).toLocaleString()}`,
    appVersion: APP_VERSION,
    createdAt: createdAt ?? now,
    updatedAt: now,
    preview: buildPreview(messages, fromLive),
    // 末端楼层 id：分支树用它把本槽挂到主干对应回合上（O(1)，不必载入 data.messages）
    ...(messages.length ? { tipMsgId: Number(messages[messages.length - 1]?.id) || 0 } : {}),
    // 图片(IndexedDB)取内存最新快照打包进存档；includeImages=false 时不打包——降级用，避免大图把整次保存撑爆 IndexedDB 配额而失败
    data: { stores: snapshotStores(), messages: fromLive ? [] : messages, ...(includeImages ? { images: snapshotImages() } : {}), ...(narrativeArchive ? { narrativeArchive } : {}), ...(undo ? { undo } : {}) },
  };
  return slot;
}

const SAVED_KEYS = new Set(STORES.map(({ key }) => key));
// 迁移包另设可选配置区，纯配置不重复塞进每个档和回退点。
const MIGRATION_KEYS = new Set(STORES.filter((s) => s.clear || s.key === DBADV_KEY).map((s) => s.key));

// 读档和导入旧包都只认已归档的日志与 persist/，不接受运行中的快照、指引等临时状态。
function savedAgentRun(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const saved = JSON.parse(decompressMaybe(raw) ?? 'null');
    if (!isRecord(saved)) return null;
    return JSON.stringify({ state: agentProgress(saved.state ?? saved), version: 0 });
  } catch { return null; }
}

function portableProgress(source: SaveSlot, migration: boolean): SaveSlot {
  const slot = portableSlot(source, migration ? MIGRATION_KEYS : SAVED_KEYS);
  for (const stores of [slot.data.stores, slot.data.undo?.stores]) {
    if (!stores || !(AGENT_RUN_KEY in stores)) continue;
    const raw = savedAgentRun(stores[AGENT_RUN_KEY]);
    if (raw === null) delete stores[AGENT_RUN_KEY];
    else stores[AGENT_RUN_KEY] = raw;
  }
  return slot;
}

function checkPortableImages(data: SaveSlot['data']) {
  const temporary = (url: unknown) => isStoryImageToken(url) || isStoryImagePlaceholder(url);
  const invalid = (m: any) =>
    (Array.isArray(m?.inputImages) && m.inputImages.some(temporary)) ||
    (Array.isArray(m?.images) && m.images.some((im: any) => temporary(im?.url)));
  if ([data.messages, data.undo?.messages, data.narrativeArchive].some(rows => Array.isArray(rows) && rows.some(invalid))
    || (data.images && Object.values(data.images).some(temporary))) {
    throw new Error('存档仍含本机临时图片引用。请从原设备重新导出完整存档。');
  }
}

/** 脱敏产生独立副本。仅在跨越本机数据库边界时才展开正文配图和用户附件，包括回退点。 */
export async function externalSlot(slot: SaveSlot, migration = false): Promise<SaveSlot> {
  const clean = portableProgress(slot, migration);
  const { data } = clean;
  // 回退点通常与主线共享大量历史对话。合并还原后再分开，重复配图只需读取一次。
  const live = data.messages ?? [];
  const undo = data.undo?.messages ?? [];
  const combined = undo.length ? live.concat(undo) : live;
  const expanded = await materializeStoryImages(combined);
  if (expanded !== combined) {
    data.messages = undo.length ? expanded.slice(0, live.length) : expanded;
    if (data.undo && undo.length) data.undo.messages = expanded.slice(live.length);
  }
  checkPortableImages(data);
  return clean;
}

/** 导出才旁路读取完整消息，保持界面分页。读完再校验版本和总数，防止把跨版本对话导出。 */
export async function chatForExport(messages: any[]): Promise<any[]> {
  const expected = isDesktop() ? await liveChatVersion(messages) : undefined;
  if (!expected) {
    assertCompleteChat(messages);
    return messages;
  }
  const all = await loadForDisplay();
  const page = await readMessageWindow({ expected, limit: 1, countUsers: false });
  if (page.total !== all.length) throw new Error('本机对话读取不完整，请重新导出。');
  return all;
}

const currentBackupMessages = (messages: any[]) => messages.length ? chatForExport(messages) : loadChat();

/** id 为空时快照当前进度，未进入游戏时从会话库取对话。全程不覆盖本地槽。 */
export async function migrationSlot(id: string | null, messages: any[]): Promise<SaveSlot> {
  const slot = id === null
    ? await buildSlot(null, '迁移 · 当前进度', await currentBackupMessages(messages))
    : await saveDb.get<SaveSlot>(id);
  if (!slot) throw new Error('所选存档已不存在，请重新选择。');
  return externalSlot(slot, true);
}

async function writeLocalSlot(id: string | null, name: string, messages: any[], includeImages: boolean, branch?: BranchMeta): Promise<string> {
  const expected = isDesktop() ? await liveChatVersion(messages) : undefined;
  const slot = await buildSlot(id, name, messages, includeImages, !!expected);
  if (branch) slot.branch = branch;
  if (expected) {
    await sqlite({ op: 'slotPutLive', slot, expected, embedUndo: embedsUndo(slot.id) });
  } else {
    await saveDb.put(slot);
  }
  return slot.id;
}

export function saveSlot(id: string | null, name: string, messages: any[], includeImages = true): Promise<string> {
  return writeLocalSlot(id, name, messages, includeImages);
}

/* 「立即备份到本地文件夹」：把当前整局（含图）写成带时间戳的 .json 到用户选定的真实磁盘文件夹。
   文件在磁盘上 → 不受浏览器对 IndexedDB 的整源淘汰影响，是抗「存档被清」的根治备份。返回写出的文件名。 */
export async function backupCurrentToFolder(messages: any[]): Promise<string> {
  const now = Date.now();
  const stamp = new Date(now).toLocaleString('sv-SE').replace(/[: ]/g, '-');   // 形如 2026-06-24-12-30-00
  const slot = await buildSlot(`slot_${now}`, `📁 文件夹备份 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`, await currentBackupMessages(messages), true);
  const file = `主神空间-存档-${stamp}.json`;
  await fbWriteFile(file, JSON.stringify(await externalSlot(slot)));
  return file;
}

/* ── 自动存档：每回合结束覆盖同一个固定槽 ── */
export const AUTOSAVE_ID = 'autosave';
/* ── 回退点：每次发送前覆盖此槽，记录"上一回合结束时"的完整状态（所有演化+对话+图），供回退/重新生成 ── */
export const UNDO_ID = 'undo-point';
/* ── 滚动自动备份：每回合多留一份**轻量(不含图片)**快照，仅保最近 N 份 ──
   防"单一 autosave 被坏状态一次覆盖光、没有后悔药"。不含图片(图片同设备由 imageDb 现存回填)，
   故体积远小于带图 autosave，可放心多留几份；可在存档面板直接「读取」回滚或「提主角」抽回。 */
export const AUTOSNAP_PREFIX = 'autosnap_';
export const AUTOSNAP_KEEP = 15;   // 滚动备份保留份数（每份不含图、很小，可放心多留；调此一处即可，UI 文案引用本常量自动同步）
export async function autoSaveSlot(messages: any[]): Promise<void> {
  // 自动存档**不含图片**：图片同设备由 imageDb 现存回填(读档不带图则不动 imageDb)，自动档每回合带图会膨胀到几十 MB×多档→撑爆内存。
  // 跨设备/备份用「手动新建存档」(仍带图)。
  try { await saveSlot(AUTOSAVE_ID, '⏱ 自动存档', messages, false); } catch (e) { console.warn('[Save] 自动存档失败:', e); }
  // 滚动备份(轻量·不含图)：留最近 N 份，超出删最旧。
  // 裁剪只读**主键**(saveDb.keys，零数据加载)——绝不能用 all() 逐回合把所有大存档载入内存(那正是页面崩溃的元凶)。
  try {
    const now = Date.now();
    await saveSlot(`${AUTOSNAP_PREFIX}${now}`, `🛟 自动备份 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`, messages, false);
    const snapKeys = ((await saveDb.keys()) as IDBValidKey[])
      .filter((k): k is string => typeof k === 'string' && k.startsWith(AUTOSNAP_PREFIX))
      .sort();   // 键 = autosnap_<13位时间戳>，等长→字符串序即时间序(升序：旧→新)
    for (const old of snapKeys.slice(0, Math.max(0, snapKeys.length - AUTOSNAP_KEEP))) { try { await saveDb.del(old); } catch { /* 删旧备份失败忽略 */ } }
  } catch (e) { console.warn('[Save] 滚动备份失败:', e); }
  // 本地文件夹自动备份（电脑·已选文件夹+已开启+已授权时）：把本回合状态(不含图、小)写到真实磁盘文件，抗浏览器整源淘汰。
  // 不在用户手势内 → 只用已 granted 的权限；prompt/denied 一律跳过（面板里引导用户点一下重新授权）。
  try {
    if (isFolderBackupSupported() && (await folderAutoEnabled()) && (await fbCheckPermission(false)) === 'granted') {
      const slot = await buildSlot(AUTOSAVE_ID, '⏱ 自动存档', await chatForExport(messages), false);
      await fbWriteFile(FOLDER_AUTOSAVE_FILE, JSON.stringify(await externalSlot(slot)));
    }
  } catch (e) {
    if (isDesktop()) noteAutoBackupError(e);
    logWarn('autoSaveSlot.folder', e);
  }
  // 主角镜像兜底(随回合更新；仅 B1 非空时写)
  try { writeB1Mirror(); } catch { /* */ }
}

/* 立即把当前实时状态刷进「⏱ 自动存档」槽——供**回合外**改动（邀请助战 / 召唤纪念英灵 / 遣散等）后调用。
   根因：per-turn 自动存档只在「AI 回合结束(新 assistant 楼层)」后触发；而这些改动发生在回合之间，只写进了 live
   store/localStorage，没刷新自动档。于是「刷新→继续(读自动档)」会回到改动前——表现为"助战的人刷新就不见了"。
   轻量(不含图)、覆盖同一槽、尊重「自动存档」总开关（关了就不写，交给用户手动存档）。失败静默。 */
export async function bumpAutoSave(): Promise<void> {
  try {
    if (useSettings.getState().autoSaveEnabled === false) return;
    const msgs = isDesktop() ? await currentChatRows() : await loadForDisplay();
    await saveSlot(AUTOSAVE_ID, '⏱ 自动存档', msgs, false);
  } catch (e) { logWarn('bumpAutoSave', e); }
}

export async function hasUndoPoint(): Promise<boolean> {
  if (isDesktop()) return (await saveDb.keys()).includes(UNDO_ID);
  return !!(await saveDb.get<SaveSlot>(UNDO_ID));
}
/* 回退点是否**有真实对话**——回退/重生按钮该不该亮、回退动作该不该执行都看这个：
   空回退点(开局/进入世界时所记，或旧版遗留)一旦载入会把聊天清成空白，故空的一律当"无回退点"。*/
export async function undoPointHasChat(): Promise<boolean> {
  if (isDesktop()) return sqlite<boolean>({ op: 'slotHasChat', id: UNDO_ID });
  const s = await saveDb.get<SaveSlot>(UNDO_ID);
  return !!(s?.data?.messages && s.data.messages.length > 0);
}

export async function listSlots(): Promise<SlotMeta[]> {
  // 用 allMeta(游标逐条剥 data)而非 all()——后者会把所有存档(各可能几十 MB 含图)一次性载入内存，多档时直接崩溃。
  const metas = await saveDb.allMeta<SlotMeta>();
  return metas
    // 主列表只放：手动存档 + 单一自动存档(⏱)。回退点、滚动备份(🛟)、支线(🌿)都不混进来——
    // 后两者另有去处（「自动备份」折叠区 / 分支树面板），否则一堆刷屏。
    .filter((s) => s.id !== UNDO_ID && !(typeof s.id === 'string' && (s.id.startsWith(AUTOSNAP_PREFIX) || s.id.startsWith(BRANCH_PREFIX))))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/* 滚动自动备份(🛟)单独列出——供存档面板「自动备份」折叠区显示/回滚，不占主列表。*/
export async function listAutoSnaps(): Promise<SlotMeta[]> {
  const metas = await saveDb.allMeta<SlotMeta>();
  return metas
    .filter((s) => typeof s.id === 'string' && s.id.startsWith(AUTOSNAP_PREFIX))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/* ══════════ 🌿 楼层分支树：弃稿 = 可回收的平行线 ══════════
   一条「支线」就是一个**普通存档槽**（前缀 branch_），只多带 branch 元数据。为什么这么设计：
   ① 抓取时机是关键——`重新生成`/`回退` 都是「先 loadSlot(UNDO_ID) 再 reload」，在 loadSlot **之前**
      live store 里还完整保留着这一回合的演化结果。此刻整存一份，拿到的就是**被丢弃那条时间线的忠实终态**，
      不是"回合前状态 + 一段文本"（后者会出现"正文说打赢了、数值还没打"的错位）。
   ② 恢复 = `loadSlot(分支槽 id)`，一行复用现成的读档全链路（含 reload / 事件核心 reseed / 图片回填），
      不必另写一套还原逻辑——这也是唯一能把 gameStore(模块级初始化) 一并还原的路径。
   ③ 元数据放槽顶层而非 data 里：`allMeta` 游标会剥掉 data，故画整棵树**零数据加载**。
   体积与滚动备份同量级（都不含图），故同样只保留最近 N 份；📌收藏的豁免裁剪。 */
export const BRANCH_PREFIX = 'branch_';
export const BRANCH_KEEP = 12;   // 未收藏的支线保留份数（每份≈一个🛟备份大小；调此一处，UI 文案引用本常量自动同步）

const ORIGIN_ICON: Record<BranchMeta['origin'], string> = { regen: '⟳', rollback: '↩', manual: '🔖' };

/** 存一条支线。messages 传**当前实时对话**（含即将被丢弃的那一回合）。返回槽 id；失败返回 null（绝不阻断主流程）。*/
export async function saveBranchPoint(messages: any[], meta: BranchMeta, name?: string, switchingTo?: string): Promise<string | null> {
  try {
    if (!messages?.length) return null;                     // 空对话没有可回收的东西
    const now = Date.now();
    const id = BRANCH_PREFIX + (BRANCH_PREFIX + now === switchingTo ? now + 1 : now);
    await writeLocalSlot(id, name || `${ORIGIN_ICON[meta.origin]} 支线 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`, messages, false, meta);
    await pruneBranchPoints(switchingTo);
    return id;
  } catch (e) { logWarn('saveBranchPoint', e); return null; }
}

export async function listBranchPoints(): Promise<SlotMeta[]> {
  const metas = await saveDb.allMeta<SlotMeta>();
  return metas
    .filter((s) => typeof s.id === 'string' && s.id.startsWith(BRANCH_PREFIX))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 裁剪：只读主键+meta（游标剥 data），收藏的豁免。 */
export async function pruneBranchPoints(switchingTo?: string): Promise<void> {
  try {
    const metas = await listBranchPoints();
    // 切换时会先保存当前分支。如果目标刚好是最旧的一条，必须为它保留一个位置。
    const unpinned = metas.filter(s => !s.branch?.pinned);
    const keep = BRANCH_KEEP - Number(unpinned.some(s => s.id === switchingTo));
    for (const old of unpinned.filter(s => s.id !== switchingTo).slice(keep)) {
      try { await saveDb.del(old.id); } catch { /* 删旧支线失败忽略 */ }
    }
  } catch (e) { logWarn('pruneBranchPoints', e); }
}

/** 桌面直接修改槽的预览和顶层字段，不向前端发送存档正文。 */
export async function setBranchPinned(id: string, pinned: boolean): Promise<void> {
  if (isDesktop()) return sqlite({ op: 'slotEditMeta', id, pinned });
  const slot = await localSlot(id);
  if (!slot?.branch) return;
  slot.branch = { ...slot.branch, pinned };
  await saveDb.put(slot);
}

export async function renameBranchPoint(id: string, name: string): Promise<void> {
  if (!name.trim()) return;
  if (isDesktop()) return sqlite({ op: 'slotEditMeta', id, name: name.trim() });
  const slot = await localSlot(id);
  if (!slot) return;
  slot.name = name.trim() || slot.name;
  await saveDb.put(slot);
}

export async function deleteBranchPoint(id: string): Promise<void> {
  if (!id.startsWith(BRANCH_PREFIX)) return;   // 防手滑把真存档删了
  await saveDb.del(id);
}

export async function clearBranchPoints(): Promise<void> {
  try {
    const keys = ((await saveDb.keys()) as IDBValidKey[]).filter((k): k is string => typeof k === 'string' && k.startsWith(BRANCH_PREFIX));
    for (const k of keys) { try { await saveDb.del(k); } catch { /* */ } }
  } catch (e) { logWarn('clearBranchPoints', e); }
}

export { PENDING_STARTED_KEY };

/* 读档时保留「当前」的设备级配置，不被存档里的旧配置覆盖——这些属全局设置，不该绑定到具体存档：
   - API（键名含 "api"：api/textApi/各功能*Api/apiLibrary/apiRoutes/*UseSharedApi）；
   - 演化等功能的 settings（enabled 总开关 / 预设 entries / 调度 scheduling…）——和「新游戏不清这些 store」同口径，
     否则读档/回退/重新生成/续档会把存档里(常为关闭的旧)演化开关写回来，玩家刚开的「主角/物品/NPC/领地…演化」一走剧情就被关掉(本次修复)。
   做法：每个 store 的持久化 JSON，state 里命中的键用「当前值」覆盖存档值。*/
function mergeKeepApi(key: string, savedJson: string): string {
  try {
    // 兼容压缩存的 store（如 drpg-misc·lzStorage）：存/取都可能是 LZ 压缩串，先解成明文 JSON 再合并，
    //   合并后按**存档值原本的格式**回写（压缩存回压缩）——否则解析失败会走 catch 原样返回、丢掉"保当前 API"的意义（miscApi 被读档回滚）。
    const curPlain = decompressMaybe(gameStorage.getItem(key));
    const savedPlain = decompressMaybe(savedJson);
    if (!curPlain || savedPlain == null) return savedJson;
    const sv = JSON.parse(savedPlain), cv = JSON.parse(curPlain);
    if (sv && cv && sv.state && cv.state) {
      for (const k of Object.keys(cv.state)) if (/api/i.test(k) || k === 'settings') sv.state[k] = cv.state[k];
      const merged = JSON.stringify(sv);
      return isCompressed(savedJson) ? compressWithMark(merged) : merged;
    }
  } catch (e) { logWarn('saveManager.mergeKeepApi', e); }
  return savedJson;
}

/* 给定某份 autosnap 的 id，取**上一份**(时间戳更早一份) autosnap 的完整槽——它=上一回合结束态，
   读某份 autosnap 后拿它当回退点，即可「回退上一回合 / 重新生成」本回合。复用已有滚动快照·零额外体积。
   已是最旧一份 / 找不到 → null（无更早状态可回退）。 */
async function prevAutosnapSlot(curId: string): Promise<SaveSlot | null> {
  try {
    const keys = ((await saveDb.keys()) as IDBValidKey[])
      .filter((k): k is string => typeof k === 'string' && k.startsWith(AUTOSNAP_PREFIX))
      .sort();   // 键=autosnap_<13位时间戳>·等长→字符串序即时间序（升序：旧→新）
    const idx = keys.indexOf(curId);
    if (idx <= 0) return null;   // 没找到 或 已是最旧一份 → 无更早快照
    return (await localSlot(keys[idx - 1])) ?? null;
  } catch (error) {
    if (isDesktop()) throw error;
    return null;
  }
}

// 读手动存档时沿用它自己的回退点，滚动备份则使用上一份快照。绝不串用旧时间线。
async function restoredUndo(slot: SaveSlot): Promise<SaveSlot | undefined> {
  const undo = slot.data.undo;
  if (undo?.messages?.length) {
    return { ...slot, id: UNDO_ID, name: '↩ 回退点', data: { stores: undo.stores, messages: undo.messages } };
  }
  if (slot.id.startsWith(AUTOSNAP_PREFIX)) {
    const prev = await prevAutosnapSlot(slot.id);
    if (prev?.data?.messages?.length) return { ...prev, id: UNDO_ID, name: '↩ 回退点' };
  }
}

interface SlotHead {
  stores: Record<string, string>;
  token: string;
}
interface UndoHead extends SlotHead {
  hasChat: boolean;
  legacy: boolean;
}
type RestoreSource = { slot: SaveSlot; head?: never } | { slot?: never; head: SlotHead; expected?: string };

async function readRestoreSource(id: string): Promise<RestoreSource | undefined> {
  if (isDesktop()) {
    const expected = await liveChatVersion();
    if (id !== UNDO_ID) {
      const head = await sqlite<SlotHead | null>({ op: 'slotRestoreHead', id });
      return head ? { head, expected } : undefined;
    }
    const head = await sqlite<UndoHead | undefined>({ op: 'slotUndoHead' });
    if (!head?.hasChat) return;
    // 旧回退点可能附带独立图片或过往世界正文，仍需按普通存档恢复所有域。
    if (!head.legacy) return { head, expected };
  }
  const slot = await localSlot(id);
  if (slot) return { slot };
}

/* 桌面端在同一笔 SQLite 事务中切换游戏状态、图片引用、当前对话、随档归档与回退点。
   网页端保留原有储存位置。两端都在完成后重载，重新初始化各 store。 */
export async function loadSlot(id: string): Promise<boolean> {
  const source = await readRestoreSource(id);
  if (!source) return false;
  const { slot, head } = source;
  const stores = slot ? slot.data.stores : head.stores;
  // ★合并写盘挂起：先把排程中的写 flush（下方 mergeKeepApi / KEEP_CURRENT 读到的才是最新配置），
  //   随后到 reload 前**丢弃**一切新的 persist 写——否则后台演化阶段的 300ms 延迟写会落在
  //   restoreStores() 与 reload 之间，绕过下面苦心维持的「零 async 窗口」保证、把快照又盖回去。
  suspendPersistWrites();
  // 读档时 store 写回策略：
  // - 快照里有 → 写回（API 字段保当前）。
  // - 快照里没有 → **只清【较新功能的进度缓存】**（防上一局的 潜能点/筹码/深渊进度 等泄漏进读入的旧档）；
  //   **核心存档（主角技能/天赋/副职业·背包·NPC·主角档案·HP/EP 等）绝不因快照缺失而清空**——
  //   否则读个缺这些键的旧档/回退点就会把当前的技能天赋副职业全抹掉（"读档后技能丢失"的根因，已修）。
  const CLEAR_ON_MISSING = new Set(['drpg-skilltree', 'drpg-subproftree', 'drpg-casino', 'drpg-abyss', 'drpg-world-codex', 'drpg-tables', 'drpg-table-journal', 'drpg-wallet', 'drpg-items-core', 'drpg-npc-core', 'drpg-trade-escrow', 'drpg-trade-coin-escrow', 'drpg-equipsets']);
  // 设备级全局配置：读档一律保留【当前】值、绝不回滚到存档快照。否则读个旧档/回退点，就会把
  // 「剧情指导」等功能开关、人称、记忆/向量配置等全冲回存档当时的旧值——这正是「开启剧情指导后
  // 一刷新/读档又关闭」的根因（2026-06-20 修）。API 字段原本已由 mergeKeepApi 保当前，这里把整个
  // settings store 统一归为全局配置，不随存档回滚（配置与具体存档解绑，全局一致）。
  // ⚠ drpg-agentskills（Agent 技能包/子代理/作者指令）同属**设备级配置资产**：它由「导入了哪些 Agent 预设」决定，
  //   与具体存档无关、跨档共享。曾漏加 → 读一个「资产入库之前存的档」会把快照里的空库写回，
  //   技能包与子代理**当场蒸发**（Discord 实报「我的 agent 呢 / skill 也会消失」，2026-08-02 修）。
  // 生图服务含独立的密钥与代理地址，读入无密钥的备份也要保留设备当前的连接配置。
  const KEEP_CURRENT = new Set(['drpg-settings', 'drpg-agentskills', 'drpg-image-gen']);
  const restoredStates = (): Changes => {
    const changes: Changes = {};
    for (const { key } of STORES) {
      if (KEEP_CURRENT.has(key)) continue;   // 全局配置：保留当前，不被存档快照覆盖
      const v = stores[key];
      if (key === AGENT_RUN_KEY) {
        // 旧档和旧回退点缺该键时显式清空，绝不沿用当前分支的记忆。
        changes[key] = savedAgentRun(v);
        continue;
      }
      if (key === DBADV_KEY) {               // 数据库推进：只回滚运行态(桌面态/stage/scene/recall)，预设+开关保当前
        const merged = mergeDbAdvanceRuntime(v, gameStorage.getItem(key));
        if (merged != null) changes[key] = merged;
        continue;
      }
      if (typeof v === 'string') changes[key] = mergeKeepApi(key, v);
      else if (key === 'drpg-misc' && id !== UNDO_ID) {
        // 早期存档可能连杂项快照都没有。只移除上一局的累计回合数，重载后按目标档玩家楼数回填。
        // 其余字段继续遵循缺档保护，包含本机 API、预设及无法从旧档重建的资料。
        const current = gameStorage.getItem(key);
        const plain = decompressMaybe(current);
        if (plain) {
          let misc: unknown;
          try { misc = JSON.parse(plain); }
          catch (error) { logWarn('saveManager.legacyTurnCount', error); }
          if (isRecord(misc) && isRecord(misc.state) && 'turnCount' in misc.state) {
            delete misc.state.turnCount;
            const json = JSON.stringify(misc);
            changes[key] = isCompressed(current) ? compressWithMark(json) : json;
          }
        }
      } else if (CLEAR_ON_MISSING.has(key)) changes[key] = null;
    }
    return changes;
  };
  if (isDesktop()) {
    try {
      await flushLibrary();
      await flushImageSync();
      suspendImageSync();
      if (head) {
        await commitGameRestore(restoredStates(), changes => commitNativeRestore(() => {
          const fields = { changes, token: head.token, expected: source.expected };
          return id === UNDO_ID ? sqlite({ op: 'restoreUndo', ...fields }) : sqlite({ op: 'restoreSlot', id, ...fields });
        }));
      } else {
        const messages = slot.data.messages ?? [];
        await commitGameRestore(restoredStates(), changes => commitChatRestore(messages, async () => {
          const keepUndo = id === UNDO_ID;
          const undo = keepUndo ? undefined : await restoredUndo(slot);
          await sqlite({ op: 'restore', changes, messages, archive: slot.data.narrativeArchive, images: slot.data.images, undo, keepUndo });
        }, true));
      }
    } catch (error) {
      resumeImageSync();
      resumePersistWrites();
      throw error;
    }
  }
  // 图片：按域覆盖 IndexedDB（reload 后由 hydrateImages 回填到各 store/内存缓存）。
  // 仅当快照带了图片才清+写；不带图片的快照（如降级保存的回退点）保留现有图片，避免回退把图全清掉。
  // 只清**快照域**(player/npc/item/map/outfit)再回填，不再无差别 clearAllImg——joy-girl:/enhance-boss:/shop-*:
  //   是全局配置的图（名册/店铺定义读档不回滚，图也不该被清），此前被清光正是「读档后立绘全丢」（2026-08-11 修）。
  // outfit: 域兼容旧档：修复前的快照不带衣柜图 → 读这种档时该域**不清**（同设备衣柜图保留，不再像 clearAllImg 一样丢光）；
  //   新快照带了衣柜图则正常先清后回填。
  try {
    if (!isDesktop() && slot?.data.images) {
      const imgs = slot.data.images;
      const snapHasOutfit = Object.keys(imgs).some((k) => k.startsWith('outfit:'));
      await clearImagesWhere((k) => isSnapshotImageKey(k) && (snapHasOutfit || !k.startsWith('outfit:')));
      await bulkPutImg(imgs);
    }
  } catch (e) { logWarn('saveManager.loadSlot.images', e); }
  if (!isDesktop() && slot) {
    await replaceChat(slot.data.messages ?? []);
    if (slot.data.narrativeArchive !== undefined) {
      try { await replaceArchive(slot.data.narrativeArchive); } catch (e) { logWarn('saveManager.loadSlot.archive', e); }
    }
    if (id !== UNDO_ID) {
      try {
        const undo = await restoredUndo(slot);
        if (undo) await saveDb.put(undo);
        else await saveDb.del(UNDO_ID);
      } catch (e) { logWarn('saveManager.loadSlot.undoRestore', e); }
    }
    // 网页需放在所有异步操作后写回，防止后台演化覆盖刚恢复的状态。
    for (const [key, value] of Object.entries(restoredStates())) {
      if (value === null) gameStorage.removeItem(key);
      else gameStorage.setItem(key, value);
    }
  }
  flagCoresReseed();   // 阶段1：reload 后清空事件核心 IDB、从恢复后的 store 重播影子基线（避读档/回退后旧核心 vs 新 store 假漂移·race-free）
  setResumeFlag(PENDING_STARTED_KEY);   // localStorage+TTL：跨 reload 稳定存活（手机/PWA 下 sessionStorage 会丢→读档弹回主界面）
  location.reload();
  return true;
}

/* ── 从某个存档「只提取主角(B1)的 技能/天赋/副职业/称号」并入当前游戏 ─────────────
   救「主角技能/天赋/副职业丢了，但旧存档里还在」——又不想整档读回去丢掉当前进度。
   只**新增**（按名字去重；当前已有的一律保留，只把存档里缺的补进来），绝不删除/覆盖当前其它字段或其它角色。
   直接写**运行中的 store**（非裸改 localStorage），persist 自然落盘，不 reload、无竞态。
   返回并入后 B1 的各项计数 + 本次新增的名字，供面板提示；存档无该项/无 B1 则返回 null。 */
export async function extractPlayerFromSlot(
  id: string,
): Promise<{ counts: { skills: number; traits: number; subProfessions: number; titles: number }; added: string[]; treeApplied: boolean } | null> {
  const stores = isDesktop()
    ? (await sqlite<SlotHead | null>(id === UNDO_ID ? { op: 'slotUndoHead' } : { op: 'slotRestoreHead', id }))?.stores
    : (await localSlot(id))?.data.stores;
  const raw = decompressMaybe(stores?.['drpg-characters']);   // drpg-characters 现为 lz 压缩存
  if (!raw) return null;
  let savedB1: any = null;
  try { savedB1 = JSON.parse(raw)?.state?.characters?.B1; } catch { return null; }
  if (!savedB1) return null;

  const cur: any = useCharacters.getState().characters['B1'] || {};
  const keyOf = (x: any) => (typeof x === 'string' ? x : (x?.name ?? x?.title ?? ''));
  const added: string[] = [];
  // 当前在前、存档补后；按名字去重，记录新增
  const mergeByName = (a: any[] = [], b: any[] = [], label = '') => {
    const out = [...(a || [])];
    const have = new Set((a || []).map(keyOf));
    for (const x of (b || [])) {
      const k = keyOf(x);
      if (k && !have.has(k)) { out.push(x); have.add(k); if (label) added.push(`${label}「${k}」`); }
    }
    return out;
  };
  const mergedB1 = {
    ...savedB1,   // 存档 B1 作底（B1 整个丢了时这一步就把基础字段也带回来）
    ...cur,       // 当前字段覆盖（保住当前进度里的 name/六维/外观… 等）
    skills:         mergeByName(cur.skills, savedB1.skills, '技能'),
    traits:         mergeByName(cur.traits, savedB1.traits, '天赋'),
    subProfessions: mergeByName(cur.subProfessions, savedB1.subProfessions, '副职业'),
    titles:         mergeByName(cur.titles, savedB1.titles, '称号'),
  };
  useCharacters.setState((s) => ({ characters: { ...s.characters, B1: mergedB1 } }));
  try { useCharacters.getState().dedupeIds?.(); } catch { /* 合并可能撞历史 id，去重一次（与启动时同一处理） */ }

  // 技能树一并换成该存档的（用户选：提主角连树一起换旧档，使技能树点位与恢复的技能严格对应）。
  // 整体拷贝 progress.B1（不做字段级合并，零风险）；树定义并集（保留当前没有的，带回该档的）。
  let treeApplied = false;
  try {
    const treeRaw = stores?.['drpg-skilltree'];
    const ts = treeRaw ? JSON.parse(treeRaw)?.state : null;
    const savedProg = ts?.progress?.B1;
    if (savedProg) {
      useSkillTree.setState((s: any) => ({
        progress: { ...s.progress, B1: savedProg },
        trees: { ...s.trees, ...(ts.trees || {}) },
      }));
      treeApplied = true;
    }
  } catch { /* 技能树非必需，失败不影响技能恢复 */ }

  return {
    counts: {
      skills: (mergedB1.skills || []).length,
      traits: (mergedB1.traits || []).length,
      subProfessions: (mergedB1.subProfessions || []).length,
      titles: (mergedB1.titles || []).length,
    },
    added,
    treeApplied,
  };
}

export async function renameSlot(id: string, name: string) {
  if (!name.trim()) return;
  if (isDesktop()) return sqlite({ op: 'slotEditMeta', id, name: name.trim(), updatedAt: Date.now() });
  const slot = await localSlot(id);
  if (!slot) return;
  slot.name = name.trim() || slot.name;
  slot.updatedAt = Date.now();
  await saveDb.put(slot);
}

export async function deleteSlot(id: string) {
  await saveDb.del(id);
}

/* 申请「持久化存储」(navigator.storage.persist)。
   根因：默认是 best-effort 存储，浏览器在磁盘/配额紧张时会把本源 IndexedDB **整体清空淘汰**——
   表现正是"手动存档过段时间消失、只剩每回合都会被重写重建的自动存档"（自动档清掉后下一回合又生成，手动档不会）。
   申请 persist 后浏览器不再随意淘汰本源数据。Chrome 按参与度/权限/是否安装等启发式决定是否授予；幂等、失败静默。
   返回是否处于持久化状态，供调用方提示用户（未授予时建议「加书签/常访问本站」以提高授予率）。*/
export async function requestPersistentStorage(): Promise<{ supported: boolean; persisted: boolean }> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) {
      return { supported: false, persisted: false };
    }
    if (navigator.storage.persisted && (await navigator.storage.persisted())) {
      return { supported: true, persisted: true };   // 已持久化，无需再申请
    }
    const granted = await navigator.storage.persist();
    let usage = '';
    try {
      if (navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est.usage != null && est.quota) usage = `（已用 ${(est.usage / 1048576).toFixed(0)}MB / 配额 ${(est.quota / 1048576).toFixed(0)}MB）`;
      }
    } catch { /* */ }
    console.log(`[Save] 持久化存储：${granted ? '✓ 已授予，存档不再被浏览器随意淘汰' : '✗ 未授予——存储紧张时手动档可能被清理，建议给本站加书签/常访问以提高授予率'}${usage}`);
    return { supported: true, persisted: granted };
  } catch { return { supported: false, persisted: false }; }
}

/* 只读查询存储持久化状态 + IndexedDB 配额占用（**不发起申请**）——供存档面板/诊断包展示。
   让"存档随时可能被浏览器整批清掉"这件事对用户**可见**：persisted=false 即处于 best-effort，
   存储紧张时本源 IndexedDB（=全部存档）可能被整体淘汰（手动档先没→只剩自动档→最后全没的根因）。*/
export async function getStorageStatus(): Promise<{ supported: boolean; persisted: boolean; usageMB: number | null; quotaMB: number | null }> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage) return { supported: false, persisted: false, usageMB: null, quotaMB: null };
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    let usageMB: number | null = null, quotaMB: number | null = null;
    try {
      if (navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est.usage != null) usageMB = Math.round(est.usage / 1048576);
        if (est.quota != null) quotaMB = Math.round(est.quota / 1048576);
      }
    } catch { /* estimate 不支持：忽略 */ }
    return { supported: !!navigator.storage.persist, persisted, usageMB, quotaMB };
  } catch { return { supported: false, persisted: false, usageMB: null, quotaMB: null }; }
}

export async function exportSlot(id: string) {
  const slot = await saveDb.get<SaveSlot>(id);
  if (!slot) return;
  const blob = new Blob([JSON.stringify(await externalSlot(slot), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slot.name || 'save'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/* 「上一局存档」：在 clearProgress（新游戏 / 开局角色创建）真正清空前，先把当前这局整存成一个带时间戳的
   手动档（slot_archive_ 前缀 → 不随以后的清空消失，正常显示在存档列表里），防误开新游戏把整局清光、没有后悔药。
   - 仅当存在真实进度时才存（全新空局不留垃圾档）；
   - 含图片=整局完整可恢复；含图失败(配额)则退化成不含图轻量档；
   - 只保留最近 ARCHIVE_KEEP 份，超出删旧。*/
export const ARCHIVE_PREFIX = 'slot_archive_';
export const ARCHIVE_KEEP = 3;
async function archivePreviousRun(): Promise<void> {
  // 是否有真实进度：主角有名 / B1 有技能 / 有 NPC / 回合数>0，任一成立即存；判定异常则保守存（宁可多留一份）。
  let hasProgress = true;
  try {
    const prof = usePlayer.getState().profile;
    const b1 = useCharacters.getState().characters?.['B1'] as any;
    const npcCount = Object.keys(useNpc.getState().npcs ?? {}).length;
    const turn = Number((useMisc.getState() as any).turnCount ?? 0);
    hasProgress = !!(prof?.name && prof.name.trim()) || ((b1?.skills?.length ?? 0) > 0) || npcCount > 0 || turn > 0;
  } catch (e) { logWarn('archivePreviousRun:detect', e); }
  if (!hasProgress) return;
  const now = Date.now();
  const id = `${ARCHIVE_PREFIX}${now}`;
  const name = `🗄 上一局存档 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`;
  const msgs = isDesktop() ? await currentChatRows() : await loadForDisplay();
  try {
    await saveSlot(id, name, msgs, true);            // 含图：整局完整可恢复
  } catch (e) {
    logWarn('archivePreviousRun:withImages', e);     // 含图可能撞 IndexedDB 配额 → 退化成轻量(无图)档，至少保住六维/技能/NPC/对话
    try { await saveSlot(id, `${name}（无图）`, msgs, false); } catch (e2) {
      if (isDesktop()) throw e2;
      logWarn('archivePreviousRun:noImages', e2);
      return;
    }
  }
  // 只保留最近 ARCHIVE_KEEP 份「上一局存档」，超出按时间删旧（键=slot_archive_<13位时间戳>，等长→字符串序即时间序）
  try {
    const keys = ((await saveDb.keys()) as IDBValidKey[])
      .filter((k): k is string => typeof k === 'string' && k.startsWith(ARCHIVE_PREFIX))
      .sort();
    for (const old of keys.slice(0, Math.max(0, keys.length - ARCHIVE_KEEP))) { try { await saveDb.del(old); } catch { /* */ } }
  } catch (e) { logWarn('archivePreviousRun:prune', e); }
}

/* 新游戏：清空全部「游戏进度」（角色/NPC/物品/对话/任务/世界状态），
   保留「配置」（API / 世界书 / 预设 / 调度 / 提示词等）。完成后整页 reload 回到封面。*/
/** 清空全部游戏进度（不 reload），保留配置（API/世界书/预设等）。
 *  供「新游戏」与「开局角色创建」复用——后者清完再写入新角色。 */
export async function clearProgress(): Promise<void> {
  // 防误清：真正清空前，先把当前这局整存成「上一局存档」(手动档,不随以后清空消失)——哪怕误开新游戏也能捞回整局。
  try { await archivePreviousRun(); } catch (e) {
    if (isDesktop()) throw e;
    logWarn('clearProgress:archive', e);
  }
  // 各「进度」store 清空 → 从单一注册表 STORES 派生（带 clear 的才清；config/预设 store 无 clear 故自动保留）。
  // 「保存」与「清空」共用同一份 STORES，加新 store 只改一处，杜绝两份清单漂移。
  for (const s of STORES) {
    if (s.clear) { try { s.clear(); } catch (e) { logWarn(`clearProgress:${s.key}`, e); } }
  }
  // 不入存档快照 / 走 IndexedDB 的额外清理：
  try { clearJoySessions(); } catch (e) { logWarn('clearProgress:joy', e); }      // 欢愉宫情欲值/私密/聊天（独立 store，不入快照；保留名册/预设/API）
  try { useDbAdvance.getState().clearRuntime(); } catch (e) { logWarn('clearProgress:dbadvance', e); }   // 数据库推进桌面态现已持久化：新游戏须清运行态（保留预设/开关），否则新档带着上一局的表
  try { await clearSnapshotDomainImages(); } catch (e) { logWarn('clearProgress:images', e); }  // IndexedDB 随档进度图（头像/物品/地点/衣柜·含内存缓存）；joy/enhance/shop 全局配置图保留——名册与店铺定义本就跨新游戏保留，此前无差别 clearAllImg 清成「人还在图没了」（2026-08-11 修）
  try { await resetEventCoresIdb(); } catch (e) { logWarn('clearProgress:cores', e); }   // 阶段1：清空事件核心 IDB（NPC/物品/货币影子账本·搬去 IndexedDB 后）
  // 注：不在此清向量库（drpg-factvec）——它是全局内容寻址缓存，清了会误伤其它存档的向量索引；
  // 残留向量不会污染任何档（召回只在当前档事实池内 cosine）。想回收空间用设置→向量记忆的「清空向量库」按钮。
  await replaceChat([]);           // 对话历史
  try { await clearArchive(); } catch (e) { logWarn('clearProgress:archive', e); }   // 正文归档：新游戏清掉上一局过往世界（archivePreviousRun 已先把整局含归档存成「上一局存档」兜底）
  try { clearB1Mirror(); } catch (e) { logWarn('clearProgress:b1mirror', e); }   // 主角镜像兜底：新游戏清掉，避免误把上一局主角补进空白新档
  // 滚动自动备份：新游戏清掉上一局的所有轻量备份（属"进度"，不该带进新局）。只读主键、不载入数据。
  try {
    const snapKeys = ((await saveDb.keys()) as IDBValidKey[]).filter((k): k is string => typeof k === 'string' && k.startsWith(AUTOSNAP_PREFIX));
    for (const k of snapKeys) { try { await saveDb.del(k); } catch { /* */ } }
  } catch (e) { logWarn('clearProgress:autosnap', e); }
  // 支线(🌿)：同属"进度"，上一局的弃稿平行线不该带进新局（archivePreviousRun 已把整局兜底存下）。
  await clearBranchPoints();
  // 删除上一局的内部「回退点」固定槽：否则新开局第一回合失败后点「重新生成/回退」，
  // 会载入仍残留的上一局回退点 → 瞬间跳回另一局的中断处重发。
  // UNDO_ID 是内部槽（不在存档列表显示、非用户命名存档），删它不影响任何旧存档；
  // 新局的开局建档/首次发送会通过 captureUndoPoint 重建一个属于本局的回退点。
  try { await saveDb.del(UNDO_ID); } catch (e) { logWarn('clearProgress', e); }
  // 合并写盘：上面各 store clear() 的「空状态」写还在 300ms 排程里——立即落盘，
  // 确保紧随其后的 reload（newGame）后不会 hydrate 回旧进度。
  flushPersistWrites();
  if (isDesktop()) await flushDesktopWrites();
}

export async function newGame(): Promise<void> {
  await clearProgress();
  flagCoresReseed();   // 阶段1：即便上面 coreKvDel 未落定，reload 后 preloadEventCores 也会再清一次事件核心
  // reload 后回到 StartScreen（不写 PENDING_STARTED），玩家点「开始游戏」进入空白局
  location.reload();
}

/** 单档 JSON、云存档和迁移包统一走白名单 + 新槽，绝不直接启用或覆盖当前存档。 */
export async function importSlots(input: SaveSlot[], migration = false): Promise<string[]> {
  const slots = input.map((source) => {
    const slot = portableProgress(source, migration);
    const { data, preview } = slot;
    if ((data.messages != null && !Array.isArray(data.messages)) ||
      (data.undo && !Array.isArray(data.undo.messages)) ||
      (data.narrativeArchive != null && !Array.isArray(data.narrativeArchive)) ||
      (data.images != null && !isRecord(data.images))) {
      throw new Error('存档格式不正确或没有可识别的进度。');
    }
    if (data.images) {
      data.images = Object.fromEntries(Object.entries(data.images)
        .filter(([key, value]) => isSnapshotImageKey(key) && typeof value === 'string'));
    }
    data.messages ??= [];
    checkPortableImages(data);
    slot.id = `slot_${Date.now()}_${crypto.getRandomValues(new Uint32Array(2)).join('_')}`;
    slot.updatedAt = Date.now();
    if (!Number.isFinite(slot.createdAt)) slot.createdAt = slot.updatedAt;
    if (typeof slot.name !== 'string') slot.name = '导入存档';
    if (typeof slot.appVersion !== 'string') slot.appVersion = '';
    slot.preview = {
      turn: Number.isFinite(preview?.turn) ? preview.turn : 0,
      playerName: typeof preview?.playerName === 'string' ? preview.playerName : '主角',
      location: typeof preview?.location === 'string' ? preview.location : '',
      lastText: typeof preview?.lastText === 'string' ? preview.lastText : '',
    };
    return slot;
  });
  await saveDb.addMany(slots);
  return slots.map(({ id }) => id);
}

export async function importSlot(raw: string): Promise<string> {
  const [id] = await importSlots([JSON.parse(raw)]);
  return id;
}
