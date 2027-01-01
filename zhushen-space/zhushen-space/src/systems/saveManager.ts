import { saveDb } from './saveDb';
import { latestStoryExcerpt, importedExcerpt } from './storyExcerpt';
import { keepContacts } from './mvu/keepContacts';
import { downloadFile } from '../platform/downloadFile';
import { PLUGIN_CHAT_KEY, restoredPluginChatId } from './pluginChatIdentity';
import { assertCompleteChat, readMessageWindow } from './messageWindow';
import type { ChatMessage } from './chatMessage';
import { isDesktop } from '../platform';
import { isStoryImagePlaceholder, isStoryImageToken, materializeStoryImages } from '../platform/storyImages';
import { gameStorage, commitGameRestore, resumeGameStorage } from '../platform/gameStorage';
import { sqlite, type Changes } from '../platform/sqlite';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import { restoreWebSlot, WebRestoreIncomplete } from './webRestore';
import { captureBackground, replaceProgress } from './backgroundTasks';
import { readWebSpan, webHistoryState } from './webMessageWindow';
import { rejectInternalHistory, type RestoredHistory, type WebArchivePlan } from './webHistoryParts';
import {
  commitChatRestore, commitNativeRestore, currentChatRows, liveChatVersion, replaceAll as replaceChat,
  loadAll as loadChat, loadForDisplay, loadArchive, clearArchive, flushChatWrites, resumeRestoredChat, suspendChatUntilReload, type ArchivedMsg,
} from './chatDb';
import { clearMissingStory, migrateOldStory } from './oldStory';
import { isRecord, portableSlot, stripKeys } from './portableSecrets';
import { PENDING_STARTED_KEY, setResumeFlag } from './resumeFlag';
import { checkManualUndo, checkTurnRollback, markTurnPoint, newTurnPoint, readTurnPoint, TURN_POINT_KEY, type ManualUndo, type TurnPoint, type TurnRollback } from './turnRecovery';
import { AUTOSNAP_PREFIX, ordinarySave, UNDO_PAIR_ID } from './turnAutoSave';
import {
  decompressMaybe, compressWithMark, isCompressed, flushPersistWrites,
  persistWritesSuspended, suspendPersistWrites, resumePersistWrites,
} from './compressedStorage';
import { snapshotImages, isSnapshotImageKey, clearSnapshotDomainImages, flushImageSync, suspendImageSync, resumeImageSync } from './imageSync';
import { flushLibrary } from './wbDb';
import { rehydrateTurn } from './rehydrateTurn';
import { useGame } from '../store/gameStore';
import { useSettings } from '../store/settingsStore';
import { useItems } from '../store/itemStore';
import { usePlayer, DEFAULT_PLAYER_PROFILE } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useVariables } from '../store/variableStore';
import { beginGameVariableMode, useVariableMode, VARIABLE_MODE_KEY } from '../store/variableMode';
import { walletReset, walletTrail } from './ledger/walletCore';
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
import { useCharacters } from '../store/characterStore';
import { useMemory } from '../store/memoryStore';
import { useMisc } from '../store/miscStore';
import { useCalendar } from '../store/calendarStore';
import { ADVISOR_KEY, useAdvisor } from '../store/advisorStore';
import { useLocations } from '../store/locationStore';
import { useBioCycle } from '../store/bioCycleStore';
import { useTraining } from '../store/trainingStore';
import { useTheater } from '../store/theaterStore';
import { useStickers } from '../store/stickerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useChannel } from '../store/channelStore';
import { useCosmos } from '../store/cosmosStore';
import { useWorldCodex } from '../store/worldCodexStore';
import { useDm } from '../store/dmStore';
import { useFanfic } from '../store/fanficStore';
import { useFact } from '../store/factStore';
import { useCombat } from '../store/combatStore';
import { useArena } from '../store/arenaStore';
import { migrateSkillTreeProgress, upgradeMiefaDefinition, useSkillTree } from '../store/skillTreeStore';
import { migrateSubProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore';
import { useCraft } from '../store/craftStore';
import { useEquipSets } from '../store/equipSetStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { useLedger } from './ledger/ledgerStore';
import { useLocks } from '../store/lockStore';
import { useFieldHistory } from '../store/fieldHistoryStore';
import { useLoadout } from '../store/loadoutStore';
import { useShop } from '../store/shopStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { clearJoySessions } from '../store/joyStore';
import { logWarn } from '../utils/log';
import { writeB1Mirror, clearB1Mirror } from './b1Mirror';
import { isFolderBackupSupported, folderAutoEnabled, checkPermission as fbCheckPermission, writeFile as fbWriteFile, FOLDER_AUTOSAVE_FILE, noteAutoBackupError } from './folderBackup';

/* ── 持久化 store 单一注册表 ──────────────────────────────────────────────
   一份清单同时驱动「存档快照」(snapshotStores/loadSlot 读写 key 的 localStorage JSON)
   与「新游戏清空」(clearProgress 调 clear)。加新 store 只改这一处,不再两份清单漂移。
   - key：必须与各 store persist 的 name 一致(gameStore 例外,用自定义 writeSave 键)。
   - clear：新游戏要清的「进度」store 才给；不给 clear 的=「配置/预设」store(settings/各 evo 预设/
     image-gen/memory)→ 自动随新游戏保留。clear 即原 clearProgress 里对该 store 的那步,语义不变。 */
export const MVU_REPLAY_KEY = 'drpg-mvu-replay';
const STORES: { key: string; api: any; clear?: () => void }[] = [
  { key: MVU_REPLAY_KEY, api: { setState: () => {} }, clear: () => gameStorage.removeItem(MVU_REPLAY_KEY) },
  { key: PLUGIN_CHAT_KEY, api: { setState: () => {} }, clear: () => gameStorage.removeItem(PLUGIN_CHAT_KEY) },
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


  { key: 'drpg-characters', api: useCharacters, clear: () => useCharacters.setState({ characters: {} }) },
  { key: 'drpg-memory',     api: useMemory },      // 保留
  { key: 'drpg-misc',       api: useMisc, clear: () => { const m = useMisc.getState(); m.clearMisc(); m.setTime({ paradiseTime: '', worldTime: '', worldName: '' }); m.setWeather(''); } },
  { key: 'drpg-calendar',   api: useCalendar, clear: () => useCalendar.getState().clearAll() },   // 世界历(节日/生日/纪念日)：进度数据,随存档快照、新游戏清空
  { key: ADVISOR_KEY,       api: useAdvisor, clear: () => useAdvisor.getState().resetSession() },
  { key: 'drpg-locations',  api: useLocations, clear: () => useLocations.getState().clearAll() }, // 🗺 已探索地点树(足迹+纪要·借鉴V3.2)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-biocycle',   api: useBioCycle, clear: () => useBioCycle.getState().clearAll() },     // 🌸 生理周期(锚点绑本档时间线·借鉴V3.2)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-training',   api: useTraining, clear: () => useTraining.getState().clearAll() },     // 🔗 调教系统(名册+对话·聊的是本档人物)：进度数据,随存档快照、新游戏清空
  { key: 'drpg-theater',    api: useTheater },   // 🎭 小剧场·花样模板：玩家资产(非本档进度)→**不给 clear**,随新游戏保留
  { key: 'drpg-stickers',   api: useStickers },  // 😊 表情包库(名称→URL·借鉴Abstract外置手机)：玩家资产→**不给 clear**,随新游戏保留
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
  { key: VARIABLE_MODE_KEY, api: useVariableMode, clear: beginGameVariableMode },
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
  { key: 'drpg-craft',      api: useCraft, clear: () => useCraft.getState().clearCraft() },   // 合成工坊：配置/图鉴/API 保留，会话+已发现配方随新游戏清空
  { key: 'drpg-equipsets',  api: useEquipSets, clear: () => useEquipSets.getState().clearAll() },   // 装备套装定义（套装锻造产出·与 drpg-items 部件强耦合）：随存档快照，新游戏清空
  { key: 'drpg-equipcraft', api: useEquipCraft, clear: () => useEquipCraft.getState().clearCraftProgress() },   // 装备工艺：精髓图鉴（拆自本档装备）随存档快照、新游戏清空；工艺库是配置，clear 不动（照 drpg-skilltree 口径）
  { key: 'drpg-worldrecord', api: useWorldRecord, clear: () => useWorldRecord.getState().clearAll() },   // 世界记录/世界志（世界观骨架+离世总结·随存档快照；新游戏清空）
  { key: 'drpg-loadout',    api: useLoadout, clear: () => useLoadout.getState().clearBench() },   // 体系/流派：clear 只清替补席+激活态；模板 builds[] 像技能树定义一样跨新游戏保留（照 drpg-skilltree 口径）
  { key: 'drpg-shop',       api: useShop, clear: () => useShop.getState().clearShopRun() },   // 玩家产业：店铺定义随存档快照/新游戏保留，clear 只清经营进度(earnings/visits)
  { key: 'drpg-canon-route', api: useCanonRoute, clear: () => useCanonRoute.getState().clearAll() },   // 原著路线进度（站序/偏差/苏晓轨道态）：随存档快照，新游戏清空（是否启用由创建流程重新勾选）
];

/* 「回滚本回合演化改动」——把**演化变量域** store 整体还原到某份快照（in-place setState，
   无需 reload、不会被踢回 StartScreen）。只动会被演化漂移的进度域；gameStore(HP/EP·自定义持久化) 与各类
   配置/预设 store 不动；账本**不回滚**（保留审计），并补一条 rollback 事件。返回已还原的 store key 列表。 */
const ROLLBACK_KEYS = new Set([
  'drpg-variables',
  'drpg-items', 'drpg-player-evo', 'drpg-npc', 'drpg-faction', 'drpg-territory',
  'drpg-team', 'drpg-characters', 'drpg-misc', 'drpg-cosmos', 'drpg-loadout',   // loadout 必须跟 drpg-characters 一起回滚，否则「出战∪替补」不变量错位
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
      if (st && typeof st === 'object') {
        // 旧快照没有快讯或历史字段，浅合并不能带回已撤销的记录。
        if (key === 'drpg-cosmos') {
          // 回滚棋盘时沿用玩家当前的开关，避免旧快照重新打开自动推演。
          const settings = useCosmos.getState().settings;
          useCosmos.setState({ news: [], eraHistory: [], eras: [], events: [], tracked: [], ...st,
            settings: { ...settings, ...st.settings, enabled: settings.enabled, mvuEnabled: settings.mvuEnabled } });
        } else if (key === 'drpg-items') {
          // 兑换资格与支付、入包一起回滚。演化回退不改变世界进出记录。
          const worlds = decompressMaybe(snap.stores['drpg-worldrecord']);
          const saved = worlds ? JSON.parse(worlds) : undefined;
          const shelves = (saved?.state ?? saved)?.exchanges;
          useItems.setState({ personalVault: [], shopBuybacks: [], shopOrders: [], ...st });
          useWorldRecord.setState({ exchanges: Array.isArray(shelves) ? shelves : [] });
        } else (api as any).setState(st);
        restored.push(key);
      }
    } catch { /* 跳过坏档 */ }
  }
  try { useLedger.getState().append({ turn: snap.turn, source: 'rollback', entity: 'misc', op: 'rollback', outcome: 'applied', detail: `回滚到第 ${snap.turn} 回合演化前（${restored.length} 个变量域）` }); } catch { /* */ }
  return restored;
}

