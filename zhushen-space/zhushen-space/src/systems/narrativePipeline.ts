import { type NarrativeRequest } from './narrativeGeneration';
import { type NarrativeOptions } from './turnSubmission';
import { anchorHash } from './turnFingerprint';
import { narrativeCheckpoints, type NarrativeClaim, type NarrativeMeta } from './narrativeCheckpoint';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { attachImagesToLastUser } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';
import { currentWorldRumors } from './worldEvolution';
import { apiDebugLog } from './apiDebugLog';
import { loadNarrativeSources, planNarrative } from './narrativeSources';
import { storyNotices, assembleStory, assembleOutline } from './narrativeContext';
import { previewRecall, recallNarrative } from './narrativeRecall';
import { prepareNarrativeMessages, type PromptMessage } from './narrativeDiagnostics';
import { setLastUserMessage } from '../store/promptOverrideStore';
import { useMp } from '../store/multiplayerStore';
import { isMvuMode } from '../store/variableMode';
import { insertMvuPrompt } from './mvu/narrative';
import { mvuRoutes, splitMvuRequest } from './mvu/request';
import { TurnManager } from './turnManager';
import { isDesktop } from '../platform';
import { hasEnabledPlugins, processPluginPrompts } from '../plugins/host';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import type { ChatMessage } from './chatMessage';
import { buildCastBlock, guidanceLooksLikeNarrative, type NarrativePlanning } from './narrativePlanning';
import type { TextGenPreset } from '../store/settingsStore';

type Preset = TextGenPreset | undefined;
type Recall = Parameters<typeof recallNarrative>[0];
type Ref<T> = { current: T };
type Setter<T> = (value: T | ((current: T) => T)) => void;
interface Session<View> {
  planning: NarrativePlanning;
  turns: TurnManager;
  msgId: Ref<number>;
  turnCountRef: Ref<number>;
  messagesRef: Ref<ChatMessage[]>;
  lastNarrativeRef: Ref<string>;
  lastUserInputRef: Ref<string>;
  facilityGrantedRef: Ref<string[]>;
  paged(): boolean;
  tail(): boolean;
  ensureFull(): Promise<boolean>;
  ensureBuiltins(): Promise<void>;
  invalidateReplay(): void;
  advanceTurnCount(openingInput?: string): void;
  prepareTurnState(): void;
  stagePanelHistory?(input: string): void;
  capturePublication(): () => boolean;
  stopAutoAdvance(): void;
  resolveActivePreset(settings: ReturnType<typeof useSettings.getState>): Preset;
  historyView(preset: Preset, rows: ChatMessage[]): View;
  buildPresetMessages: Parameters<typeof planNarrative>[0]['buildPresetMessages'];
  buildWorldviewInjection: Parameters<typeof assembleStory>[0]['buildWorldviewInjection'];
  setNmPhaseLog(text: string, duration?: number): void;
  setNmRecalling(value: boolean): void;
  setNarrativePreview(messages: PromptMessage[], memory: () => string): void;
  setGenError: Setter<string>;
  setPendingTurn(value: NarrativeMeta): void;
  requestNarrative(request: NarrativeRequest): Promise<string | undefined>;
}

export async function pluginNarrativeMessages(messages: PromptMessage[], opts: NarrativeOptions, signal: AbortSignal) {
  const online = () => ['connecting', 'connected'].includes(useMp.getState().status);
  if (opts.narrateOnly || opts.task === 'outline' || opts.images?.length || online() || !hasEnabledPlugins()) return messages;
  signal.throwIfAborted();
  const result = await processPluginPrompts(messages, signal);
  signal.throwIfAborted();
  if (online()) throw Error('已切换到联机，取消本次单机正文。');
  if (!Array.isArray(result) || result[0]?.role !== 'system' ||
      !result.every(m => m && ['system', 'assistant', 'user'].includes(m.role) && typeof m.content === 'string')) {
    throw Error('插件返回的正文消息格式有误，已停止发送。');
  }
  return result;
}

