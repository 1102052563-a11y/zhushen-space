import { type NarrativeRequest } from './narrativeGeneration';
import { type NarrativeOptions } from './turnSubmission';
import { anchorHash } from './turnFingerprint';
import { narrativeCheckpoints, type NarrativeClaim, type NarrativeMeta } from './narrativeCheckpoint';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { attachImagesToLastUser } from './narrativeRequest';
import { directRealm } from './realmDirection';
import { NarrativeTimer } from './narrativeTiming';
import { currentWorldRumors } from './worldEvolution';
import { apiDebugLog } from './apiDebugLog';
import { loadNarrativeSources, planNarrative } from './narrativeSources';
import { prepareWorldDetail, storyNotices, assembleStory } from './narrativeContext';
import { previewRecall, recallNarrative } from './narrativeRecall';
import { prepareNarrativeMessages, type PromptMessage } from './narrativeDiagnostics';
import { setLastUserMessage } from '../store/promptOverrideStore';
import { useMp } from '../store/multiplayerStore';
import { isMvuMode } from '../store/variableMode';
import { getSettlementWhitelist } from './settlementSelection';
import { requestsSettlement } from './settlementIntent';
import { insertMvuPrompt } from './mvu/narrative';
import { mvuRoutes, splitMvuRequest } from './mvu/request';
import { TurnManager } from './turnManager';
import { isDesktop } from '../platform';
import { hasEnabledPlugins, processPluginPrompts } from '../plugins/host';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import type { ChatMessage } from './chatMessage';
import type { TextGenPreset } from '../store/settingsStore';