export interface SlotPreview { turn: number; playerName: string; location: string; lastText: string }
export interface SaveSlot {
  id: string;
  name: string;
  appVersion: string;
  createdAt: number;
  updatedAt: number;
  preview: SlotPreview;
  tipMsgId?: number;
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
  if (persistWritesSuspended()) throw new Error('进度正在切换，无法创建新快照。');
  flushPersistWrites();   // 合并写盘下 localStorage 可能落后 live state ≤300ms：先强制落盘，快照才不缺最后几笔演化
  const out: Record<string, string> = {};
  for (const { key } of STORES) {
    const v = gameStorage.getItem(key);
    if (v != null) out[key] = v;
  }
  // 网页与桌面均保存钱包的展示流水，不向 localStorage 塞入整个事件账本。
  try {
    const raw = out['drpg-items'];
    const trail = raw && walletTrail({ ...useItems.getState().currency });
    if (trail) {
      const items = JSON.parse(decompressMaybe(raw) || 'null');
      if (isRecord(items?.state)) {
        items.state.savedWalletTrail = trail;
        out['drpg-items'] = isCompressed(raw) ? compressWithMark(JSON.stringify(items)) : JSON.stringify(items);
      }
    }
  } catch (error) { logWarn('saveManager.walletTrail', error); }
  return out;
}

function buildPreview(messages: any[], fromLive: boolean): SlotPreview {
  return {
    // 回合数 = 本存档**累计总回合数**（持久化 miscStore.turnCount，跨任务世界不归零，与状态栏 turnCountRef 同源）；
    // 旧档无此值则回退"对话用户消息数"。不能只用对话里的用户消息数——进入世界会清空对话，会把回合数重置成新世界局部数。
    // 分页时旧档缺少累计值，交给原生端在写入整局的同一事务中统计。
    turn: useMisc.getState().turnCount || (fromLive ? 0 : messages.reduce((n, m) => n + Number(m.role === 'user'), 0)),
    playerName: usePlayer.getState().profile.name || '主角',
    location: useMisc.getState().worldName || '',
    lastText: latestStoryExcerpt(messages),
  };
}

