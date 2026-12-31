import { revealPosted } from './components/readingFeedback';
import './components/panelSurfaces.css';
import { createNarrativeViews } from './systems/narrativeViews';
import { RosterPanels, ContactPanels, SceneNpcPanel } from './components/panels/PeoplePanels';
import { NetworkPanels } from './components/panels/NetworkPanels';
import { ReviewPanels } from './components/panels/ReviewPanels';
import { WorldPanels } from './components/panels/WorldPanels';
import { BattlePanels } from './components/panels/BattlePanels';
import { FacilityPanels } from './components/panels/FacilityPanels';
import { MemoryPanels, ProgressPanels, CharacterPanels } from './components/panels/ProgressPanels';
import { createNarrativePublication } from './systems/narrativePublication';
import { resumeMvuReplay } from './systems/mvu/replayStore';
import { createNarrativeState, prepareNarrativeTurn } from './systems/narrativeState';
import { mvuAvailability } from './systems/mvu/availability';
import { supportsVariableMode, useVariableMode } from './store/variableMode';
import { createProgressActions } from './systems/progressActions';
import type { TurnConfirmation } from './systems/turnTarget';
import TurnConfirmationDialog from './components/TurnConfirmationDialog';
import { captureTurnSnapshot } from './systems/captureTurnSnapshot';
import { ensureBuiltins } from './systems/builtinPresets';
import { resolveActivePreset } from './systems/presetStartup';
import { latestChoicesRow, useChoicesPhase } from './systems/choicesPhase';
import { createGroupEvolution } from './systems/groupEvolution';
import { createManualQuest } from './systems/manualQuest';
import { runMemoryCompressionPhase } from './systems/memoryCompression';
import { prepareStoryTurn } from './systems/storyMemory/actions';
import { useStoryNotice } from './systems/storyMemory/useStoryNotice';
import TurnControls from './components/TurnControls';
import ClearConversationControl from './components/ClearConversationControl';
import ConversationInput, { ChoiceDraftHint, PreludeEditor, RoomProgress } from './components/ConversationInput';
import { GameHeader } from './components/GameHeader';
import { ChatRoomBubble } from './components/ChatRoomBubble';
import { useAutoAdvance } from './systems/useAutoAdvance';
import { useMpEvents } from './systems/mpEvents';
import { runGuestSelfEvolution } from './systems/mpGuest';
import { useInputImages } from './systems/useInputImages';
import { useActionSender } from './systems/useActionSender';
import { useTurnReviews } from './systems/useTurnReviews';
import { createCreationActions } from './systems/creationActions';
import { createArenaChallenges, sweepArenaOpponents } from './systems/arenaChallenges';
import { useImageGeneration } from './systems/imageGeneration';
import type { StoryImageAction } from './systems/storyImagePlan';
import { useGamePanels } from './systems/useGamePanels';
import { navTarget } from './systems/panelNavigation';
import GameNavigation from './components/GameNavigation';
import { usePluginGame } from './platform/pluginGame';
import { showPlugin } from './plugins/host';
import { clearNarrativeHtmlCache } from './systems/narrativeHtml';
import { resetManufacturingSessions, useManufacturing } from './systems/manufacturing';
import { createSocialActions, postBattleReportToChannel } from './systems/socialActions';
import { solicitQuotes } from './systems/marketActions';
import { buildWorldviewInjection } from './systems/worldEntry';
import { useWorldManagement } from './systems/worldManagement';
import { useCombatTurns } from './systems/combatTurns';
import type { RaidProgress, RaidEncounter } from './systems/raidCombat';
import type { RaidVotes } from './systems/raidCombatRewards';
import { createNarrativePipeline } from './systems/narrativePipeline';
import ConversationStatus from './components/ConversationStatus';
import { useConversation } from './systems/useConversation';
import { useConversationFloors } from './systems/useConversationFloors';
import { flushSync } from 'react-dom';
import { apiDebugLog } from './systems/apiDebugLog';
import { runNarrativeGeneration, type NarrativeRequest } from './systems/narrativeGeneration';
import { watchIdleMemory } from './platform/idleMemory';
import { BackgroundGenerationWarning } from './components/BackgroundGeneration';
import { useCheckpointRecovery } from './systems/useCheckpointRecovery';