/** 一次调用共享同一份输入、预设、规划和取消信号。生成和恢复路径只在最终提交时结算。 */
export function createNarrativePipeline<View extends { promptHistory: Recall['promptHistory'] }>(session: Session<View>) {
  const { planning, turns, msgId, turnCountRef, messagesRef, lastNarrativeRef, lastUserInputRef, facilityGrantedRef,
    ensureFull, ensureBuiltins, invalidateReplay, advanceTurnCount, prepareTurnState, stopAutoAdvance, resolveActivePreset,
    historyView, buildPresetMessages, buildWorldviewInjection,
    setNmPhaseLog, setNmRecalling, setNarrativePreview, setGenError,
    setPendingTurn, requestNarrative } = session;
  async function callApi(userText: string, extraHistory: ChatMessage[] = [], opts: NarrativeOptions = {}) {
    try {
      return await turns.generate(ac => generateNarrative(ac, userText, extraHistory, opts).catch(error => {
        if (ac.signal.aborted) return undefined;
        throw error;
      }));
    } catch (error) {
      stopAutoAdvance();
      setGenError('正文准备失败。' + String(error instanceof Error ? error.message : error));
    }
  }

  async function generateNarrative(ac: AbortController, userText: string, extraHistory: ChatMessage[], opts: NarrativeOptions) {
    const timing = new NarrativeTimer(opts.startedAt);
    if (session.paged() && !session.tail() && !await ensureFull()) return '';
    if (ac.signal.aborted) return;
    const isOutline = opts.task === 'outline';   // 细纲生成：复用正文全上下文注入，但只发 OUTLINE_GEN_RULE（不带正文预设的写正文/排版指令·A2）→产出细纲文本、流式喂 onDelta、只 return 不落地
    const narrateOnly = !!opts.narrateOnly || isOutline;   // 细纲预生成继承 narrateOnly 的全部副作用屏蔽（不计回合/不消费前置须知/不解析<state>/不显示气泡/不演化）
    // 分头三段式·Stage2：用全预设+角色数据+世界书+上下文生成正文，但只 return 不落地（不计回合/不入账<state>/不显示/不演化）→由编排去对齐再统一处理
    // 每次用户发消息计为一回合（narrateOnly 草稿不计——回合由编排在 Stage4 / 来宾自我演化各计一次）
    setLastUserMessage(userText);   // 供 {{lastUserMessage}}/${玩家输入} 在前置提示词等的变量标签里引用（含 outline 草稿也用同一句）
    if (!narrateOnly) {
      invalidateReplay();
      if (!opts.retryOpening) {
        if (turnCountRef.current === 0 && isMvuMode() && opts.anchorId === 1 && !extraHistory.length)
          advanceTurnCount(userText);
        else advanceTurnCount();
      }
      if (useMp.getState().status !== 'connected') turns.beginTurn(turnCountRef.current, opts.anchorId ?? msgId.current);
      lastUserInputRef.current = userText;
      prepareTurnState();
    }

    const currentPublication = session.capturePublication();
    const _ssApi = useSettings.getState();
    const api = _ssApi.textUseSharedApi ? _ssApi.api : _ssApi.textApi;
    const outlineApiCfg = _ssApi.outlineUseSharedApi ? (_ssApi.textUseSharedApi ? _ssApi.api : _ssApi.textApi) : _ssApi.outlineApi;
    // 世界清算有独立的发点与奖励面板。草稿、细纲、联机也不切换协议。
    const mvu = !narrateOnly && !userText.includes('【结算任务】') && isMvuMode();
    const textChain = isOutline
      ? resolveApiChain('outline', outlineApiCfg)   // 细纲：独立 API（未配 'outline' 路由/独立 key 则回退正文/共享 API）
      : resolveApiChain('text', api);   // 接口路由：多选轮流 + 失败 fallback
    // MVU 当前预设需要在内置库加载后校验，且应早于任何模型请求。
    await ensureBuiltins();
    if (ac.signal.aborted) return;
    const routes = mvu ? mvuRoutes(_ssApi.mvuSeparate, textChain) : undefined;
    const apiChain = routes?.story ?? textChain;
    if (!apiChain[0]?.baseUrl || !apiChain[0]?.apiKey) {
      setGenError(isOutline
        ? '细纲生成需要 API：请在设置→正文生成→细纲·配置里挂接口路由，或让它复用正文 API（当前正文 API 也未配置）'
        : '请先在设置→正文生成→API配置中填写 API 地址和 Key（或在综合设置→API 接口库添加后于此选择路由）');
      return;
    }
    // 解析激活预设：先按 id，再按名（id 失配兜底——内置预设跨刷新 id 可能变），最后退到库内第一个；
    // 只要预设库非空就一定注入某个预设，绝不因 activeId 为 null/失配而「裸奔」无预设（修「预设没注入」）。
    // **实时读 store**：重新生成走「reload+自动重发」，sendMessage 是挂载时的空闭包(textPresets 旧值为空)；
    //   从 useSettings.getState() 现取，免受 stale 闭包影响（配合下方重发前「等补种」轮询）→ 否则 reroll 预设没注入(722 裸奔)。
    const _ssNarr = useSettings.getState();
    const { historyLimit, textStream } = _ssNarr;
    const preset = resolveActivePreset(_ssNarr);

    // 历史裁切：historyLimit > 0 时只取最近 N 条（即"显示楼层"范围）
    // 空快照也有效。正式回合与细纲始终使用追加入参之前的历史，避免异步重绘后重复拼入本次行动。
    const allHistory = opts.narrateOnly ? messagesRef.current : extraHistory;
    const { promptHistory } = historyView(preset, allHistory);

    const { signal } = ac;
    if (signal.aborted) return;
    const sources = await loadNarrativeSources(userText, allHistory, historyLimit, _ssNarr.textWorldBooks, signal,
      mvu ? { separate: !!routes?.update } : undefined);
    if (signal.aborted) return;
    const runPlotGuidance = (input: string) => planning.runPlotGuidance(signal, allHistory, input);
    const plan = await planNarrative({
      sources, settings: _ssNarr, userText, preset, opts, narrateOnly, isOutline, signal,
      buildPresetMessages: mvu ? (p, info, input, budget) => buildPresetMessages(p, info, input, budget, true) : buildPresetMessages,
      runPlotGuidance, guidanceLooksLikeNarrative,
    });
    if (signal.aborted) return;
    const recall = await recallNarrative({
      userText, historyLimit, allHistory, promptHistory, signal, budget: plan.budget,
      localOnly: isOutline, recalling: setNmRecalling,
      notice(text, duration = 8000) {
        if (signal.aborted) return;
        setNmPhaseLog(text, duration);
      },
    });
    if (!recall || signal.aborted) return;
    if (!narrateOnly) session.stagePanelHistory?.(userText);
    const notices = isOutline ? undefined : storyNotices({
      userText, opts, narrateOnly, mvu, npcIds: recall.npcIds, lastNarrative: lastNarrativeRef.current, currentWorldRumors,
      setGrants: names => { facilityGrantedRef.current = names; },
    });
    const base = { userText, plan, recall, buildWorldviewInjection, signal };
    const context = notices ? await assembleStory({
      ...base, settings: _ssNarr, narrateOnly, notices, turn: turnCountRef.current,
      takeMindflow: planning.takeMindflow,
    }) : await assembleOutline({ ...base, settings: _ssApi, buildCastBlock });
    if (signal.aborted || !currentPublication()) return;
    const { prefilledOpenThink } = context;
    const useStream = preset?.stream ?? textStream;
    const { prepared: original, narrLogId } = prepareNarrativeMessages({
      plan, context, preset, presets: _ssNarr.textPresets, isOutline, useStream,
    });
    try {
      // 预设与历史只在首次组装时过插件。接口切换与中断重试复用同一份处理结果。
      const processed = await pluginNarrativeMessages(original, opts, signal);
      const recent = mvu ? (lastNarrativeRef.current ?? '').slice(-3500) + ' ' + Array.from(recall.npcIds ?? []).join(' ') : '';
      const prepared = mvu ? insertMvuPrompt(processed, userText, !!routes?.update, sources.mvuWorld, recent) : processed;
      const { story, mvuUpdate, mvuWorld, mvuOriginal } = splitMvuRequest(prepared, userText, routes?.update, recent);
      if (signal.aborted || !currentPublication()) throw new DOMException('已取消', 'AbortError');
      if (story !== original) apiDebugLog.replaceInput(narrLogId, story);
      setNarrativePreview(story, previewRecall(recall));
      setGenError('');
      const outMessages = attachImagesToLastUser(story, opts.images);

      let checkpoint: NarrativeClaim | undefined;
      if (isDesktop() && !narrateOnly && opts.anchorId != null) {
        const input = messagesRef.current.at(-1);
        if (input?.id !== opts.anchorId || input.role !== 'user' || useMp.getState().status === 'connected') {
          throw new Error('玩家输入已改变，已停止本次正文请求。');
        }
        await flushDesktopWrites();
        if (ac.signal.aborted) throw new DOMException('已取消', 'AbortError');
        const snapshot = {
          schema: 1 as const, presetName: (preset?.name ?? '').trim(), anchorId: input.id, floorId: ++msgId.current,
          draftKey: crypto.randomUUID(), turnCount: turnCountRef.current, anchorHash: anchorHash(input),
          messages: prepared, userText, stream: !!useStream, prefilledOpenThink,
        };
        checkpoint = { snapshot, meta: await narrativeCheckpoints.start(snapshot) };
        setPendingTurn(checkpoint.meta);
      }
      return await requestNarrative({ ac, current: currentPublication, apiChain, preset, outMessages, useStream, prefilledOpenThink,
        isOutline, narrateOnly, mvu, mvuUpdate, mvuWorld, mvuOriginal, onDelta: opts.onDelta, narrLogId, checkpoint, timing,
        onInput: messages => setNarrativePreview(messages, previewRecall(recall)) });
    } catch (e: any) {
      apiDebugLog.finish(narrLogId, String(e?.message ?? e ?? '失败'), false, undefined, narrateOnly ? undefined : { timing: timing.finish(ac.signal.aborted) });
      if (currentPublication()) setGenError(ac.signal.aborted || e?.name === 'AbortError' ? '' : (e?.message ?? '请求失败'));
    }
  }
  return { callApi };
}
