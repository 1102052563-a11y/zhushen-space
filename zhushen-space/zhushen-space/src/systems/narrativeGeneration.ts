import { missingRecallBody, recallOnly } from './continuity/recallEffort';
import { useCombat } from '../store/combatStore';
import { receivedGeneration, reportGenerationFailure, reportGenerationReview } from './generationDiagnostics';
import { isDesktop } from '../platform';
import { pluginStoryPort } from '../plugins/host';
import { metheusActive, stripLocalImages } from '../plugins/metheusRegex';
import { beginModelTask } from '../platform/modelTasks';
import { useMp } from '../store/multiplayerStore';
import { useSettings, type ApiConfig, type TextGenPreset } from '../store/settingsStore';
import { apiDebugLog } from './apiDebugLog';
import { captureBackground } from './backgroundTasks';
import { flushChatWrites } from './chatDb';
import type { ChatMessage } from './chatMessage';
import { narrativeCheckpoints, validateNarrative, isNarrativeDraft, narrativeDraft, type NarrativeClaim } from './narrativeCheckpoint';
import { displayNarrative, parseNarrativeReply, worldEntryHeaderOnly, type NarrativeFilter, type NarrativeTarget } from './narrativeOutput';
import { checkNarrativeSignal, sendNarrativeRequest, type NarrativeMessage } from './narrativeRequest';
import { readRecoverableStory } from './narrativeRecovery';
import { updatePreview } from './narrativeStream';
import { readingChoices } from './readingChoices';
import { dndStreamText } from './dndChoices';
import type { NarrativeTimer } from './narrativeTiming';
import { stripContinuityEcho } from './continuity/echo';
import { splitThinkStream, stripLeakedThinking } from './stateApply';
import { markStreamPreview } from './streamPreview';
import { stripMvuUpdates } from './mvu/protocol';
import { findMvuPrompt, isSeparateMvuPrompt, type MvuSource } from './mvu/narrative';
import { lengthLimit, blockedOutput } from './completionStatus';
import { useMisc } from '../store/miscStore';
import { visitTasks } from './settlementPlan';
import { normalizeReturnWarning, isSettlementCard } from './settlementCard';
import { setSettlementWhitelist } from './settlementSelection';
import { requestsSettlement } from './settlementIntent';
import { repairMvuTurn } from './mvu/automaticRepair';
import { requestMvuUpdate, type MvuRequest } from './mvu/request';

export interface NarrativeRequest {
  ac: AbortController;
  /** 同号重放也必须重新获取写入权限。 */
  current?: () => boolean;
  apiChain: ApiConfig[];
  preset?: TextGenPreset;
  outMessages: NarrativeMessage[];
  useStream: boolean;
  prefilledOpenThink: boolean;
  narrateOnly: boolean;
  mvu?: boolean;
  mvuUpdate?: MvuRequest;
  mvuWorld?: string;
  mvuOriginal?: MvuSource;
  mvuInput?: string;
  mvuGrants?: readonly string[];
  narrLogId: number;
  onInput?(messages: { role: string; content: string }[]): void;
  checkpoint?: NarrativeClaim;
  timing: NarrativeTimer;
}

interface NarrativeSession {
  rows(): ChatMessage[];
  turn(): number;
  nextId(): number;
  pendingId(): string | undefined;
  pause(): void;
  beginCommit(): void;
  clearPending(): void;
  setCanPauseNarrative(value: boolean): void;
  setNarrativePhase(value: string): void;
  setMessages(update: (rows: ChatMessage[]) => ChatMessage[]): void;
  setRawResponse(text: string): void;
  resetImages(): void;
  queueImages(text: string, id: number, current: ReturnType<typeof captureBackground>): void;
  stopAutoAdvance(): void;
  filter: NarrativeFilter;
  publish(parsed: ReturnType<typeof parseNarrativeReply>, target: NarrativeTarget, onPublished: (content: string) => void): string;
}