type Preset = TextGenPreset | undefined;
type Recall = Parameters<typeof recallNarrative>[0];
type Ref<T> = { current: T };
type Setter<T> = (value: T | ((current: T) => T)) => void;
interface Session<View> {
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
  if (opts.narrateOnly || opts.images?.length || online() || !hasEnabledPlugins()) return messages;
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

// 先补本园提示。MVU 用消息数组本身缓存本轮快照，行动前表和剧情边界也须紧邻玩家输入。
export function prepareRealmMessages(messages: PromptMessage[], input: string,
  mvu?: { separate: boolean; world?: string; recent: string }) {
  const prompt = directRealm(messages, input);
  return mvu ? insertMvuPrompt(prompt, input, mvu.separate, mvu.world, mvu.recent) : prompt;
}

/** 仅替换本次组装的内置主角核心。任何格式变化、裁剪或歧义都保留完整外观。 */
export function referenceMvuAppearance(story: PromptMessage[], core: Awaited<ReturnType<typeof assembleStory>>['mvuCore']) {
  if (!core || story[core.index]?.role !== 'system' || story[core.index].content !== core.full) return story;
  // insertMvuPrompt 和 splitMvuRequest 在玩家行动前依次放入行动前表、剧情边界。
  let user = story.length - 1;
  while (user >= 0 && story[user].role !== 'user') user--;
  const table = story[user - 2];
  if (table?.role !== 'system' || !story[user - 1].content.startsWith('【MVU · 剧情边界】')) return story;
  const header = '\n<status_current_variable>\n主角:\n';
  const start = table.content.indexOf(header), end = table.content.indexOf('\n世界:\n', start);
  if (start < 0 || end < 0 || !table.content.slice(start, end + 1).includes(`\n  外观: ${core.appearance}\n`)) return story;
  const sent = story.slice();
  sent[core.index] = { role: 'system', content: core.compact };
  return sent;
}

/** 一次调用共享同一份输入、预设、规划和取消信号。生成和恢复路径只在最终提交时结算。 */
export function createNarrativePipeline<View extends { promptHistory: Recall['promptHistory'] }>(session: Session<View>) {
  const { turns, msgId, turnCountRef, messagesRef, lastNarrativeRef, lastUserInputRef, facilityGrantedRef,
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
    const narrateOnly = !!opts.narrateOnly;
    // 分头三段式·Stage2：用全预设+角色数据+世界书+上下文生成正文，但只 return 不落地（不计回合/不入账<state>/不显示/不演化）→由编排去对齐再统一处理
    // 每次用户发消息计为一回合（narrateOnly 草稿不计——回合由编排在 Stage4 / 来宾自我演化各计一次）
    setLastUserMessage(userText);   // 供 {{lastUserMessage}}/${玩家输入} 在前置提示词等的变量标签里引用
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
    // 世界清算有独立的发点与奖励面板。草稿、联机也不切换协议。
    const mvu = !narrateOnly && !requestsSettlement(userText) && isMvuMode();
    const textChain = resolveApiChain('text', api);
    // MVU 当前预设需要在内置库加载后校验，且应早于任何模型请求。
    await ensureBuiltins();
    if (ac.signal.aborted) return;
    const routes = mvu ? mvuRoutes(_ssApi.mvuSeparate, textChain) : undefined;
    const apiChain = routes?.story ?? textChain;
    if (!apiChain[0]?.baseUrl || !apiChain[0]?.apiKey) {
      setGenError('请先在设置→正文生成→API配置中填写 API 地址和 Key（或在综合设置→API 接口库添加后于此选择路由）');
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
    // 空快照也有效。正式回合始终使用追加入参之前的历史，避免异步重绘后重复拼入本次行动。
    const allHistory = opts.narrateOnly ? messagesRef.current : extraHistory;
    const { promptHistory } = historyView(preset, allHistory);

    const { signal } = ac;
    if (signal.aborted) return;
    const detail=prepareWorldDetail();
    const sources = await loadNarrativeSources(userText, allHistory, historyLimit, _ssNarr.textWorldBooks, signal,
      mvu ? { separate: !!routes?.update } : undefined);
    if (signal.aborted) return;
    const plan = planNarrative({
      sources, settings: _ssNarr, userText, preset, opts, narrateOnly, signal, separateMvu: !!routes?.update,
      buildPresetMessages: mvu ? (p, info, input, budget) => buildPresetMessages(p, info, input, budget, true) : buildPresetMessages,
    });
    if (signal.aborted) return;
    const recall = await recallNarrative({
      userText: opts.recallInput ?? userText, historyLimit, allHistory, promptHistory, signal, budget: plan.budget,
      completedTurn: Math.max(0,turnCountRef.current - (narrateOnly ? 0 : 1)),
      recalling: setNmRecalling,
      notice(text, duration = 8000) {
        if (signal.aborted) return;
        setNmPhaseLog(text, duration);
      },
    });
    if (!recall || signal.aborted) return;
    if (!narrateOnly) session.stagePanelHistory?.(userText);
    const notices = storyNotices({
      userText, narrateOnly, mvu, npcIds: recall.npcIds, lastNarrative: lastNarrativeRef.current, currentWorldRumors,
      setGrants: names => { facilityGrantedRef.current = names; },
    });
    const context = await assembleStory({
      userText, plan, recall, buildWorldviewInjection, signal, mvu, detail,
      settings: _ssNarr, narrateOnly, notices, turn: turnCountRef.current,
    });
    if (signal.aborted || !currentPublication()) return;
    const { prefilledOpenThink } = context;
    const useStream = preset?.stream ?? textStream;
    const { prepared: original, narrLogId } = prepareNarrativeMessages({
      plan, context, preset, presets: _ssNarr.textPresets, useStream,
    });
    try {
      // 预设与历史只在首次组装时过插件。接口切换与中断重试复用同一份处理结果。
      const processed = await pluginNarrativeMessages(original, opts, signal);
      const recent = mvu ? (lastNarrativeRef.current ?? '').slice(-3500) + ' ' + Array.from(recall.npcIds ?? []).join(' ') : '';
      const prepared = narrateOnly ? processed : prepareRealmMessages(processed, userText,
        mvu ? { separate: !!routes?.update, world: sources.mvuWorld, recent } : undefined);
      const { story: rawStory, mvuUpdate, mvuWorld, mvuOriginal } = splitMvuRequest(prepared, userText, routes?.update, recent,
        plan.focus?.itemIndex === true && processed === original);
      if (signal.aborted || !currentPublication()) throw new DOMException('已取消', 'AbortError');
      const story = mvu && mvuOriginal?.actionData && processed === original
        ? referenceMvuAppearance(rawStory, context.mvuCore) : rawStory;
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
          ...(requestsSettlement(userText) ? { settlementParty: getSettlementWhitelist() ?? undefined } : {}),
          messages: prepared, userText, stream: !!useStream, prefilledOpenThink,
        };
        checkpoint = { snapshot, meta: await narrativeCheckpoints.start(snapshot) };
        setPendingTurn(checkpoint.meta);
      }
      return await requestNarrative({ ac, current: currentPublication, apiChain, preset, outMessages, useStream, prefilledOpenThink,
        narrateOnly, mvu, mvuUpdate, mvuWorld, mvuOriginal, mvuInput: userText, mvuGrants: mvu ? facilityGrantedRef?.current : undefined, narrLogId, checkpoint, timing,
        onInput: messages => setNarrativePreview(messages, previewRecall(recall)) });
    } catch (e: any) {
      apiDebugLog.finish(narrLogId, String(e?.message ?? e ?? '失败'), false, undefined, narrateOnly ? undefined : { timing: timing.finish(ac.signal.aborted) });
      if (currentPublication()) setGenError(ac.signal.aborted || e?.name === 'AbortError' ? '' : (e?.message ?? '请求失败'));
    }
  }
  return { callApi };
}
