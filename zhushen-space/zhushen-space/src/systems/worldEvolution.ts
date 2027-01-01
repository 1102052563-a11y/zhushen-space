import { worldReviewPrompt } from './evolutionChecks';
import { generationScope, reportGenerationFailure, reportGenerationReview } from './generationDiagnostics';
import type { SharedSummary } from './storyMemory/actions';
import {
  NARRATIVE_FIRST_RULE, CAUSAL_WEIGHT_RULE, RUMOR_EVOLUTION_RULE, WORLD_EVENT_LIFECYCLE_RULE, ECONOMY_RULE,
  ALMANAC_MAINTAIN_RULE, CANON_MISC_RULE, TIME_ANCHOR_RULE, WORLD_EVENT_VISIBILITY_RULE,
} from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { variableTiming } from './completionStatus';
import { buildCanonWorldInjection, buildSuxiaoTrackInjection } from './promptInjections';
import { isHomeWorld } from './playerVitals';
import { sameWorld } from './worldScope';
import { worldPowerReport, formatPowerReport } from './causalWeight';
import { drawPool, divinationSeed, buildDivinationInjection } from './divination';
import { worldRumors, serializeRumorsForEvo, type Rumor } from './rumor';
import { activeEvents, serializeEventsForEvo, pendingReveals } from './worldEvent';
import { serializeEconomyForEvo } from './economy';
import { StateTransactionError } from './stateTransaction';
import { settleWorldEvolution } from './worldEvolutionSettlement';
import { usePlayer } from '../store/playerStore';
import { realmProfile } from './realmIdentity';
import { useWorldRecord } from '../store/worldRecordStore';
import { previousWorldStory } from './standardWorldVisit';
import { stripStateBlocks } from './stateParser';
import { manualExtraPrefix, type ManualEvidence } from './manualEvolution';
import { useMisc, buildMiscSystemPrompt, type WorldEvent } from '../store/miscStore';
import { useCalendar } from '../store/calendarStore';
import { serializeEvents, serializeTasks } from './miscParser';
import { getPrompt } from '../store/promptOverrideStore';
import { TRUTHS_MAINTAIN_RULE } from './plotThreads';
import type { ChatMessage } from './chatMessage';
import { isMvuMode } from '../store/variableMode';
import { prepareQuestEvolution } from './questSettlement';
import { questPrompt } from './questEvolution';
import { completeEvolutionCommands, evolutionReply, type EvolutionContext } from './evolutionRequest';
import { weatherCssRule, weatherRule } from './weatherEvolution';

const MISC_HOME_TIME_RULE = `
【回归乐园·时间一致】主角在任一乐园枢纽（任务间歇或已回归）时，世界时间与轮回历完全一致。世界名沿用当前枢纽名，房间和设施只作地点。回归时按主角所属乐园填写，不保留旧任务世界的时间。
【世界名·全程稳定·铁则（治"主线完成后又冒新任务/结算不识别已完成主线"）】\`timeLocation.worldName\` 只写**这个任务世界本身的名字**、从进入到结算**全程保持一字不变**（如"甲铁城的卡巴内瑞"、"海贼王·马林梵多"）。**绝不要把子地点/区域/场景写进 worldName**——主角在世界里移动到新城区/据点/副本（如 甲铁城→金刚郭、马林梵多→顶上战场）时，worldName **照旧不动**，具体位置写进【世界大事】的地点或正文即可。系统靠 worldName 判定"是否进入了新世界"，worldName 一漂移就会被误判成进新世界、乱规划新主线、还会把已完成主线漏出结算。仅当主角**真正被投放进另一个完全不同的衍生世界**时，worldName 才换。`;

const WORLD_EVENT_LOCATION_RULE = `
【世界大事·地点写"全路径"（含所处世界）】addWorldEvent / updateWorldEvent 的「地点」字段一律写成**从所处世界开始的完整层级路径**：所处世界 → 大区域/城市 → 建筑/场所 → 具体位置，层级用空格或「·」分隔。
- 正例：「生化危机2 浣熊市 警察局 二楼回廊」「武侠世界 洛阳 听雨楼 三层雅间」「霍格沃茨 城堡 八楼 有求必应屋」。
- 反例（禁止）：只写「二楼回廊」「警察局」这种缺了所处世界与上级、孤零零的地点。
- 当前所处世界见【当前世界】，在其他乐园作客不修改主角归属。`;