import { useState, useSyncExternalStore, useRef, useEffect, useLayoutEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import { useSettings } from './store/settingsStore';
import { useTurnStop } from './systems/useTurnStop';
import type { NarrativeFilter } from './systems/narrativeOutput';
import { createInventoryEvolution } from './systems/inventoryEvolution';
import { createPlayerEvolution } from './systems/playerEvolution';
import { createWorldEvolution } from './systems/worldEvolution';
import { createFactionEvolution } from './systems/factionEvolution';
import { useEvolutionStatus } from './systems/useEvolutionStatus';
import { createManualEvolution, latestNarrative } from './systems/manualEvolutionActions';
import { reportConsistency } from './systems/evoGuard';
import { ttsSupported } from './systems/tts';
import { activateOnlineFonts, ApiPromptPanel, TtsSettings, WorldCardView, WorldSelector } from './platform/afterMenu';
import { useAppEnvironment } from './systems/useAppEnvironment';
import type { SettleCompanion } from './components/SettlementCompanionModal';
import BgmPlayer from './components/BgmPlayer';
import { normalizeTier } from './systems/derivedStats';
import { settlementPool } from './systems/partyRoster';
import { isSettlingCompanion, isCandidateCompanion } from './systems/companionSettlement';   // 随从/队友世界结算判定（结算卡点名 + 前端折算发点同源）
import { prepareSettlementDraft, seedOffer, settlementUnavailable } from './systems/settlementDraft';
import { createConversationPreview } from './systems/conversationPreview';
import { takeReturnedAction } from './systems/turnRecovery';
const TurnChangesPanel = lazy(() => import('./components/TurnChangesPanel'));
const ManualEvolutionPanel = lazy(() => import('./components/ManualEvolutionPanel'));
const ChoicesRegeneratePanel = lazy(() => import('./components/ChoicesRegeneratePanel'));
import CodexHover from './components/CodexHover';   // 正文关键词悬浮图鉴的悬浮卡宿主（全局一份·document 委托监听·零 store 订阅）
import CustomCssStyle from './components/CustomCssStyle';   // 全局自定义 CSS 注入（酒馆美化包·自订阅零 App 订阅）
import { useComposer } from './store/composerStore';
import { usePlayer } from './store/playerStore';
import { followPlayerVitals } from './systems/playerVitals';
import { createPetEvolution } from './systems/petEvolutionPhase';
import { usePetCultivation } from './systems/petCultivation';
import { useNpc } from './store/npcStore';
import PanelBoundary from './components/PanelBoundary';
const ImagePromptEditModal = lazy(() => import('./components/ImagePromptEditModal'));   // 生图提示词编辑框（正文配图「✏️」用；肖像侧自带 eager 引入）
import { useJoy } from './store/joyStore';
import { useChest } from './store/chestStore';
import { useMp } from './store/multiplayerStore';
import { useChatRoom } from './store/chatRoomStore';
const SaveLoadPanel = lazy(() => import('./components/SaveLoadPanel'));
const WalletPanel = lazy(() => import('./components/BackpackModal').then(m => ({ default: m.CurrencyLedgerModal })));
import { bindBackgroundSave, bumpAutoSave } from './systems/saveManager';
import { bindPanelAutoSave } from './systems/panelAutoSave';
import { TurnManager } from './systems/turnManager';
import { useTurnSaves } from './systems/useTurnSaves';
import { resumingGame, setGameActive } from './systems/resumeFlag';
import { replayNarrative } from './systems/replayNarrative';
import { setLastUserMessage } from './store/promptOverrideStore';
import { useTurnReport } from './store/turnReportStore';
import { clearTurnChanges } from './systems/turnChanges';
import { worldLoreTaskInjection } from './systems/evolutionWorldLore';
import { useNpcActions } from './systems/useNpcActions';
import { createNpcShortCommands } from './systems/npcShortCommands';
import { createNpcEvolution } from './systems/npcEvolution';
import { createConversationClear } from './systems/clearConversation';
import { isDesktop } from './platform';
import { useWebAutoUpdate } from './platform/useWebAutoUpdate';
const CheckpointRecovery = lazy(() => import('./components/CheckpointRecovery'));
import LaunchMenu, { type RuntimeAction } from './components/LaunchMenu';
import ContinueGame from './components/opening/ContinueGame';
import { latestSave } from './components/opening/latest';
const DesktopUpdateNotice = lazy(() => import('./components/DesktopUpdatePanel').then(m => ({ default: m.DesktopUpdateNotice })));
import { ConversationHistory, ReturnedAction, WaitingForParty } from './components/ConversationHistory';
import { FailedSaveNotice, GameNotice, InterruptedTurnNotice } from './components/TurnNotices';
import TurnStatusBar from './components/TurnStatusBar';
const CharacterCreation = lazy(() => import('./components/CharacterCreation'));
const SettingsPanel = lazy(() => import('./components/SettingsPanel'));
import { useCanonRoute } from './store/canonRouteStore';
import { getCanonStation, upsertSuxiaoNpc } from './systems/canonRoute';
const CanonRoutePanel = lazy(() => import('./components/CanonRoutePanel'));
const BackpackModal = lazy(() => import('./components/BackpackModal'));
import { DesktopWidgets, PlayerSidebarSlot } from './components/SidebarSlots';
import VersionToast from './components/VersionToast';
import PanelLoading from './components/PanelLoading';   // 懒加载面板的 Suspense fallback（治「点了很久才出面板、期间零反馈」）
import { APP_VERSION, VERSION_NOTES } from './version';

import { useGameStartup } from './systems/useGameStartup';
import StartupFailure from './components/StartupFailure';
import type { ChatMessage } from './systems/chatMessage';

export default function App({ initialAction }: { initialAction?: RuntimeAction }) {
  const gamePanels = useGamePanels(initialAction);
  const { panels, openPanel, closePanel, resetPanels, toggleCommands, settingsDeepPage, openSettings } = gamePanels;
  // 综合设置
  const historyLimit = useSettings((s) => s.historyLimit);
  const reading = useSettings((s) => s.reading);

  // 正文生成设置
  const thinkDisplay = useSettings((s) => s.thinkDisplay ?? 'fold');   // 思维链显示模式（MessageRow 折叠块·hidden/fold/open）

  // 物品管理 + 主角演化：回合计数 + 阶段状态 + 最近正文缓存
  const [narrativeState] = useState(createNarrativeState);
  const { turnCountRef, lastUserInputRef, lastNarrativeRef, lastRawNarrativeRef, eventBookRef,
    eventBook, advanceTurnCount, invalidateReplay, capturePublication } = narrativeState;
  const [turns] = useState(() => new TurnManager());
  const { operation, unfinished, generating, settling } = useSyncExternalStore(turns.subscribe, turns.snapshot);
  function prepareTurnState() {
    prepareNarrativeTurn(turnCountRef.current, reconcilePartyLifecycle);
  }
  const facilityGrantedRef   = useRef<string[]>([]);   // 本回合由设施(开箱/合成)确定性发放、已入库的物品名 → 物品阶段勿再 createItem（callApi 开头从 allocNotice 取进）
  const prevWorldNameRef     = useRef('');   // 上一次杂项演化时的世界名，检测"进入新世界"→触发主线路线图规划
  const { evolution, logs, log, phaseFail, setPhaseFail, phaseBusy, setPhaseBusy, floorProg, floorJobs, resetEvolution } =
    useEvolutionStatus(narrativeState);
  const { item: setItemPhaseLog, player: setPlayerPhaseLog, npc: setNpcPhaseLog, pet: setPetPhaseLog,
    faction: setFactionPhaseLog, territory: setTerritoryPhaseLog, team: setTeamPhaseLog, cosmos: setCosmosPhaseLog,
    misc: setMiscPhaseLog } = log;
  const [itemPhaseRunning, setItemPhaseRunning] = useState(false);
  const [playerPhaseRunning, setPlayerPhaseRunning] = useState(false);
  const [npcPhaseRunning, setNpcPhaseRunning] = useState(false);
  const [petPhaseRunning, setPetPhaseRunning] = useState(false);
  const [codexDocEk,         setCodexDocEk]         = useState<string | null>(null);   // 悬浮图鉴「完整档案页」当前词条的 data-ek（null=未打开）
  const [promoteCandidates,  setPromoteCandidates]  = useState<string[]>([]);  // 临时队伍解散→待"转正进冒险团"的队友 id
  const [dmFocusThread,      setDmFocusThread]      = useState<string | undefined>(undefined);  // 私信打开时聚焦的会话
  const [onSceneDetailId,    setOnSceneDetailId]    = useState<string | null>(null);  // 在场人物浮窗 → NPC 详情
  const social = createSocialActions({
    turnCountRef, lastRawNarrativeRef, setPromoteCandidates, setDmFocusThread,
    setDmPanelOpen: open => {
      closePanel('groupChat');
      if (open) openPanel('dm');
      else closePanel('dm');
    }, setOnSceneDetailId, solicitQuotes,
  });
  const { refreshChannel, reconcilePartyLifecycle, openDmFor, runInlineCommPhase } = social;
  const [cleanupNpcs,        setCleanupNpcs]        = useState<{ id: string; name: string }[]>([]);  // NPC 定期清理提醒弹窗
  const [nmRecalling, setNmRecalling] = useState(false);
  const { nmPhaseLog, setNmPhaseLog } = useStoryNotice();
  const [npcFocusId,       setNpcFocusId]       = useState<string | undefined>(undefined);   // 互链跳转的目标 NPC（正文悬浮图鉴人物卡）
  const joyEnabled = useJoy((s) => s.settings.enabled);
  const mpRole = useMp((s) => s.role);
  const mpStatus = useMp((s) => s.status);
  const mpGuest = mpStatus === 'connected' && mpRole != null && mpRole !== 'host';   // 联机来宾(非房主)
  const combatDrivingRef = useRef(false);
  const raidRef = useRef<RaidProgress | null>(null);
  const currentEncounterRef = useRef<RaidEncounter | null>(null);
  const raidGenerationRef = useRef(0);
  const raidRollsRef = useRef<Record<string, Record<string, RaidVotes>>>({});
  const appliedRewardRef = useRef<Record<string, boolean>>({});   // 副本豪华奖励去重（rewardId→已应用），防 relay 回显双发
  const combatFinishingRef = useRef(false);
  // 战斗最终 HP/EP（finishBattle 写入）：下一回合（玩家发送战斗复盘后）防双扣——
  // 跳过正文 HP 抽取，并在演化完成后把战斗结算值压回，免得 AI 复盘把已扣的血再扣一遍。
  const combatSettledRef = useRef<{ hp: Record<string, number>; ep: Record<string, number> } | null>(null);

  // 普通读档和手动回退重启时跳过主菜单。重新生成和重算直接留在当前会话。
  const [started, setStarted] = useState(() => initialAction === 'return' || resumingGame());
  useEffect(() => { setGameActive(started); }, [started]);
  useEffect(() => started ? followPlayerVitals() : undefined, [started]);
  useAppEnvironment(started);
  const chatUnread = useChatRoom(s => started && !panels.settings ? s.unread : 0);
  const [creating, setCreating] = useState(initialAction === 'start');
  const [continuing, setContinuing] = useState(initialAction === 'continue');
  const [b1Notice, setB1Notice] = useState('');       // 主角自检兜底：自动恢复后的提示横幅
  const [itemRecoverNotice, setItemRecoverNotice] = useState('');   // 物品守护看门狗：自动捞回静默丢失后的提示横幅
  // 内置补种的触发点：封面上任何一条"往里走"的路都算（进游戏/开设置/建角色/开存档）。
  // 设置页会列出内置世界书与预设，所以它也必须算——只挂"进游戏"的话，从封面直接开设置会看到空列表。
  // 只看封面不动的人则一个字节都不拉。ensureBuiltins 幂等，重复触发无害。
  useEffect(() => {
    if (started || panels.settings || creating || panels.save) {
      activateOnlineFonts();
      void ensureBuiltins();
    }
  }, [started, panels.settings, creating, panels.save]);
  const [mobileDrawer, setMobileDrawer] = useState<'player' | 'menu' | null>(null); // 手机端：左角色栏 / 右导航 抽屉
  // 输入框内容已迁 composerStore（真相源）：⚠App 绝不订阅它的 value（每键重渲整树=打字卡顿根源），
  // 读写一律 useComposer.getState().value / setValue / update / fill / clear；草稿持久化也在 store 内。
  const attachments = useInputImages();
  // null 表示尚未打开。首次展开后保留世界选择器，收起时不取消请求或清空配置。
  const [worldBarOpen, setWorldBarOpen] = useState<boolean | null>(null);
  const canonEnabled = useCanonRoute((s) => s.enabled);          // 原著路线激活时世界栏替换为路线栏
  const canonIdx = useCanonRoute((s) => s.stationIndex);
  const [canonSettleNotice, setCanonSettleNotice] = useState('');   // 🛤 结算盖章横幅（你 vs 白夜）
  const [settleCands, setSettleCands] = useState<SettleCompanion[]>([]);   // 弹窗打开时快照的候选随从（稳定引用，防勾选被父重渲清空）
  const [preview] = useState(createConversationPreview);
  const { setNarrativePreview, setRawResponse, resetConversationPreview } = preview;

  const messagesRef = useRef<ChatMessage[]>([]);
  const conversation = useConversation(messagesRef);
  // 旧楼只供阅读。模型上下文、存档与楼号始终取恢复后的真实对话。
  const [replayView, setReplayView] = useState<{ rows: ChatMessage[]; beforeId: number }>();
  const { messages, setMessages, page: chatPage, pageRef, hydrated: chatHydrated, ready: historyReady,
    expanding, failure: chatFailure, clearFailure, open: openChat, ensureFull, release,
    turn: tailTurn, dirtyTail, sending: tailSending } = conversation;
  const fullChat = historyReady && !chatPage;
  const needFull = panels.mp || panels.revar;
  const { chatNavigation, jumpAfterRead, expandAt, updateFloor, cleanupImages,
    editingMsgId, startEditCb, cancelEditCb, saveMessageEdit } = useConversationFloors(conversation, messagesRef, lastUserInputRef);
  const cleanupChatImages = () => cleanupImages(resetImagePhases);
  useEffect(() => {
    if (chatPage && needFull) void ensureFull();
  }, [chatPage, needFull, ensureFull]);
  const checkpoints = useCheckpointRecovery();
  const { pendingTurn, setPendingTurn, narrativePending } = checkpoints;
  const [genError, setGenError] = useState('');
  const combat = useCombatTurns({
    raidRef, currentEncounterRef, combatDrivingRef, combatFinishingRef, raidRollsRef, appliedRewardRef, raidGenerationRef,
    combatSettledRef, postBattleReportToChannel,
    setGenError, currentTurn: () => turnCountRef.current,
  });
  const { startCombatWithSelection, startRaidCombat, startRaidDungeon, startDungeonEncounter, genRaidBossAI,
    tallyRaidLoot, handleRaidRelay, submitCombatPlayerAction } = combat;
  const [returnedDraft, setReturnedDraft] = useState<ReturnType<typeof takeReturnedAction>>();
  const [restoreIncomplete, setRestoreIncomplete] = useState<{ reason?: string }>();
  const reviews = useTurnReviews();
  const { diceReviewModal } = reviews.panelProps;
  const msgId = useRef(0);
  const {
    imagePhaseLog, storyImgBusyId, busyStoryIds, storyPromptBusy, storyPromptEdit,
    runPortraitPhase, runEquipImagePhase, rerunImages, resetImagePhases,
    runStoryImagePhase, resetProgressiveImages, maybeDispatchProgressiveImages, manualStoryImagesForMsg,
    regenerateStoryImage, openStoryPromptEdit, closeStoryPromptEdit, submitStoryPromptEdit,
  } = useImageGeneration({ rows: () => messagesRef.current, updateFloor }, {
    busy: image => setPhaseBusy(old => old.image === image ? old : { ...old, image }),
    failed: image => setPhaseFail(old => old.image === image ? old : { ...old, image }),
  });
  // 正文行内小喇叭：speakable 时给每句对话注入可点朗读图标（npcNames 供说话人归属→用其音色）。
  // useMemo + 订阅：旧写法每次渲染重建新对象+遍历全部 NPC，传给 memo 的 MessageRow 会成「永远变化的 prop」击穿行级缓存。
  const npcsForTts = useNpc((s) => s.npcs);
  const playerNameForTts = usePlayer((s) => s.profile?.name);
  const ttsDlgOpts = useMemo(() => ttsSupported()
    ? { speakable: true, npcNames: [...Object.values(npcsForTts).filter((r) => r.name && r.name !== r.id && !r.isDead).map((r) => r.name), playerNameForTts].filter(Boolean) as string[] }
    : undefined, [npcsForTts, playerNameForTts]);
  const [confirmAction, showConfirmation] = useState<TurnConfirmation | null>(null);

  // 输入框填入通道（fill()）：值与聚焦由 ChatComposer 响应 fillSeq 自理；App 只负责关掉背包弹窗露出输入框
  const composerFillSeq = useComposer((s) => s.fillSeq);
  useEffect(() => {
    if (composerFillSeq) closePanel('backpack');   // 若从「储存空间」弹窗触发，关掉它露出输入框
  }, [composerFillSeq, closePanel]);


  // 预设中心·底稿版本对账（幂等）：把「保存过但从没真改」的主提示词旧副本自动升级到新版内置默认
  // （典型：记忆提示词按全文初始化进持久层，内置更新后老档会静默冻在旧版）。真自定义的绝不动，只在预设中心挂徽章。
  // ⚠ 动态 import：promptRegistry 牵着全套提示词常量，静态引会把它们拽进主 chunk（它本属预设中心的 lazy 分包）。
  useEffect(() => { void import('./systems/promptRegistry').then((m) => m.reconcilePromptDefaults()).catch((e) => console.warn('[预设中心] 底稿对账异常', e)); }, []);



  // 打开公共频道时：内容为空或距上次刷新过久则懒刷新一批（手动 🔄 强制刷新）
  useEffect(() => {
    if (panels.channel) refreshChannel(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panels.channel]);

  // 玩家关闭游戏界面后，空闲三秒再释放本次回合用过的完整数组。切回对话或有后台写入时取消。
  const keepFullChat = Boolean(started || generating || !fullChat || needFull || panels.save || panels.settings ||
    creating || mpStatus === 'connected' || narrativePending || storyImgBusyId != null || editingMsgId != null ||
    expanding || diceReviewModal || operation || settling);
  useEffect(() => {
    if (!keepFullChat) return release(messages);
  }, [keepFullChat, messages, release]);

  // 增量入库 effect 必须先注册，存档等待同一批正文写入完成。
  const waitForSettlement = useCallback(async () => {
    if (await turns.waitForSettlement()) return true;
    const message = '上一回合仍在结算或已被停止，本次操作已取消。请等结算结束后重试。';
    setGenError(message);
    if (turns.isSettling()) reportConsistency('barrier-timeout', message);
    return false;
  }, [turns]);
  const saves = useTurnSaves({
    messages, messagesRef, turnCountRef, generating, settling, tailSending, historyReady,
    waitForSettlement, isSettling: turns.isSettling, setGenError,
  });
  const { canUndo, failedSaveTurn } = saves;
  const { beforeChange } = saves;
  useEffect(() => bindBackgroundSave(write => turns.run('save', async () => {
    if (chatHydrated.current && await beforeChange()) await write();
  })), [turns, beforeChange, chatHydrated]);
  useEffect(() => bindPanelAutoSave(turns, () =>
    chatHydrated.current && messagesRef.current.length > 0 && useMp.getState().status !== 'connected'
      && useSettings.getState().autoSaveEnabled !== false, bumpAutoSave), [turns, chatHydrated, messagesRef]);

  const [views] = useState(() => createNarrativeViews({ lastUserInputRef, lastNarrativeRef }));
  const { promptHistoryCache, applyRegex, historyView, buildPresetMessages } = views;
  useEffect(() => {
    if (!started || !messages.length) {
      promptHistoryCache.clear();
      clearNarrativeHtmlCache();
    }
  }, [started, messages.length, promptHistoryCache]);
  const idleMenu = !started && !continuing && !creating && !panels.settings && !panels.save;
  useEffect(() => {
    if (!isDesktop() || !historyReady) return;
    return watchIdleMemory(idleMenu,
      () => turns.busy || turns.isSettling(),
      () => { promptHistoryCache.clear(); clearNarrativeHtmlCache(); });
  }, [turns, idleMenu, historyReady, promptHistoryCache]);

  const manufacturing = useManufacturing(setItemPhaseLog);
  const { evolutionTurn } = evolution;
  const revarNarr = () => latestNarrative(lastNarrativeRef.current, messagesRef.current);
  const { runItemManagementPhaseCore, runItemManagementPhase, itemPhaseWillRunThisTurn } = createInventoryEvolution({
    ...evolution, eventBook, granted: () => facilityGrantedRef.current ?? [],
    setItemPhaseRunning, setItemPhaseLog,
  });
  const runPlayerEvolutionPhase = createPlayerEvolution({ ...evolution, eventBook, setPlayerPhaseRunning, setPlayerPhaseLog });
  const { runMiscEvolutionPhase } = createWorldEvolution({
    ...evolution, eventBook, rows: () => messagesRef.current, updateFloor, setMiscPhaseLog, prevWorldNameRef, worldLoreTaskInjection,
  });

  const { applyNpcShortCommands, applyNpcShortCommandsImpl } = createNpcShortCommands(evolution.currentTurn);
  const { runNpcEvolutionPhase, runNpcEvolutionForTarget } = createNpcEvolution({
    ...evolution, eventBook, applyNpcShortCommands, setNpcPhaseLog, setNpcPhaseRunning, setCleanupNpcs,
  });

  const { runPetEvolutionPhase, runPetEvolutionPhaseCore } = createPetEvolution({
    ...evolution, setPetPhaseRunning, setPetPhaseLog, applyNpcShortCommands,
  });
  const npcActions = useNpcActions({
    ...evolution, narrative: revarNarr, runNpcEvolutionForTarget, runPetEvolutionPhaseCore,
    saveChanges: async () => { if (useMp.getState().status !== 'connected') await bumpAutoSave(); },
    busy: () => turns.busy || turns.isSettling() || !!turns.snapshot().unfinished || npcPhaseRunning || petPhaseRunning,
  });
  const { notify: notifyNpc, resetObservations } = npcActions;
  const pets = usePetCultivation({
    evolutionTurn, applyNpcShortCommandsImpl,
    onAccepted(name, total) {
      notifyNpc('ok', `🌱「${name}」培养完成，${total} 项提升已同步到面板`);
    },
  });
  const { closeCultivate } = pets;

  // NPC 演化和物品管理并发执行，人物落档后刷新物品归属候选。
  const { guestCombat, runPovTurn } = useMpEvents({
    historyReady, enterRoom: () => setStarted(true),
    messagesRef, msgId, setMessages, turns, beforeChange, setGenError,
    ready: async () => chatHydrated.current && (!pageRef.current || await ensureFull()),
    startRaidCombat, startRaidDungeon, startDungeonEncounter, genRaidBossAI,
    tallyRaidLoot, handleRaidRelay, submitCombatPlayerAction,
    narrate: outline => callApi(outline, [], { narrateOnly: true }),
    commit(text, id) { advanceTurnCount(); runPostNarrativePhases(text, id); },
    evolve: (text, id) => runGuestSelfEvolution({
      turns, turnCountRef, lastUserInputRef, advanceTurnCount, captureTurnSnapshot: () => captureTurnSnapshot(turnCountRef.current), runPlayerEvolutionPhase,
      runItemManagementPhase, reportSettlementFailure, runMemoryCompressionPhase, saves,
      settleGuestStory: (turn, input, body, current) => prepareStoryTurn(turn, id, input, body, setNmPhaseLog)?.settle(current),
    }, text, id),
  });

  const manualGenTask = createManualQuest({ ...evolution, setMiscPhaseLog });
  const {
    runTerritoryEvolutionPhase, runSubProfEvolutionPhase, runCosmosEvolutionPhase, runTeamEvolutionPhase,
  } = createGroupEvolution({
    ...evolution, eventBook, setTerritoryPhaseLog, setTeamPhaseLog, setCosmosPhaseLog,
  });

  const runFactionEvolutionPhase = createFactionEvolution({ ...evolution, setFactionPhaseLog });

  const { choicesRunning, choicesNotice, runChoicesPhase, rerunChoices, resetChoicesPhase } = useChoicesPhase(
    { rows: () => messagesRef.current, updateFloor }, messages,
    choices => setPhaseFail(old => old.choices === choices ? old : { ...old, choices }),
  );

  const arena = createArenaChallenges({ startCombatWithSelection });

  const { autoAdvActive, toggleAutoAdvance, stopAutoAdvance } = useAutoAdvance({
    turns, beforeChange, waitForReply: saves.waitForReply, error: setGenError,
    enabled: started && !restoreIncomplete && !creating && !panels.settings && !panels.save && !panels.advisor &&
      !confirmAction && !panels.revar && editingMsgId == null && failedSaveTurn == null,
    turn: () => turnCountRef.current,
    send: (text, auto) => sendMessage(text, { auto }),
    reply: () => eventBookRef.current?.narrativeCommitted ? msgId.current : undefined,
  });
  useEffect(() => {
    if (isDesktop()) return;
    const warn = () => setGenError('浏览器保存进度失败，请检查存储空间和权限后重试。');
    const pause = (event: Event) => {
      stopAutoAdvance();
      setRestoreIncomplete({ reason: event instanceof CustomEvent && typeof event.detail === 'string' ? event.detail : undefined });
    };
    window.addEventListener('lunhui:storage-error', warn);
    window.addEventListener('lunhui:restore-incomplete', pause);
    return () => {
      window.removeEventListener('lunhui:storage-error', warn);
      window.removeEventListener('lunhui:restore-incomplete', pause);
    };
  }, [stopAutoAdvance]);

  const { publishNarrative, runPostNarrativePhases, reportSettlementFailure } = createNarrativePublication({
    state: narrativeState, turns, saves, messagesRef, combatSettledRef, facilityGrantedRef,
    itemPhaseWillRunThisTurn, narrativeFilter, setMessages, setPhaseFail, setCanonSettleNotice,
    setTerritoryPhaseLog, setItemRecoverNotice, setGenError, stopAutoAdvance,
    runners: (assistantMsgId, displayed, memoryInput, settled) => {
      const story = prepareStoryTurn(turnCountRef.current, assistantMsgId, memoryInput, displayed, setNmPhaseLog,
        { rows: messagesRef.current, settled });
      return {
      item: runItemManagementPhase, player: runPlayerEvolutionPhase,
      npc: async (...args) => { await runNpcEvolutionPhase(...args); },
      pet: async (...args) => { await runPetEvolutionPhase(...args); }, faction: runFactionEvolutionPhase,
      territory: runTerritoryEvolutionPhase, subprof: runSubProfEvolutionPhase,
      team: runTeamEvolutionPhase, cosmos: runCosmosEvolutionPhase, memory: runMemoryCompressionPhase,
      misc: async text => { await runMiscEvolutionPhase(text, assistantMsgId, story?.shared); },
      settleStory: story?.settle,
      choices: (text, id) => runChoicesPhase(text, id, displayed), inlineComm: runInlineCommPhase,
      portrait: runPortraitPhase, equipImg: runEquipImagePhase, storyImg: runStoryImagePhase,
      };
    },
  });

  const { callApi } = createNarrativePipeline({
    turns, msgId, turnCountRef, messagesRef, lastNarrativeRef, lastUserInputRef, facilityGrantedRef,
    stagePanelHistory: input => eventBook().stagePanelHistory(input),
    paged: () => !!pageRef.current, tail: () => !!tailTurn.current, ensureFull, ensureBuiltins, invalidateReplay,
    advanceTurnCount, prepareTurnState, capturePublication, stopAutoAdvance, resolveActivePreset, historyView, buildPresetMessages,
    buildWorldviewInjection, setNmPhaseLog, setNmRecalling,
    setNarrativePreview, setGenError, setPendingTurn, requestNarrative,
  });

  function narrativeFilter(preset: ReturnType<typeof resolveActivePreset>): NarrativeFilter {
    return (text, view) => applyRegex(text, preset, view, { depth: 0 });
  }

  function requestNarrative(request: NarrativeRequest) {
    const current = request.current ?? capturePublication();
    return runNarrativeGeneration({ ...request, current }, {
      rows: () => messagesRef.current, turn: () => turnCountRef.current, nextId: () => ++msgId.current,
      ...checkpoints.generationControls(request.checkpoint?.meta),
      pause: () => turns.stop('narrative-pause', request.ac), beginCommit: () => turns.beginCommit(),
      setMessages, setRawResponse, stopAutoAdvance,
      resetImages: resetProgressiveImages,
      queueImages: maybeDispatchProgressiveImages,
      filter: narrativeFilter(request.preset),
      publish: (parsed, target, onPublished) => {
        const result = publishNarrative(parsed, request.preset, target, onPublished, undefined, request.ac.signal);
        revealPosted(target.id);
        if (request.narrLogId >= 0 && !messagesRef.current.at(-1)?.mvu?.pending) {
          request.timing.observeSettlement(turns, current, marks => apiDebugLog.markSettlement(request.narrLogId, marks));
        }
        return result;
      },
    });
  }


  const { clearBlocked, handleClearConversation } = createConversationClear({
    turns, saves, conversation, turn: turnCountRef.current, currentTurn: () => turnCountRef.current,
    blocked: editingMsgId != null || !!narrativePending || mpStatus === 'connected' || autoAdvActive ||
      !!diceReviewModal || !!confirmAction,
    pending: () => !!pendingTurn.current || useMp.getState().status === 'connected',
    reset() {
      invalidateReplay();
      resetConversationPreview();
      lastUserInputRef.current = '';
      setLastUserMessage('');
      resetWorldPanels();
      setGenError('');
    },
  });

  const { stopGeneration, stopAllPhases, cancelReviews } = useTurnStop({
    turns, saves, reviews,
    stopAutoAdvance, setGenError, resetImagePhases, resetChoicesPhase, resetEvolution,
    clearPhaseStatus() {
      setNmPhaseLog('');
      setItemPhaseRunning(false);
      setPlayerPhaseRunning(false); setNpcPhaseRunning(false); setPetPhaseRunning(false);
      jumpAfterRead.current = undefined;
    },
  });

  const manualBlocked = !!operation || generating || settling || !!unfinished;
  const rosterBlocked = mpGuest ? '由房主调整队伍和在场名单。'
    : manualBlocked || restoreIncomplete || narrativePending || combat.combatActive ? '请先完成当前回合或战斗。' : undefined;
  const phaseRunning: Record<string, boolean> = {
    item: itemPhaseRunning, player: playerPhaseRunning, npc: npcPhaseRunning, pet: petPhaseRunning,
  };
  const { modeBlock, recovery: modeRecovery, replayBlock } = mvuAvailability({
    operation, generating, settling, unfinished, forNewGame: !started, pending: !!narrativePending,
    advancing: autoAdvActive, images: !!phaseBusy.image,
    writing: Object.values(phaseRunning).some(Boolean) || Object.keys(floorProg).length > 0,
  });
  const singlePlayer = supportsVariableMode(mpStatus);
  const mvuMode = useVariableMode(s => s.mode === 'mvu') && singlePlayer;
  useEffect(() => {
    if (mvuMode && panels.audit) closePanel('audit');
  }, [mvuMode, panels.audit, closePanel]);
  const mvuBlocked = replayBlock || (!singlePlayer ? '联机期间暂停 MVU。'
    : !mvuMode ? '请先在演化调度中切换到 MVU 同步更新。'
    : editingMsgId != null ? '请先结束编辑。'
    : saves.savingPoint || expanding || dirtyTail || tailSending ? '正在同步对话与回退点。'
    : confirmAction ? '请先完成当前确认。' : undefined);
  const anchor = narrativeState.replayAnchor.current;
  const latest = messages.at(-1);
  const heldRows = replayView && !(latest?.role === 'assistant' && latest.id > replayView.beforeId && latest.content.trim())
    ? replayView.rows : undefined;
  const canUndoMvu = (canUndo || !!anchor?.opening) && !!anchor?.mvuBefore && anchor.id === latest?.id && anchor.displayed === latest.content;
  const mvuBlockReason = mvuBlocked || (canUndoMvu ? undefined
    : anchor?.mvuBefore && anchor.id === latest?.id && anchor.displayed !== latest.content ? '正文已编辑，无法按旧正文重算。'
    : latest?.mvu && !latest.mvu.replayId ? '这条回复没有保存行动前快照，无法安全重 Roll。下一次正常生成后会自动保存。'
    : turnCountRef.current === 1 ? '开局快照缺失或与当前对话不符，无法重 Roll。'
    : '重算快照缺失，或与当前行动、正文或回退点不符，无法整轮重算。');
  const { runFloorBatches, triggerItemPhaseManually, recalculate } = createManualEvolution({
    turns, evolution, jobs: floorJobs, saveChanges: bumpAutoSave, rows: () => messagesRef.current, narrative: revarNarr,
    online: () => useMp.getState().status === 'connected',
    blocked: key => !!phaseRunning[key],
    setFailure: setPhaseFail, setItemLog: setItemPhaseLog, error: setGenError,
    runners: {
      item: runItemManagementPhaseCore, player: runPlayerEvolutionPhase, npc: runNpcEvolutionPhase, pet: runPetEvolutionPhase,
      faction: runFactionEvolutionPhase, territory: runTerritoryEvolutionPhase, team: runTeamEvolutionPhase,
      cosmos: runCosmosEvolutionPhase, misc: (text, id, evidence) => runMiscEvolutionPhase(text, id, undefined, true, evidence),
    },
  });
  /* 右侧导航·标签 → 打开对应面板（命令面板与导航按钮共用同一份开法，保证一致） */
  function selectWorld() {
    if (canonEnabled) { openPanel('canonRoute'); return; }
    setWorldBarOpen(true);
    if (!worlds.length) openPanel('selectWorld');
  }
  function runNavAction(label: string) {
    const id = navTarget(label, mvuMode);
    if (!id) return;
    closePanel('cmdk');
    setMobileDrawer(null);
    if (id === 'selectWorld') return selectWorld();
    if (label === '变量模式') return openSettings('mvu');
    if (id === 'pluginTools') {
      if (pluginTools) void showPlugin().catch(error =>
        setGenError('打开插件失败。' + (error instanceof Error ? error.message : String(error))));
      return;
    }
    if (id === 'combatSetup' && mpGuest) {
      const hint = '联机中：战斗由房主发起';
      setGenError(hint);
      setTimeout(() => setGenError(old => old === hint ? '' : old), 4000);
      return;
    }
    if (id === 'settleModal') return openSettleFlow();
    if (id === 'dm' || id === 'groupChat') setDmFocusThread(undefined);
    if (id === 'arena') sweepArenaOpponents();
    openPanel(id);
  }
  // 正文悬浮图鉴通过稳定回调打开人物详情。
  const openNpcDetail = useCallback((id: string) => {
    setNpcFocusId(id);
    openPanel('npc');
  }, [openPanel]);
  /* 打开某词条的完整档案页（原著档案专用：wiki 人物 / 世界档案人物·宝物）。
     入口三条：悬浮卡底栏「完整档案 →」、长按、右键。同样必须是稳定引用（memo 的 CodexHover）。 */
  const openCodexDoc = useCallback((ek: string) => setCodexDocEk(ek), []);
  // MessageRow（memo 行组件）的稳定回调组：引用恒定 → 打字/流式等无关重渲不击穿行级缓存。
  // 重放期间旧楼仍可阅读，但不能对已撤销的同号楼层发起配图操作。
  const readOnlyReply = !!heldRows || operation === 'restore';
  const editImagePromptCb = useCallback((msgId: number, idx: number, prompt: string) =>
    !readOnlyReply && expandAt(msgId, () => openStoryPromptEdit(msgId, idx, prompt)), [readOnlyReply, expandAt, openStoryPromptEdit]);
  const regenImageCb = useCallback((msgId: number, idx: number) =>
    !readOnlyReply && expandAt(msgId, () => { void regenerateStoryImage(msgId, idx); }), [readOnlyReply, expandAt, regenerateStoryImage]);
  const manualImagesCb = useCallback((id: number, action?: StoryImageAction) =>
    !readOnlyReply && expandAt(id, () => { void manualStoryImagesForMsg(id, action); }),
    [readOnlyReply, expandAt, manualStoryImagesForMsg]);
  const { setConfirmAction, runSaveAction, keepInterrupted,
    rollbackTurn, regenerateTurn, regenerateVarsOnly, reRollMvu, refineMvu, repairMvu, applyEditedMvu } = createProgressActions({
    state: narrativeState, turns, saves, messagesRef, setGenError, stopAutoAdvance, showConfirmation, updateFloor,
    replay: {
      editing: editingMsgId != null,
      install(rows) {
        const previous = messagesRef.current;
        flushSync(() => {
          setReplayView({ rows: previous, beforeId: rows.at(-1)?.id ?? 0 });
          replay.install(rows);
        });
      },
      async run(action, before) {
        try { await replay.run(action, before); }
        finally { setReplayView(undefined); }
      },
    },
    ready: () => chatHydrated.current && !expanding && !dirtyTail && !tailSending,
    paged: () => !!pageRef.current, ensureFull,
  });
  // 仅在点击时读取本次渲染的操作与锁，保持末楼回调稳定。
  const mvuAction = useRef(reRollMvu);
  const refineAction = useRef(refineMvu);
  useLayoutEffect(() => { refineAction.current = refineMvu; }, [refineMvu]);
  const refineMvuCb = useCallback((id: number) => refineAction.current(id), []);
  const repairAction = useRef(repairMvu);
  useLayoutEffect(() => { repairAction.current = repairMvu; }, [repairMvu]);
  const repairMvuCb = useCallback((id: number) => repairAction.current(id), []);
  const editAction = useRef(applyEditedMvu);
  useLayoutEffect(() => { editAction.current = applyEditedMvu; }, [applyEditedMvu]);
  const applyEditedMvuCb = useCallback((...args: Parameters<typeof applyEditedMvu>) => editAction.current(...args), []);
  useLayoutEffect(() => { mvuAction.current = reRollMvu; }, [reRollMvu]);
  const reRollMvuCb = useCallback((...args: Parameters<typeof reRollMvu>) => mvuAction.current(...args), []);

  const { sendMessage, waitingSubmit, forceHostSend, cancelHostSend } = useActionSender({
    turns, saves, state: narrativeState, conversation, messagesRef, msgId, attachments: attachments.queue,
    views, reviews, callApi, runPovTurn, setGenError, stopAutoAdvance, onActionPosted: revealPosted,
    pending: () => !!pendingTurn.current,
    editing: editingMsgId != null,
    reviewing: !!diceReviewModal,
  });

  const { ready: recoveryReady, failure: startupFailure, retryReading, replay } = useGameStartup({
    turns, saves, open: openChat, msgId, turnCountRef,
    installTurn(rows) {
      invalidateReplay();
      saves.reset();
      clearTurnChanges();
      useTurnReport.getState().clear();
      resetObservations();
      resetManufacturingSessions();
      narrativeState.opening.current = undefined;
      lastUserInputRef.current = '';
      setLastUserMessage('');
      resetConversationPreview();
      promptHistoryCache.clear();
      setPendingTurn();
      combatSettledRef.current = null;
      facilityGrantedRef.current = [];
      prevWorldNameRef.current = '';
      setGenError('');
      conversation.installRestored(rows);
    },
    restoreMvuReplay: rows => { resumeMvuReplay(narrativeState, rows, saves.manualPoint.current); },
    setNarrative: setPendingTurn,
    recoveryPending: () => !!pendingTurn.current,
    showVersion: () => openPanel('showVer'), notice: setB1Notice,
    attachments: attachments.queue, offer: setReturnedDraft, enter: () => setStarted(true),
    error: setGenError, sendMessage,
    reprocessVars: (data, started) => replayNarrative({
      state: narrativeState, turns, saves, msgId, prepareTurnState, preset: resolveActivePreset(useSettings.getState()),
      applyRegex, append: row => setMessages(prev => [...prev, row]), publish: publishNarrative,
    }, data, started),
  });

  const { genCreationItems, genCreationCompanions, confirmCreation, retryOpening } = createCreationActions({
    turns, saves, state: narrativeState, messagesRef, msgId, setMessages, ensureFull, callApi, setGenError,
    hydrated: () => chatHydrated.current && recoveryReady, pending: () => !!pendingTurn.current,
    resetSession() {
      resetWorldPanels();
      resetManufacturingSessions();
      combatSettledRef.current = null;
      setPendingTurn();
      resetConversationPreview();
      promptHistoryCache.clear();
      closePanel('history');
      resetObservations();
      setCleanupNpcs([]);
    },
    enter() { setCreating(false); setStarted(true); },
  });

  const worldManagement = useWorldManagement({
    turns, pending: () => !!pendingTurn.current,
    ready: async () => !pageRef.current || await ensureFull(), beforeTurn: saves.beforeTurn,
    rows: () => messagesRef.current, nextId: () => ++msgId.current,
    append(row) {
      const add = () => setMessages(prev => [...prev, row]);
      if (isDesktop() && useMp.getState().status !== 'connected') flushSync(add);
      else add();
    },
    publish: (text, rows, id) => callApi(text, rows, isDesktop() && useMp.getState().status !== 'connected' ? { anchorId: id } : {}),
    onEnter() { combatSettledRef.current = null; resetManufacturingSessions(); },
    error: setGenError,
  }, preview.setAuxiliaryResponse, () => closePanel('chaosWorld'));
  const { worldCards, showCards, chooseWorld, resetWorldPanels, reviewCards, closeChaos, setChaosPending } = worldManagement;
  const { worlds } = worldCards;

  // 世界栏、原著路线与命令面板共用。仅有随从或世界之种选项时显示选择框。
  function openSettleFlow() {
    const reason = settlementUnavailable();
    if (reason) { setGenError(reason); return; }
    const cands = settlementPool().filter(isCandidateCompanion);
    if (!cands.length && !seedOffer()) { prepareSettlementDraft(null); return; }
    setSettleCands(cands.map((c) => ({ id: c.id, name: c.name || c.id, tier: normalizeTier(c.realm) || c.realm || '', tag: c.npcTag, onScene: c.onScene, defaultChecked: isSettlingCompanion(c) })));
    openPanel('settleModal');
  }

  // 卸载导航面板，取消等待用户选择的审核。保留对话、存档和未领取的联机奖励。
  function closeAllPanels() {
    resetPanels();
    setMobileDrawer(null);
    setDmFocusThread(undefined);
    setNpcFocusId(undefined);
    setCodexDocEk(null);
    setConfirmAction(null);
    closeStoryPromptEdit();
    setPromoteCandidates([]);
    setChaosPending(null);
    setOnSceneDetailId(null);
    setCleanupNpcs([]);
    if (panels.chaosWorld) closeChaos();
    if (panels.chest) useChest.getState().endSession();
    cancelReviews();
    closeCultivate();
  }

  const chatStatus = <ConversationStatus loading={expanding || ((panels.save || needFull) && !historyReady)}
    failure={chatFailure}
    onRetry={historyReady ? () => { void ensureFull(); } : undefined}
    onBack={() => {
      clearFailure();
      jumpAfterRead.current = undefined;
      closePanel('save'); closePanel('revar'); closePanel('mp');
    }} />;
  const recovery = !generating && !creating && !continuing && !panels.save && checkpoints.pending && (
    <Suspense fallback={null}>
      <CheckpointRecovery checkpoints={checkpoints} turns={turns} state={narrativeState} conversation={conversation}
        messagesRef={messagesRef} msgId={msgId} requestNarrative={requestNarrative}
        failure={genError} setError={setGenError} enter={() => setStarted(true)}
        onSettings={() => openSettings('textgen-detail')} />
    </Suspense>
  );

  const pluginTools = usePluginGame(started && !creating && historyReady && recoveryReady &&
    !restoreIncomplete && mpStatus !== 'connecting' && mpStatus !== 'connected', messages, messagesRef, turns);

  const webUpdateBlock = replayBlock || (mpStatus === 'connected' || mpStatus === 'connecting' ? '请先结束联机再更新。'
    : editingMsgId != null ? '请先结束编辑再更新。'
    : saves.savingPoint || expanding || dirtyTail || tailSending ? '正在同步对话与回退点，请稍后重试。'
    : undefined);
  useWebAutoUpdate({
    beforeChange,
    busy: () => !!(webUpdateBlock || !recoveryReady || !historyReady || startupFailure || restoreIncomplete ||
      chatFailure || failedSaveTurn != null || creating || continuing || checkpoints.pending || pendingTurn.current ||
      unfinished || turns.busy || turns.isSettling() || saves.isSavingPoint() || choicesRunning ||
      (started ? Object.values(panels).some(Boolean) || mobileDrawer || worldBarOpen || combat.combatActive : !idleMenu) ||
      confirmAction || diceReviewModal || storyPromptEdit || returnedDraft || useComposer.getState().value ||
      attachments.queue.capture()?.images.length !== 0),
  });

  if (restoreIncomplete) return (
    <main role="alert" className="max-w-lg mx-auto px-6 py-16 leading-relaxed">
      <h1 className="mb-3 text-lg text-gold">进度操作中断，已暂停游戏</h1>
      {restoreIncomplete.reason && <p className="mb-2">{restoreIncomplete.reason}</p>}
      <p>请检查浏览器的剩余空间和存储权限，再重新载入。游戏会按已提交的记录完成恢复或清理。</p>
      <button className="mt-5 rounded border border-god px-4 py-2" onClick={() => location.reload()}>重新载入</button>
    </main>
  );
  if (startupFailure) return <StartupFailure step={startupFailure} retry={retryReading} />;
  if (!recoveryReady) return <PanelLoading />;
  if (panels.settings) {
    // ⚠ 设置页是**整棵树的早退**（不是叠加层）→ 主返回里那份 CodexHover 此刻是卸载的。
    //   阅读设置里有「关键词悬浮图鉴」的示例词条，这里必须自带一份，否则那条虚线悬浮不出卡（说好能试却试不出）。
    return (
      <PanelBoundary label="设置面板" onReset={() => closePanel('settings')}>
        {chatStatus}
        <Suspense fallback={<PanelLoading />}>
          <SettingsPanel initialPage={settingsDeepPage} onClose={() => closePanel('settings')}
            webUpdateBlock={webUpdateBlock}
            variableMode={{ forNewGame: !started, busy: !!modeBlock, reason: modeBlock, recovery: modeRecovery,
              review: () => closePanel('settings') }}
            onOpenSaveLoad={() => { closePanel('settings'); openPanel('save'); }} />
        </Suspense>
        <CodexHover />
        <CustomCssStyle />{/* 设置页早退分支也要挂：编辑自定义 CSS 时实时生效（同 CodexHover 教训） */}
      </PanelBoundary>
    );
  }

  if (!started) {
    return (
      <Suspense fallback={<PanelLoading />}>
        {chatStatus}
        <LaunchMenu hideTools={creating || panels.save || continuing} onReturn={recoveryReady && messages.length ? () => setStarted(true) : undefined}
          onChoose={action => {
            if (action === 'start') setCreating(true);
            else if (action === 'load') openPanel('save');
            else if (action === 'continue') setContinuing(true);
            else openSettings(action === 'settings' ? undefined : action);
          }} />
        {continuing && <ContinueGame ready={historyReady} hasChat={messages.length > 0}
          onClose={() => setContinuing(false)}
          restore={slot => runSaveAction(async () => {
            const { loadSlot } = await import('./systems/saveManager');
            const latest = await latestSave();
            if (!latest || latest.id !== slot.id || latest.updatedAt !== slot.updatedAt)
              throw Error('最近存档已变更，请返回菜单重新确认。');
            if (!await loadSlot(slot.id)) throw Error('这份存档已不存在。');
          }, true)} />}
        {isDesktop() && !continuing && !creating && !panels.save && <Suspense fallback={null}><DesktopUpdateNotice /></Suspense>}
        {recovery}
        {creating && (
          <CharacterCreation onConfirm={confirmCreation} onCancel={() => setCreating(false)} onGenItems={genCreationItems} onGenCompanions={genCreationCompanions} />
        )}
        {panels.save && historyReady && (
          <SaveLoadPanel runSaveAction={runSaveAction} messages={messages} onClose={() => closePanel('save')} onCleanupLive={cleanupChatImages} />
        )}
        <BgmPlayer />{/* 封面也放背景音乐（首个用户手势后起播；无曲目/关音乐时自身不渲染）*/}
      </Suspense>
    );
  }

  return (
    <div className="game-shell h-[100dvh] flex flex-col bg-void text-slate-300 overflow-hidden" style={{ fontFamily: 'var(--app-font)' }}>
      {chatStatus}

      {b1Notice && <GameNotice text={b1Notice} dismiss={() => setB1Notice('')} />}
      {canonSettleNotice && <GameNotice text={canonSettleNotice} dismiss={() => setCanonSettleNotice('')}
        viewRoute={() => openPanel('canonRoute')} />}
      {itemRecoverNotice && <GameNotice text={itemRecoverNotice} dismiss={() => setItemRecoverNotice('')} />}

      <GameHeader mobileDrawer={mobileDrawer} setMobileDrawer={setMobileDrawer} openPanel={openPanel}
        closePanel={closePanel} openSettings={openSettings} setStarted={setStarted} />

      {/* ── 主体3栏 ── */}
      <div className="flex flex-1 overflow-hidden">

        {/* 手机端抽屉遮罩（点击关闭）*/}
        {mobileDrawer && (
          <div
            className="lg:hidden fixed inset-x-0 top-[var(--game-mast-bottom)] bottom-0 z-40 bg-black/50"
            onClick={() => setMobileDrawer(null)}
          />
        )}

        {/* ── 左侧角色面板（桌面常驻列 / 手机左侧抽屉）── */}
        <aside id="player-panel" aria-label="角色信息"
          className={`shrink-0 w-72 border-r border-edge bg-panel flex flex-col overflow-y-auto overflow-x-hidden lg:overflow-hidden
            max-lg:fixed max-lg:top-[var(--game-mast-bottom)] max-lg:bottom-0 max-lg:left-0 max-lg:z-50 max-lg:max-w-[82vw]
            max-lg:shadow-[8px_0_40px_rgba(0,0,0,0.7)] max-lg:transition-transform max-lg:duration-300
            ${mobileDrawer === 'player' ? 'max-lg:translate-x-0' : 'max-lg:-translate-x-full max-lg:invisible'}`}
        >
          <PlayerSidebarSlot opened={mobileDrawer === 'player'} blocked={!!rosterBlocked || Object.values(phaseRunning).some(Boolean)} />
        </aside>

        {/* ── 中间主内容区 ── */}
        <main className="game-reading flex-1 flex flex-col overflow-hidden min-w-0">
          {worlds.length === 0 && started && <DesktopWidgets onOpenNpc={setOnSceneDetailId} />}
          <div className="game-pages flex-1 min-h-0 overflow-hidden relative">
            {worlds.length > 0 ? (
              <WorldCardView {...worldCards} error={genError} entering={operation === 'world'}
                blockedReason={generating ? '本回合正文生成中，完成后可进入世界。'
                  : settling || operation ? '正在处理本回合，请稍后再进入世界。'
                  : unfinished || narrativePending ? '请先处理未完成的回合，再进入世界。' : undefined} />
            ) : (
              <ConversationHistory page={chatPage} onExpand={expandAt} messages={heldRows ?? messages}
                limit={historyLimit} editing={editingMsgId} navigation={chatNavigation}
                busyStoryIds={busyStoryIds}
                generating={generating} error={genError}
                row={{
                  reading, thinkDisplay, ttsDlgOpts,
                  canUndoMvu, mvuBlockReason, onReRollMvu: mvuBlocked ? undefined : reRollMvuCb,
                  onRefineMvu: mvuBlocked || combat.combatActive ? undefined : refineMvuCb,
                  onRepairMvu: mvuBlocked ? undefined : repairMvuCb,
                  onApplyEditedMvu: mvuBlocked ? undefined : applyEditedMvuCb,
                  onStartEdit: readOnlyReply || tailSending || dirtyTail || (chatPage && editingMsgId != null) ? undefined : startEditCb,
                  onSaveEdit: saveMessageEdit, onCancelEdit: cancelEditCb, onRegenImage: regenImageCb,
                  onEditImagePrompt: editImagePromptCb, onManualImages: manualImagesCb,
                }}>
                {returnedDraft && <ReturnedAction draft={returnedDraft}
                  appendImages={attachments.queue.append}
                  dismiss={() => setReturnedDraft(undefined)} />}
                {waitingSubmit && <WaitingForParty text={waitingSubmit} send={forceHostSend} cancel={cancelHostSend} />}
              </ConversationHistory>
            )}
          </div>

          {unfinished && !generating && !settling && !operation && !narrativePending && (
            <InterruptedTurnNotice record={unfinished} retryOpening={() => void retryOpening()}
              retry={canUndo && unfinished.phase === 'generation' && unfinished.turn > 1 && mpStatus !== 'connected'
                ? () => setConfirmAction({
                  title: '用原行动重试正文',
                  desc: '恢复到本次行动前，保留原输入、附件与已掷出的结果，重新请求正文。未完成的草稿会被替换，服务商可能再次计费。',
                  run: regenerateTurn,
                }) : undefined}
              undo={canUndo ? () => setConfirmAction({
                title: '恢复到本回合之前', desc: '将撤销本次行动和未完成的内容，恢复上一个回退点。', run: rollbackTurn,
              }) : undefined}
              keep={() => void keepInterrupted(unfinished)} />
          )}
          {failedSaveTurn != null && <FailedSaveNotice key={failedSaveTurn} turn={failedSaveTurn}
            retry={saves.retry} discard={saves.discard} />}
          <TurnStatusBar turn={turnCountRef.current} expanded={!!worldBarOpen} toggle={() => setWorldBarOpen(v => !v)}
            onChanges={() => openPanel('history')}
            progress={generating ? (/变量|提交/.test(checkpoints.controls.narrativePhase) ? '核对变量中' : '生成正文中')
              : settling ? '结算中' : narrativePending ? '已暂停' : unfinished ? '尚未完成' : undefined}
            unresolved={messages.at(-1)?.mvu?.issues?.length || (messages.at(-1)?.mvu?.pending ? 1 : 0)}
            review={worlds.length ? undefined : reviewCards}
            running={{
              choices: choicesRunning, item: itemPhaseRunning,
              player: playerPhaseRunning, npc: npcPhaseRunning, pet: petPhaseRunning, memory: nmRecalling,
            }}
            logs={{
              ...logs, choices: choicesNotice, image: imagePhaseLog, memory: nmPhaseLog,
            }}
            preview={preview} DebugPanel={ApiPromptPanel} />

          {/* 选择世界 / 🛤 原著路线栏 */}
          {canonEnabled ? (worldBarOpen && (
            <div className="shrink-0 border-t border-edge bg-panel px-4 py-2 flex items-center gap-2 flex-wrap text-[12px] font-mono">
              <span className="text-god/85 font-bold shrink-0">🛤 原著路线</span>
              <span className="text-dim truncate">第 {canonIdx + 1} 站 · {getCanonStation(canonIdx)?.name ?? '已到当前收录终点'}</span>
              <button onClick={() => openPanel('canonRoute')}
                className="px-2.5 py-1 rounded border border-god/40 text-god hover:bg-god/10 transition-colors">🗺 路线图 / 进入世界</button>
              <button onClick={openSettleFlow}
                className="px-2.5 py-1 rounded border border-edge text-dim hover:border-god/40 hover:text-god transition-colors">⚖ 结算任务</button>
            </div>
          )) : (
          worldBarOpen !== null && <WorldSelector
            key={worldManagement.selectorKey}
            cardOpen={worlds.length > 0}
            reopenCards={reviewCards?.open}
            configure={panels.selectWorld}
            onConfigured={() => closePanel('selectWorld')}
            expanded={worldBarOpen}
            onSelect={(text) => useComposer.getState().setValue(text)}
            onSettle={openSettleFlow}
            onInsertText={(t) => useComposer.getState().update((prev) => (prev && prev.trim() ? `${prev.replace(/\s+$/, '')} ${t}` : t))}
            onRawResponse={preview.setWorldResponse}
            onPromptSent={preview.setWorldPrompt}
            onWorlds={showCards}
          />
          )}
          {panels.canonRoute && (
            <Suspense fallback={<PanelLoading />}>
              <CanonRoutePanel
                onClose={() => closePanel('canonRoute')}
                onEnterWorld={(w) => { void chooseWorld(w, undefined, () => closePanel('canonRoute')); }}
                onDmSuxiao={() => {
                  // 💬 一键私信白夜：无档则按当前站建（数值锁死），随后开 DM 线程
                  const id = upsertSuxiaoNpc(useCanonRoute.getState().stationIndex);
                  const rec = id ? useNpc.getState().npcs[id] : undefined;
                  openDmFor({ targetId: id, targetName: rec?.name || '白夜', targetTier: rec?.realm, targetJob: rec?.profession, targetPersona: rec?.personality, targetTag: '契约者' });
                  closePanel('canonRoute');
                }}
              />
            </Suspense>
          )}

          <div className="turn-tools">
            {messages.length > 0 && (
              <TurnControls activity={turns.snapshot()} {...checkpoints.controls}
                recalling={nmRecalling}
                backgroundBusy={choicesRunning || Object.values(phaseBusy).some(Boolean) || Object.values(phaseRunning).some(Boolean) ||
                  Object.keys(floorProg).length > 0 || storyImgBusyId != null || storyPromptBusy}
                canUndo={canUndo} savingPoint={saves.savingPoint}
                canRegenerateOpening={mvuMode && !unfinished && turnCountRef.current === 1 && canUndoMvu && !!anchor?.opening}
                stopGeneration={stopGeneration} stopAllPhases={stopAllPhases} setConfirmAction={setConfirmAction}
                regenerateTurn={regenerateTurn} rollbackTurn={rollbackTurn} openPanel={openPanel} messagesRef={messagesRef} />
            )}
            <PreludeEditor />
            <ChatRoomBubble chatUnread={chatUnread} openPanel={openPanel} />
            <BgmPlayer docked />
            <ClearConversationControl count={chatPage?.total ?? messages.length}
              disabled={attachments.view.reading || clearBlocked} onConfirm={handleClearConversation}
              recoveryHint="清空前会在「存档」中创建「清空对话前」恢复档。保存失败时保留对话。" />
          </div>
          <RoomProgress open={() => openPanel('mp')} />
          {!generating && latest?.role === 'assistant' && !latest.narrativeDraft && latest.content.trim() &&
            latest.dndChoices?.length ? <ChoiceDraftHint rows={latest.dndChoices} /> : null}
          <ConversationInput attachments={attachments}
            generating={generating} sendMessage={sendMessage}
            autoAdvActive={autoAdvActive} toggleAutoAdvance={toggleAutoAdvance} stopAutoAdvance={stopAutoAdvance}>
            {recovery}
          </ConversationInput>
        </main>

        <GameNavigation menuOpen={mobileDrawer === 'menu'} chatUnread={chatUnread} joyEnabled={joyEnabled} pluginTools={pluginTools} mvuMode={mvuMode}
          commandsOpen={panels.cmdk} toggleCommands={toggleCommands}
          closeCommands={() => closePanel('cmdk')} onPick={runNavAction} />
      </div>


      {/* ── 重算单项变量菜单（重 ROLL，样式同命令面板）：选一项 → 确认 → 仅重跑该演化 ── */}
      {panels.ttsSettings && <TtsSettings onClose={() => closePanel('ttsSettings')} />}
      {panels.history && <Suspense fallback={null}><TurnChangesPanel mvuMode={mvuMode}
        onClose={() => closePanel('history')} currentTurn={turnCountRef.current}
        busy={manualBlocked || Object.values(phaseRunning).some(Boolean) || Object.keys(floorProg).length > 0 || phaseBusy.image || mpStatus === 'connected'}
        onRecalculate={recalculate}
      /></Suspense>}
      {panels.revar && fullChat && <Suspense fallback={null}><ManualEvolutionPanel
        rows={messages} progress={floorProg} busy={{ ...phaseBusy, ...phaseRunning }} blocked={manualBlocked}
        failed={phaseFail} choicesRunning={choicesRunning}
        onClose={() => closePanel('revar')} onHistory={() => openPanel('history')}
        onAll={regenerateVarsOnly} onMemory={() => runMemoryCompressionPhase()} onImages={rerunImages}
        onChoices={() => openPanel('choicesRevar')}
        confirm={setConfirmAction} onBatch={runFloorBatches}
      /></Suspense>}

      {panels.choicesRevar && fullChat && <Suspense fallback={null}><ChoicesRegeneratePanel
        busy={choicesRunning || generating} available={!!latestChoicesRow(messages)}
        onClose={() => closePanel('choicesRevar')}
        onRun={direction => {
          closePanel('choicesRevar'); closePanel('revar');
          void rerunChoices(direction);
        }}
      /></Suspense>}


      {/* 弹窗层错误边界：任一面板渲染崩（多为 AI 脏数据）只塌弹窗层——正文/输入照常；
          「关闭弹窗继续游戏」= closeAllPanels（定义见 settingsOpen 分支上方），崩溃自动上报（crashReport） */}
      <PanelBoundary label="弹窗" onReset={closeAllPanels}>
      <Suspense fallback={<PanelLoading />}>
        {panels.wallet && <WalletPanel type="乐园币" onClose={() => closePanel('wallet')} />}
        {panels.backpack && <BackpackModal onClose={() => closePanel('backpack')}
          onManualUpdate={triggerItemPhaseManually} manualBlocked={manualBlocked}
          itemPhaseRunning={phaseRunning.item || !!floorProg.item} itemPhaseLog={logs.item} />}
        <RosterPanels nav={gamePanels} actions={npcActions} pets={pets} focus={npcFocusId}
          clearFocus={() => setNpcFocusId(undefined)} openDmFor={openDmFor}
          cleanupNpcs={cleanupNpcs} setCleanupNpcs={setCleanupNpcs} />
        <NetworkPanels nav={gamePanels} fullChat={fullChat} social={social} dmFocusThread={dmFocusThread} />
        <ReviewPanels nav={gamePanels} settleCands={settleCands}
          {...reviews.panelProps} />
        <ContactPanels nav={gamePanels} turn={turnCountRef.current} openDetail={setOnSceneDetailId} partyBlocked={rosterBlocked}
          openDmFor={openDmFor} promoteCandidates={promoteCandidates} clearCandidates={() => setPromoteCandidates([])} />
        <WorldPanels nav={gamePanels} world={worldManagement} manualGenTask={manualGenTask} selectWorld={selectWorld}
          messages={messages} advisorBlocked={manualBlocked || !!restoreIncomplete || !!narrativePending} guest={mpGuest} />
        <BattlePanels nav={gamePanels} combat={combat} guestCombat={guestCombat} rosterBlocked={rosterBlocked}
          sceneText={panels.combatSetup && messages.at(-1)?.role === 'assistant' ? messages.at(-1)?.content : undefined} />
        <FacilityPanels nav={gamePanels} joyEnabled={joyEnabled} startArenaBattleWith={arena.startArenaBattleWith}
          social={social} manufacturing={manufacturing}>
          {storyPromptEdit && <ImagePromptEditModal title="正文配图 · 编辑提示词" initialPrompt={storyPromptEdit.prompt}
            busy={storyPromptBusy} onClose={closeStoryPromptEdit} onSubmit={submitStoryPromptEdit} />}
        </FacilityPanels>

        <MemoryPanels nav={gamePanels} />
      {/* ── 存档管理面板 ── */}
      {panels.save && historyReady && (
        <SaveLoadPanel runSaveAction={runSaveAction} messages={messages} onClose={() => closePanel('save')} onCleanupLive={cleanupChatImages} />
      )}

        <ProgressPanels nav={gamePanels} openNpcDetail={openNpcDetail} openCodexDoc={openCodexDoc}
          codexDocEk={codexDocEk} closeCodexDoc={() => setCodexDocEk(null)} />
      {panels.showVer && <VersionToast version={APP_VERSION} notes={VERSION_NOTES} onNav={runNavAction} onClose={() => closePanel('showVer')} />}
      {confirmAction && <TurnConfirmationDialog action={confirmAction} onClose={() => setConfirmAction(null)} />}
        {onSceneDetailId && <SceneNpcPanel id={onSceneDetailId} select={setOnSceneDetailId} />}
        <CharacterPanels nav={gamePanels} />
      {/* ── 全局 API 工作指示器（顶部滑动光条，仅剧情生成时）；物品更新的"小药丸"已移除，物品阶段状态见底部「状态命令栏」── */}
      <BackgroundGenerationWarning />
      {generating && (
        <div className="fixed inset-x-0 top-0 z-[200] pointer-events-none flex flex-col">
          {/* 滑动光条 */}
          <div className="h-[2px] bg-god/10 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-transparent via-god to-transparent"
              style={{ width: '40%', animation: 'apiSlide 1.4s ease-in-out infinite' }}
            />
          </div>
        </div>
      )}
      </Suspense>
      </PanelBoundary>
    </div>
  );
}