/** 首次生成和中断重试共用同一条处理路径。预览不结算，正式成稿只提交一次。 */
export async function runNarrativeGeneration(request: NarrativeRequest, session: NarrativeSession) {
  const { ac, apiChain, preset, outMessages, useStream, prefilledOpenThink, narrateOnly,
    narrLogId, checkpoint, timing } = request;
  const { setMessages, setCanPauseNarrative, setRawResponse, stopAutoAdvance } = session;
  let phase = '';
  const setNarrativePhase = (value: string) => { phase = value; session.setNarrativePhase(value); };
  const task = isDesktop() ? beginModelTask('narrative', checkpoint ? session.pause : undefined) : undefined;
  let outcome: 'completed' | 'cancelled' | 'failed' | 'paused' = 'completed';
  const current = request.current ?? (() => true);
  const checkCancelled = () => {
    checkNarrativeSignal(ac.signal);
    if (!current()) throw new DOMException('进度已变更，已忽略旧正文', 'AbortError');
  };
  const release = async () => {
    checkCancelled();
    if (!checkpoint) return;
    validateNarrative(checkpoint, session.rows(), session.turn(), preset?.name ?? '');
    if (useMp.getState().status === 'connected') throw new Error('联机状态已变化，已暂停本回合。');
    await flushChatWrites();
    checkCancelled();
    if (session.pendingId() !== checkpoint.meta.id) {
      throw new DOMException('正文检查点已变更', 'AbortError');
    }
    // SQLite 先核准运行编号、修订号及末楼，再允许进入第一个有副作用的结算步骤。
    setCanPauseNarrative(false);
    setNarrativePhase('正文已生成，正在提交…');
    session.beginCommit();
    await narrativeCheckpoints.finish(checkpoint.meta);
    if (!current() || session.pendingId() !== checkpoint.meta.id) {
      throw new DOMException('正文检查点已变更', 'AbortError');
    }
    session.clearPending();
  };
  if (checkpoint) setCanPauseNarrative(true);
  if (!narrateOnly) setNarrativePhase(useStream ? '等待模型响应…' : '等待完整回复…');
  let hasVisible = false;
  let hasReasoning = false;
  const markReasoning = () => {
    if (narrateOnly || hasReasoning || hasVisible || !current()) return;
    hasReasoning = true;
    timing.reasoning();
    setNarrativePhase('模型正在推理…');
  };
  const markVisible = (text: string | null) => {
    if (narrateOnly || hasVisible || !text?.trim()) return;
    hasVisible = true;
    timing.visible();
    setNarrativePhase('正在生成正文…');
  };
  const action = request.mvuInput ?? request.mvuUpdate?.input ?? checkpoint?.snapshot.userText ?? '';
  const promptTask = narrateOnly ? 'branchNarrative' : requestsSettlement(action) ? 'settlement' : 'narrative';
  const details = {
    label: narrateOnly ? '分支正文' : promptTask === 'settlement' ? '世界结算' : '正文生成',
    check: promptTask === 'settlement' ? 'settlement' as const : undefined,
    model: '', status: 0, reply: '', secrets: apiChain.flatMap(ep => String(ep.apiKey || '').split(/[\n,]/)).map(k=>k.trim()),
  };
  const started = Date.now();
  let traceId: number | undefined;
  let finish: string | undefined;
  let openThink = prefilledOpenThink;
  let readingStream = false;
  let provisionalId: number | undefined;
  const reading = readingChoices();
  const solo = () => !['connected','connecting'].includes(useMp.getState().status);
  try {
    const signal = ac.signal;
    checkCancelled();
    // 严格复用首次请求的变量视图，暂停恢复也不根据当前设置猜测回复格式。
    const original = checkpoint?.snapshot.messages ?? outMessages;
    const mvuPrompt = !narrateOnly && (request.mvu || checkpoint)
      ? request.mvuOriginal?.prompt ?? request.mvuUpdate?.prompt ?? findMvuPrompt(original) : undefined;
    const mvu = typeof mvuPrompt === 'string' ? { ...request.mvuOriginal, prompt: mvuPrompt, world: request.mvuWorld } : undefined;
    if (request.mvu && !mvu) throw Error('MVU 变量列表缺失，已停止本次请求。');
    if (mvu && isSeparateMvuPrompt(mvu.prompt) !== !!request.mvuUpdate) throw Error('MVU 请求方式与变量列表不符。');
    const jointMvu = !!mvu && !request.mvuUpdate;
    const forDisplay = (text: string) => mvu ? stripMvuUpdates(text) : text;
    const allowImages = captureBackground(signal);
    const { storyConfig, forceNarrativeThinking, skipNarrativeThinking } = useSettings.getState();
    const lightRecall = promptTask==='narrative' && !jointMvu && !openThink && solo() &&
      !forceNarrativeThinking && !skipNarrativeThinking && storyConfig?.mode !== 'off' &&
      storyConfig?.continuity !== false && storyConfig?.lightRecall !== false &&
      recallOnly(action) && !useCombat.getState().battle.active;
    const options: Parameters<typeof sendNarrativeRequest>[0] = {
      lightRecall,
      apiChain, preset, outMessages, useStream, signal, timing, task,
      storyPort: !narrateOnly && solo() ? () => current() && solo() ? pluginStoryPort() : undefined : undefined,
      promptProfile: useSettings.getState().promptProfile,
      jointMvu,
      jointMvuView: jointMvu ? mvu?.sentView?.data : undefined,
      promptTask,
      onInput(messages) {
        const last = messages.at(-1);
        openThink = prefilledOpenThink && last?.role === 'assistant' && /^\s*<think\b/i.test(last.content);
        apiDebugLog.replaceInput(narrLogId, messages);
        request.onInput?.(messages);
      },
    };
    const transport = await sendNarrativeRequest(options);
    checkCancelled();
    details.status = transport.response.status;
    details.model = transport.model;
    let preview: ((text: string) => void) | undefined;
    let streamId: number | undefined;
    if (useStream && !narrateOnly) {
      if (!transport.response.body) throw new Error('模型未返回内容');
      const streamMsgId = checkpoint?.meta.floorId ?? session.nextId();
      streamId = streamMsgId;
      setMessages(prev => checkpoint
        ? narrativeDraft(prev, checkpoint.meta, { id: streamMsgId, role: 'assistant', content: '', narrativeDraft: checkpoint.meta.draftKey })
        : [...prev, { id: streamMsgId, role: 'assistant', content: '' }]);
      session.resetImages();
      // 仅刷新实际变化的预览，隐藏思考时不重复写入同一个占位符。
      let lastContent: string | undefined;
      let lastThink: string | undefined;
      let updating = false;
      preview = text => {
        if (signal.aborted || !current()) return;
        const { visible: draft, think } = splitThinkStream(forDisplay(text), openThink);
        const prose = draft && stripContinuityEcho(draft, true);
        // 流式分片可停在标签内部，展示层暂时隐藏未完成的提示词，完整回复保持原样。
        const shownProse = prose && prose.includes('local_img') && metheusActive()
          ? stripLocalImages(prose).replace(/(?:<local_img>|【local_img】)[\s\S]*$/, '') : prose;
        const visible = shownProse && dndStreamText(shownProse);
        if (!hasVisible) {
          // 部分兼容接口忽略预填。没有显式标记时不把普通文本误报成原生推理。
          if (think && /<\/?(?:think|thinking|thought)\b/i.test(text)) markReasoning();
          if (hasReasoning && /<\/(?:think|thinking|thought)>/i.test(text)) timing.reasoningEnd();
          markVisible(visible);
        }
        if (visible && shownProse && solo()) {
          const shown=reading.stream(streamMsgId,shownProse);
          if (mvu && !request.mvuUpdate && !updating && /<UpdateVariable(?:\s|>)/i.test(text)) {
            updating=true;
            setNarrativePhase('正文可读，正在接收变量…');
          } else if (shown && !updating) setNarrativePhase('行动可先填入草稿，等待本轮完成…');
        }
        const hidden = useSettings.getState().thinkDisplay === 'hidden';
        const content = visible ?? (hidden ? '💭 思考中……' : '');
        const shownThink = hidden ? undefined : think ?? undefined;
        if (content === lastContent && shownThink === lastThink) return;
        lastContent = content;
        lastThink = shownThink;
        setMessages(prev => checkpoint && !isNarrativeDraft(prev.at(-1), checkpoint.meta)
          ? prev : markStreamPreview(prev, updatePreview(prev, streamMsgId, content, shownThink)));
        // 可恢复回合只在最终结算后走 runStoryImagePhase，避免暂停后重试产生重复配图。
        if (visible && !checkpoint && allowImages()) session.queueImages(visible, streamMsgId, allowImages);
      };
    }

    readingStream = useStream;
    const { raw, reply, usage, aborted } = await readRecoverableStory(transport, options, {
      onQuiet: narrateOnly ? undefined : quiet => {
        if (current() && !signal.aborted) session.setNarrativePhase(quiet ? '已超过 45 秒未收到新内容，仍在等待…' : phase);
      },
      signal, timing, useStream, preview, finish: reason => { finish = reason; }, capture: text => { details.reply = text; }, onReasoning: narrateOnly ? undefined : markReasoning,
    }, {
      check: checkCancelled, phase: setNarrativePhase,
      visible: text => {
        const prose = stripContinuityEcho(splitThinkStream(forDisplay(text), openThink).visible ?? '', true);
        // The recovery preview and continuation now begin with the visible prose.
        if (prose) openThink = false;
        return prose;
      },
    });
    readingStream = false;
    if (!current()) throw new DOMException('进度已变更，已忽略旧正文', 'AbortError');
    if (aborted || signal.aborted) {
      if (checkpoint && (signal.reason === 'narrative-pause' || !signal.aborted)) {
        throw new DOMException('本回合已暂停', 'AbortError');
      }
      if (streamId != null) {
        const id = streamId;
        const { visible, think } = splitThinkStream(forDisplay(reply), openThink);
        const partial = visible && displayNarrative(visible, session.filter);
        markVisible(partial);
        setMessages(prev => checkpoint && !isNarrativeDraft(prev.at(-1), checkpoint.meta)
          ? prev : updatePreview(prev, id, partial || '（已停止生成）', think ?? undefined)
            .map(row => checkpoint && isNarrativeDraft(row, checkpoint.meta) ? { ...row, narrativeDraft: undefined } : row));
      }
      apiDebugLog.finish(narrLogId, reply || '（已停止）', true, undefined, { usage, timing: timing.finish(true) });
      outcome = 'cancelled';
      return;
    }

    if (lightRecall && (preset?.n ?? 1)===1 && transport.protocol==='openai' &&
        /(?:^|[\]/:])gemini-4-hydrogen(?:-c)?$/i.test(transport.model) && missingRecallBody(reply, usage?.textOutput)) {
      // The stream reserves a row before any data arrives. The action already owns
      // this turn number. Keep the action and its checkpoint, discard its draft only.
      if (checkpoint) {
        setMessages(rows => current() && isNarrativeDraft(rows.at(-1),checkpoint.meta)
          ? rows.slice(0,-1) : rows);
      } else provisionalId = streamId;
      const note = '接口报告的正文用量与实际收到的短回复不符。已保留玩家输入，未发起变量更新或自动重试。';
      apiDebugLog.finish(narrLogId, '', false, note, {model:transport.model,usage});
      throw Error(note);
    }
    if (reply.trim()) details.reply = reply;
    // 有的中转在思考标签内直接结束流，没有抛出连接错误。仅检查显式标签，兼容忽略预填的模型。
    if (/^\s*<(?:think|thinking|thought)\b[^>]*>/i.test(reply) && !splitThinkStream(reply, false).visible) {
      throw Error('模型仅返回推理，未收到正文。');
    }
    if (!narrateOnly) timing.storyComplete();
    const parsed = parseNarrativeReply(reply, mvu, jointMvu);
    details.reply = parsed.text;
    if (worldEntryHeaderOnly(action, parsed.text)) {
      // 只撤回未提交的网页预览。桌面继续保留原检查点，重试沿用这次投放。
      provisionalId = streamId;
      throw Error('入场正文未完成，只收到投放信息。本轮未结算，请重试正文。');
    }
    traceId = receivedGeneration({ ...details, finish, ms: Date.now()-started });
    if (narrateOnly) {
      apiDebugLog.finish(narrLogId, raw, true, undefined, { usage });
      return displayNarrative(parsed.text, session.filter);
    }

    // 单包流可能在首帧预览前结束，仍要补记已经闭合的推理段。
    if (useStream && !hasVisible && parsed.think) {
      timing.reasoning();
      timing.reasoningEnd();
    }
    if (request.mvuUpdate && mvu) {
      checkCancelled();
      // 最后一帧通常还在节流队列中。先把解析过的可见正文放回同一草稿，
      // 变量、候选、图片和存档仍然只在正式发布时提交。
      if (streamId == null) {
        const id = checkpoint?.meta.floorId ?? session.nextId();
        streamId = id;
        setMessages(prev => checkpoint
          ? narrativeDraft(prev, checkpoint.meta, { id, role: 'assistant', content: '', narrativeDraft: checkpoint.meta.draftKey })
          : [...prev, { id, role: 'assistant', content: '' }]);
      }
      {
        const id = streamId;
        const content = displayNarrative(forDisplay(parsed.text), session.filter);
        if (content.trim()) {
          markVisible(content);
          if (solo()) reading.show(id,parsed.dndChoices);
          setMessages(prev => checkpoint && !isNarrativeDraft(prev.at(-1), checkpoint.meta)
            ? prev : markStreamPreview(prev, updatePreview(prev, id, content, undefined)));
        }
      }
      provisionalId = streamId;
      setNarrativePhase(hasVisible ? '正文已显示，正在核对变量…' : '正在核对变量…');
      parsed.mvu = await requestMvuUpdate(request.mvuUpdate, parsed.text, signal);
      checkCancelled();
    }
    if (parsed.mvu) {
      if (!request.mvuUpdate) {
        parsed.mvu.finish = finish;
        parsed.mvu.traceId = traceId;
        reportGenerationReview(traceId, ['随正文返回的 MVU 变量单独核对更新路径和操作顺序。',
          lengthLimit(finish) || blockedOutput(finish) ? '回复不完整，已拦截变量更新。'
            : parsed.mvu.update ? '收到变量更新内容，实际变更以本楼结算为准。' : '未提取到变量更新内容。']);
        if (lengthLimit(finish)) parsed.mvu.pending = '接口达到输出上限，未执行可能截断的变量更新。';
        else if (blockedOutput(finish)) parsed.mvu.pending = '接口未返回可执行的正式更新。';
      }
      if (useSettings.getState().mvuGuardMode !== 'native' && useSettings.getState().variableAutoRepair) {
        const input = request.mvuInput ?? request.mvuUpdate?.input ?? checkpoint?.snapshot.userText ?? '';
        const endpoint = apiChain[transport.routeIndex ?? 0];
        const repaired = await repairMvuTurn(parsed.text, parsed.mvu, input, request.mvuGrants ?? [], endpoint, signal, current, setNarrativePhase);
        checkCancelled();
        parsed.text = repaired.text;
        parsed.mvu = repaired.source;
      }
    }
    if (!parsed.mvu && action.trim() === '【结算任务】' && !lengthLimit(finish) && !blockedOutput(finish))
      parsed.text = normalizeReturnWarning(action, parsed.text, visitTasks(useMisc.getState()));
    if (!parsed.mvu && isSettlementCard(action, parsed.text)
        && (lengthLimit(finish) || blockedOutput(finish))) {
      throw Error('世界结算回复被截断，未发放奖励。');
    }
    await release();
    checkCancelled();
    const id = streamId ?? checkpoint?.meta.floorId ?? session.nextId();
    const ownsPreview = streamId == null ? undefined : (row: ChatMessage) => checkpoint
      ? isNarrativeDraft(row, checkpoint.meta) : row.id === id && row.role === 'assistant' && !row.narrativeDraft;
    if (checkpoint && requestsSettlement(action) && Array.isArray(checkpoint.snapshot.settlementParty))
      setSettlementWhitelist(checkpoint.snapshot.settlementParty);
    return session.publish(parsed, { id, ownsPreview }, content => {
      provisionalId = undefined;
      setRawResponse(raw);
      markVisible(content);
      apiDebugLog.finish(narrLogId, reply, true, undefined, { model: transport.model, usage, timing: timing.finish() });
    });
  } catch (error) {
    outcome = checkpoint && ac.signal.reason === 'narrative-pause' ? 'paused' : ac.signal.aborted ? 'cancelled' : 'failed';
    if (outcome === 'failed' && !traceId && details.reply) {
      // 断流可能早于首次预览。只在失败时清理一次，避免逐分片扫描全文或改变思考展示。
      const partial = readingStream && openThink ? splitThinkStream(details.reply, true).visible : details.reply;
      details.reply = stripLeakedThinking(partial ?? '').replace(/<(?:think|thinking|thought)\b[\s\S]*$/i, '');
    }
    if (outcome === 'failed') reportGenerationFailure({
      ...details, finish, status: details.status || undefined, error, ms: Date.now()-started,
      traceId, stage: traceId ? '写入' : details.status ? '响应' : '接口',
    });
    throw error;
  } finally {
    reading.clear();
    task?.finish(outcome);
    if (!narrateOnly && current() && (!checkpoint || !session.pendingId() || session.pendingId() === checkpoint.meta.id)) {
      setNarrativePhase('');
      setCanPauseNarrative(false);
      // 无桌面检查点的独立更新也可能被取消。只撤销本次尚未提交的临时楼层。
      if (!checkpoint && provisionalId != null && outcome !== 'completed') {
        const id = provisionalId;
        setMessages(prev => current() && prev.at(-1)?.id === id && prev.at(-1)?.role === 'assistant'
          && !prev.at(-1)?.narrativeDraft ? prev.slice(0, -1) : prev);
      }
    }
    if (checkpoint && current() && session.pendingId() === checkpoint.meta.id) {
      stopAutoAdvance();
      if (ac.signal.aborted && ac.signal.reason !== 'narrative-pause') {
        await narrativeCheckpoints.discard(checkpoint.meta);
        if (current() && session.pendingId() === checkpoint.meta.id) {
          session.clearPending();
          setMessages(prev => prev.filter(m => !isNarrativeDraft(m, checkpoint.meta)));
        }
      }
    }
  }
}