const MISC_WEATHER_RULE = `
【天气】${weatherRule}
更新时在 <upstore> 内独占一行 timeLocation.weather = "天气词"。天气未变时无需重复指令或代码。
【顶栏特效·可选】${weatherCssRule}
只有本轮给出天气指令、且需要自定义画面时，才在 </upstore> 之后另附一个 <weatherfx> 块。
例如“磷火浮动”可附 <weatherfx>.wfx-ai{background:linear-gradient(#0b1226,#184447)}.wfx-ai>span:nth-child(1){background:radial-gradient(ellipse at 75% 70%,#48ffb955,transparent 30%);animation:glow 5s ease-in-out infinite alternate}@keyframes glow{to{opacity:.25;transform:translateX(8%)}}</weatherfx>`;

const CONTRACTOR_EVOLUTION_RULE = `
【本世界·其他契约者人口·时间演化铁则（让任务世界不是"单机"，随时间活起来）】本世界除主角外还有**其他契约者**（被各乐园投放进本世界执行任务的存在）；其数量与分布**随世界时间推移而变化**。用指令一行维护人口数：\`contractors(数量)\` 或 \`contractors(数量, "分布/本轮变动一句话")\`。
- **进入新世界时初始化（【进入新世界信号】=是那回合必给）**：据【本世界·世界志】的"契约者分布"设定给初值；世界志没写则按世界体量/难度合理估——小世界几人、中等十几人、大世界数十人；note 写清大致分布（聚集地/势力/有无强者/榜单）。
- **★阶位相称（治"高阶世界乱入低阶契约者"）**：能在本世界立足的其他契约者，其阶位应与**本世界难度**大致相称——本世界的凶险就是筛子，远低于本世界难度的契约者活不下来、也不该被记进人口。**别在八九阶世界维护一堆一阶契约者**；note 若提具体强者/榜单，阶位也要贴合本世界难度。
- **随时间演化（核心·别让它一动不动）**：**世界时间每推进一段（数天~数周）就该有增减**——有人任务失败/PvP 陨落、有人达成目标结算离场（减少），偶有新契约者被投放进来（增加）；据本轮正文与流逝的世界时间**合理增减**（别无根据暴涨暴跌）。把本轮变动写进 note（如"上周旧矿争夺战两名契约者身亡，现存 N 人"）。
- **与正文呼应**：人口不是空数字——人多时正文可安排遇到/听闻其他契约者（交易、结盟、火并、情报、榜单、悬赏），人骤减时透出肃杀与危险；主角亲手击杀/救助其他契约者、或听闻某契约者动向时，据此调数量并写进 note。
- 主角**回归乐园/离开本世界**则本数据作废（前端已随切世界清零），乐园/枢纽内不必维护。`;

/* 当前世界的活跃（未结算）世界事件 —— 演化输入与正文注入共用这一份口径。 */
function currentActiveEvents(): WorldEvent[] {
  try {
    const M = useMisc.getState();
    return activeEvents(M.worldEvents ?? [], M.worldName || '', sameWorld);
  } catch { return []; }
}

/* 当前世界的活跃传闻（world 作用域：worldName 为空=老数据放行，与 worldScope 同口径「宁漏勿误」）。 */
export function currentWorldRumors(): Rumor[] {
  try {
    const M = useMisc.getState();
    return worldRumors(M.rumors ?? [], M.worldName || '', sameWorld);
  } catch { return []; }
}

/* 命运罗盘（systems/divination）：给世界大事的走向做外部随机锚，打破 LLM 的模式坍缩
   （否则后台事件永远是"阴谋→危机→反转"三件套）。
   ⚠ **只进演化阶段，永不进正文**——赛博/西幻世界跳出卦象与塔罗牌名会直接破沉浸；
     注入块自带封词铁则，要求 AI 只把**中文走向描述**写回事件字段。
   种子绑「世界记录 id + 回合区段」：同一段时间内的罗盘稳定，跨读档/回退不跳。 */