// 保留对话配图的会话引用，避免读档、改名或复制回退点时往返传输全部图片。
const localSlot = (id: string) => saveDb.get<SaveSlot>(id, { deferImages: true });

async function previousCreatedAt(id: string) {
  if (!isDesktop()) return (await saveDb.get<Pick<SlotMeta, 'createdAt'>>(id, { dateOnly: true }))?.createdAt;
  return (await saveDb.allMeta<SlotMeta>()).find(s => s.id === id)?.createdAt;
}

/* 分页时先冻结预览与状态，存储层按此版本写入完整正文和回退点。 */
async function buildSlot(id: string | null, name: string, messages: any[], includeImages = true, fromLive = false, embedUndo = id !== UNDO_ID): Promise<SaveSlot> {
  if (!fromLive) assertCompleteChat(messages);
  // 未结算预览只对应本机当前检查点，不能混入分支、回退点或迁移包。
  if (messages.some(m => m?.role === 'assistant' && m.narrativeDraft)) {
    messages = messages.filter(m => m?.role !== 'assistant' || !m.narrativeDraft);
  }
  const now = Date.now();
  const realId = id ?? `slot_${now}`;
  const createdAt = id ? await previousCreatedAt(id) : undefined;
  // 把「当前回退点」(=上一回合结束态)随档嵌入，让读档后能回退/重新生成属于**本档时间线**的上一回合，
  // 而不必删掉回退点（删掉=读档后回退/重生按钮置灰，正是本次要修的）。嵌入快照不含图片→体积小。
  // 仅嵌一层。生成前未成功捕获回退点时，自动档和滚动快照都不沿用旧槽。
  let undo: SaveSlot['data']['undo'];
  if (!fromLive && embedUndo && realId !== UNDO_ID) {
    // 无回退点时正常保存。读取失败时停止写入，避免用不完整的新槽覆盖已有存档。
    const up = await localSlot(UNDO_ID);
    if (up?.data?.messages?.length) undo = { stores: up.data.stores, messages: up.data.messages };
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
    ...(messages.length ? { tipMsgId: Number(messages[messages.length - 1]?.id) || 0 } : {}),
    // 图片(IndexedDB)取内存最新快照打包进存档；includeImages=false 时不打包——降级用，避免大图把整次保存撑爆 IndexedDB 配额而失败
    data: { stores: snapshotStores(), messages: fromLive ? [] : messages, ...(includeImages ? { images: snapshotImages() } : {}), ...(narrativeArchive ? { narrativeArchive } : {}), ...(undo ? { undo } : {}) },
  };
  return slot;
}

const SAVED_KEYS = new Set(STORES.map(({ key }) => key));
// 迁移包另设可选配置区，纯配置不重复塞进每个档和回退点。
const MIGRATION_KEYS = new Set(STORES.filter((s) => s.clear).map((s) => s.key));

