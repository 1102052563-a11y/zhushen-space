# CODE_MAP — 代码定位地图

> **先按功能查找文件与函数名，再在代码中搜索相应符号。** `App.tsx` 负责连接页面和各阶段。回合、存储、演化与资料加载代码集中在 `src/systems`，界面在 `src/components`。
> 行号是"写这份文档时"的近似值，会随编辑漂移；**以函数名为准去 grep**。

---

## 1. 功能 → 文件 反查表

| 想改… | 主要文件（函数/区域） |
|---|---|
| 启动与重试 | `systems/useGameStartup.ts` 连接界面，`gameStartup.ts` 编排领取恢复动作、事件账本、资料库、图片、检查点、对话和恢复。单步重试与卸载清理由 `startupSteps.ts` 负责，失败页在 `components/StartupFailure.tsx`。 |
| 断点续写 | `systems/useCheckpointRecovery.ts` 管理正文待恢复状态与回合身份，`components/CheckpointRecovery.tsx` 装配恢复提示和操作，`systems/interruptedTurn.ts` 处理领取、续写和放弃。 |
| 重算原正文 | `systems/replayNarrative.ts` 解析已保存的回复，按需重建玩家楼，再把原正文和掉落交给正式结算流程。`startupRecovery.ts` 只在重算尚未开始时提供原行动。 |
| 事件账本 | `systems/ledger/preloadCores.ts` 管理待重置标记。`coreKv.ts` 一次事务清理 NPC、物品、钱包三份快照，确认提交后再清除旧键。 |
| 内置预设与个人资料 | `systems/presetStartup.ts` 管理激活预设和世界选择书合并，`builtinPresets.ts` 读取内置资源。`libraryStartup.ts` 读取个人库、迁移旧设置并订阅变更，`wbDb.ts` 处理数据库事务。 |
| 对话界面 | `components/GameHeader.tsx` 管顶栏和抽屉入口，`ChatRoomBubble.tsx` 管拖动和边界，`TurnControls.tsx` 管本回合操作，`ConversationInput.tsx` 管前置提示、附件与发送按钮。 |
| 游戏主界面 | `components/gameSurface.css` 与 `GameGlyph.tsx` 管理主界面布局和通用图标。`ConversationWidgets.tsx` 用 `QuickShelf.tsx` 组合桌面快捷栏。`PlayerSidebar.css`、`GameNavigation.css`、`BackpackModal.css` 分别管理角色、导航与背包布局。 |
| 阅读位置与面板回归 | `components/useTimelineViewport.ts` 供 `ChatTimeline.tsx` 和 `PagedTimeline.tsx` 共用。窗口缩放时只跟随已在末尾的阅读位置。`scripts/verify-game-surface.cjs` 检查深浅主题的阅读、编辑、跳转、搜索和多选，另附[桌面及手机截图](panel-ui/index.html)。 |
| 对话历史与提示 | `components/ConversationHistory.tsx` 连接历史列表和楼层操作，`TurnNotices.tsx` 处理恢复、草稿和重试存档，`TurnStatusBar.tsx` 管阶段进度与预览切换。 |
| 输入与附件 | `components/ChatComposer.tsx` 处理输入法和回车。文件经 `systems/useInputImages.ts` 读取、压缩，`systems/inputImages.ts` 按选择顺序入队，提交时只消费当前行动的附件。 |
| 循环自动推进 | `systems/autoAdvance.ts` 持有本次循环和计时器。`systems/useAutoAdvance.ts` 核对正式正文、当轮结算、末楼与自动存档，手动、自动和联机发送共用 `systems/useActionSender.ts` 的入口。 |
| 发送前检定、细纲与剧情审核 | `systems/useActionSender.ts` 等待上一轮落盘并处理联机分流。`systems/turnSubmission.ts` 先审核草稿，再保存回退点并提交玩家行动。`useTurnReviews.ts` 管检定、重掷和带图细纲的生成与取消。`turnSaves.ts` 管理回退点写入状态。 |
| 剧情规划与审核 | `systems/narrativePlanning.ts` 管理草稿、取消和重新生成。`narrativePlanningRequests.ts` 处理剧情指导。`mindflow.ts` 接收本轮取消信号。 |
| 主叙事上下文 | `systems/narrativePipeline.ts` 的 `generateNarrative` 调用 `systems/narrativeSources.ts` 匹配世界书、检索资料并规划预算。`narrativeRecall.ts` 处理记忆和档案，`promptHistory.ts` 提供按需读取的历史窗口。`narrativeContext.ts` 分开组装细纲和正文，`narrativeDiagnostics.ts` 生成发送序列和调试预览。 |
| 正文请求与结算 | `systems/narrativeGeneration.ts` 统一预览、停止、检查点与正式提交。`narrativeRequest.ts` 处理网络和流式读取。`recentNarrative.ts` 按当前楼号取结算所需的最近几轮正文。 |
| 停止与提交 | `systems/useTurnStop.ts` 调用 `turnManager.ts` 的停止入口，协调审核取消、自动推进及后台任务。正文在最终提交期间保护当前请求，核销失败可重试。 |
| 结算等待 | `turnManager.ts` 在调用阶段函数前登记本轮结算，`turnCoordinator.ts` 和 `mpGuest.ts` 分别提交普通与联机来宾任务。停止会立即取消排队发送。只有持有本次结算的任务可以释放写入保护。 |
| 设置与侧栏 | `components/SettingsManagerPage.tsx` 管理设置子页的按需加载、返回与重试。`CharacterHistory.tsx` 等展示组件不再依赖整页 NPC 详情，背包按需加载。 |
| 开局脚本分包 | `vite.config.ts` 根据静态依赖分组，保留恢复、主入口、创角、角色面板和设置的加载顺序。`scripts/startup-size.mjs` 统计封面脚本，`scripts/verify-startup-requests.cjs` 检查从创角到首轮存档的实际请求。 |
| 运行时面板 | `components/SidebarSlots.tsx` 根据视口和抽屉开关挂载角色栏及浮窗。网页、桌面分别由 `platform/afterMenu.ts` 和 `platform/afterMenu.desktop.tsx` 提供按需入口，`components/deferredPanel.tsx` 处理加载失败、关闭和重试。 |
| 长对话 | `components/ChatTimeline.tsx`、`components/PagedTimeline.tsx` 管理虚拟列表、搜索和贴底跟随。`systems/useConversation.ts`、`chatDb.ts` 管理分页切换、版本和写入。`messageWindow.ts` 统一分页接口，网页由 `webMessageWindow.ts` 读写，桌面由 SQLite 提供数据。 |
| 网页旧档预读 | `systems/webHistoryPreparation.ts` 等待首屏可见或玩家输入，接续正在读取的批次。`webHistoryIndex.ts` 保留搜索掩码和短期正文。`idleHistory.ts` 对放不下的旧楼和 30 秒后到期的正文共用压缩预算。`webMessageWindow.ts` 在事务外解压，事务内按已提交版本核验并补齐缺块、图片和可变末页。 |
| 检定与配图缓存 | `systems/historyCacheRows.ts` 按预算接收检定卡和已拆分的配图描述。`idleHistory.ts` 处理压缩副本，`webMessageWindow.ts` 按当前版本和主键补读例外楼层，再从图片表还原原图。 |
| 单楼编辑与漫画 | `components/PagedTimeline.tsx` 在编辑期间保持阅读页和焦点，`systems/useConversationFloors.ts` 连接编辑器与分页，`chatFloors.ts` 校验迟到的配图，`useConversation.ts` 中的 `commitPagedEdit` 先核对末页提交后的版本，再保存目标楼层。 |
| 编辑后的下次存档 | `systems/webHistoryEdits.ts` 按实际楼序记录改过的块。`webHistoryIndex.ts` 转移未受影响的搜索索引和已预读正文，`webHistoryParts.ts` 在同一读取事务中复制未改的已封存块并还原配图。 |
| 清空对话 | `components/ClearConversationControl.tsx` 保留确认时的操作与楼数，`systems/clearConversation.ts` 校验进度、创建恢复档、提交清空并重置视图。网页版由 `webRestore.ts` 和 `webChatStorage.ts` 在清空对话的事务内记录待清理回退点。`saveDb.ts` 经 `webHistoryParts.ts` 在同一写事务内核对身份、删除和回收引用。桌面端使用 SQLite 事务。 |
| 提示词、回复和记忆预览 | `systems/conversationPreview.ts` 按游戏实例维护预览，`components/ConversationPreview.tsx`、`ApiPromptPanel.tsx` 和 `PreviewText.tsx` 负责显示、分页和复制。 |
| 页面环境 | `systems/useAppEnvironment.ts` 订阅主题、字体、天气、音量、未读变化和在线状态，卸载时解绑。`systems/audio.ts` 丢弃天气切换或静音前发起的旧加载任务。 |
| 网页历史搜索 | `systems/webMessageWindow.ts` 按版本查询，搜索方向和起止点共同限定匹配范围。`webHistoryIndex.ts` 按来源维护每 128 楼的搜索索引。已预读的正文只提供楼序，显示页始终从当前版本读取。 |
| 网页读档与历史复用 | `saveManager.ts` 读档时接收已核对的历史范围。`webRestore.ts` 恢复分块回退点，`webChatStorage.ts` 随本局消息原子记录来源和可复用范围。`webHistoryParts.ts` 复用已校验的历史前缀，另存变更部分。 |
| 中断后的重试和放弃 | `systems/interruptedTurn.ts` 处理正文检查点及开局重试，核对回合号、操作状态和玩家输入。`narrativeCheckpoint.ts` 负责检查点的保存、领取和清除。 |
| 网页增量存档 | `webChatStorage.ts` 在消息事务中维护版本和可共享历史的来源标识。`webHistoryParts.ts` 在存档事务中管理 128 楼历史块、内嵌回退点与引用回收。读档和导出时只在本次事务中按来源读取最长的共享前缀，复制可变字段并逐档核对顺序。`saveDb.ts` 还原完整档，`webSlotDates.ts` 缓存固定槽创建时间。回归脚本为 `scripts/verify-long-context.cjs` 和 `scripts/verify-web-archive.cjs`。 |
| 网页存档列表 | `systems/webSlotMeta.ts` 定义 `drpg-archive` v4 的存档摘要索引。`saveDb.ts` 调用列表、时间核对和重命名接口。旧档缺字段或索引不可用时补读原记录。 |
| 网页对话与存档配图 | `systems/webChatImages.ts` 按消息 ID 拆分和还原内嵌图片。`webArchiveImages.ts` 管理存档、共享历史和回退点引用的配图。分别用 `scripts/verify-web-chat-images.cjs` 和 `scripts/verify-web-archive.cjs` 验证。 |
| 手动重算 | `components/ManualEvolutionPanel.tsx` 选择楼层与批次。`systems/manualEvolutionActions.ts` 处理背包更新、单项重算和分批执行。`useEvolutionStatus.ts` 跟踪当前任务，`manualEvolution.ts` 负责筛选、分批和停止。 |
| 后台任务取消 | `systems/backgroundTasks.ts` 提供取消信号和写入前检查。切世界走 `evoGuard.ts`，停止走 `turnManager.ts`，读档在 `compressedStorage.ts` 挂起写入时取消，清空与创角用 `replaceProgress` |
| 配图和记忆的跨回合写入 | `systems/imagePhases.ts`、`systems/manualImages.ts` 和 `systems/backgroundMemory.ts` 检查当前进度及待修改对象。派遣战报由 `systems/dispatchReport.ts` 核对派遣账本 |
| 预设、世界书插入与预算 | `systems/narrativePreset.ts` / `systems/presetMessages.ts` / `systems/presetSettlement.ts` |
| 正文正则与历史视图 | `systems/narrativeRegex.ts` 解析动态宏和正则，`systems/narrativeViews.ts` 管理输入的展示与模型文本、历史缓存和分页起点。 |
| 正文解析、展示与正式结算 | `systems/narrativeOutput.ts` 拆分正文。`systems/narrativeState.ts` 保存本局回合号和发布权限，`systems/narrativePublication.ts` 的 `publishNarrative` 校验楼层、提交结算并启动演化。 |
| 回合调度、演化频率与存档时机 | `systems/narrativePublication.ts` → `runPostNarrativePhases` 绑定页面回调。`systems/turnCoordinator.ts` 给同一本结算记录复用一次执行结果。`systems/postNarrativePhases.ts` 定义依赖和存档等待范围，`systems/phasePipeline.ts` 管理依赖调度。 |
| 正文同步处理、派遣与收尾 | `systems/narrativeSettlement.ts` → `prepareEvolution` / `finishEvolution`，`systems/narrativeVitals.ts` 处理面板和 NPC，`systems/turnConsistency.ts` 用当前回合绑定的快照检查变动与字段锁 |
| 副职业与万族 | `systems/subProfEvolution.ts` 和 `systems/cosmosEvolution.ts` 随回合结算，两项都在存档前完成 |
| 单机关键结算失败后整轮恢复 | `systems/narrativePublication.ts` → `recoverFailedSettlement`，`systems/turnManager.ts` 等待恢复并取消排队发送，`systems/turnSaves.ts` 保存当前行动的回退点编号 |
| 回退点、对话校验及恢复原行动 | `systems/saveManager.ts` 的 `saveTurnPoint` 与 `loadSlot` 负责保存、读取。手动回退由 `systems/turnRecovery.ts` 的 `checkManualUndo` 核对累计回合和回退点标识，自动恢复使用 `checkTurnRollback` 和 `stageReturnedAction`。 |
| 回退确认与进度切换 | `components/TurnConfirmationDialog.tsx` 默认聚焦取消。`systems/turnTarget.ts` 核对本次行动、附件、末楼和发布权限，`systems/progressActions.ts` 在同一操作锁下完成保存、支线切换、回退和重放。网页端 `turnSaves.ts` 的 `manualPoint` 仅供手动校验，不能用于结算失败时自动恢复。 |
| 重新生成与重算变量 | `systems/turnReplay.ts` 分开暂存原始行动与模型提示词。重发使用原文和附件，重算恢复原楼与检定卡。`resumeFlag.ts` 在读档成功后激活重放，启动时领取，切档时撤销。`startupRecovery.ts` 校验回合与领取凭据，判断自动执行或保留草稿。双页回归在 `scripts/verify-replay-branch.cjs`。 |
| 自动档写入中断 | `systems/turnAutoSave.ts` 在登记时分配滚动档编号。`systems/turnSaves.ts` 和 `systems/turnSaveFailure.ts` 负责写入前登记、刷新后匹配及重试。同号流式预览须等正式发布。桌面末页只有一楼时按原版本补读前一条行动。`scripts/desktop-smoke/run.js` 覆盖重启重试，`--interrupt-save` 检查两种存档的中断窗口。 |
| 联机接入与恢复 | `systems/mpClient.ts` 管理连接与事件投递。`mpSession.ts` 核对连接、房间与轮次。`mpEvents.ts` 等待来宾单机快照、处理入场同步和断线恢复。 |
| 联机行动与来宾战斗 | `systems/mpActions.ts` 处理房主等待、附图和发送，`mpGuest.ts` 负责来宾视角与自身演化，`mpParty.ts` 负责队伍条件，`mpCombat.ts` 管理战斗出手及物品扣除。 |
| 联机分头行动、收稿、合稿与轮次校验 | `systems/usePovRounds.ts` / `systems/mpPovRounds.ts` / `systems/mpPovGeneration.ts` |
| `<state>` / `<upstore>` 指令解析与应用 | `systems/stateParser.ts` |
| 物品/装备/货币指令 | `systems/stateParser.ts` → `applyItemCommands`；`store/itemStore.ts` |
| 同步状态写入与失败回滚 | `systems/stateTransaction.ts` 登记参与的 store 和暂存的持久化操作，`systems/stateTransactionCore.ts` 处理嵌套事务及提交、回滚回调 |
| 正文与跨阶段去重 | `systems/turnSettlement.ts` 管理正文提交标记、本轮凭据和延后物品。货币的物品指令、转账、状态增量和世界结算面板见 `systems/stateParser.ts` 与 `systems/turnSettlement.ts`。 |
| 演化请求与回复校验 | `systems/evolutionRequest.ts` 统一主角和物品的接口选择、采样参数与正式回复校验。`systems/characterEvolutionRules.ts` 存放主角和 NPC 共用规则。 |
| 物品与综合对账 | `systems/inventoryEvolution.ts` 负责物品请求、纠错、补建调度和主角物品合并对账。`systems/evolutionSettlement.ts` 校验并应用变更。 |
| NPC、宠物、初始物品与别名合并 | `systems/npcSettlement.ts` / `systems/npcNameGuard.ts`，`systems/evolutionSafety.ts` 管理并发队列与失效检查 |
| 势力登退场、外交、领地和冒险团结算 | `systems/groupEvolutionSettlement.ts` / `systems/factionNameGuard.ts` |
| 物品重复 | `systems/evolutionSettlement.ts` → `settleDeferredItems` 处理补建。`systems/stateParser.ts` → `deferredCreateSkipReason` / `findIdenticalItem` 检查同名物品。`systems/itemWatchdog.ts` → `pruneBlankDupItems` 在回合末清理空壳。 |
| 主角演化 | `systems/playerEvolution.ts` → `createPlayerEvolution`。`systems/evolutionSettlement.ts` → `settlePlayerReply`。`systems/statusCommands.ts` → `applyPlayerProfileCommands`。 |
| NPC 演化与名单调度 | `systems/npcEvolution.ts` → `createNpcEvolution` 选择合并更新或逐人更新。`systems/npcEvolutionRoster.ts` 负责选人、配额、预筛和清理。`systems/npcShortCommands.ts` 解析属性、状态和关系指令。 |
| NPC 与宠物清理 | `systems/rosterActions.ts` 限定当前名册内符合条件的档案，提交前复核。长期未出场的归档提醒单独走 `archiveInactive`。 |
| 宠物演化与培养 | `systems/petEvolutionPhase.ts` → `createPetEvolution`，`systems/petCultivation.ts` → `createPetCultivation` 管理生成、重掷、采纳和材料事务。`systems/useNpcActions.ts` 连接手动入口。 |
| 🕸 NPC 关系图谱 | `systems/relationGraph.ts`(建图+ego子图+力导向布局·纯函数) → `components/RelationGraph.tsx`(SVG渲染)；入口：`NpcPanel` 头部「🕸 图谱」全局图 / `NpcDetail` 关系页 ego 局部图 |
| NPC 成长小传 | `systems/npcEvolutionPrompts.ts` 按档案完整度注入小传规则，`systems/npcEvolution.ts` 请求逐人更新，`systems/npcSettlement.ts` → `applyFocusDetails` 解析 `<小传>`。手动补写见 `systems/npcLifeStory.ts` 和 `NpcDetail` 的 `LifeStoryBox`。 |
| 势力演化 | `systems/factionEvolution.ts` → `createFactionEvolution`。势力裁决、重点更新及合并调用共用本轮检查，写入见 `systems/groupEvolutionSettlement.ts`。配置见 `store/factionEvoStore.ts`。 |
| 领地、冒险团与万族 | `systems/groupEvolution.ts` 管理请求、取消、时效和正文完整性。`systems/groupEvolutionSettlement.ts` 和 `systems/cosmosEvolution.ts` 分别负责写入。 |
| 世界与杂项演化 | `systems/worldEvolution.ts` 的 `createWorldEvolution` 发起请求。`worldEvolutionSettlement.ts` 的 `settleWorldEvolution` 在事务中处理回复，调用 `miscParser.ts` 的 `applyMiscCommands` 更新世界状态。任务另行结算。 |
| 任务演化 | `systems/questEvolution.ts` → `createQuestEvolution`，`systems/questSettlement.ts` 负责结算。手动生成见 `systems/manualQuest.ts` → `createManualQuest`。开关和接口位于 `miscStore.settings.questEnabled` / `questApi`，界面位于 `components/QuestManager.tsx`。 |
| 环推进闸门（反乱推进度：evidence 正文锚定/每轮每任务一种环操作/跨环限幅/环状态单向/成功结算闸） | `systems/questGuard.ts` → `evidenceAnchored`/`gateRingAdvance`/`gateRingsPatch`/`gateTaskSettle`；接线 `systems/miscParser.ts` `applyMiscCommands`（`opts.narrative` 供证据核验·被驳回记仲裁日志+转 progress）；设置 `miscStore.settings.questAdvanceGate`/`questRingJumpMax`（默认开/1）；UI QuestManager「环推进闸门」卡 |
| 推进复核裁判（推进/跳环/整条结算主张逐要件核验正文证据·FAIL 剔除·fail-open） | `systems/questAdvanceReview.ts` → `reviewQuestAdvancement`/`extractAdvanceClaims`（含"见好就收/继续赌"选择点只核表态、progress 补跨回合早先要件）；接线 `systems/questEvolution.ts` `runQuestEvolutionPhase`（applyMiscCommands 之前）；开关 `miscStore.settings.questAdvanceReview`（默认开·仅 AI 试图推进的回合多一次调用） |
| 生平压缩 | `systems/memoryCompression.ts` → `runMemoryCompressionPhase`，压缩后复核来源。数据见 `store/memoryStore.ts` 与 `characterStore.memory`。 |
| 剧情记忆 | `systems/storyMemory/api.ts` 负责模型调用，`actions.ts` 处理回合与手动操作，`summaryManager.ts` 组织两级总结，`plotThreads.ts` 维护伏笔。 |
| 剧情选项、同人、事实与小剧场 | `systems/choicesPrompt.ts` 构建上下文，`choicesOutput.ts` 拆分结果，`choicesPhase.ts` 管楼层与时效，`components/ChoicesRegeneratePanel.tsx` 处理重算方向。 |
| 回合洞察 | `systems/captureTurnSnapshot.ts` 生成快照。 |
| 向量资料库（原著+世界书语义检索） | `systems/novelVec.ts`；`store/novelVecStore.ts`；`components/NovelVecManager.tsx`；建库 `tools/build-novel-vectors.mjs` |
| 技能/天赋/称号/副职业/成就/记忆 数据 | `store/characterStore.ts`（B1+Cx 共用）；成就在 `store/playerStore.ts` |
| 技能/天赋指令 | `systems/stateParser.ts` → `parseAllCharCommands` / `applyCharacterCommands` |
| 职业技能树（潜能点·节点解锁·可点次数·可视化编辑） | `systems/skillTree.ts`（确定性结算/校验；`nodeMaxRank(node,tree)` 读 `tree.maxRankOverride`＝每节点豆子数统一设置、`clampRanksToMaxRank` 削平退点）；`store/skillTreeStore.ts`；`components/SkillTreePanel.tsx`(玩家🌳)/`TreeCanvas.tsx`(共享SVG)/`SkillTreeManager.tsx`(编辑器)；提示词 `SKILLTREE_GEN_PROMPT` |
| 自定义能量条（HP/EP外·剧情/技能消耗/战斗累积·仅主角） | `store/resourceStore.ts`；上限/累积 `systems/playerVitals.ts`(`playerResourceMax`/`applyCombatResourceGains`/`resetCombatResources`)+`derivedStats.ts`(`computeAttrPool` 六维公式)；指令 `res.B1.<id>` 在 `systems/stateApply.ts`；注入 `systems/structuredRecall.ts`；UI `components/PlayerSidebar.tsx`(⚡管理+🎯技能绑定)；技能消耗/门槛 `skill.numeric.resCost/resGate`+`components/CombatPanel.tsx`；`systems/combatTurns.ts` 的 `applyCombatHand` 记录出手、受击和持续伤害 |
| 战斗与撤销 | `systems/combatTurns.ts` 负责玩家、自动战斗、NPC 和联机房主的推进。`combatEngine.ts` 计算攻击、护甲与回合。`combatUndo.ts` 还原一手中的道具和能量。 |
| 战斗结束 | `systems/combatSettlement.ts` 先写回双方战斗数值和结束标记，再生成战报。`arenaSettlement.ts` 管理竞技场名次、奖励和提前关闭时的保底。 |
| 讨伐与联机副本 | `systems/raidCombat.ts` 管理开战和副本选择，`raidCombatRounds.ts` 管理护甲、阶段和回合，`raidCombatRewards.ts` 管理掉落、分配和奖励去重。 |
| 本地竞技场 | `systems/arenaOpponents.ts` 生成榜单与详情。`arenaChallenges.ts` 处理开战、复用档案和清理临时角色。`arenaSettlement.ts` 负责结算。 |
| 衍生属性 / HP·EP 上限 / 阶位↔等级 | `systems/derivedStats.ts` |
| 装备槽位 | `systems/equipSlots.ts`；`components/EquipmentPanel.tsx` / `NpcEquip.tsx` |
| 骰子判定 | `systems/diceEngine.ts`（确定性）/ `diceJudge.ts`（AI裁判）；`components/DicePanel.tsx` / `DiceManager.tsx` |
| 装备制造入口 | `systems/manufacturing.ts` 装配制造会话。换局或进入新世界后清理临时选择。普通停止保留开炉会话。`manufacturingCommon.ts` 处理模型路由、产物解析、扣费、材料校验和事务提交。 |
| 开炉、合成、御兽、开箱 | `systems/craftSession.ts` 和 `systems/chestSession.ts` 绑定预览与原会话。确认时复核同一堆的总数量。套装、宠物、材料、奖励与相关费用在同一批次内结算。 |
| 装备强化（仅乐园·看板娘·爆装保底） | `systems/enhanceEngine.ts`（确定性摇率/费用/爆装/保底）+ `enhanceBosses.ts`（分阶段立绘 manifest）；`store/enhanceStore.ts`；`components/EnhancePanel.tsx` / `EnhanceManager.tsx`；`systems/equipmentUpgrade.ts`→`runEnhanceFinalizePhase`/`enhanceBanter`；立绘 vite 插件 `syncEnhanceBosses`(vite.config) |
| 装备工艺（🔨锻造潜力/精髓/腐化/自创） | `systems/equipCraft.ts`（潜力·结果摇号·参数夹取·风险定价）；`store/equipCraftStore.ts`；UI = `EnhancePanel.tsx`→`CraftView`；`systems/equipmentCraft.ts`→`runEquipCraftPhase`/`confirmEquipCraft`/`extractEssence`/`runCraftProcessGenPhase`；提示词 `EQUIP_CRAFT_RULE`/`CRAFT_PROCESS_GEN_RULE`；分享 `workshop.ts` KIND `craftProcess` |
| 世界选择与入场 | `systems/worldManagement.ts` 管理卡组、重新查看、职业任务编辑和入场。`worldRequests.ts` 按用途取消旧请求，`worldCards.ts` 生成世界观与职业任务，`worldEntry.ts` 等待回合存档、切换作用域、提交职业任务并发送入场正文。 |
| 离世总结与混沌世界 | `systems/worldSummaries.ts` 按入场楼号截取本次记录，旧记录按同名访问顺序匹配。`worldChaos.ts` 生成偏移记录与混沌世界卡，上传仍需玩家确认。 |
| 世界记录 | `store/worldRecordStore.ts` 保存世界草稿、历次访问及离世总结。`components/WorldRecordPanel.tsx` 供玩家查阅和编辑，`systems/worldEntry.ts` 读取同一世界的既有记录。 |
| 角色位置与已探索地点 | `systems/narrativeState.ts` 在回合准备时从 `profile.location` 读取主角位置。`store/locationStore.ts` 的 `recordVisit` 按世界记录地点层级，连续停留在同一位置不重复计数。`components/MiscPanel.tsx` 提供探索纪要编辑，`systems/promptInjections.ts` 通过 `locationTreeLines` 读取当前世界的地点。 |
| 冒险团派遣（⚔离线委托·倒数封条） | `systems/dispatchEngine.ts`（委托板生成/胜算评估/**确定性结算**/心跳 `runDispatchTick`/`ensureBoard`/`launchDispatch`/`grantReward`）；AI 委托板 `systems/dispatchGen.ts`（手动）；提示词常量 `systems/dispatchPrompts.ts`；战报 `systems/dispatchReport.ts`（**独立 API featureKey='dispatch'**·只叙述不改数值·失败回落 `fallbackReport`）；数据+哑 reducer 在 `store/adventureTeamStore.ts`（`dispatchActive`/`dispatchHistory`/`fatigue`/`injury`/`dispatchApi`）；UI `components/DispatchPanel.tsx`（挂在 `AdventureTeamPanel` 的 ⚔派遣 tab）；心跳挂 `systems/narrativeSettlement.ts` → `prepareEvolution`（**排在 `runNpcAutonomy` 之后**）；⚠ 轨道A 靠 `npcAutonomy.runNpcAutonomy` 里的 `dispatched` 集合让开、防双写 |
| 内置原著WIKI（📚两本·MkDocs 静态站） | `components/WikiPanel.tsx`（`SITES` 表=选书卡+iframe；先选书后加载）；右栏入口 `App.tsx`→`rightMenuItems` 的 `原著WIKI` + `runNavAction`/`wikiOpen`；构建 `vite.config.ts`→**`WIKIS` 表** + `buildWiki()`（每次 build 跑 mkdocs，单站失败不阻断另一站与游戏）。源 = 仓库根 `lunhui-wiki/`→`public/wiki/`、`神秘复苏百科/`→`public/wiki-shenmi/`（产物均 gitignore）。⚠ 加书 = **两处表都要加**且产物目录对得上；各 `mkdocs.yml` 必须 `use_directory_urls: false`（否则目录式 URL 被 SPA 兜底吃回游戏）+ `navigation.prune`（否则整棵 nav 嵌进每页）。神秘复苏的 nav 由 `神秘复苏百科/scripts/gen-nav.py` 生成（新增条目后重跑） |
| 世界百科（📖同人世界原著情报·联网考据·🗂已存回看） | `components/WorldCodexPanel.tsx`（标签分页面板；**已存资料页回看**：byWorld 全量列表（archives）→点开只读浏览 `viewKey/readOnly`·↩返回当前·🗑confirm 删除传精确存储键走 `clearWorld`；乐园/主神空间空态也列已存可回看）；模块+提示词 `worldCodexModules.ts`（`CODEX_GLOBAL_RULE`+五模块·改即生效）；生成 `systems/worldCodex.ts`→`genCodexSection`（`resolveApiChain('codex')`）；存储 `store/worldCodexStore.ts`（`drpg-world-codex`·byWorld 按世界名·`resolveKey` 归一/作品名模糊找回·`setSection` 覆盖式·纳入 saveManager）；设置卡 `components/WorldCodexManager.tsx`（开关+ApiRoutePicker `codex` 路由） |
| 正文关键词悬浮图鉴（名词 tooltip） | `systems/codexIndex.ts`（名字→词条索引·惰性重建·扫描器）；标注在 `systems/narrativeHtml.ts`→`markEntities`（挂在 `styleProse` 末尾·`ProseCtx` 贯穿整条消息）；悬浮卡 `components/CodexHover.tsx`（document 委托·portal）；wiki 层 `systems/lunhuiChars.ts`；开关 `settings.reading.codexHl`/`codexWiki`；样式 `index.css` `.zs-ent` |
| 肖像、装备图与剧情配图 | `systems/imageGeneration.ts` 管理生成、进度、停止和重试。`imageJobs.ts` 选择待处理角色与装备，`storyImagePrompts.ts` 处理提示词，`imageProgress.ts` 与 `store/imageBusyStore.ts` 负责进度。`systems/imageGen.ts` 对接出图服务。 |
| 📖 漫画工坊（完整复刻 comic-orb·已授权） | `systems/comic.ts`（`generateComic`：direct=直接分镜 / interpretive=演绎切段→**错峰并发分镜(首败中止余段)**→合并重编页码 `runInterpretive`；`retryMissingPages`/`redrawPage`(旧版进 versions·cap3)/`restoryboardBatch`(重新分镜+全页重画)/`cancelComic`；可恢复错误 `withRetry` 自动重试；写回楼层=CustomEvent `zs-comic-insert`→App 监听追加 ChatMessage.images）；`systems/comicTransport.ts`（运输副本：`neutralizeForTransport` 措辞中性化+`removeAgeExpressions` 年龄剔除·只改请求副本）；`systems/comicDb.ts`（IndexedDB `drpg-comics`·**不进 saveManager**·页记录带 versions）；`store/comicStore.ts`（workflowMode/pagesMin-Max/workerPages/safetyLevel(off/soft/safe)/neutralize/insertToFloor）；提示词 `promptRules.ts`→`COMIC_STORYBOARD_RULE`(完整 comic_orb_storyboard_v1 协议)/`COMIC_RUNTIME_GUARDS`/`COMIC_ADAPTATION_RULE`/`COMIC_SAFETY_SOFT·SAFE·SAFE_FINAL`/`COMIC_AGE_NEUTRAL_RULE`/`COMIC_CLOSED_WORLD_RULE`×2/`COMIC_GAZE_RULE`/`COMIC_DRAW_SAFE_PREFIX`/`COMIC_ADULT_IDENTITY_RULE`/`COMIC_TAGS_RULE`(NAI/Comfy 标签线)；UI `ComicTabPage`；分镜/演绎 LLM 走 `resolveApiChain('comic_storyboard_llm')` |
| 👗 衣柜（穿搭预设·服装单一权威源） | `store/outfitStore.ts`（`drpg-outfit`·byChar[charId]={outfits,activeId}·进度类进 STORES 带 clear）；`systems/outfit.ts`（`activeOutfit`/`outfitRosterLine`/`applyOutfitCommand` AI换装/`outfitImageKey`）；接线：生图三线（`imageGen.buildPortraitPrompt` charId 字段·钦定穿搭>装备栏>外观/`App.genStoryImagesFor` charLine/`comic.buildRoster`+`collectRefs` 穿搭参考图）+ **正文**（`promptInjections.buildOutfitInjection` `<钦定穿搭>` 块·两注入位）+ **<state> 指令** `outfit.<角色ID>=穿搭名|场景标签|无`（`stateApply.applyOneUpdate`·名/标签模糊·NPC名唯一自纠）；参考图存 imageDb `outfit:<charId>:<id>`（随存档快照·chatimg 线随参考图发送·`outfitRefImages`+`OUTFIT_REF_HINT` 接立绘5生成点）；**跨存档模板库** `store/outfitTemplateStore.ts`（drpg-outfit-tpl·⚠不进 STORES·同名覆盖）+模板图 `systems/outfitTemplateDb.ts`（独立 IDB `drpg-outfit-templates`）；UI `components/OutfitPanel.tsx`（弹层壳+可嵌入 `OutfitPanelBody`：增删改+激活单选+从当前穿着导入+🎨试衣+🎲随机搭配(`outfitStore.rollRandom`·候选池优先/池空全衣柜/>1套必换不同·≥2套才显)+🔎搜索(≥8套)+📷参考图+⭐存模板+📚模板库导入），入口 PlayerSidebar 👗 + NpcDetail 肖像绘卷 + 形象工坊；单测 `systems/outfit.test.ts`（12例） |
| 👗 形象工坊（右栏入口·读形象·试衣生图·生图提示词·成衣库） | `components/OutfitWorkshop.tsx`（角色列=B1+NPC(排archived/frozen·👗数角标)·「当前形象」读取区·生图提示词区(avatarPrompt ✏️查看编辑/💾仅保存/🧹恢复自动/🔄按新词重生成＋imageTags 内联编辑)·嵌 `OutfitPanelBody`·📦成衣库Tab=📥导入(进度/可停/按源id去重/单图坏不拖垮)+来源与标签chips+🔎搜索+⤵入柜+🗑单条/整包删）；`systems/outfitTryOn.ts`（`charLook` 读当前人物形象/`listWardrobeChars`/`buildTryOnPrompt`/`generateTryOnImage`(锁脸 refImages+`TRYON_FACE_HINT`)/`currentPortraitPromptFor`/`saveAvatarPrompt`/`regenAvatarWithPrompt`）；试衣核心=`imageGen.buildPortraitPrompt` 新参 **`outfitOverride`**（优先于激活穿搭·不必激活即可预览）；🎨试衣弹层 `OutfitPanel.tsx`→`TryOnModal`（生成→💾存该套参考图/➕另存新穿搭/🔁重roll）；成衣包=`systems/outfitPack.ts`（`parseOutfitPack`/`mergePackTags`·纯函数·源=Outfit-Manager 2.0 导出 outfit-mgr-char-*.json）+`systems/outfitPackDb.ts`（独立 IDB `drpg-outfit-packs`·⚠跨存档**不进 STORES/存档快照**）；App.tsx 接线=rightMenuItems 👗形象工坊+NAV_GROUPS 角色组+NAV_FX+runNavAction+lazy+PREFETCH_PANELS+i18n en；`ImagePromptEditModal` 新可选参 `onSaveOnly`；单测 `systems/outfitPack.test.ts`（4例）；**🎁内置成衣包**：`scripts/build-outfit-pack.mjs`（扫仓库根 outfit-mgr-char-*.json → 按 ≤20MB 切片到 `public/outfit-packs/`packN-sM.json+manifest.json，⚠绕 Pages 单文件 25MiB 硬限·分片名刻意不匹配 gitignore 规则须提交）→ 成衣库 Tab 顶部「🎁内置成衣包」卡片=读 manifest(404 静默隐藏)→顺序下载分片→`runImport` 共用管线（与手动导整包同 dedupe 键=包名#源id，互不重复·可校对补缺）；⚠47.6MB 源文件已 .gitignore（分片是构建产物要入库）；⚠**vite preview 重 build 后必须重启**（cleanDist 全删重建→旧 preview 进程文件表失效连 / 都 404） |
| 🖼 生成图片库（按名字分组浏览·漫画自成一类） | `systems/gallery.ts`（`collectGallery` 只读聚合：角色 avatar/装备 item.image(同名合并)/正文配图(chatDb 行内 images·带提示词·限150张)/漫画(comicDb 一批一组)）；UI `components/ImageGenManager.tsx`→`GalleryTabPage`（生图设置「图片库」Tab·分类筛选+名字瓷砖+灯箱翻看/提示词/下载/📤分享到交流室）|
| 🖼 交流室图片分享（公共图片区·频道） | worker：`multiplayer-worker/src/chatImage.js`（POST/GET `/api/chat/image[s]`·R2 `img/` 内容寻址+D1 `chat_images`·公共池 `?scope=public`·**需 redeploy relay**）+ `ChatDO.js` `case "image"`（只透传 {hash,w,h,caption} 引用·不广播大图）；前端：`systems/chatImages.ts`（`uploadChatImage`/`chatImageUrl`/`listPublicChatImages`/`shareImageToChannel`·频道名 `IMAGE_CHANNEL='images'`）、`chatProtocol.ts` `ChatImageRef`、`chatClient.image()/channel()`、`ChatRoomPanel` 频道页签(💬闲聊/🖼图片分享)+📷上传+🗂公共图池+灯箱 |
| 图片持久化（IndexedDB） | `systems/imageDb.ts` / `imageSync.ts` |
| 社交入口与请求 | `systems/socialActions.ts` 将面板、回合阶段与社交处理函数连接起来。`socialRequest.ts` 跟踪进度、会话和刷新状态。`socialNews.ts` 负责情报、检索与报纸，`socialJoy.ts` 负责互动。 |
| 公共频道与临时队伍 | `systems/socialChannel.ts` 处理刷新、跟帖和战报。`socialContacts.ts` 处理好友、组队与角色建档。`store/channelStore.ts` 存消息，`systems/channelTrade.ts` 结算频道交易。 |
| 商店与报价 | `systems/marketActions.ts` 负责商店补货、估价、产业货品及频道征价。`shopSettlement.ts` 校验报价绑定的物品、数量与货币并批量结算。 |
| 私信与交易 | `systems/socialMessages.ts` 管理私聊、群聊与主动来讯。`socialDeals.ts` 处理提案、议价和接受。`store/dmStore.ts` 保存会话，`systems/dmTrade.ts` 根据原物品和报价执行交割。 |
| 私信·行协议（状态头/心声/撤回/引用/戳·借鉴Abstract外置手机） | `systems/dmProtocol.ts`（`parseDmReply` 行协议解析·失败整段兜底纯文本 / `dmMsgToHistoryText` 历史压缩）+ `promptRules.DM_REPLY_PROTOCOL_RULE`（进 promptRegistry 可编辑）+ `dmStore`（`DmMsgKind`/`meta`/`unread`+`bumpUnread`/`clearUnread`）+ `DmPanel.MsgBubble`（状态条/💭心声/撤回点开偷看/戳/引用块） |
| 📨 NPC主动来讯（意图两阶段·借鉴Abstract外置手机） | `systems/inlineComm.ts`（`parseCommIntents` `<通讯>`意图块·管道数防御 / `eligibleCommNpcs` 白名单=isDmableTag+离场 / `buildInlineCommInjection` 注入门=开关+冷却+名单空零块·⚠中文标签正则勿用`\b`）+ `promptRules.INLINE_COMM_RULE` + `socialMessages.runInlineCommPhase`（phases 表 `'inlineComm'`·读 `lastRawNarrativeRef`·二阶段走私信链路→`bumpUnread`红点）+ `settingsStore.inlineComm{on,everyN}`（DmPanel 头部📨开关）；`<通讯>`剥离挂 `stateParser.stripStateBlocks` |
| ⟳ 频道追评（增量评论·借鉴外置手机 forum_comment） | `socialChannel.moreChannelReplies`（四段式增量约束+内容判重双保险·不发场外通报）+ `ChannelPanel.MessageCard` `onMoreReplies`（仅主角 speak 帖显示） |
| 👥 群聊（团队频道·借鉴外置手机 group_message） | `systems/groupChat.ts`（`parseGroupReply`「发言人\|内容」行协议·禁代主角+成员白名单两道硬过滤·无竖线行并上一条）+ `promptRules.GROUP_CHAT_RULE`（registry 可编辑）+ `socialMessages.groupChatReply`（featureKey=`'groupChat'` 回退频道接口·成员紧凑卡非全量人设·发言/👂潜水两模式·错峰上屏）+ `dmStore`（`kind:'group'`/`members`/`senderName`/`createGroupThread` 同名群合并）+ `DmPanel`（➕建群 `GroupCreateModal` 白名单勾选≥2 / 群头显成员 / 群聊无交易动作行 / `dmHistory` 群感知冠名） |
| 💸 私信转账（纯币赠予·借鉴外置手机 transfer） | `dmStore.DmDealKind` 加 `'transfer'` + `socialDeals.dmPropose` transfer 分支（**金额/币种玩家定死，AI 只答收/不收**——可拒收·拒收只回话不出卡）+ `DmPanel` 💸按钮+表单（金额/币种/附言）；成交走 `settleDmDeal` 既有纯币路径（校验余额→扣款→facilityBridge 通报），仅玩家→NPC 方向（反向=经济口子不做） |
| 😊 表情包库（按名点播·借鉴外置手机 sticker） | `store/stickerStore.ts`（`drpg-stickers`·**配置类无 clear**·name→URL·`buildStickerInjection` 库空零块 / `stickerNameSet` 消费侧硬过滤）+ 协议：`dmProtocol` `贴:` 字段 / `groupChat` `发言人\|贴:名` / `DmMsgKind` `'sticker'`；消费点=dmReply/groupChatReply/runInlineCommPhase 三处**注入+无效名整条丢弃双保险**；UI=`DmPanel` 😊管理弹窗+发送picker（群发表情不自动引回复）；已进 saveManager（无 clear）+configExport |
| 🔎 乐园检索（拉取式情报·借鉴外置手机 browser） | `systems/paradiseSearch.ts`（`parseSearchReply` 宽容JSON·claim归一·≤5条 / `searchCandidateBlock` 事实池=复用 `worldNews.buildNewsCandidates` **同一道认知门**：hidden 搜不出·trace 只给表象）+ `promptRules.PARADISE_SEARCH_RULE`（载体随世界/80-20/claim三档）+ `socialNews.paradiseSearch`（featureKey=`'paradiseSearch'` 回退正文API·候选空仍可搜生活信息）+ `ChannelPanel` 特殊页签 `'search'`→`SearchView`（模块级·只读观察层不发言） |
| 🕳 窃听（两离场NPC私谈·借鉴外置手机 peek） | `systems/eavesdrop.ts`（`buildEavesdropSys` 双认知边界各给 / `rollDiscovered` 可注入rng / `eavesdropNotice`·`EAVESDROP_COST=500`乐园币）+ `App.eavesdropNpcs`（**前端确定性扣款·失败/污染退款均 silent**·转写=`parseGroupReply` 白名单这两人 cap14·被察觉→双方 favor-8·所得走 `pushSceneNotice` 进正文须知）+ `DmPanel` 🕳按钮+`EavesdropModal`（仅离场在世可选） |
| 📔 NPC日记（偷看·借鉴外置手机 diary） | `systems/npcDiary.ts`（`parseDiary` 头字段+正文 / `tokenizeDiary` `~~划掉~~`/`██涂黑██`/`【【着重】】`三标记 / `generateNpcDiary` **内聚生成零props**——所有 NpcDetail 渲染点自动获得·observe 路由·污染拒收·`pushDiary` 存 `npc.extra['日记']` **单一真相源** cap3）+ `promptRules.NPC_DIARY_RULE`（**涂改稀缺配额：合计≤3处每种≤1次**·registry 可编辑）+ `NpcDetail` 📔按钮（favor≥50 解锁·`DIARY_FAVOR_GATE`）+日记浮层+`DiaryBody`（涂黑点击显形·模块级组件） |
| 好友栏 / 故友建档 | `App.tsx` → `addFriendByInfo`/`fleshOutContractor`；`store/npcStore.ts`（`setFriend`/`createArchivedContractor`）|
| 存档（多存档/新游戏/读档） | `systems/saveManager.ts` / `saveDb.ts`；`components/SaveLoadPanel.tsx` |
| 对话持久化（跨刷新） | `systems/chatDb.ts` |
| 中心 API 库 / 多接口路由 / fallback | `store/settingsStore.ts`（`apiLibrary`/`apiRoutes`/`resolveApiChain`）；`systems/apiChat.ts`（`apiChatFallback`）；`systems/apiUrl.ts`（地址归一化+参数排除）；`components/ApiRoutePicker.tsx` |
| `<state>` 中文货币指令（乐园币/灵魂钱币 ±=） | `systems/stateApply.ts` → `scanCjkCurrencyUpdates`（parseLine 的 key 正则是 ASCII \w 认不出中文键，此函数只扫 `<state>` 块补合成 StateUpdate）+ `reconcileSettlementCurrency`（结算忠于面板·含「面板有授予但无指令幸存→前端补入账」兜底）；测试 `settlementCurrency.test.ts` |
| 正文校正 | `systems/polish.ts` 的 `splitProtectedBlocks` 分离正文和受保护块，`runPolish` 按段落生成修改稿，`mergePolished` 校验段落标记后合并。`components/PolishModal.tsx` 提供流式预览和手动编辑。确认后 `App.tsx` 调用 `useConversationFloors.ts` 的 `saveMessageEdit`，替换目标楼层的正文。规则见 `POLISH_RULE`，测试见 `systems/polish.test.ts`。 |
| 🩺 状态诊断·正文对账（借鉴story-oracle思想） | `systems/stateDoctor.ts`（`describeDoctorKey` 白名单预检=applyOneUpdate 真实路由镜像（未知键会被静默跳过、可用性只能预检把关）·`parseDoctorReply`「补丁:/依据:」行协议·`applyDoctorPatches` 包 `<state>` 走 `applyStateUpdates` 正规管道（点数结算门槛等护栏全生效）·`inverseLine` 旧值逆补丁撤销·`runStateDoctor` featureKey='stateDoctor'·最近正文读 chatDb 动态 import）；UI `components/StateDoctorPanel.tsx`（VariableManager 底部条块·范围勾选→逐条勾选应用→撤销）；提示词 `STATE_DOCTOR_RULE`；测试 `systems/stateDoctor.test.ts` |
| 🧭 故事弧线·多拍长线引导（借鉴story-oracle思想） | `store/arcStore.ts`（drpg-arc·进 STORES **且进 ROLLBACK_KEYS**——判定挂杂项阶段会随演化漂移）；`systems/storyArc.ts`（`planArc`「弧名:/拍N:」行协议·`genBeatInstruction` 每拍指令现编一次缓存（`looksLikeNarrativeText` 跑偏拒收=guidanceLooksLikeNarrative 同口径复刻）·`buildArcInjection` 每回合内联注入（App.tsx 历史组装 guidanceBlock 旁·零额外串行调用）·`arcJudgeInjection`+`applyArcJudgment` 完成判定挂杂项阶段（system 尾追加协议+扫 `arcBeat.N = done`/`arcRedline =`·**幂等：拍号必须=当前拍**，仅重算变量重放安全）·featureKey='storyArc'）；UI `components/StoryArcPanel.tsx`（VariableManager 底部·规划可编辑→启动→盲盒遮罩/手改指令/手动过拍/退出）；提示词 `ARC_PLAN_RULE`/`ARC_BEAT_RULE`；测试 `systems/storyArc.test.ts` |
| 🧭 参谋问答增强（P1-2·借鉴story-oracle） | `systems/proposalCard.ts` → `buildAdvisorContext` 尾部加 在场角色/truths/`buildPlotStateBrief` 剧情摘要 + 新 `buildAdvisorNarrativeTail()`（最近正文尾巴·chatDb 动态 import·参谋问答与弧线规划共用）；`components/AdvisorPanel.tsx` → `EXAMPLE_CHIPS` 空态可点胶囊 + send 时附带正文尾巴与问答职责行 |
| 🔮 剧情工具·集中设置页（弧线/诊断/校正/参谋） | `components/OracleToolsPanel.tsx`（overlay 页：内嵌 `StoryArcPanel`/`StateDoctorPanel`（均支持 `defaultOpen` prop·页内默认展开）+ 校正默认偏好（与 PolishModal 共用 drpg-polish-prefs）+ polish/advisor 接口路由 + 预设中心指路）；入口 `components/VariableManager.tsx` GROUPS「剧情工坊」组 🔮卡片（**零 App 布线**：本地 `oracleOpen` state 打开、overlay 渲染在 VariableManager 子树内，与其它经 App onOpenXxx 的卡不同） |
| 联机来宾奖励防回滚（离房 loadSlot 整档还原吞奖励） | `systems/mpPendingRewards.ts`（pending/replay 双键·**都不在 saveManager.STORES → 穿越还原**；进房 `clearMpPending`/离房先 `promoteMpPending` 再 loadSlot/开机 `replayMpPendingOnBoot` 补发）；记账点 App.tsx `applyRaidReward`+`raid_loot`+`raid_loot_result`、`systems/mpGift.ts` `acceptGift` |
| 五阶前的世界观封印 | `systems/derivedStats.ts` 的 `isAbyssLocked` 判断阶位。`systems/narrativePreset.ts` 在五阶前加入 `ABYSS_LOCK_RULE`，`systems/narrativeRegex.ts` 的 `createNarrativeRenderer` 将受限输出里的“深渊”替换为“幽冥”。 |
| P4 手机端加固（08-04·375px 全量过检无溢出） | 分组导航抽屉自带 overflow-y-auto 可滚；结晶兑换行 flex-wrap；`SystemShop` 头部三币行改 flex-1 min-w-0 truncate（标题 shrink-0，防长数字+当地货币名挤爆）；`JoyPanel` 头部标题/副标题补 truncate；VersionToast w-[min(560px,92vw)] 条目文本 min-w-0 自动换行；⌘K 列表 max-h-[52dvh] 自滚 |
| 弹窗装配 | `components/panels/` 下的 `PeoplePanels`、`NetworkPanels`、`WorldPanels`、`BattlePanels`、`FacilityPanels`、`ReviewPanels` 和 `ProgressPanels` 连接各自面板与业务操作。通用错误边界和收起逻辑保留在 `App.tsx`。 |
| 全局 toast / 空态深链 / 洞察设施区（P4） | toast：`store/toastStore.ts`（pushToast·同文案去重·同屏≤4）+ `components/GlobalToasts.tsx`（App 常驻挂载）；facilityBridge 的 `toast: true` 选项=**仅后台事件**开（交易行成交/托管归还×5、派遣酬劳、来宾补发），面板内操作勿开防噪音。深链：`systems/navBus.ts` → `openSettingsPage(page)`（CustomEvent `zs-open-settings`）→ App 监听 `settingsDeepPage` → `SettingsPanel.initialPage`；9 面板空态已变可点按钮（Arena/Team/Faction/Territory/Cosmos/WorldCodex/Channel/SkillTree/SubProf）。洞察：facilityBridge `peekFacilityLog/clearFacilityLog`（清空在 callApi 与通报 drain 同窗口）→ `TurnSnapshot.facilityNotes` → TurnInsightPanel「🎡 设施动态」区 |
| 导航、快捷搜索与版本提示 | `systems/panelNavigation.ts` 定义菜单、二级功能和入口映射。`components/GameNavigation.tsx` 共用桌面与手机导航，`CommandPalette.tsx` 处理别名检索和输入法确认。`App.tsx` 的 `runNavAction` 仅处理入口特有动作。 |
| 面板状态、分组与异常恢复 | `systems/useGamePanels.ts` 装配 `panelReducer`，处理设置深链和开关。`buildNavigation` 按 `NAV_GROUPS` 生成分组，未分组入口归入“其他”。普通弹窗出错时由 `App.closeAllPanels` 清理，战斗、联机赠礼、副本奖励和世界书冲突由独立 `PanelBoundary` 暂时收起，保留待处理状态。 |
| 技能升级与商店货币 | `components/SkillUpgradePanel.tsx` 选择主角或 NPC，`systems/skillUpgrade.ts` 的 `generateSkillUpgrade` 接收技能归属信息。NPC 升级使用自己的技能点，黄金质变和副职业升级限主角。`components/SystemShop.tsx` 选择结算币种，`systems/marketActions.ts` 处理商品和报价。 |
| 叙事上下文 | `systems/promptInjections.ts` 的 `buildWorldTimeInjection` 提供天气和当前世界大事，`buildFacilityInjection` 在玩家有产业时提供店铺信息。`systems/plotThreads.ts` 的 `buildPlotStateBrief` 摘录约定和剧情进程。`systems/structuredRecallPhase.ts` 读取冒险团的 `dispatchActive`，标明外派中的成员。 |
| 🌍 任务/伏笔的世界作用域（切世界不串味） | **任务**＝物理封存：`miscStore` 的 `MiscTask.worldName`(建档自动记·乐园留空=跨世界) + `frozenTasks[]` + `freezeTasksOfWorld`/`thawTasksOfWorld`/`unfreezeTask`/`clearFrozenTasks`；调用点在 `worldEntry.enterWorld` 紧挨 `freezeWorld`/`thawWorld`（**不放进 worldScope 内部**——miscStore 已 import 它的 isHomeWorld/sameWorld，反向再引成 ESM 循环）；UI 在 MiscPanel 任务 tab 的「🧊 已封存」区。<br>伏笔使用 `miscStore.storyThreads` 的 `world` 与 `touched`，`systems/plotThreads.ts` 统一判断。 |
| 导航分组折叠 | `settingsStore.navCollapsed` 保存已折叠的组名，旧存档缺失时按全部展开处理。`components/GameNavigation.tsx` 在组标题汇总未读，跳转时自动展开目标组并聚焦。平铺模式不折叠，设置中可全部展开。图标映射见 `components/navigationGlyphs.ts`。 |
| ⚡ 面板秒开（加载态+预热·治「点按钮很久才出面板」） | `components/PanelLoading.tsx`（所有弹窗层 `<Suspense fallback>`，替换原 `fallback={null}`；160ms 延迟浮现＝热加载绝不闪烁，样式 `index.css .panel-loading-fade`）+ `App.tsx` 顶部 `PREFETCH_PANELS`(~55 个面板 dynamic import 清单·高频在前) + `prefetchPanelsOnIdle()`（进游戏 2.5s 后逐个预热·150ms 间隔·失败静默·完成打 `[Prefetch] N 个面板 chunk 预热完成`）+ `main.tsx` 的 `vite:preloadError` 兜底从静默刷新升级为「⚡ 检测到新版本，正在为你刷新…」横幅后再 reload。⚠ 新增 lazy 面板记得进 `PREFETCH_PANELS` 清单 |
| 剧情档案 | `components/SummaryPanel.tsx`、`StoryArchive.tsx`、`StoryRecords.tsx`、`StoryThreads.tsx` 和 `StoryMemorySettings.tsx` 提供档案检索、编辑、补生成、伏笔和配置。 |
| 旧档兼容 | `systems/oldStory.ts` 转换本局与回退点的剧情资料。网页通过 `webRestore.ts` 写入恢复日志，Windows 通过 `desktopStorage.ts` 一次提交。 |
| 运行检查 | `systems/healthOverview.ts` 展示正文接口、状态指令及存档一致性。 |
| 变量条件 | `systems/promptExpand.ts` 和 `systems/promptConditions.ts` 处理变量、条件和宏。 |
| 🫀 角色心流·逐角色独立推演（借鉴SoulLink·默认关） | `systems/mindflow.ts`（详见 systems 表）；设置 `settingsStore.mindflowEnabled/mindflowMax`(默认 off/2·上限4)；UI=SettingsPanel 正文生成页(简报开关下方·开启才显 `ApiRoutePicker routeKey="npcMindflow"`)；注入位=callApi history 的 castHint 之后/prelude 之前；与简报分工：简报=群像意向书(零新增调用)、心流=逐人深推演(每人一调·能演误读·信息盲区物理隔离) |
| 📊 API 消耗观测 + 思考强度（借鉴SoulLink） | `systems/apiDebugLog.ts`（`ApiCallLog` 补 charsIn/charsOut/model/host/attempt/usage·CAP 30→60·`normApiUsage` 归一各家字段）；`systems/apiChat.ts`（`scrapeUsage` 抠流式末块 usage·`hostOf`·finish 带命中 meta·**超大输入哨兵**：单次输入>30万字记一致性哨兵 `'api-input-bloat'` 防演化超token复发）；UI=`ApiPromptPanel` 「📊 消耗排行」按 label 聚合(输入量降序·tokens 仅上游报了才有)+列表行/详情头带消耗与命中接口；**思考强度**=`ApiConfig.reasoningEffort`(默认不发送·'none'关思考治 content 空回)→body `reasoning_effort`+**400点名即去参对同一接口软重试**(仿 aliasGuard)·UI 在接口库编辑卡 |
| 🔔 预设中心·底稿版本感知（defSig·借鉴SoulLink旧默认迁移·免快照hash方案） | `systems/promptRegistry.ts` → `promptSig`(FNV-1a·**\r\n归一**防CRLF/LF跨构建失配)/`LEGACY_DEF_SIGS`(已知历史默认签名·⚠改「全文初始化的field默认」如记忆提示词时把**改前**文本sig追加进来·scratchpad legacy-sig.mjs 可从git历史算)/`reconcilePromptDefaults`(幂等对账：存文=当前默认→override清冗余副本、field对齐sig；hash命中保存时sig或legacy→**没真改**自动升级吃新默认；真改过+底稿更新→仅徽章绝不动文本)/`promptDefUpdated`；`store/promptOverrideStore.ts` → `sigs`表(setOverride第3参defSig·import一律清sig防误判)；调用点=App 开机 useEffect(**动态import** 防 promptRegistry 拽进主chunk)+`PromptCenterPanel` 开面板(升级toast+列表🔔底稿已更新徽章+编辑页提示)。⚠典型病：memoryStore 把默认记忆提示词**全文初始化**进持久层，内置更新老档全部静默冻旧版 |
| 🎭 小剧场·花样模板库 | `systems/theaterTemplates.ts`（15 条内置 + `pickTemplates` 抽取 + `buildTheaterStyleBlock` 注入块）+ `store/theaterStore.ts`（`drpg-theater`·**配置类·saveManager 不给 clear**·已进 configExport·`ensureSeeded` 只种一次·`restoreBuiltins` 按 id 补缺）+ SettingsPanel 的 `TheaterTemplateSection`（正文生成→API 配置页·小剧场开关下方）。注入点在 `App.runChoicesFanficPhase` 的 `wantTheater` 分支（MINI_THEATER_RULE → 人物档案 → **花样块**）。⚠ `MINI_THEATER_RULE` 里原先写死的 15 个风格词已改为「由随后的【本次小剧场·花样】指定」；⚠ 兜底：模板全禁用/删空 → `pickTemplates` 回退内置全集，绝不返回空 |
| 🧭 参谋 · 提案卡（AI 出卡→点应用才落库） | `components/AdvisorPanel.tsx`（局外对话窗·lazy·导航「参谋」→`runNavAction`）+ `systems/proposalCard.ts`（`parseProposals` 剥卡 / `stripProposalsForApi` 防抄旧卡 / `applyProposal` **唯一写库入口** / `proposalLines` 卡面 / `buildAdvisorContext` 现状清单带 id）+ `store/advisorStore.ts`（`drpg-advisor`·滑窗 40·`applied[]` 防重复应用）+ `promptRules.ADVISOR_SYSTEM_RULE`。路由 `resolveApiChain('advisor', 杂项接口)`——**留空即回退杂项 API，不必另配**。⚠ 本窗对话**永不进正文上下文**；⚠ 落库走各 store 既有 action（quest→`upsertTask`/`editTask`、thread→`miscStore.storyThreads`、almanac→`useCalendar.upsert`） |
| 🗓 世界历（节日/生日/纪念日） | `systems/calendar.ts`（纯逻辑）+ `store/calendarStore.ts`（`drpg-calendar`·进度类·已进 saveManager STORES 带 clear·CAP 60·同名同世界判重）+ `systems/miscParser.ts` 的 `almanac([...])` / `almanacRemove("名")` 指令 + `promptRules.ALMANAC_MAINTAIN_RULE`（拼在杂项阶段 systemPrompt·**不新增 API 调用**）+ `systems/promptInjections.ts` → `buildAlmanacLines`（临近 7 天并进 `<当前时空>` 尾部·**空则整段不出、零 token**）。UI：`MiscPanel` 的「历」tab（增删改·`AlmanacEditModal`）+ 楼层信息条「历」段七天格。⚠ 只存 (月,日)，年份在扮演里无意义；异界写法存 `displayDate` |
| 楼层信息条（正文末尾扁条·状态贴脸） | `components/StoryStrip.tsx`（**零 props + memo**：App 打字/流式重渲一律跳过，只跟自己订阅的 store 走——⚠**绝不要给它加 props**）+ `systems/storyStrip.ts`（取数纯函数）+ `settingsStore.storyStrip{on,quest,thread,time}`（merge 有子对象回填）+ SettingsPanel 外观页「楼层信息条」区块。挂载点在 App 聊天滚动容器内、`visibleMsgs.map` 之后（`messages.length>0` 才挂）。纯只读：不调 API、不写 store、不注入 AI |
| 设施结果与正文 | `systems/facilityBridge.ts` 的 `reportFacilityOutcome` 统一发布场外通报、发放登记与成长记录。调用方包括竞技场、体系、私信交易、系统商店、交易行、账户仓库、创意工坊、联机讨伐和丰碑。欢愉宫由 `settings.narrativeSync` 控制，默认关闭。NPC 私聊由 `NpcChatPanel` 另行调用 `appendDeed` 记录事实。 |
| 击杀掉落与世界结算 | `systems/narrativePublication.ts` 的 `rollAndApplyGemDrops` 读取强化设置，调用 `gemDrop.ts` 判定掉落，重放时复用已有结果。`systems/presetSettlement.ts` 的 `settlementRating` 根据任务环评分、世界之源与已完成的贪婪环计算综合评级。 |
| 🧊 世界作用域（离世冻结/再入解冻） | `systems/worldScope.ts`（`isHomeWorld` **单一真相在此**·playerVitals 只 re-export；`freezeWorld`/`thawWorld`/`reconcileWorldScope`/`activeNpcs`/`frozenNpcsByWorld`）；字段 `NpcRecord.worldName/frozenAt`（⚠ 与 `archived` 正交·`frozenAt ⟹ !onScene`）；挂载点 `systems/worldEntry.ts`→`enterWorld`(切世界冻/继承才解冻)+`reconcileWorldScope()`(每回合兜底·紧跟 `reconcileHomeWorld`)；消费侧 `computeFocusList`+`npcAutonomy.eligible` 跳过冻结。设计见 `docs/WORLD_ENGINE_LUNHUI_ADAPT.md` |
| ⚖ 因果权重（群体 vs 超凡个体） | `systems/causalWeight.ts`（`R = POWER_PER_TIER ^ 阶差`·四档 dominate/tactics_needed/crowd_valid/**outmatched**·`worldPowerReport` 群体基准取世界阶、巅峰另取 `peakPower` 扫最高阶名）；提示词 `CAUSAL_WEIGHT_RULE`；注入 `App.tsx`→`causalWeightInjection()`（NPC 演化 + 杂项演化） |
| 离场 NPC 筛选 | `systems/npcEvolutionRoster.ts` → `buildDriveCtx` / `computeFocusList` 结合当前任务、世界事件与本次演化正文。`systems/npcDrive.ts` → `driveOf` 判断角色是否有行动动机。 |
| 命运罗盘 | `systems/divination.ts` 的 `divinationSeed` 根据世界和事件生成种子，`drawPool` 抽取结果。`systems/worldEvolution.ts` 只将 `buildDivinationInjection` 用于演化。`worldEvolutionSettlement.ts` 使用 `hasDivinationLeak` 和 `scrubDivination` 清理事件。 |
| 🧭 演化守卫 P0（借鉴 world-backstage） | `systems/evoGuard.ts`：①世界纪元 `bump/current/evoEpochStale`（用于 `enterWorld` 切世界，回退和读档在替换数据前另行取消后台任务）②一致性哨兵 `reportConsistency(kind,detail)`→`turnInsightStore.consistency`（≤60滚动·只记不拦）③世界钟只进不退 `parseWorldTime/compareWorldTimes/guardTimeAdvance`（年/月日/第N日/钟点·认不出=放行）。接线：`miscParser` timeLocation 写入过闸（本块切世界或在乐园则跳）；`systems/turnCoordinator.ts` → `coordinateTurn` 核对回合、世界和停止记录，旧回复跳过收尾、`turnManager.waitForSettlement`（等待关键结算，10 秒超时取消当前操作并保留原屏障）、`enterWorld` 开头 bump+`abortAllApiCalls`；`postNarrativePhases.ts` 标记需要等待的 14 个阶段（item/player/audit/npc/pet/faction/territory/subprof/team/cosmos/misc/quest/map/table），`phasePipeline.ts` 用 `barrierReady` 等待本回合实际启用的关键阶段；提示词 `promptRules.TIME_ANCHOR_RULE`（杂项阶段注入·锚点+增量·只进不退）；UI `TurnInsightPanel`→`ConsistencySection`（默认收起） |
| 💰 经济气候（相位/大宗/物价系数） | `systems/economy.ts`（`stepIndex` **价格公式前端算死**·单次±30%封顶·指数夹20~500／`priceFactor` ⚠**乘**在既有公允价阶梯上不替换·夹[0.6,1.8]／`seedEconomy` 按世界卡描述零API播种）；数据 `miscStore.economy`（world 作用域）；指令 `setEconomy({...})`；消费方 `marketActions.genShopItems`；提示词 `ECONOMY_RULE` |
| 🕰 时代演化（宇宙层慢变量） | `systems/eraModel.ts`（`netIntervention` 高±2/中±1/低±0.5 → `verdictOf` 定鼎·归墟·派生／`stepProgress` **单向不可回退**／`needsCriticalEvent` ≥80%派生临界事件／`planMerges`+`applyMerge` 保守合并需≥2公共词）；数据 `cosmosStore.eras`（**宇宙层**·任务世界跑不动这套慢变量）；接线 `App.applyEraUpdates`（万族演化 JSON 的 `eras` 字段）；提示词 `ERA_EVOLUTION_RULE` |
| 📒 账本三护栏（不移植整套记账） | `systems/ledgerCheck.ts`（`settlementDue` 周期门禁·⚠个人钱包变动不算重大事件／`checkClosure`+`checkAll` 四点闭环 Pass-Fail·任一Fail不给净值／`checkRecurringIncome` **「正文未写成交≠无收入」**）；`LEDGER_GUARD_HINT` 供产业/领地阶段拼接 |
| 👥 社交圈（关系图谱派生层·非新 store） | `systems/socialCircle.ts`（`detectCircles` 确定性标签传播·零API零存档／`canKnowAbout` **信息传播判定**：不同圈≤2跳·同圈≤3跳·超出即拒＝可判定防超距／`relevantCircles` 关键词命中近期文本才注入）；⚠ 好感虚拟边不算同圈（那是主角私人关系）；⚠ 同圈也必须受跳数约束——长链会被并成一个大圈，无条件放行会让防超距失效 |
| 乐园声望 | `systems/paradiseFame.ts` 的 `paradiseFame` 按竞技场排名、烙印等级、冒险团阶位和历次通关评级计算七档声望。`contractorBaseline` 给出契约者初始信任和尊重，`isRenowned` 判断知名度，`buildFameInjection` 为正文提供契约者视角的背景。 |
| ⚖ 四维声誉（本世界公共名声） | `systems/reputation.ts`（官方/民间/暗域/业界各6级·`applyRepute` 三护栏：**可见性闸门整批拒绝**／最多3维／一次一档；`dimForObserver` 不同圈子读不同维度；`checkCombos` 复合效应）；存 `playerStore.profile.repute`（**world 作用域**）；指令 `repute("维度","档名或±N","可见性依据")` 在 `systems/statusCommands.ts`；离世折算进 `继承要点.主角名声`（App.enterWorld）+ 回乐园兜底重置（playerVitals.reconcileHomeWorld）；提示词 `REPUTATION_RULE` |
| 🤝 势力外交八级 + 事件链闸门 | `systems/diplomacy.ts`（`canTransition` **跨≥2档必须有已完结事件链否则回落渐变1档**·例外直降只对降级有效；`CHAIN_TEMPLATES` **3阶段**版联姻/贸易/停战/宣战/背刺；`intervene` 玩家杠杆调解/挑拨/代行；`forceSettle` 离世按完成比例强制判定；`parseLegacyRelations` 老档自由文本迁移）；闸门挂在 `App.tsx`→`applyFactionShortCommands` 的 relations 分支（顺带修"AI只写两条其余被抹掉"）；注入 `buildDiplomacyInjection`；提示词 `DIPLOMACY_RULE` |
| 🧠 NPC 三层记忆 + 衰退 | `systems/memoryTiers.ts`（近期8→沉淀8→核心5；`planDecay` **前端机械算谁该动**·AI 只压文字；`reinterpretDirection` 四轴净变≥15 触发旧记忆重解读；`usesTieredMemory` **仅 paradise 作用域NPC**）；`characterStore.CharMemory.core?` 新增可选层（老档=空）；⚠ `buildMemoryInjection` **只给核心+最近3条**，沉淀层只在演化阶段用 |
| 🌍 世界事件生命周期（脉络/结算/派生） | `systems/worldEvent.ts`（`overflowIds` **背景≤3/区域≤3 分别计**／`latestChain` 老条目回退 desc／`pendingDerivations`+`buildDerivationInjection` 派生支线钩子／`serializeEventsForEvo(list, worldTime?)` 脉络只取近3节+可见性/⏰到期标注）；字段扩展在 `miscStore.WorldEvent`（`chain`/`settleCond`/`outcome`/`derivedAt`·全可选）；store `appendEventChain`(只追加)/`settleWorldEvent`(结算陈述并入脉络·**非hidden自动建 reveal 待显露**)/`markEventDerived`；指令 `newEvent/eventChain/settleEvent/setEvent/eventRevealed`；提示词 `WORLD_EVENT_LIFECYCLE_RULE`+`WORLD_EVENT_VISIBILITY_RULE`；维护 `App.tsx`→`reconcileWorldEvents()`(超配额标湮灭·**不物理删**)；派生钩子注入**任务演化阶段**(不绕过任务闸门)。⚠ **刻意不碰 worldSource**——那是 AI 每回合绝对赋值的单一权威口径，前端 += 会被覆盖 |
| 🌍 世界见闻 P2（任务世界的新闻/论坛·借鉴世界背面舆情层） | `systems/worldNews.ts`（`buildNewsCandidates` 候选=known/direct事件+trace表象+传闻told·**hidden连候选都进不来**·`parseNewsReply` 归一夹取——trace ref 的"新闻"硬降论坛+unofficial+claim≥mixed·news/forum各≤4）+`store/worldNewsStore.ts`(`drpg-worldnews`·快照≤8·带worldName读时过滤·进度类已注册saveManager)+提示词 `WORLD_NEWS_RULE`；调用 `App.refreshWorldNews`（featureKey='worldNews'·回退正文API·候选空不白花钱）；UI `ChannelPanel` 特殊页签 `'worldnews'`→`WorldNewsView`（模块级组件·手动刷新·⚙内嵌ApiRoutePicker·claim三档徽章·官方/小道chip·回帖`<details>`·≥6回合提示过期·每条「📣 让主角看到」=pushSceneNotice 走场外通报进下一回合正文）。⚠只读氛围层：绝不写回世界事实/认知/正文因果 |
| NPC 即时观测 | `systems/useNpcActions.ts` → `requestObservation` 检查角色和回合，`systems/npcObserve.ts` 过滤知情事件并检查回复。结果仅保存在当前会话的面板中。 |
| 🫥 事件可见性/暗流到期/显露递交 P1（借鉴 world-backstage） | 全在 `systems/worldEvent.ts`：①可见性 `visibility` hidden/trace/known/direct（缺省known＝老档不变）+`publicTrace` 表象+`knownBy` 秘闻名单——`narrativeEventView` 是唯一正文视图门（hidden→null·trace只给表象**连事件名都不给**·秘闻附知情边界），消费在 `promptInjections.buildWorldTimeInjection`（先过门再取近3条·hidden不占名额）与 `buildActiveEventInjection`；②暗流到期 `due`（世界时间串）+`isEventDue`（parseGameMinutes 比对·解析不出=不催）→演化序列化标 ⏰逼当轮 settleEvent 或展期；③显露递交 `reveal{state:pending/delivered/shelved,attempts}`——`buildRevealInjection`「镜头外已落幕」块（≤2条·情境合适才带出），回合末 `App.runPostNarrativePhases` 同步段 `planRevealReconcile`（`revealAcked`=事件名整体或表象任意连续6字窗命中；没接住 attempts+1；**满3次且非direct→shelved**·direct永不过期），AI 侧 `eventRevealed("W_x")` 兜底；UI 徽章 `MiscPanel` events 页（`VIS_META` 四档+⏰/⏳+📬🔔🗄）。⚠面板是玩家上帝视角照常全显示，可见性只管正文注入 |
| 📢 传闻流变（真相/流传/偏差三分） | `systems/rumor.ts`（`isDue` 时效闸门·解析不出回落 8 回合兜底／`compressRumor` 阈值3／`pruneRumors` 上限5／`shouldPromote` 文化烙印升格／`seedRumorsFromWorldCard` 从 plotDrift+priorLegacy **零API播种**）；数据 `miscStore.rumors`（哑 reducer·`appendRumorNode` **只 append 新 seq**）；指令 `miscParser` 的 `addRumor/rumonNode/setRumor/deleteRumor`（domain:'world'）；提示词 `RUMOR_EVOLUTION_RULE`；机械维护 `App.tsx`→`reconcileRumors()`（杂项演化后）；⚠ **正文注入 `buildRumorInjection` 只给 told、绝不给 truth/drift**（有单测守卫），门槛=影响力≥局部焦点 |
| 🚪 角色动向提示（谁可能回来/谁刚走） | `systems/castHint.ts`（`decideCastHint` 确定性 12% 概率·理由语料**按 npcTag 分流**土著只能写世界内生活理由；`buildCastHintInjection` 排注入链最末）；字段 `NpcAuto.readyToEnter/enterReason/exitReason`；置位在 `npcAutonomy.runNpcAutonomy` 末尾(对全部 eligible 每轮重算)+`applyEntryResult` 的 exits 循环(`pickExitReason`) |
| 角色创建与模板 | `components/CharacterCreation.tsx` 管理草稿、确认和返回位置，`components/creation/` 放各区域界面。难度、六维预算、旧模板兼容与开局数据转换在 `systems/characterCreation.ts` |
| 开局生成与建档 | `systems/creationActions.ts` 管确认创角、上局归档与开局重试。`creationGeneration.ts` 请求物品和随行人物预览，`creationSession.ts` 的 `prepareCreation` 校验数据、准备开场白并返回初始化方法。`saveManager.ts` 在对话切换成功后才清理旧角色。 |
| 回合管理 | `systems/turnManager.ts` 管理操作互斥、生成与中止、关键结算、未完成回合记录。App 通过 `useSyncExternalStore` 订阅，`sendMessage` 与 `sendAction` 分别处理入口和具体行动。普通正文、流式和恢复共用生成控制器。 |
| 存档管理 | `systems/useTurnSaves.ts` 连接 React 与 `turnSaves.ts`。发送前调用 `beforeTurn`，回退前调用 `beforeUndo`，换档前调用 `beforeChange`，另存时调用 `beforeManual`。`turnAutoSave.ts` 复用同一次写入，`turnSaveFailure.ts` 校验刷新后的失败标记。 |
| 异常恢复 | `systems/saveManager.ts` 负责读写存档。`webRestore.ts`、`webChatStorage.ts` 管理网页版读档撤销日志和对话提交。`bootstrap.ts` 在导入游戏状态前恢复。`resumeFlag.stageReplay` 仅在读档成功后激活重发或重算。 |
| 确认开局 / 进入世界 | `systems/creationActions.ts` 组织旧进度清理、建档和首轮正文。`systems/worldManagement.ts` 管理世界选择与切换，`App.tsx` 负责界面接入。 |
| 世界选择（AI 生成乐园） | `components/WorldSelector.tsx`（`generate(mode,override?)`：批量出全部 Roll / 每张卡 ✨ 单独生成累加）；`worldGenPrompt.ts` |
| 世界详情库（工坊档案→卡片生成/正文注入） | `systems/worldDetail.ts`（`fetchWorldDetailsFor`/`ensureWorldDetailFor`/`buildWorldDetailInjection`·三层覆盖 本地修订>全局修订>内置分片）；**分层注入引擎** `systems/worldDetailInject.ts`（分节/词条打分/阶段门控/预算常量）；切片插件 `vite.config.ts` `buildWorldDetailShards`；注入点 `WorldSelector.generate` + `systems/narrativePipeline.ts` callApi 世界志旁（正文=layered 传 ctxText·细纲=full）|
| 世界资料库面板（浏览/编辑/提交审核/全局生效） | `components/WorldDetailLibPanel.tsx`；本地修订 `store/worldEditStore.ts`(`drpg-worldedit`)；提交/审核 API `systems/worldDetailShare.ts`；服务端 `multiplayer-worker/src/worldDetail.js`（D1·管理员=工坊 adminKey）|
| 设置页路由（哪个子面板） | `components/SettingsPanel.tsx`（大路由）|
| 变量管理页（演化功能中心启动台） | `components/VariableManager.tsx` |
| 全局配置导出/导入（全部功能预设·世界书·API 一键备份迁移） | `systems/configExport.ts`；UI 在 `components/VariableManager.tsx` 底部 `ConfigBackupBar`（变量管理页最下方「配置备份·迁移」）|
| 顶部状态栏 / 双时间显示 | `components/StatusBar.tsx` |
| 代码注入的"铁则"提示词常量 | 大部分 `src/promptRules.ts`，少数 `App.tsx` 顶部（见 §4）|

---

## 2. App.tsx 与回合相关模块

> 按关注点分组。旧行号仅供参考，建议按函数名搜索。

**发送 / 正文 / 编排**
- `sendMessage` / `sendAction` / `stopGeneration` / `systems/progressActions.ts` 中的 `restorePreviousTurn` 通过回合管理器协调发送、停止和恢复。行动前的回退点由 `systems/turnSaves.ts` 的 `beforeTurn` 保存。
- `systems/narrativePipeline.ts` 的 `callApi` 组织历史、召回和结构化档案。`buildNarrativePreset` 组合预设，`sendNarrativeRequest` 处理接口切换，`readNarrativeReply` 读取流式和普通回复。
- `systems/narrativePublication.ts` 中的 `publishNarrative` 校验目标楼层，在同一事务内完成 `finalizeNarrative` 和 `planning.commit`，再启动演化。分头行动草稿仅调用 `displayNarrative` 做展示处理。
- 每条回复在 `runStateTransaction` 中做同步更新。先在事务外等待接口并核对归属，再写入数据。不可跨 `await` 持有检查点，避免撤销并发阶段已完成的更改。新增写入域需登记 store，采用不可变更新。模块级缓冲用 `onStateRollback` 恢复，外发和提示用 `onStateCommit` 延后。
- 事务失败会阻止依赖该批的对账和本轮自动存档。回合外助战等操作通过 `bindBackgroundSave` 共享存档锁。存储适配器后续的异步写盘错误仍由原存储队列和存档重试处理。
- `runPostNarrativePhases` 绑定各阶段的实现。`coordinateTurn` 负责跟踪正式回复、回退点与结算状态。`planPostNarrativePhases` 选择任务，`runPostNarrativePipeline` 按依赖执行。所有关键阶段结束后才运行 `finishEvolution` 并触发存档。
- `usePovRounds` 连接房间事件与 `createPovRounds`。联机收稿、轮次校验和去重由后者处理。
- `systems/narrativeViews.ts` 统一 `buildPresetMessages`、`renderInput` 和 `historyView`，`systems/narrativeRegex.ts` 逐条处理正则异常。

**物品阶段**
- `systems/inventoryEvolution.ts` → `runItemManagementPhaseCore` / `runItemManagementPhase`。手动入口为 `App.tsx` → `triggerItemPhaseManually`。
- `systems/inventoryEvolution.ts` → `runMergedAuditPhase` 合并物品和主角的对账请求。
- `runEnhanceFinalizePhase` / `enhanceBanter` — 装备强化：停止强化收尾刷装备(每+4级+1词缀,纯AI,按 growthCoef 品级×评分缩放) / 点立绘吐槽(分阶段×性别语气)；grep 函数名定位

**主角阶段**
- `systems/playerEvolution.ts` → `runPlayerEvolutionPhaseCore` / `runPlayerEvolutionPhase`
- `systems/statusCommands.ts` → `applyPlayerProfileCommands` 解析 `add("B1",{列})` 和 `character.B1.*` 短指令。

**自动演化调度**

- `systems/automaticEvolution.ts` 为单次正式结算创建独立上下文，合并模块和全局间隔。`systems/evolutionSchedule.ts` 在五类处理器与综合对账之间共享模型任务额度。手动重算不走自动额度。
- `systems/settledEvolution.ts` 核对本次正文、收据与实际流水。上一分支同回合的记录不得参与。`systems/petEvolution.ts` 按名字、角色编号、命令、参战与限时状态筛选宠物。
- `store/turnInsightStore.ts` 按回合保存演化计数和最近提交回合，`components/EvolutionUsage.tsx` 显示消耗和未执行的模块。
- `scripts/verify-evolution-budget.cjs` 用本地模拟回复验证简单收付、限额、回退、调度间隔、多人同场与远程联系。

**NPC 阶段**（策略 B 为主）

- `systems/npcPresence.ts` 对照正文与当前档案校验登退场。`systems/npcBatch.ts` 为可合并的在场人物组批，逐个检查返回编号和标签，整批通过后提交。
- `systems/npcEvolution.ts` → `runNpcPipelineB` 先做 `runEntryJudgment`，再执行 `runNpcFocusEvolution`。`backfillNpcStarterKits` 完成后才允许本轮存档。
- `systems/npcEvolution.ts` → `runNpcEvolutionPhaseCoreA` 合并更新，`runNpcEvolutionPhase` 处理策略和频率。
- `systems/useNpcActions.ts` → `triggerNpcUpdateManually` 选择手动更新的单个 NPC 或宠物。`observeNpc` 管理即时观测和面板缓存。
- `systems/npcShortCommands.ts` → `createNpcShortCommands` 解析 `character.<id>.*`、`cr.`、`hp.` 和 `ap.` 等指令。
- `systems/npcEvolutionPrompts.ts` → `buildNpcPhaseSystemPrompt` / `buildEntryPhaseSystemPrompt` 生成请求。`systems/evolutionWorldLore.ts` 提供当前世界资料和强度上限。
- `systems/npcEvolutionHelpers.ts` → `npcChatCompletion` / `buildNpcVars` / `serializeNpcSnapshot`。`systems/evolutionRequest.ts` → `evolutionReply` / `parseEntryJson` 在读取正式结果前排除推演。

**限时状态**由 `systems/statusCommands.ts` 的 `applyTimedStatusCommands` 写入，`expireStatuses` 在回合开始时检查到期状态。

**势力更新**见 `systems/factionEvolution.ts` 中的 `runFactionEvolutionPhase`、`runFactionWorldJudgment`、`runFactionFocusEvolution` 和 `runFactionStrategyA`。

**领地、冒险团和万族**由 `systems/groupEvolution.ts` 的 `runTerritoryEvolutionPhase`、`runTeamEvolutionPhase`、`runCosmosEvolutionPhase` 发起请求。万族初始化、时代变更和实体合并见 `systems/cosmosEvolution.ts`。

**杂项、任务与记忆压缩**分别见 `systems/worldEvolution.ts` → `runMiscEvolutionPhase`、`systems/questEvolution.ts` → `runQuestEvolutionPhase` 和 `systems/memoryCompression.ts` → `runMemoryCompressionPhase`。

**剧情记忆**通过 `systems/narrativeRecall.ts` 在正文前选择资料。`systems/storyMemory/actions.ts` 在关键结算后、自动存档前写入当轮记录。手动补生成与重新生成复用同一个总结管理器。

**生图**见 `systems/imageGeneration.ts` 的 `runPortraitPhase`、`runEquipImagePhase` 和 `runStoryImagePhase`。

**频道与临时队伍**由 `systems/socialChannel.ts` 和 `systems/socialContacts.ts` 处理。

**系统商店**见 `systems/marketActions.ts` 的 `genShopItems`、`genSellQuotes` 和 `solicitQuotes`。

**私信和交易**分别见 `systems/socialMessages.ts`、`systems/socialDeals.ts`。

**好友和故友建档**见 `systems/socialContacts.ts`。

**六维生成和正文面板**见 `systems/narrativeVitals.ts` 的 `applyNarrativeAttrs`、`applyNarrativeVitals`、`applyNarrativeNpcVitals`、`autoGenMissingAttrs` 和 `reconcileScenePresence`。
> 另有 `reconcilePlayerVitals` / `isHomeWorld` / `reconcileHomeWorld`（回归乐园一致性兜底）—— grep 函数名定位（可能为 const 箭头或在别处）。

**回合洞察**见 `systems/captureTurnSnapshot.ts`。近期正文收集见 `systems/recentNarrative.ts`。

**创建 / 世界**　`confirmCreation`、`systems/worldEntry.ts` → `enterWorld`。新增创角字段时同步检查 `createDraft`、`resolveCreation`、`CreationSummary`、模板兼容和建档测试。表单与预览不写入游戏进度。

---

## 3. systems/（纯逻辑，无 React）

| 文件 | 关键导出 / 职责 |
|---|---|
| `stateParser.ts` | **指令解析中枢**。`lenientJsonParse`(裸键容错)、`parseAllStateUpdates`、`applyItemCommands`(物品/货币/装备，含 destroyItem 自动卸下、equip fallback、`setNpcOwnerResolver`)、`parseAllCharCommands`/`applyCharacterCommands`(技能/天赋/称号/副职业/成就/记忆)、`parseAllNpcCommands`/`applyNpcCommands`(add/de)、`parseAllFactionCommands`/`applyFactionCommands`、`applyTerritoryCommands`、`applyTeamCommands`、`isEquippable`、`CATEGORY_MAP` |
| `derivedStats.ts` | `computeDerived`(物/法 ATK/DEF)、`computeMaxHp`/`computeMaxEp`(=Σ六维×系数表,默认 体×20/智×15)、`VitalRatio`{hp,ep 系数表}/`ratioOf`/`hpCoefOf`/`epCoefOf`/`vitalFormula`(主角·NPC 自定义多属性系数表,缺省回退默认·兼容旧扁平字段)、`effectiveResource`、`lvFromRealm`/`realmFromLevel`、`TIERS`/`normalizeTier`、`gear/abilityMaxHp/EpBonus` |
| `attrBonus.ts` | `ATTR_KEYS`/`ATTR_LABEL`、`parseAttrBonus`(从 effect 文本抽属性加成)、`effectiveAttrs`、`computeAttrBreakdown` |
| `diceEngine.ts` | 确定性判定：`resolve`、各 `*Mod`(属性/技能/天赋/好感/装备/强度差)、`rollExpr`、`buildCheckResultBlock`、难度/强度表 |
| `enhanceEngine.ts` | 装备强化确定性逻辑：`resolveEnhance`(摇率/爆装/降级/保底)、`enhanceCost`(品级×评分×老板)、`scoreCostMul`/`growthCoef`、`stageFromLevel`、`DEFAULT_BOSSES`/`DEFAULT_TABLES`、`enhanceFxClass`/`isEnhanceable` |
| `enhanceBosses.ts` | 老板分阶段立绘清单：`loadBossManifest`/`pickStagePortrait`(读 public/enhance-bosses/manifest.json，中文路径 encode，空阶段就近回退) |
| `theaterTemplates.ts` | 🎭 小剧场花样模板（可单测）。`BUILTIN_TEMPLATES`(15 条·每条=花样名 + **一句具体写法指导**，比原先只有风格词更能指挥模型)、`buildBuiltinTemplates`、`pickTemplates`(只从启用的抽·不重复·**全禁用/空→回退内置全集**，rand 可注入便于单测)、`buildTheaterStyleBlock`(注入块·声明优先于上面任何风格清单) |
| `proposalCard.ts` | 提案卡协议（可单测）。`parseProposals`(从 AI 回复剥 `<proposal kind="quest\|thread\|almanac" ref="可选id">{JSON}</proposal>`·走 lenientJsonParse·认不出的整块丢弃)、`stripProposalsForApi`(**历史消息喂回 AI 前必调**·卡片换占位符，否则模型照抄自己上一轮的旧卡片)、`applyProposal`(**唯一写库入口**·只应由玩家点击触发·复用各 store 既有 action)、`proposalLines`(卡面字段行)、`buildAdvisorContext`(存档现状清单·逐条带 id 供 `ref` 精确引用) |
| `calendar.ts` | 世界历纯逻辑（可单测）。`extractMonthDay`(**从 `miscStore.worldTime` 正则抠「今天」·零 API**——参考插件要额外调一次 AI 猜日期，本项目双时间本就每回合维护，抠不出就返回 null 走降级)、`dayOfYear`/`monthDayFromDoy`(月日↔年内序号·固定含闰日共 366·只为可比较可环绕，不代表世界用公历)、`itemCoversDoy`(多日节日跨年环绕)、`daysFrom`(未来七天格)、`upcoming`(窗口内到期+长假进行中记 0)、`visibleIn`(本世界专属+跨世界)、`dateLabel`/`sortByDate`/`TYPE_META` |
| `storyStrip.ts` | 楼层信息条取数层（纯转换·可单测）。`pickThreads`(storyThreads→未回收线头；剔除已回收/已废弃，账龄口径**直接复用** `plotThreads.collectStaleThreads`——条上标⚠的正是本回合注入 AI 的催收清单；催收项置顶、其余保持表内顺序)、`pickQuests`(miscStore.tasks→进行中任务；主线置顶，当前环优先按 `currentRing` 对齐 idx、否则取第一个 `status==='active'`)、`weatherGlyph`(自由中文天气串→emoji·包含匹配+占位兜底)。**零 API、零新增 store**，只把既有数据变现 |
| `equipCraft.ts` | 装备工艺确定性引擎（与强化的赌等级**正交**：强化赌等级、工艺改词条）。`potentialMax`/`potentialLeft`(锻造潜力·随品级递增·耗尽封盘·品级进阶会抬高上限)、`canCraft`(门禁)、`resolveCraft`(摇结果+拍板全部数值·rand 可注入便于单测)、`craftPatch`(落库补丁)、`craftCost`/`planCraftPayment`(锚 gradeMidPark)、`sanitizeProcess`+`riskPricing`(**自创工艺平衡阀**：参数夹取＋净得利越高自动越贵)、`BUILTIN_PROCESSES`(潜能锻打/精髓灌注/虚空腐蚀)、`isPreviewMode`(单结果=确定性走预览确认·多结果=赌博即时结算)、精髓 `affixName`/`canInfuse` |
| `diceJudge.ts` | AI 裁判：`aiJudge`、`aiSuggest`(✨建议属性难度)、`buildJudgeBlock` |
| `imageGen.ts` | `generateImage(service,opts)`(NAI ZIP解码/OpenAI/Comfy轮询/`genChatImg` 多模态Chat出图·`opts.refImages` 参考图仅 chatimg 线用)、`buildPortraitPrompt`/`buildEquipPrompt`、`shrinkDataUrl` |
| `comic.ts` / `comicDb.ts` | 漫画工坊：`generateComic`(楼层→`toProse`清洗+角色roster→分镜JSON `zs_comic_v1`→并发错峰绘画·单页失败不拖累·成功页即落库)、`retryMissingPages`/`redrawPage`(复用存储的 finalPrompt)、`parseComicPlan`(lenientJsonParse+夹取)；comicDb=IndexedDB `drpg-comics`(batches+pages·库房性质·不进存档快照) |
| `imageTags.ts` | 列19 danbooru tags：`genPortraitTags`/`genEquipTags`、`tagsLlmReady`/`isTagService` |
| `imageDb.ts` / `imageSync.ts` | 图片存 IndexedDB `drpg-images`：`putImg`/`getAllImg`/`bulkPutImg`/`clearAllImg`；`imageSync` 订阅 store 镜像 + `hydrateImages`/`snapshotImages` |
| `novelVec.ts` | 向量资料库运行时：`loadNovelIndex`/`retrieveNovel`/`searchAll`/`embedQuery`/`novelVecStatus`（多源 novel+worldbook，IndexedDB `drpg-novelvec` v2） |
| `storyMemory/storyIndex.ts` | 在本地为五类资料排序，按配置请求一次模型选取并验证编号 |
| `storyMemory/storyCatalog.ts`、`contextBuilder.ts` | 从当前存档生成目录，重新读取明细，去重并限制上下文长度 |
| `setBonus.ts` | **套装加成单一口径**（宝石套装 `gemSets` + 锻造套装 `equipSets` 的"取两边+合并"）：`setAttrEntries`(六维→合成装备条目)/`setPassive`(战斗被动)/`setDetailLines`(逐套详情行)。**消费方一律走这里**——PlayerSidebar / combatEngine.buildCombatant / structuredRecall / NpcDetail；各写各的时代漏抄过两次（正文注入漏六维+详情、NpcDetail 漏六维） |
| `relationGraph.ts` | 🕸 关系图谱数据层（纯函数·`relationGraph.test.ts` 17 例）：`buildRelationGraph`(解析列13扁平串·C编号与姓名两种写法都认·认不出留 ghost 节点·`|好感|≥60` 连虚拟边)/`egoSubgraph`(N跳邻域·保留入选点彼此的边)/`layoutRelationGraph`(确定性 Fruchterman-Reingold·种子来自节点id集合→两次打开不跳位·`centerId` 钉中心)/`classifyRelation`(关键词归六类·顺序即优先级)/`tierColor` |
| `npcLifeStory.ts` | 📖 成长小传手动补写/重写：`generateLifeStory`(走 `resolveApiChain('npc')`)/`extractLifeStory`(取 `<小传>` 块·AI 没包块时退回裸文本) |
| `miscParser.ts` | 杂项指令：`applyMiscCommands`(总结/双时间/天气/世界大事/`T_`任务)、`extractTurnSummaries` |
| `gameClock.ts` | 游戏时间：`parseGameMinutes`/`parseDurationMinutes`/`parseDurationTurns`/`fmtMinutes` |
| `equipSlots.ts` | `SLOT_DEFS`、`normalizeEquipSlot`/`pickEquipSlot`/`resolveEquipSlot`/`slotAcceptsCategory` |
| `dispatchEngine.ts` | 派遣引擎（零 token）：`rollOfferBoard`(语料库播种造委托·阶梯难度)/`estimateDispatch`(战力·原型匹配·疲劳·**队内宿敌盟友**·团阶 → 0~100 分+逐项拆解)/`settleDispatch`(**纯函数**·评级 E~SSS·伤亡/疲劳/战利品/货币)/`runDispatchTick`(每回合心跳·**到点才封存账本**)/`ensureBoard`/`launchDispatch`/`memberBlockReason`。⚠ 货币按阶位门槛（≤三阶乐园币 / ≥四阶魂币）；战利品与陨落复用轨道A 的 `autoGearFull` 上限与 `npcAutonomyDeath` 开关，不另开后门 |
| `dispatchReport.ts` | 派遣战报：`generateDispatchReport`(仅对**已封存**记录有效)/`buildLedgerBrief`/`fallbackReport`。走 `resolveApiChain('dispatch')`，一次派遣一次调用（不是每回合阶段） |
| `dispatchGen.ts` | 委托板 AI 生成（**手动·唯一触发点是面板按钮**）：`generateDispatchBoard(turn)` 读主角+团+每个成员档案出委托，每条带一件**字段填满的奖励物品**；`gradeForTier` 按委托阶位定奖励品级（吃世界阶上限表，前端锁死后喂 AI）。联网＝`dispatchWebSearch` 开时给 `extra:{tools:[{google_search:{}}]}`。⚠ 生成的板 `boardSource='ai'`，`ensureBoard` 见到就让开，**永不自动换批** |
| `dispatchPrompts.ts` | `DISPATCH_GEN_RULE` 和 `DISPATCH_REPORT_RULE` 由提示词注册表与派遣生成模块共同引用，单独定义以避免循环依赖。 |
| `codexIndex.ts` | 悬浮图鉴词典：`getCodexIndex`(**惰性重建·store 切片引用比对·version 单调自增**)/`scanEntities`(首字快筛+最长匹配+seen 只标首次)/`usableName`(停用词·≥2字·拒 id 形态)/`lookupCodex`(只查不重建)。⚠ 零订阅、位置保持匹配（不做 normName 归一） |
| `lunhuiChars.ts` | 轮回 wiki 人物库加载器（`loadLunhuiCharacters` 模块级缓存·2.2MB 只拉一次）+ `parseLunhuiChar`(前言区/首段/别名)/`stripMd`。小剧场取材与悬浮图鉴 wiki 层共用 |
| `channelTrade.ts` | 频道交易：`buyFromListing`/`postWantToBuy`/`postSellItem`/`acceptQuote`/`isBuyable` |
| `worldLib.ts` | 世界库解析/抽样（纯函数）：`parseWorldLib`(五格式,从 WorldSelector 抽出)/`sampleWorldPoolText`(按「选择N阶世界」+「休闲世界」条目每阶随机抽世界名→频道副本取材注入) |
| `channelFlavor.ts` | 频道发帖动机抽签（借鉴Zsd论坛）：`CHANNEL_MOTIVES` 每频道动机池 + `buildMotiveDraw`(每次刷新随机抽N注入) |
| `channelBuzz.ts` | 📡 <广场舆论> 回注：`buildChannelBuzzInjection`(抽热度top-N的AI帖给正文当舆论氛围·双护栏·`injectBuzzCount`门控·排除system/speak/byPlayer) |
| `arenaReport.ts` | 📣 战报卡（借鉴Zsd）：`buildBattleReport`(从BattleState提取回合/最痛/MVP/险胜)/`formatBattleReportContent`/`reportBaseHeat`；App 侧 `postBattleReportToChannel`+`solicitSpectatorChatter`(围观议论)，钩在竞技场结算+讨伐BOSS胜利 |
| `dmTrade.ts` | 私信结算：`settleDmDeal`(确定性转账，对方收物入其NPC储存)/`dealSummary` |
| `apiChat.ts` | `apiChatFallback(chain,messages,opts)` 多接口轮流+失败切换；多 Key 轮换 `orderedKeys`/`markKeyGood`/`markKeyBad`/`isKeyRotatableStatus`(401/403/429 换 Key 重试同接口·429冷却60s/401冷却5min·仅内存) |
| `apiUrl.ts` | 地址归一化+参数排除+**三协议层**（纯函数·有测试）：`chatCompletionsUrl`/`modelsListUrl`/`normalizeApiBase`(#字面量·剥误粘后缀·⚠缺/v1 绝不静默补)/`endsWithVersionSegment`/`maskApiKey`/`applyOmitParams`+`OMITTABLE_PARAMS`(⚠stream 永不可排·非破坏式)；P1：`protocolOf`/`keysOf`(多Key拆分·⚠/api/gw/ 整串不拆)/`chatUrlFor`(按协议预览)/`buildProtocolRequest`(anthropic=x-api-key+直连头+system提级+max_tokens必填回填+交替合并；gemini=x-goog-api-key头+contents/parts+generationConfig+data:图片→inlineData·model进URL)/`extractStreamDelta`/`extractStreamReasoning`/`extractOnceContent`(三协议流/一次性解析)/`modelsFetchArgs`(拉模型 url+headers·取首Key) |
| `apiThrottle.ts` | `acquireApiSlot`(并发+最小间隔限流) |
| `rosterGate.ts` | 名单预筛 Gate 通用件(借鉴SoulLink)：`runRosterGate`(max_tokens1024+temp0.1+最快返回·失败即 ok:false 调用方必须fail-open全跑)/`parseRosterGateReply`(名单归一化求交·名单外忽略留rawNames审计)/`localNameScan`(零API名扫描)/`extractFirstJsonBlock`(通用抠JSON·npcRefine 也用)；判定标准由调用方传(如 `NPC_EVO_GATE_RULE`)；NPC演化预筛用之，来讯意图等同构判定可复用 |
| `mindflow.ts` | 🫀 逐角色心流独白(借鉴SoulLink·默认关)：`runMindflowBatch`(每位在场目标一次独立小调用·只见自己瘦档案=信息盲区物理隔离·`pickMindflowTargets` 复用 castBrief 排序只留在场)/`sanitizeMindflowReply`(污染检测·<state>/状态栏即废)/`buildMindflowBlock`(导演注六条执行规则)；App: `startMindflowForTurn`(narrativePlanning.ts 起跑·与检定/细纲等待窗口并行)+narrativeContext.ts 收割(20s race·fail-open·task/narrateOnly 不吃·消费即清)；槽 `npcMindflow` 回退 npc 链；`NPC_MINDFLOW_RULE` 进预设中心 |
| `npcRefine.ts` | ✨ NPC 档案精编(借鉴SoulLink·预览确认才落库)：`generateNpcRefine`(只整理 deedLog+relations·走 npc 链)/`parseRefineReply`(⚠防清档:原有非空结果为空即抛·防膨胀:条数>2倍+4即抛)/`applyNpcRefine`(全量替换+同步旧 deeds 字符串·relations 空则保留原文)；⚠绝不碰数值/私密extra/三层记忆；UI=NpcDetail 经历栏 `RefineBox`(动态 import) |
| `chatDb.ts` | 对话 IndexedDB `drpg-chat`：`loadAll`/`putChanged`(增量)/`replaceAll`/`clearAll` |
| `saveDb.ts` / `saveManager.ts` | 多存档 IndexedDB `drpg-archive`：`saveSlot`/`loadSlot`/`newGame`/`autoSaveSlot`/`clearProgress` |
| `wbDb.ts` | 世界书条目 IndexedDB 存储 |
| `configExport.ts` | 全局配置导出/导入：`buildGlobalConfig`/`downloadGlobalConfig`/`importGlobalConfig`。白名单提取 15 个配置 store 的 `settings`+`*Api`+`*UseSharedApi`（剔运行时数据，世界书只导非 builtin），导入用 zustand `setState` 浅合并不污染游戏进度、无需 reload。**仅配置不含存档** |
| `combat.ts` | 旧战斗 `rollDamage`/`power`（大多未用） |

---

## 4. "代码注入铁则"提示词常量（**改即生效、无需重导预设**）

各 `run*Phase` 拼完导入预设后**追加**这些硬编码规则。改提示词规则**优先改这里**（对当前存档即时生效）：

`NPC_SELF_NARRATION_RULE`/`NPC_LIFE_STORY_RULE`(门控生成一次·前者第一人称自述、后者成长小传；均已进预设中心可玩家改) · `NARRATIVE_FIRST_RULE`(逐条参照正文) · `BUFF_AS_STATUS_RULE` · `SUBPROF_RULE` · `NPC_AGE_RULE` · `FACTION_WORLD_RULE` / `FACTION_FULL_FORMAT_RULE` / `FACTION_HOME_EXIT_RULE` · `ITEM_FIXED_FORMAT_RULE` / `ITEM_EXACT_REF_RULE` · `EVO_EXACT_REF_RULE` · `TALENT_NO_CAP_RULE` · `SKILL_TIER_RULE` · `IMAGE_TAGS_RULE` · `MISC_HOME_TIME_RULE` · `CHANNEL_AUTHOR_INFO_RULE` · `CHANNEL_WORLD_POOL_RULE`(频道副本取材:世界库按阶抽样世界名,`${world_pool}` 占位由 `systems/worldLib.sampleWorldPoolText` 填) · `CHANNEL_ANTI_SLOP_RULE`(频道防劣化七条·借鉴Zsd论坛) · `WORLD_PAPER_RULE`(📰本世界日报·候选清单唯一素材+往期头条防重) · `SPECTATOR_CHATTER_RULE`(📣战报围观议论·阵营感) · `MERGED_AUDIT_SYSTEM`/`MERGED_AUDIT_PROMPT`
> **大部分常量已抽到 `src/promptRules.ts`（集中维护，改提示词来这里），少数仍在 App.tsx 顶部。grep 常量名即可跨文件定位。**

---

## 5. store/（Zustand + persist，localStorage 持久化）

| store | persist key | 职责 / 关键 action |
|---|---|---|
| `gameStore.ts` | `drpg-save` | 玩家 hp/mp/atk/def、副本/战斗。**手写持久化、无 rehydrate**（读档靠 reload）|
| `settingsStore.ts` | `drpg-settings` | API/世界书/文本预设/正则/`apiLibrary`/`apiRoutes`/`resolveApiChain`/`storyConfig`/`nmApi`/`customOpening` |
| `itemStore.ts` | `drpg-items` | 背包/4种货币/物品预设。`addItem`(可堆叠类累加)、`dedupeByName`、`isStackableCat`。图片经 partialize 排除 |
| `playerStore.ts` | `drpg-player-evo` | 主角演化预设/独立API/`profile`(身份档案)/`achievements` |
| `npcStore.ts` | `drpg-npc` | NPC 档案/持有物/场景/调度。`setFriend`/`createArchivedContractor`/`createPartyMember`/`dedupeNpcItems`/`absorbOrphans`/`hardRemoveNpc` |
| `npcEvoStore.ts` | `drpg-npc-evo` | NPC 演化预设/API/策略A·B/`scheduling`(并发/配额/好友数)；`buildNpcSystemPrompt`/`buildEntrySystemPrompt`/`smartFilterEntries` |
| `factionStore.ts` | `drpg-faction` | 势力档案 `FactionRecord`（`inCurrentWorld`）|
| `factionEvoStore.ts` | `drpg-faction-evo` | 势力演化设置/API |
| `adventureTeamStore.ts` | `drpg-team` | 冒险团（数据+设置+API 合一）。注意成员是 `upsertMember` 不是 addTeamMember。**派遣**也住这里：`dispatchBoard`/`dispatchActive`/`dispatchHistory`/`fatigue`/`injury` + `dispatchApi`/`dispatchReportAuto`；⚠ 全是哑 reducer，算账在 `systems/dispatchEngine.ts`（这样 `npcAutonomy` 能 import 本 store 做分流过滤而不成环） |
| `territoryStore.ts` | `drpg-territory` | 领地（数据+设置+API 合一）|
| `cosmosStore.ts` | `drpg-cosmos` | 万族演化 |
| `characterStore.ts` | `drpg-characters` | 技能/天赋/称号/副职业/记忆（B1+Cx 共用）。`mergeKeepRich`(空字段保旧)、`nameEq`(归一化匹配)、`SKILL_TIER_*`/`normSkillTier`、`removeCharacter`/`purgeNpcCharacters` |
| `memoryStore.ts` | `drpg-memory` | 生平压缩设置+提示词+API |

## §酒馆美化适配（渲染层 2026-08-07，详见 FEATURES 同名节）
| 位置 | 内容 |
| --- | --- |
| `systems/htmlSanitize.ts` | `sanitizeHtmlBlock`(DOMPurify 白名单+外链媒体 hook) / `extractStyleBlocks` / `renderScopedStyles` / `scopeCss`(手写 CSS 作用域化·body/:root→容器；⚠**落到容器自身的规则过 `stripContainerLayoutDecls`** 剥掉 display/flex/grid/align/justify/columns/宽高/position 等页面级排版声明——美化卡按独立页面写的 `body{display:flex;align-items:center;height:100vh}` 否则会把整楼正文摊成横向一列列，2026-08-08 修；容器**内部**元素的 flex 不受影响) / `extractHtmlFences`(```html 围栏→前端卡) |
| `systems/narrativeHtml.ts` | `toHtml`：style 抽取→`wrapSettlementBlocks`(HTML 块按深度整块吃+消毒·块内 \n 拼接)→作用域化还原；`toHtmlWithImagesCached` 签名含 extTok（⚠sig 分隔符是 \x01 控制字符，肉眼不可见） |
| `systems/stateApply.ts` | `splitThinkStream`(流式思维链二分) / `extractLeakedThinking`(结算抽取·严格镜像 stripLeakedThinking 口径) / `streamVisibleNarrative`(旧接口=只取 visible) |
| `components/CustomCssStyle.tsx` | 全局自定义 CSS 注入器：自订阅 `customCss`，维护 `#drpg-custom-css`；scope=chat 过 scopeCss('#chat')；App 主返回+设置早退分支都挂（CodexHover 同款教训） |
| `components/HtmlSandbox.tsx` | 前端卡 sandbox iframe（模块级 memo·postMessage 高度自适应·allow-scripts 无 same-origin） |
| `App.tsx` | `ChatMessage.think`；MessageRow：`.mes/.mes_block/.mes_text/.last_mes/is_user` 别名 + `mes_reasoning_*` 折叠块 + fenceSplit(useMemo)；流式 `flushStreamUi` 按 `thinkDisplay` 分流；两处结算点抓 `leakedThink`；消息滚动容器 `id="chat"` |
| `store/settingsStore.ts` | 新字段 `thinkDisplay` / `htmlExternalMedia` / `customCss` / `renderHtmlSandbox`（+setters） |
| `index.css` | `:root` 里 `--SmartTheme*`→`--c-*` 映射；`.mes_reasoning_*` 默认样式（尾部） |
| `SettingsPanel.tsx` | TextApiSection：思维链显示三态（隐藏/折叠/展开）；外观区顶部：自定义 CSS 编辑框+导入 ST 主题 .json/.css+外链媒体开关+前端卡开关 |
| `miscStore.ts` | `drpg-misc` | 杂项(任务数据/总结/`narrativeFacts`/双时间/天气)+预设+API；另挂任务演化的 `settings.questEnabled`+`questApi`/`questUseSharedApi`（独立阶段，merge 迁移旧档继承 enabled）。`addNarrativeFacts` |
| `imageGenStore.ts` | `drpg-image-gen` | 生图服务/用途/模板/自动开关；服务含 `chatimg`(多模态Chat出图·nano-banana系) |
| `comicStore.ts` | `drpg-comic` | 漫画工坊设置（服务/页数/尺寸/语言/参考图/送审软化/错峰间隔）；`useComicJob`=运行时任务进度（不持久化）|
| `channelStore.ts` | `drpg-channel` | 公共频道（数据+设置+API+预设）|
| `dmStore.ts` | `drpg-dm` | 私信线程/消息/交易卡 |
| `turnInsightStore.ts` | `drpg-turn-insight` | 回合洞察快照（滚动14份）+ 🧭一致性哨兵 `consistency`（≤60滚动·`logConsistency`·evoGuard 上报）|
| `worldNewsStore.ts` | `drpg-worldnews` | 🌍 世界见闻快照（≤8·带 worldName 读时过滤·进度类随存档/新游戏清空）+ 📰 本世界日报 `papers`（≤6·`pushPaper`·头条+栏目+读者来信）|
| `creationTemplateStore.ts` | `drpg-creation-templates` | 角色创建模板 |
| `novelVecStore.ts` | `drpg-novelvec` | 向量资料库设置（embedding 接口/topK/阈值/maxChars）|
| `enhanceStore.ts` | `drpg-enhance` | 装备强化：老板名册/率表(配置)、`pity`垫子计数(账号级全局,不进存档/不导出)、`session`本轮日志。立绘 partialize→IndexedDB；`hydrateEnhancePortraits` |
| `theaterStore.ts` | `drpg-theater` | 🎭 小剧场花样模板：`templates` + `seeded`(内置只种一次·玩家删掉的不会复活) + `pickCount`(每回合抽几条·1~3)。`ensureSeeded`/`upsert`/`toggle`/`remove`/`restoreBuiltins`/`setAllEnabled`/`setPickCount`。CAP 60。**配置类**——进 STORES 但**不给 clear**（新游戏保留），并进 `configExport` |
| `locationStore.ts` | `drpg-locations` | 按世界和路径维护已探索地点、到访次数、最近到访回合与玩家备注。`locationTreeLines` 按当前世界提取树形摘要。 |
| `advisorStore.ts` | `drpg-advisor` | 🧭 参谋对话：`msgs`(role/content/ts + `applied[]`＝本条消息里已应用的卡片序号·防重复应用+UI 打✓)。滑窗 40 条。进度类（聊的是本档剧情）→ 随存档快照、新游戏清空 |
| `calendarStore.ts` | `drpg-calendar` | 世界历：`items`(节日/生日/纪念日·只存月日+持续天数+本地写法+归属世界)。`upsert`(面板增改) / `applyMany`(AI `almanac([...])` 批量落库·**同名同世界→更新并保留原 id**) / `removeByName`(AI `almanacRemove`) / `remove` / `clearAll`。CAP 60 条，超出丢最旧。⚠ 离开世界**不自动清**——世界专属条目由 AI 按维护规则移除或玩家手删（与 truths 同策略） |
| `worldRecordStore.ts` | `drpg-worldrecord` | 管理世界草稿、当前世界和历次访问记录，供选卡、入场、离世总结和通关评级查询。 |
| `equipCraftStore.ts` | `drpg-equipcraft` | 装备工艺：`settings.processes` 工艺库(内置3+自创)=**配置**(进 configExport/可传工坊/跨新游戏保留)；`essences` 精髓图鉴=**进度**(进 saveManager 快照,新游戏清空,遵守"库房只存不删")。`upsertProcess` 入库必过 `sanitizeProcess`(AI/工坊/手改 localStorage 都夹取)；内置工艺不可被覆盖。API 复用 enhanceApi |
| `skillTreeStore.ts` | `drpg-skilltree` | 职业技能树：`trees`模板库(配置/可分享) + 每角色`progress`(解锁进度/潜能点,随存档)。`unlockNode`(扣潜能点+灌 addSkill/addTrait)、`respec`、`setMaxRankOverride`(每节点可点次数·1=一点点满·调低即削平+退小节点潜能点)、编辑器ops(addNode/addEdge拒环/...)。仅 B1 |
| `variableStore.ts` | — | 自定义变量（`<state>` 兜底查找）|
| `imageViewerStore` / `imageBusyStore` | — | UI 瞬时（看图/生图忙提示）|
| `composerStore` | — | UI 瞬时：`draft`/`fill(text)`，背包「使用」物品把「使用XX」填进主聊天输入框（App 订阅 draft→setInputValue+关背包+聚焦）|

> **所有 `drpg-*` 持久化，刷新不清是存档机制**。彻底重置=清 `drpg-` 开头 localStorage。图片大、存 IndexedDB `drpg-images`（不进 localStorage）。

---

## 6. components/（按用途）

**外壳/正文**：`StartScreen`(封面热区) · `CharacterCreation`(开局) · `SettingsPanel`(设置大路由) · `VariableManager`(演化功能中心启动台) · `StatusBar`(顶部双时间/天气) · `ErrorBoundary` · `Bar` · `VersionToast` · `ImageBusyToast` · `ImageViewer` · `CodexHover`(正文名词悬浮卡·document 委托·零 store 订阅；⚠**主返回与设置页早退各挂一份**，二者互斥不会同时出现) · `StoryStrip`(正文末尾楼层信息条：时间·天气/任务/伏笔/历 四段·点开就地展开；⚠**零 props + memo**，勿加 props)

**主角侧**：`PlayerSidebar`(身份档案/六维/状态，点击即编辑) · `PlayerEquipPanel`(装备快捷栏) · `CharacterPanel`(✨技能/天赋，仅B*) · `TitlePanel`(🎖称号) · `AchievementPanel`(🏆成就) · `SubProfessionPanel`(🛠副职业) · `ItemListPanel`(物品快捷栏) · `StatusEffectChips`/`StatusChips`(状态胶囊) · `CharEditForms`(`SkillEditForm`/`TraitEditForm` 技能·天赋手动编辑表单，主角 CharacterPanel + NPC NpcDetail 共用，写 `characterStore.updateSkill/updateTrait`)

**装备/背包**：`EquipmentPanel`(⚔玩家装备槽) · `BackpackModal`(🎒储存空间，含 `CurrencyConverter` 乐园币↔灵魂钱币 1:15万) · `NpcEquip`(NPC装备)；三者装备卡均显 `+N` 强化角标

**NPC**：`NpcPanel`(📇档案列表·头部「🕸 图谱」入口) · `NpcDetail`(单角色11栏，导出 `SegmentedText`/`StatusChips`；关系页顶部嵌 ego 图，经历页含 `LifeStoryBox` 成长小传) · `OnScenePanel`(右上在场浮窗) · `RelationGraph`(🕸 纯SVG关系图·懒加载独立chunk：默认导出=全局弹窗，具名导出 `RelationGraphView`/`RelationEgoGraph`/`RelationLegend`)

**右侧导航面板**：`AdvisorPanel`(🧭参谋·局外顾问+提案卡·点应用才落库) · `WorldRecordPanel`(世界记录) · `FactionPanel`(🏛) · `TerritoryPanel`(🏯) · `AdventureTeamPanel`(🛡) · `TurnInsightPanel`(🔍回合洞察) · `MiscPanel`(📋任务) · `SummaryPanel`(🧠记忆) · `CosmosPanel`(🌌) · `ChannelPanel`(📡频道) + `SystemShop`(🏪) · `DmPanel`(✉私信) · `FriendsPanel`(👥好友) · `SaveLoadPanel`(💾存档) · `DicePanel`(🎲in-chat骰子) · `EnhancePanel`(⚒强化所：左看板娘立绘+切换+吐槽气泡/中被强化装备+特效/右选装备+率+花费+日志)

**设置子页（演化管理）**：`ItemManager` · `PlayerManager` · `NpcManager` · `FactionManager` · `TerritoryManager` · `AdventureTeamManager` · `CosmosManager` · `MemoryManager` · `MiscManager` · `QuestManager`(任务演化:启用/任务闸门/正文注入/独立API) · `ChannelManager` · `ImageGenManager` · `NovelVecManager` · `DiceManager` · `EnhanceManager`(装备强化:老板名册/立绘文件夹/率表/API)

**API/其他**：`ApiRoutePicker`(多接口路由配置) · `ApiQuickPick`(旧,未引用) · `WorldSelector`(AI生成乐园) · `Hub`/`InstanceView`(旧副本，大多未用)

---

## 7. 其它

- **数据/工具**：`src/data/{monsters,events,instances,enhancements}.ts`(旧副本数据，多未用)、`src/worldGenPrompt.ts`、`src/types.ts`、`src/version.ts`
- **建库脚本**：`tools/build-novel-vectors.mjs`（`npm run build-vectors` 小说 / `build-vectors-wb` 世界书）
- **强化老板立绘**：源放仓库根 `图片/<老板>/阶段1~4/`(入库)；`vite.config` 插件 `syncEnhanceBosses` build/dev 同步进 `public/enhance-bosses/` + 生成 `manifest.json`(副本 gitignore)
- **Cloudflare 代理**：`functions/proxy/[[path]].js`（同源 CORS 透传，不存 key）
- **预设文件**（仓库根 `预设/*.json` + `src/data/*DefaultPreset.json`）：导入到各演化管理子页