function divinationInjection(): string {
  try {
    const M = useMisc.getState();
    if (isHomeWorld(M.worldName || '')) return '';   // 乐园不推演世界大事
    const wid = useWorldRecord.getState().getActive()?.id || M.worldName || 'w';
    const seg = Math.floor((M.turnCount || 0) / 3);   // 每 3 回合换一组，免得每轮都在重掷
    const pool = drawPool(divinationSeed(wid, `seg${seg}`), 3);
    return '\n\n' + buildDivinationInjection(pool, '本期世界走向');
  } catch { return ''; }
}

/* 因果权重（systems/causalWeight）：主角 vs 本世界群体基准 的力量结构，一行机读结论 + 该档的叙事约束。
   在乐园/无世界记录 → 不注入（乐园里"群体 vs 个体"不是叙事主轴）。随各演化阶段同注。 */
export function causalWeightInjection(): string {
  try {
    const M = useMisc.getState();
    if (isHomeWorld(M.worldName || '')) return '';
    const rec = useWorldRecord.getState().getActive();
    const p = usePlayer.getState().profile;
    if (!p?.tier && p?.level == null) return '';
    const rep = worldPowerReport(
      { tier: p.tier, level: p.level, bioStrength: undefined },
      { tier: rec?.tier || M.worldTier || '', peakPower: `${rec?.cardSnapshot?.peakPower ?? ''} ${rec?.cardSnapshot?.['世界巅峰战力'] ?? ''}` },
    );
    return `\n\n${getPrompt('CAUSAL_WEIGHT_RULE', CAUSAL_WEIGHT_RULE)}\n${formatPowerReport(rep)}`;
  } catch { return ''; }
}

interface WorldContext extends EvolutionContext {
  eventBook?(): Pick<import('./turnSettlement').TurnSettlement, 'actionClock' | 'turn'>;
  rows(): ChatMessage[];
  updateFloor(id: number, change: (rows: ChatMessage[]) => ChatMessage[]): void;
  setMiscPhaseLog(log: string): void;
  prevWorldNameRef?: { current: string };
  worldLoreTaskInjection?(): string;
}