function portableProgress(source: SaveSlot, migration: boolean): SaveSlot {
  return portableSlot(source, migration ? MIGRATION_KEYS : SAVED_KEYS);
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
  const expected = await liveChatVersion(messages);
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

async function putLocalSlot(slot: SaveSlot, expected: string | undefined, embedUndo: boolean, plan?: WebArchivePlan): Promise<void> {
  if (expected && isDesktop()) {
    await sqlite({ op: 'slotPutLive', slot, expected, embedUndo });
  } else if (expected) {
    await saveDb.put(slot, plan ?? await saveDb.planWeb(expected, embedUndo));
  } else {
    await saveDb.put(slot);
  }
}

async function writeLocalSlot(id: string | null, name: string, messages: any[], includeImages: boolean): Promise<string> {
  const expected = await liveChatVersion(messages);
  const slot = await buildSlot(id, name, messages, includeImages, !!expected);
  await putLocalSlot(slot, expected, slot.id !== UNDO_ID);
  return slot.id;
}

export function saveSlot(id: string | null, name: string, messages: any[], includeImages = true): Promise<string> {
  return writeLocalSlot(id, name, messages, includeImages);
}

/** 只有本次发送成功创建的回退点可以自动恢复。手动导入或从其他分支带来的旧槽没有本次编号。 */
export async function saveTurnPoint(rows: ChatMessage[], before: number, previous?: TurnPoint | null) {
  const expected = await liveChatVersion(rows);
  const slot = await buildSlot(UNDO_ID, '↩ 回退点', rows, false, !!expected, false);
  // 正文回退不恢复旧变量重算任务。首轮自带开局状态，单独保留。
  if (before !== 1) delete slot.data.stores[MVU_REPLAY_KEY];
  const point = newTurnPoint(before);
  markTurnPoint(slot.data.stores, point);
  // 普通档能在读档事务中同时接回内嵌的回退点。只留一个这样的本机副本，
  // 不依赖自动存档间隔，不递归嵌套，也不让长档从 SQLite 传回前端。
  if (previous?.before === before - 1) {
    let parent: TurnPoint | null | undefined;
    const valid = await matchesUndoSlot(rows, found => { parent = found; });
    if (valid && parent && parent.before === previous.before && previous.id === parent.id) {
      const paired = { ...slot, id: UNDO_PAIR_ID, data: { ...slot.data } };
      if (!expected) {
        const up = (await localSlot(UNDO_ID))?.data;
        if (!up || readTurnPoint(up.stores)?.id !== parent.id) throw Error('保存期间回退点已变化。');
        paired.data.undo = { stores: up.stores, messages: up.messages };
      }
      await putLocalSlot(paired, expected, true);
    }
  }
  await putLocalSlot(slot, expected, false);
  return point;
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
/* 滚动快照随自动存档生成，保留对话、发送前回退点及正文附件，不另打包独立图片库。 */
export { AUTOSNAP_PREFIX };
export const AUTOSNAP_KEEP = 15;
export interface AutoSaveOptions {
  /** 调度时预留的滚动槽编号，重试同一回合时沿用。 */
  snapshotId?: string;
  /** 本轮是否有可信的发送前回退点。 */
  embedUndo?: boolean;
}
export interface AutoSaveResult {
  saved: boolean;
  snapshot: boolean;
  snapshotId: string;
}

export async function autoSaveSlot(messages: any[], options: AutoSaveOptions = {}): Promise<AutoSaveResult> {
  const now = Date.now();
  const snapshotId = options.snapshotId?.startsWith(AUTOSNAP_PREFIX) ? options.snapshotId : AUTOSNAP_PREFIX + now;
  const result = { saved: false, snapshot: false, snapshotId };
  const embedUndo = options.embedUndo ?? true;
  // 两个槽共用同一份状态、回退点与对话版本。网页只准备一次历史分块，桌面分页由 SQLite 就地复制。
  // 两个目标分别确认写入，重试时覆盖同一快照，不因一次局部写入失败新增另一条记录。
  try {
    const expected = await liveChatVersion(messages);
    const slot = await buildSlot(AUTOSAVE_ID, '⏱ 自动存档', messages, false, !!expected, embedUndo);
    const plan = expected && !isDesktop() ? await saveDb.planWeb(expected, embedUndo) : undefined;
    const snapshot = {
      ...slot, id: snapshotId, createdAt: Number(snapshotId.slice(AUTOSNAP_PREFIX.length)) || now,
      name: `🛟 自动备份 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`,
    };
    const [fixed, rolling] = await Promise.allSettled([
      putLocalSlot(slot, expected, embedUndo, plan),
      putLocalSlot(snapshot, expected, embedUndo, plan),
    ]);
    result.saved = fixed.status === 'fulfilled';
    result.snapshot = rolling.status === 'fulfilled';
    if (fixed.status === 'rejected') console.warn('[Save] 自动存档失败:', fixed.reason);
    if (rolling.status === 'rejected') console.warn('[Save] 滚动备份失败:', rolling.reason);
  } catch (e) { console.warn('[Save] 准备自动存档失败:', e); }
  // 裁剪只读**主键**(saveDb.keys，零数据加载)——绝不能用 all() 逐回合把所有大存档载入内存(那正是页面崩溃的元凶)。
  if (result.snapshot) {
    try {
      const snapKeys = ((await saveDb.keys()) as IDBValidKey[])
        .filter((k): k is string => typeof k === 'string' && k.startsWith(AUTOSNAP_PREFIX))
        .sort();   // 键 = autosnap_<13位时间戳>，等长→字符串序即时间序(升序：旧→新)
      for (const old of snapKeys.slice(0, Math.max(0, snapKeys.length - AUTOSNAP_KEEP))) { try { await saveDb.del(old); } catch { /* 删旧备份失败忽略 */ } }
    } catch (e) { console.warn('[Save] 清理过期快照失败:', e); }
  }
  // 本地文件夹自动备份（电脑·已选文件夹+已开启+已授权时）：把本回合状态(不含图、小)写到真实磁盘文件，抗浏览器整源淘汰。
  // 不在用户手势内 → 只用已 granted 的权限；prompt/denied 一律跳过（面板里引导用户点一下重新授权）。
  try {
    if (isFolderBackupSupported() && (await folderAutoEnabled()) && (await fbCheckPermission(false)) === 'granted') {
      const slot = await buildSlot(AUTOSAVE_ID, '⏱ 自动存档', await chatForExport(messages), false, false, embedUndo);
      await fbWriteFile(FOLDER_AUTOSAVE_FILE, JSON.stringify(await externalSlot(slot)));
    }
  } catch (e) {
    if (isDesktop()) noteAutoBackupError(e);
    logWarn('autoSaveSlot.folder', e);
  }
  // 主角镜像兜底(随回合更新；仅 B1 非空时写)
  try { writeB1Mirror(); } catch { /* */ }
  return result;
}

/* 立即把当前实时状态刷进「⏱ 自动存档」槽——供**回合外**改动（邀请助战 / 召唤纪念英灵 / 遣散等）后调用。
   根因：per-turn 自动存档只在「AI 回合结束(新 assistant 楼层)」后触发；而这些改动发生在回合之间，只写进了 live
   store/localStorage，没刷新自动档。于是「刷新→继续(读自动档)」会回到改动前——表现为"助战的人刷新就不见了"。
   轻量(不含图)、覆盖同一槽、尊重「自动存档」总开关（关了就不写，交给用户手动存档）。失败静默。 */
type BackgroundSave = (write: () => Promise<void>) => Promise<unknown>;
let backgroundSave: BackgroundSave | undefined;

/** 回合外的助战、英灵等操作也要占用当前游戏的存档锁。 */
export function bindBackgroundSave(run: BackgroundSave) {
  backgroundSave = run;
  return () => { if (backgroundSave === run) backgroundSave = undefined; };
}

export async function bumpAutoSave(): Promise<void> {
  try {
    if (useSettings.getState().autoSaveEnabled === false) return;
    const write = async () => {
      const msgs = await currentChatRows();
      await saveSlot(AUTOSAVE_ID, '⏱ 自动存档', msgs, false);
    };
    if (backgroundSave) await backgroundSave(write);
    else await write();
  } catch (e) { logWarn('bumpAutoSave', e); }
}

export async function hasUndoPoint(): Promise<boolean> {
  return (await saveDb.keys()).includes(UNDO_ID);
}
// 传入当前对话时，还须确认它比发送前快照恰好多一轮。只读校验，回退后的重算仍能使用原槽。
export async function undoPointHasChat(messages?: ChatMessage[], identify?: (point: TurnPoint | null) => void, turn?: number): Promise<boolean> {
  if (await matchesUndoSlot(messages, identify)) return true;
  if (messages?.at(-1)?.role !== 'assistant' || !turn || turn < 2 || !identify) return false;
  const recovered = await previousAutoPoint(messages, turn);
  if (!recovered) return false;
  identify(recovered.point);
  return true;
}

async function matchesUndoSlot(messages?: ChatMessage[], identify?: (point: TurnPoint | null) => void): Promise<boolean> {
  if (isDesktop()) {
    if (!messages) return sqlite<boolean>({ op: 'slotHasChat', id: UNDO_ID });
    // 当前展示的可能只是任意一页。先落盘，再让 SQLite 按当前版本核对整局。
    const expected = await liveChatVersion();
    const matched = await sqlite<boolean>({ op: 'slotHasChat', id: UNDO_ID, checkHistory: true, expected });
    if (!matched || !identify) return matched;
    // 只读槽头，不展开长对话。恢复时仍按 token 与回合编号二次核对。
    const head = await sqlite<UndoHead | undefined>({ op: 'slotUndoHead' });
    return !!head?.hasChat && verified(head.stores);
  }
  // 复用网页校验已读取的槽，不为长档额外展开一遍历史。旧槽用 null 标识。
  function verified(stores: Record<string, string>) {
    if (!identify) return true;
    const point = readTurnPoint(stores);
    if (!point && TURN_POINT_KEY in stores) return false;
    identify(point ? { id: point.id, before: point.before } : null);
    return true;
  }
  const expected = messages && await liveChatVersion(messages);
  if (expected) {
    const before = (await saveDb.get<SaveSlot & { data: WebArchivePlan['body'] }>(UNDO_ID, { packed: true }))?.data;
    if (!before?.messages.length) return false;
    const { origin, total, inherited } = await webHistoryState(expected);
    // 读档时已完整校验的前缀可跳过。超过本次载入的边界或来源不同时一律比对全文。
    const shared = before.history && (before.history.origin === origin ||
      (before.history.origin === inherited?.origin && before.history.count <= inherited.count));
    const offset = shared && before.history ? before.history.count : 0;
    if (offset > total || !Number.isSafeInteger(offset) || offset < 0) return false;
    const rows = await readWebSpan(expected, offset, total - offset);
    const prefix = before.history && !offset ? (await localSlot(UNDO_ID))?.data.messages : before.messages;
    return !!prefix && matchesHistory(rows, prefix, true) && verified(before.stores);
  }
  const before = (await saveDb.get<SaveSlot>(UNDO_ID))?.data;
  if (!before?.messages?.length) return false;
  return (!messages || matchesHistory(messages, before.messages, true)) && verified(before.stores);
}

export async function listSlots(): Promise<SlotMeta[]> {
  // 旧版额外保存的完整进度与手动档一样，允许读档、导出和删除。
  return listMatching(ordinarySave);
}

async function listMatching(accept: (id: string) => boolean) {
  // 网页先筛主键再补读缺字段的旧档。桌面一次取回全部轻量元数据。
  const metas = await saveDb.allMeta<SlotMeta>(accept);
  return metas.filter(s => typeof s.id === 'string' && accept(s.id)).sort((a, b) => b.updatedAt - a.updatedAt);
}

/* 滚动自动备份(🛟)单独列出——供存档面板「自动备份」折叠区显示/回滚，不占主列表。*/
export async function listAutoSnaps(): Promise<SlotMeta[]> {
  return listMatching(id => id.startsWith(AUTOSNAP_PREFIX));
}

export { PENDING_STARTED_KEY };

/* 读档时保留「当前」的设备级配置，不被存档里的旧配置覆盖——这些属全局设置，不该绑定到具体存档：
   - API（键名含 "api"：api/textApi/各功能*Api/apiLibrary/apiRoutes/*UseSharedApi）；
   - 演化等功能的 settings（enabled 总开关 / 预设 entries / 调度 scheduling…）——和「新游戏不清这些 store」同口径，
     否则读档/回退/重新生成/续档会把存档里(常为关闭的旧)演化开关写回来，玩家刚开的「主角/物品/NPC/领地…演化」一走剧情就被关掉(本次修复)。
   做法：每个 store 的持久化 JSON，state 里命中的键用「当前值」覆盖存档值。*/
function mergeKeepApi(key: string, savedJson: string): string {
  const current = gameStorage.getItem(key);
  try {
    // 兼容压缩存的 store（如 drpg-misc·lzStorage）：存/取都可能是 LZ 压缩串，先解成明文 JSON 再合并，
    //   合并后按**存档值原本的格式**回写（压缩存回压缩）——否则解析失败会走 catch 原样返回、丢掉"保当前 API"的意义（miscApi 被读档回滚）。
    const curPlain = decompressMaybe(current);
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

// 与 SQLite 的 matches_history 保持一致。忽略异步补图，只核对原有楼层和玩家输入次数。
function matchesHistory(rows: SaveSlot['data']['messages'], prefix: SaveSlot['data']['messages'], requireTurn = false): boolean {
  if (!Array.isArray(rows) || !Array.isArray(prefix) || !prefix.length || prefix.length > rows.length) return false;
  for (const [i, old] of prefix.entries()) {
    const current = rows[i];
    if (!Number.isSafeInteger(old?.id) || current?.id !== old.id ||
        current.role !== old.role || current.content !== old.content) return false;
  }
  let users = 0;
  for (let i = prefix.length; i < rows.length; i++) {
    if (rows[i]?.role === 'user' && ++users > 1) return false;
  }
  return !requireTurn || users === 1;
}

// 旧滚动快照可能隔了多个回合，甚至处于不同分支。没有内嵌回退点就禁用回退。
function restoredUndo(slot: SaveSlot): SaveSlot | undefined {
  const undo = slot.data.undo;
  if (undo && matchesHistory(slot.data.messages, undo.messages)) {
    return { ...slot, id: UNDO_ID, name: '↩ 回退点', data: { stores: undo.stores, messages: undo.messages } };
  }
}

// 旧版回退后活动槽与现有对话完全相同。只读查找同一楼的发送前记录，
// 不加载备份的回合结束状态，也不按时间或楼数猜测。分支有歧义时保留现场。
async function previousAutoPoint(messages: ChatMessage[], turn: number) {
  const slots = await listMatching(id => id === AUTOSAVE_ID || id.startsWith(AUTOSNAP_PREFIX));
  const candidates = slots.filter(meta => meta.preview?.turn === turn && meta.tipMsgId === messages.at(-1)?.id);
  if (!candidates.length || messages.at(-1)?.role !== 'assistant') return;
  const consumed = await localSlot(UNDO_ID);
  const marker = consumed && readTurnPoint(consumed.data.stores);
  if (!consumed || !marker || marker.before !== turn) return;
  const rows = await chatForExport(messages);
  const same = (other: ChatMessage[]) => other?.length === rows.length && matchesHistory(rows, other) &&
    rows.every((row, i) => row.raw === other[i].raw && row.mvu?.replayId === other[i].mvu?.replayId);
  if (!same(consumed.data.messages)) return;
  let found: { point: TurnPoint; slot: SaveSlot } | undefined;
  for (const meta of candidates) {
    const saved = await localSlot(meta.id);
    if (!saved?.data.undo || saved.data.stores[PLUGIN_CHAT_KEY] !== consumed.data.stores[PLUGIN_CHAT_KEY] ||
        !same(saved.data.messages) || !matchesHistory(rows, saved.data.undo.messages, true)) continue;
    const prior = readTurnPoint(saved.data.undo.stores);
    if (!prior || prior.before !== turn - 1) continue;
    if (found && found.point.id !== prior.id) return;
    const point = { id: prior.id, before: prior.before, recoveredFrom: marker.id };
    checkManualUndo({ turn, point }, saved.data.undo.stores, null);
    found = { point, slot: { ...saved, id: UNDO_ID, name: '↩ 回退点', data: saved.data.undo } };
  }
  return found;
}

interface SlotHead {
  stores: Record<string, string>;
  token: string;
}
interface UndoHead extends SlotHead {
  hasChat: boolean;
  legacy: boolean;
}
type RestoreSource = { slot: SaveSlot; head?: never; history?: RestoredHistory } | { slot?: never; head: SlotHead; expected?: string; paired?: boolean };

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
  const history: RestoredHistory = {};
  const slot = await saveDb.get<SaveSlot>(id, { deferImages: true, restore: history });
  if (slot) return { slot, history };
}

/** 仅取重算前滚动档中的原楼回放记录。只读，不恢复存档或访问当前状态中的回放数据。 */
export async function readMvuReplayFromSlot(id: string) {
  const source = await readRestoreSource(id);
  return (source?.head?.stores ?? source?.slot?.data.stores)?.[MVU_REPLAY_KEY];
}

export type InstallTurn = (rows: ChatMessage[]) => void;

/* 桌面端在同一笔 SQLite 事务中切换游戏状态、图片引用、当前对话、随档归档与回退点。
   网页端保留原有储存位置。原页重放用 install 接管新进度，其余读档仍重载。 */
export async function loadSlot(id: string, onRestored?: () => void, check?: TurnRollback | ManualUndo,
  install?: InstallTurn): Promise<boolean> {
  if (persistWritesSuspended()) throw new Error('进度正在切换，请等待重新载入。');
  if (id === UNDO_ID && check && 'turn' in check && check.point?.recoveredFrom) {
    const saved = await previousAutoPoint(await currentChatRows(), check.turn);
    if (!saved || saved.point.recoveredFrom !== check.point.recoveredFrom || saved.point.id !== check.point.id)
      throw Error('回退后的原回合备份已变化，已取消操作。');
    return restoreSource(id, { slot: saved.slot }, onRestored, check, install);
  }
  const source = await readRestoreSource(id);
  if (!source) return false;
  if (id === UNDO_ID && check && 'turn' in check && check.stepBack && check.point) {
    const original = readTurnPoint(source.head?.stores ?? source.slot!.data.stores);
    if (original?.id === check.point.id && original.before === check.turn - 1) {
      // 先核对活动槽，再按本次发送的唯一编号选择副本，切档或另一窗口覆盖后不能按回合数猜测。
      const pair = await readRestoreSource(UNDO_PAIR_ID);
      const saved = pair && readTurnPoint(pair.head?.stores ?? pair.slot!.data.stores);
      if (pair && saved?.id === original.id && saved.before === original.before) {
        return restoreSource(id, pair.head ? { ...pair, paired: true } : pair, onRestored, check, install);
      }
    }
  }
  return restoreSource(id, source, onRestored, check, install);
}

// 首轮没有上一楼。开局进度随重算资料保存，不占用正常回退槽，也不递归包含上一次重算。
export function captureMvuOpening(input: string) {
  if (!input.trim() || useMisc.getState().turnCount !== 0) throw Error('开局回合不匹配。');
  const stores = snapshotStores();
  delete stores[MVU_REPLAY_KEY];
  delete stores['drpg-settings'];
  delete stores['drpg-image-gen'];
  delete stores[PLUGIN_CHAT_KEY];
  markTurnPoint(stores, newTurnPoint(0));
  return reviveMvuOpening(input, stores);
}

export function reviveMvuOpening(input: string, source: Record<string, string>) {
  // 旧版首轮快照可能带有已移除的进度。只在副本上剔除该项，其他未知字段仍需拦截。
  if (isRecord(source) && Object.hasOwn(source, 'drpg-arc')) {
    source = { ...source };
    delete source['drpg-arc'];
  }
  if (!input.trim() || !isRecord(source) || Object.entries(source).some(([key, value]) =>
    typeof value !== 'string' || key === MVU_REPLAY_KEY || key === PLUGIN_CHAT_KEY ||
    key === 'drpg-settings' || key === 'drpg-image-gen' || (key !== TURN_POINT_KEY && !SAVED_KEYS.has(key))))
    throw Error('开局资料不完整。');
  const { stores } = stripKeys({ stores: source });
  const point = readTurnPoint(stores);
  if (!point || point.before !== 0) throw Error('开局回退点不匹配。');
  checkManualUndo({ turn: 1, point }, stores, null);
  const now = Date.now();
  const slot: SaveSlot = {
    id: UNDO_ID, name: 'MVU 开局', appVersion: APP_VERSION, createdAt: now, updatedAt: now,
    preview: buildPreview([], false), data: { stores, messages: [] },
  };
  return { input, slot, restore(current: NonNullable<ManualUndo['current']>, onRestored: () => void, install?: InstallTurn, keepCosmos = false) {
    if (persistWritesSuspended() || !current() || useMisc.getState().turnCount !== 1)
      throw Error('当前进度已不属于这次开局。');
    return restoreSource(UNDO_ID, { slot }, onRestored, { turn: 1, point, current, keepCosmos }, install);
  } };
}

async function restoreSource(id: string, source: RestoreSource, onRestored?: () => void, check?: TurnRollback | ManualUndo,
  install?: InstallTurn) {
  const { slot, head } = source;
  const stores = migrateOldStory(slot ? slot.data.stores : head.stores);
  const point = id === UNDO_ID ? readTurnPoint(stores) : undefined;
  // 普通重放保留活动槽。旧档找回的快照、主动回退的副本与普通读档都在恢复事务中换槽。
  const recovered = check && 'turn' in check && check.point?.recoveredFrom;
  const keepUndo = id === UNDO_ID && slot?.id !== UNDO_PAIR_ID && !recovered;
  const nextUndo = slot && !keepUndo ? (recovered ? slot : restoredUndo(slot)) : undefined;
  if (check && id !== UNDO_ID) throw Error('回退只能读取本轮回退点。');
  const rollback = check && 'inputId' in check ? check : undefined;
  const legacyMisc = check && 'turn' in check
    ? checkManualUndo(check, stores, gameStorage.getItem('drpg-misc')) : undefined;
  if (rollback) {
    checkTurnRollback(rollback, stores);
    // SQLite 按源槽 token 和对话版本在提交时复核。网页始终使用这一次读取的完整槽。
    if (head) {
      if (!await sqlite<boolean>({ op: 'slotHasChat', id, checkHistory: true, expected: source.expected })) {
        throw Error('本轮已偏离原对话。');
      }
    } else if (!matchesHistory(await chatForExport(rollback.rows()), slot.data.messages, true)) {
      throw Error('回退点不属于当前对话的上一回合。');
    }
  }
  // ★合并写盘挂起：先把排程中的写 flush（下方 mergeKeepApi / KEEP_CURRENT 读到的才是最新配置），
  //   随后到 reload 前**丢弃**一切新的 persist 写——否则后台演化阶段的 300ms 延迟写会落在
  //   restoreStores() 与 reload 之间，绕过下面苦心维持的「零 async 窗口」保证、把快照又盖回去。
  if (!isDesktop()) await flushChatWrites();
  if (rollback) {
    if (!isDesktop()) {
      const saved = await loadForDisplay(), rows = await chatForExport(rollback.rows());
      if (saved.length !== rows.length || !matchesHistory(saved, rows) || !matchesHistory(rows, slot!.data.messages, true)) {
        throw Error('当前对话已变化，已停止自动恢复。');
      }
    }
    checkTurnRollback(rollback, stores);
  }
  if (check?.current?.() === false) throw Error('确认后当前回合已变化，已取消回退。');
  suspendPersistWrites(isDesktop() && !install ? 20000 : 0);
  // 读档时 store 写回策略：
  // - 快照里有 → 写回（API 字段保当前）。
  // - 快照里没有 → **只清【较新功能的进度缓存】**（防上一局的 潜能点/装备套装 等泄漏进读入的旧档）；
  //   **核心存档（主角技能/天赋/副职业·背包·NPC·主角档案·HP/EP 等）绝不因快照缺失而清空**——
  //   否则读个缺这些键的旧档/回退点就会把当前的技能天赋副职业全抹掉（"读档后技能丢失"的根因，已修）。
  // 首次入场前可能还没有世界志。旧回退点也要清掉本次才创建的行程，否则重放会误记为第二次进入。
  const CLEAR_ON_MISSING = new Set([MVU_REPLAY_KEY, ADVISOR_KEY, 'drpg-skilltree', 'drpg-subproftree',
    'drpg-world-codex', 'drpg-worldrecord', 'drpg-wallet', 'drpg-items-core', 'drpg-npc-core',
    'drpg-trade-escrow', 'drpg-trade-coin-escrow', 'drpg-equipsets']);
  // 人称、记忆和向量等全局设置沿用当前设备的值，避免读档或回退覆盖玩家最近的调整。
  // 生图服务含独立的密钥与代理地址，读入无密钥的备份也要保留设备当前的连接配置。
  const KEEP_CURRENT = new Set(['drpg-settings', 'drpg-image-gen']);
  // 回退、重新生成和重算共用 UNDO_ID。保留本局刚选的模式，普通读档则按档恢复，旧档走默认模式。
  if (id === UNDO_ID) KEEP_CURRENT.add(VARIABLE_MODE_KEY);
  else CLEAR_ON_MISSING.add(VARIABLE_MODE_KEY);
  // 万族不在 MVU 变量表内。同楼重算不回退棋盘，主动回退和重新生成正文仍按原档恢复。
  if (check && 'turn' in check && check.keepCosmos) KEEP_CURRENT.add('drpg-cosmos');
  const changes: Changes = {};
  const restoredStates = (): Changes => {
    for (const { key } of STORES) {
      if (KEEP_CURRENT.has(key)) continue;   // 全局配置：保留当前，不被存档快照覆盖
      if (key === PLUGIN_CHAT_KEY) {
        changes[key] = restoredPluginChatId(stores[key], id, id === UNDO_ID);
        continue;
      }
      const v = key === 'drpg-misc' && legacyMisc !== undefined ? legacyMisc : stores[key];
      if (typeof v === 'string') changes[key] = key === MVU_REPLAY_KEY ? v : mergeKeepApi(key, v);
      else if (key === 'drpg-items') {
        if (point?.missing.has(key)) { changes[key] = null; continue; }
        // 旧档缺背包时保护现有物品和个人仓库，不能带入赎回凭据。缺世界志由 CLEAR_ON_MISSING 整体清除。
        const current = gameStorage.getItem(key);
        const plain = decompressMaybe(current);
        if (plain) {
          const live = JSON.parse(plain);
          if (isRecord(live) && isRecord(live.state)) {
            delete live.state.shopBuybacks;
            const json = JSON.stringify(live);
            changes[key] = isCompressed(current) ? compressWithMark(json) : json;
          }
        }
      }
      else if (key === 'drpg-cosmos' && id !== UNDO_ID) {
        // 早期存档完全没有万族时，清除上一局的棋盘，保留本机路由和设置。
        changes[key] = mergeKeepApi(key, JSON.stringify({ version: 0, state: {
          entities: [], seeded: false, news: [], eras: [], eraHistory: [], events: [], tracked: [],
        } }));
      }
      else if (key === 'drpg-misc' && id !== UNDO_ID) {
        // 早期存档可能连杂项快照都没有。清除上一局的剧情记忆和累计回合数，重载后按目标档玩家楼数回填。
        // 其余字段继续遵循缺档保护，包含本机 API、预设及无法从旧档重建的资料。
        const current = gameStorage.getItem(key);
        const plain = decompressMaybe(current);
        if (plain) {
          let misc: unknown;
          try { misc = JSON.parse(plain); }
          catch (error) { logWarn('saveManager.legacyTurnCount', error); }
          if (isRecord(misc) && isRecord(misc.state)) {
            clearMissingStory(misc.state);
            delete misc.state.turnCount;
            const json = JSON.stringify(misc);
            changes[key] = isCompressed(current) ? compressWithMark(json) : json;
          }
        }
      } else if (CLEAR_ON_MISSING.has(key) || point?.missing.has(key)) changes[key] = null;
    }
    if (check && 'turn' in check && check.keepContacts) keepContacts(changes, useNpc.getState().npcs, useDm.getState(), check.replayProfiles);
    return changes;
  };
  if (isDesktop()) {
    try {
      // 本次挂起已中断旧后台请求。若等待期间又发生取消、切换或挂起超时，禁止提交。
      const waiting = captureBackground().signal;
      await flushLibrary();
      await flushImageSync();
      if (rollback) checkTurnRollback(rollback, stores);
      if (waiting.aborted || !persistWritesSuspended() ||
          (check && 'turn' in check && check.current?.('suspended') === false))
        throw Error('等待写入时回合已变化，已取消回退。');
      suspendImageSync();
      if (head) {
        await commitGameRestore(restoredStates(), changes => commitNativeRestore(() => {
          const fields = { changes, token: head.token, expected: source.expected };
          if (source.paired) return sqlite({ op: 'restoreSlot', id: UNDO_PAIR_ID, ...fields });
          return id === UNDO_ID ? sqlite({ op: 'restoreUndo', ...fields }) : sqlite({ op: 'restoreSlot', id, ...fields });
        }));
      } else {
        const messages = slot.data.messages ?? [];
        await commitGameRestore(restoredStates(), changes => commitChatRestore(messages, async () => {
          await sqlite({ op: 'restore', changes, messages, archive: slot.data.narrativeArchive, images: slot.data.images, undo: nextUndo, keepUndo });
        }, true));
      }
    } catch (error) {
      resumeImageSync();
      resumePersistWrites();
      throw error;
    }
  } else if (slot) {
    try {
      suspendImageSync();
      const undo = keepUndo ? undefined : { id: UNDO_ID, value: nextUndo ?? null };
      await commitChatRestore(slot.data.messages ?? [], () =>
        restoreWebSlot(slot.data, restoredStates(), undo, isSnapshotImageKey, source.history), true);
    } catch (error) {
      if (error instanceof WebRestoreIncomplete) {
        suspendChatUntilReload();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('lunhui:restore-incomplete', { detail: error.message }));
        }
      } else {
        resumeImageSync();
        resumePersistWrites();
      }
      throw error;
    }
  }
  flagCoresReseed();
  if (install) {
    try {
      // 此时事务已经提交。先替换内存中的进度与对话，再开放写入，不能让旧界面覆盖回退点。
      await rehydrateTurn(STORES, changes, !!slot?.data.images);
      await resumeRestoredChat(install);
      if (isDesktop()) resumeGameStorage();
      resumeImageSync();
      resumePersistWrites();
    } catch (error) {
      // 不能在部分恢复的内存上继续游戏，也不能再次调用模型。
      suspendChatUntilReload();
      setResumeFlag(PENDING_STARTED_KEY);
      const detail = '进度已写入，但当前页面未能恢复。' + (error instanceof Error ? error.message : String(error));
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lunhui:restore-incomplete', { detail }));
      throw error;
    }
    onRestored?.();
    return true;
  }
  setResumeFlag(PENDING_STARTED_KEY);   // localStorage+TTL：跨 reload 稳定存活（手机/PWA 下 sessionStorage 会丢→读档弹回主界面）
  try { onRestored?.(); } catch (error) { logWarn('saveManager.loadSlot.onRestored', error); }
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
    const treeRaw = decompressMaybe(stores?.['drpg-skilltree']);
    const ts = treeRaw ? JSON.parse(treeRaw)?.state : null;
    const savedProg = ts?.progress?.B1;
    if (savedProg) {
      useSkillTree.setState(s => {
        const trees = upgradeMiefaDefinition({ ...s.trees, ...(ts.trees || {}) });
        return { progress: { ...s.progress, B1: migrateSkillTreeProgress(savedProg, trees) }, trees };
      });
      treeApplied = true;
    }
  } catch { /* 技能树非必需，失败不影响技能恢复 */ }
  try {
    const rawSub = decompressMaybe(stores?.['drpg-subproftree']);
    const sub = rawSub ? JSON.parse(rawSub)?.state : null;
    if (sub?.progress?.B1) {
      useSubProfTree.setState(s => {
        const trees = { ...s.trees, ...(sub.trees || {}) };
        return { progress: { ...s.progress, B1: migrateSubProfTreeProgress(sub.progress.B1, trees) }, trees };
      });
      treeApplied = true;
    }
  } catch { /* 旧档可能只有职业和配方，保留原资料 */ }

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
  await saveDb.editMeta(id, { name: name.trim(), updatedAt: Date.now() });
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
  await downloadFile(blob, `${slot.name || 'save'}.json`);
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
  if (!hasProgress && isDesktop()) return;
  if (!isDesktop()) await flushChatWrites();
  const msgs = await currentChatRows();
  if (!hasProgress && !msgs.length) return;
  const now = Date.now();
  const id = `${ARCHIVE_PREFIX}${now}`;
  const name = `🗄 上一局存档 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`;
  try {
    await saveSlot(id, name, msgs, true);            // 含图：整局完整可恢复
  } catch (e) {
    logWarn('archivePreviousRun:withImages', e);     // 含图可能撞 IndexedDB 配额 → 退化成轻量(无图)档，至少保住六维/技能/NPC/对话
    await saveSlot(id, `${name}（无图）`, msgs, false);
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
  if (persistWritesSuspended()) throw new Error('进度正在切换，请等待重新载入。');
  return replaceProgress(clearCurrentRun);
}

async function clearCurrentRun() {
  // 防误清：真正清空前，先把当前这局整存成「上一局存档」(手动档,不随以后清空消失)——哪怕误开新游戏也能捞回整局。
  if (isDesktop()) await flushDesktopWrites();
  else flushPersistWrites();
  await archivePreviousRun();
  // 换对话失败必须还能继续旧局。IndexedDB 事务或桌面 SQLite 事务成功后，chatDb 才会
  // 切换增量写入基线。此前不能清空角色、背包、图片和回退点，也不能排入这些空状态的写盘。
  await replaceChat([]);
  // 各「进度」store 清空 → 从单一注册表 STORES 派生（带 clear 的才清；config/预设 store 无 clear 故自动保留）。
  // 「保存」与「清空」共用同一份 STORES，加新 store 只改一处，杜绝两份清单漂移。
  for (const s of STORES) {
    if (s.clear) { try { s.clear(); } catch (e) { logWarn(`clearProgress:${s.key}`, e); } }
  }
  // 不入存档快照 / 走 IndexedDB 的额外清理：
  try { clearJoySessions(); } catch (e) { logWarn('clearProgress:joy', e); }      // 欢愉宫情欲值/私密/聊天（独立 store，不入快照；保留名册/预设/API）
  try { await clearSnapshotDomainImages(); } catch (e) { logWarn('clearProgress:images', e); }  // IndexedDB 随档进度图（头像/物品/地点/衣柜·含内存缓存）；joy/enhance/shop 全局配置图保留——名册与店铺定义本就跨新游戏保留，此前无差别 clearAllImg 清成「人还在图没了」（2026-08-11 修）
  try { await resetEventCoresIdb(); } catch (e) { logWarn('clearProgress:cores', e); }   // 阶段1：清空事件核心 IDB（NPC/物品/货币影子账本·搬去 IndexedDB 后）
  try { await clearArchive(); } catch (e) { logWarn('clearProgress:archive', e); }   // 正文归档：新游戏清掉上一局过往世界（archivePreviousRun 已先把整局含归档存成「上一局存档」兜底）
  try { clearB1Mirror(); } catch (e) { logWarn('clearProgress:b1mirror', e); }   // 主角镜像兜底：新游戏清掉，避免误把上一局主角补进空白新档
  // 滚动自动备份：新游戏清掉上一局的所有轻量备份（属"进度"，不该带进新局）。只读主键、不载入数据。
  try {
    const snapKeys = ((await saveDb.keys()) as IDBValidKey[]).filter((k): k is string => typeof k === 'string' && k.startsWith(AUTOSNAP_PREFIX));
    for (const k of snapKeys) { try { await saveDb.del(k); } catch { /* */ } }
  } catch (e) { logWarn('clearProgress:autosnap', e); }
  // 删除上一局的内部「回退点」固定槽：否则新开局第一回合失败后点「重新生成/回退」，
  // 会载入仍残留的上一局回退点 → 瞬间跳回另一局的中断处重发。
  // UNDO_ID 是内部槽（不在存档列表显示、非用户命名存档），删它不影响任何旧存档；
  // 新局有对话之后，下一次发送通过 turnSaves.beforeTurn 重建属于本局的回退点。
  try { await saveDb.del(UNDO_ID); } catch (e) { logWarn('clearProgress', e); }
  try { await saveDb.del(UNDO_PAIR_ID); } catch (e) { logWarn('clearProgress', e); }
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
    rejectInternalHistory(source);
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
      lastText: importedExcerpt(preview?.lastText, data.messages),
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