export function createWorldEvolution(ctx: WorldContext) {
  const { currentTurn, evolutionTurn, setMiscPhaseLog } = ctx;

  const previous = ctx.prevWorldNameRef ?? { current: '' };
  async function runMiscEvolutionPhase(narrative: string, assistantMsgId?: number, shared?: SharedSummary, manual = false,
    selection?: ManualEvidence) {
    if (isMvuMode()) return;
    const guard = evolutionTurn(currentTurn(), 'misc');
    const phaseGuard = { ...guard, current: () => guard.current() && !isMvuMode() };
    setMiscPhaseLog('');
    const M = useMisc.getState();
    if (!manual && !M.settings.enabled) return;
    const book = !manual ? ctx.eventBook?.() : undefined;
    const actionClock = book?.turn === guard.turn ? book.actionClock : undefined;
    const worldEnabled = M.settings.worldEnabled !== false;
    // 额外要求随提示发给模型，不能充当任务验收、公告或新世界入场证据。
    const evidence = manual ? selection?.body ?? narrative.split(manualExtraPrefix, 1)[0] : narrative;
    // 单次重算没有消息编号，按楼层重算有编号。两条路径都只采信最新一条已发表、确实选中的常规正文。
    const latest = manual && selection?.single !== false ? ctx.rows().at(-1) : undefined;
    const source = latest?.raw || latest?.content;
    const selectedText = latest?.content;
    const manualStory = latest?.role === 'assistant' && source && (assistantMsgId == null || assistantMsgId === latest.id) &&
      !latest.narrativeDraft && !latest.mvu && !source.includes('<世界结算>') &&
      [latest.content, source, stripStateBlocks(source)].some(text => text.trim() === evidence.trim())
      ? () => {
        const row = ctx.rows().at(-1);
        if (row?.role === 'assistant' && row.id === latest.id && !row.narrativeDraft && !row.mvu &&
            row.content === selectedText && (row.raw || row.content) === source) return evidence;
      } : undefined;
    const previousStory = !manual || manualStory ? () => previousWorldStory(ctx.rows(), assistantMsgId) : undefined;
    const quest = M.settings.questEnabled !== false
      ? prepareQuestEvolution(phaseGuard, previous, previousStory, manual ? () => manualStory?.() : undefined) : undefined;
    if (!worldEnabled && !quest) {
      if (manual) setMiscPhaseLog('世界和任务都已关闭，请在杂项设置中启用至少一项。');
      return;
    }
    const ss = useSettings.getState();
    const legacyApi = M.miscUseSharedApi
      ? (ss.textUseSharedApi ? ss.api : ss.textApi)
      : M.miscApi;
    const chain = resolveApiChain('misc', legacyApi);
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { reportGenerationFailure({ label: '杂项演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Misc] API 未配置，跳过杂项演化'); return; }

    const enabledEntries = (M.settings.entries ?? []).filter((e) => e.enabled);
    if (!quest && enabledEntries.length === 0) { console.warn('[Misc] 无启用的预设条目，跳过杂项演化'); return; }
    const round = M.worldRevision + 1;
    const playerName = usePlayer.getState().profile.name || '主角';
    const profile = usePlayer.getState().profile;
    const realm = realmProfile(profile.homeParadise, M.worldName, profile.location);
    const tlRow = `${realm.worldName} ${M.worldTime || M.paradiseTime || ''}`.trim();
    const playerTier = usePlayer.getState().profile.tier || '';
    // 两组共享一本图鉴，不重复发送总纲。
    const miscCodexInjection = (() => {
      const book = useSettings.getState().textWorldBooks.find((b) => b.builtinKey === 'twb-misc');
      if (!book || book.enabled === false) return '';
      const enabledCodex = book.entries.filter((e) => e.enabled !== false && !/总结/.test(String(e.comment ?? "")));
      const picked = enabledCodex.filter(e => /总纲/.test(e.comment || '') ||
        (worldEnabled && /世界大事|天气|双时间/.test(e.comment || '')) || (quest && /任务|环结构|奖惩/.test(e.comment || '')));
      const body = (picked.length ? picked : enabledCodex).map((e) => e.content.trim()).filter(Boolean).join('\n\n');
      return body ? `\n\n【杂项演化 · 任务与世界规范图鉴】\n${body}` : '';
    })();
    const worldPrompt = !worldEnabled ? '' : buildMiscSystemPrompt(enabledEntries)
      .replaceAll('${story_text}', () => narrative)
      .replaceAll('${user_input}', '')
      .replaceAll('${current_paradise_time}', M.paradiseTime || '（未设定）')
      .replaceAll('${current_world_time}', M.worldTime || '（未设定）')
      .replaceAll('${current_world_name}', () => realm.worldName)
      .replaceAll('${weather}', M.weather || '（未设定）')
      .replaceAll('${current_tasks}', quest ? serializeTasks(quest.promptTasks) : '（关闭）')
      .replaceAll('${world_events}', serializeEvents(M.worldEvents))
      .replaceAll('${next_available_task_id}', quest ? M.nextTaskId() : '（关闭）')
      // ── 原版 13 条规则里残留的占位符──
      .replaceAll('${current_time}', M.worldTime || M.paradiseTime || '（未设定）')
      .replaceAll('${current_location}', () => realm.location || realm.worldName)
      .replaceAll('${time_location_row}', tlRow || '（未设定）')
      .replaceAll('${world_map_pois}', '')
      .replaceAll('${current_scene_map}', '')
      .replaceAll('${world_factors}', '（无）')
      .replaceAll('${player_name}', playerName)
      .replaceAll('${player_traits}', '（略）')
      + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + MISC_HOME_TIME_RULE + '\n' + TIME_ANCHOR_RULE
      + '\n\n' + WORLD_EVENT_LOCATION_RULE
      + '\n\n' + MISC_WEATHER_RULE
      + '\n\n' + CONTRACTOR_EVOLUTION_RULE
      + '\n\n' + getPrompt('RUMOR_EVOLUTION_RULE', RUMOR_EVOLUTION_RULE)
      + `\n\n【当前活跃传闻（只处理标了 ⏰到期待结算 的；未到时效的一条指令都不要发）】\n${serializeRumorsForEvo(currentWorldRumors(), M.worldTime || '', M.turnCount || 0)}`
      + '\n\n' + getPrompt('WORLD_EVENT_LIFECYCLE_RULE', WORLD_EVENT_LIFECYCLE_RULE)
      + '\n\n' + getPrompt('WORLD_EVENT_VISIBILITY_RULE', WORLD_EVENT_VISIBILITY_RULE)
      + `\n\n【当前活跃世界事件（本期无实质进展的一条指令都不要发）】\n${serializeEventsForEvo(currentActiveEvents(), M.worldTime || '')}`
      // 显露递交（P1）：待显露清单给杂项 AI——正文真带出了结果才发 eventRevealed；名字/表象命中的前端对账已先行，此处补 AI 判定
      + `\n【已落幕待显露事件（本轮正文若已自然带出其结果 → 发 eventRevealed("W_x")；没带出的一条都不要发）】\n${(() => {
        const rows = pendingReveals(useMisc.getState().worldEvents || [], M.worldName || '', sameWorld)
          .map((e) => `- ${e.id}「${e.name || e.desc?.slice(0, 16) || ''}」（第${(e.reveal?.attempts ?? 0)}次候选）`);
        return rows.length ? rows.join('\n') : '（无）';
      })()}`
      + (isHomeWorld(M.worldName || '') ? '' : '\n\n' + getPrompt('ECONOMY_RULE', ECONOMY_RULE)   // 经济是 world 作用域：乐园不注入
        + `\n\n【当前经济气候】\n${serializeEconomyForEvo(M.economy)}`)
      + divinationInjection()
      + causalWeightInjection()
      + `\n\n【当前世界】：${realm.worldName}\n【主角归属】${realm.name}。回归居所为${realm.name}·${realm.room}。`
      + `\n【本世界·其他契约者人口（据此按【契约者人口·时间演化】维护 contractors(...)）】：${isHomeWorld(M.worldName || '') ? '（当前在乐园/枢纽·不维护）' : (M.contractors?.count ? `现存约 ${M.contractors.count} 人${M.contractors.note ? `·${M.contractors.note}` : ''} —— 据本轮流逝的世界时间与正文合理增减(陨落/离场/新来)并更新` : '（尚未初始化 —— 若本轮进入/已在任务世界，请按世界志契约者分布或世界体量给出初值 contractors(N,"分布")）')}`
      + `\n【已确立真相清单·当前（用 truths([...]) 覆盖式维护，规则见下）】：${(M.truths ?? []).length ? (M.truths ?? []).map((t, i) => `${i + 1}.${t}`).join('；') : '（空——出现身份秘密/誓言/世界铁律/重大死亡类硬事实时开始建档）'}`
      // 🛤 原著路线：把本站剧本+苏晓轨道给杂项 AI 参照，并追加 canon* 状态维护指令（不在站内世界则两个 builder 返回空、整块不加）
      + (() => { const blocks = [...buildCanonWorldInjection(), ...buildSuxiaoTrackInjection()].map((b) => b.content).join('\n'); return blocks ? `\n\n${blocks}\n\n${getPrompt('CANON_MISC_RULE', CANON_MISC_RULE)}` : ''; })()
      + '\n\n' + TRUTHS_MAINTAIN_RULE
      // 🗓 世界历：把现有条目喂回去（AI 才知道哪些已建档、不重复给），再附维护规则。空清单时也给一行提示，引导它在正文确立节日/生日时建档
      + `\n【世界历·当前条目（用 almanac([...]) 增量维护，规则见下）】：${(() => {
        const list = useCalendar.getState().items;
        if (!list.length) return '（空——正文确立了"每年这天"的节日/生日/纪念日时再建档，没有就别硬造）';
        return list.map((it) => `${it.month}/${it.day}${(it.days ?? 1) > 1 ? `起${it.days}天` : ''} ${it.name}${it.world ? `（${it.world}）` : ''}`).join('；');
      })()}`
      + '\n\n' + ALMANAC_MAINTAIN_RULE;
    const systemPrompt = [
      worldPrompt, miscCodexInjection,
      worldEnabled && actionClock ? '本轮已按' + actionClock.reason + '推进至 ' + actionClock.end + '，无需再次推进世界时间。' : '',
      quest ? questPrompt(quest, ctx.worldLoreTaskInjection?.() ?? '') : '已关闭任务维护，本次仅更新世界。',
      !worldPrompt.includes(narrative) ? '【本回合正文】\n' + narrative : '',
      '返回一个完整 <upstore> 指令块，每条指令单独一行。无更新时返回 <upstore></upstore>。' +
        (worldEnabled ? '本轮有天气指令时可按需另附 <weatherfx>。' : '只允许主角任务指令，不改其他世界数据。'),
    ].filter(Boolean).join('\n\n');

    const review = worldReviewPrompt(!!worldEnabled, !!quest, !!shared, !!actionClock);
    const responseCheck = generationScope();
    try {
      if (shared) shared.sent = true;
      const { content: reply, traceId } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: (shared ? systemPrompt + '\n【输出补充】本回合还须在末尾追加独立总结块。\n' + shared.system : systemPrompt) + '\n\n' + review },
        { role: 'user', content: '请按要求输出本轮 <upstore> 指令块。' + (worldEnabled ? '需要自定义天气时可另附 <weatherfx>。' : '')
          + (shared ? '最后另附剧情总结。以下素材仅用于总结，禁止据此更新本轮变量。\n' + shared.user : '') },
      ], { promptTask: shared ? 'worldWithSummary' : 'worldEvolution', label: '世界与杂项演化',
        timeoutMs: variableTiming.timeoutMs, firstByteTimeoutMs: variableTiming.firstByteTimeoutMs,
        signal: phaseGuard.signal, requireContent: true }));
      if (!phaseGuard.current()) return;

      const formal = evolutionReply(reply, '杂项', false);
      const body = formal.replace(/<storySummary>[\s\S]*?(?:<\/storySummary>|$)/gi, '').trim();
      // 天气附件不参与指令修复。裸指令只接受通用修复器认定整段合法的返回，避免执行解释文字里的例子。
      const attachment = /<weatherfx\s*>[\s\S]*?(?:<\/weatherfx\s*>|$)/gi;
      const attachments = body.match(attachment) ?? [];
      const weather = attachments.length === 1 && body.endsWith(attachments[0]) ? attachments[0] : '';
      const commands = completeEvolutionCommands(body.replace(attachment, '').trim(), '杂项', true, responseCheck.repairs)
        .replace(/<upstore\s*\/>/gi, '<upstore></upstore>');
      if (!/<upstore\s*>/i.test(commands)) throw Error('未收到杂项或任务更新指令');
      const worldReply = weather ? commands + '\n' + weather : commands;
      const applied = settleWorldEvolution({
        guard: phaseGuard, worldName: M.worldName, playerTier, round, worldEnabled, quest, narrative: evidence,
        previousStory, actionClock, clockBefore: M,
      }, worldReply);
      if (applied != null) {
        const after = useMisc.getState();
        reportGenerationReview(traceId, [
          !worldEnabled ? '世界维护未开启。' : (actionClock ? '本轮已由系统推进。' : '') +
            '世界时钟 ' + (M.worldTime || '未设定') + ' → ' + (after.worldTime || '未设定') + '。',
          (quest ? '任务维护开启。' : '任务维护关闭。') + '本次世界与任务共应用 ' + applied + ' 项变更。',
          ...(shared ? ['采用合并请求，仅用本轮指令处理变更，总结另行归档。'] : []),
        ]);
      }
      if (applied != null && shared) { shared.reply = formal; shared.traceId = traceId; }
      // 手动批次只在收到 true 后刷新一次自动档。成功的事务还可能推进物价、剧情弧或世界版本。
      if (manual) return applied != null;
    } catch (error) {
      responseCheck.fail(error);
      if (!phaseGuard.current() && !(error instanceof StateTransactionError)) return;
      const message = error instanceof Error ? error.message : String(error);
      console.error('[Misc] 杂项演化失败:', error);
      setMiscPhaseLog(`⚠ 杂项更新失败：${message.slice(0, 50)}`);
      setTimeout(() => { if (phaseGuard.latest()) setMiscPhaseLog(''); }, 8000);
      if (error instanceof StateTransactionError) throw error;
    }
  }

  return { runMiscEvolutionPhase };
}
