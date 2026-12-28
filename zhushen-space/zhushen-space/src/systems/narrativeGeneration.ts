import { receivedGeneration, reportGenerationFailure } from './generationDiagnostics';
import { isDesktop } from '../platform';
import { beginModelTask } from '../platform/modelTasks';
import { useMp } from '../store/multiplayerStore';
import { useSettings, type ApiConfig, type TextGenPreset } from '../store/settingsStore';
import { apiDebugLog } from './apiDebugLog';
import { captureBackground } from './backgroundTasks';
import { flushChatWrites } from './chatDb';
import type { ChatMessage } from './chatMessage';
import { narrativeCheckpoints, validateNarrative, isNarrativeDraft, narrativeDraft, type NarrativeClaim } from './narrativeCheckpoint';
import { displayNarrative, parseNarrativeReply, stripOutlineThinking, type NarrativeFilter, type NarrativeTarget } from './narrativeOutput';
import { checkNarrativeSignal, readNarrativeReply, sendNarrativeRequest, type NarrativeMessage } from './narrativeRequest';
import { updatePreview } from './narrativeStream';
import type { NarrativeTimer } from './narrativeTiming';
import { splitThinkStream } from './stateApply';
import { markStreamPreview } from './streamPreview';
import { stripMvuUpdates } from './mvu/protocol';
import { findMvuPrompt, isSeparateMvuPrompt, type MvuSource } from './mvu/narrative';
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
  isOutline: boolean;
  narrateOnly: boolean;
  mvu?: boolean;
  mvuUpdate?: MvuRequest;
  mvuWorld?: string;
  mvuOriginal?: MvuSource;
  onDelta?: (text: string) => void;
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
  const { ac, apiChain, preset, outMessages, useStream, prefilledOpenThink, isOutline, narrateOnly,
    onDelta, narrLogId, checkpoint, timing } = request;
  const { setMessages, setCanPauseNarrative, setNarrativePhase, setRawResponse, stopAutoAdvance } = session;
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
  const details = {
    label: isOutline ? '细纲生成' : narrateOnly ? '分支正文' : '正文生成',
    model: '', status: 0, reply: '', secrets: apiChain.flatMap(ep => String(ep.apiKey || '').split(/[\n,]/)).map(k=>k.trim()),
  };
  const started = Date.now();
  let traceId: number | undefined;
  let provisionalId: number | undefined;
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
    const forDisplay = (text: string) => mvu ? stripMvuUpdates(text) : text;
    const allowImages = captureBackground(signal);
    let openThink = prefilledOpenThink;
    const transport = await sendNarrativeRequest({
      apiChain, preset, outMessages, useStream, signal, timing, task,
      promptProfile: useSettings.getState().promptProfile,
      promptTask: isOutline ? 'outline' : narrateOnly ? 'branchNarrative' : 'narrative',
      onInput(messages) {
        const last = messages.at(-1);
        openThink = prefilledOpenThink && last?.role === 'assistant' && /^\s*<think\b/i.test(last.content);
        apiDebugLog.replaceInput(narrLogId, messages);
        request.onInput?.(messages);
      },
    });
    checkCancelled();
    details.status = transport.response.status;
    details.model = transport.model;
    let preview = isOutline ? onDelta : undefined;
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
      preview = text => {
        if (signal.aborted || !current()) return;
        const { visible, think } = splitThinkStream(forDisplay(text), openThink);
        if (!hasVisible) {
          // 部分兼容接口忽略预填。没有显式标记时不把普通文本误报成原生推理。
          if (think && /<\/?(?:think|thinking|thought)\b/i.test(text)) markReasoning();
          if (hasReasoning && /<\/(?:think|thinking|thought)>/i.test(text)) timing.reasoningEnd();
          markVisible(visible);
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

    const { raw, reply, usage, aborted } = await readNarrativeReply(transport, {
      signal, timing, useStream, preview, capture: text => { details.reply = text; }, onReasoning: narrateOnly ? undefined : markReasoning,
    });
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

    if (reply.trim()) details.reply = reply;
    if (!narrateOnly) timing.storyComplete();
    const parsed = parseNarrativeReply(reply, mvu);
    details.reply = parsed.text;
    traceId = receivedGeneration({ ...details, ms: Date.now()-started });
    if (narrateOnly) {
      apiDebugLog.finish(narrLogId, raw, true, undefined, { usage });
      return isOutline ? stripOutlineThinking(parsed.text) : displayNarrative(parsed.text, session.filter);
    }

    // 单包流可能在首帧预览前结束，仍要补记已经闭合的推理段。
    if (useStream && !hasVisible && parsed.think) {
      timing.reasoning();
      timing.reasoningEnd();
    }
    if (request.mvuUpdate && mvu) {
      checkCancelled();
      const id = streamId ?? checkpoint?.meta.floorId ?? session.nextId();
      const content = displayNarrative(forDisplay(parsed.text), session.filter);
      if (content.trim()) {
        const existing = streamId !== undefined;
        streamId = provisionalId = id;
        const row: ChatMessage = { id, role: 'assistant', content };
        setMessages(prev => {
          if (!current()) return prev;
          if (existing) {
            if (checkpoint && !isNarrativeDraft(prev.at(-1), checkpoint.meta)) return prev;
            return markStreamPreview(prev, updatePreview(prev, id, content, undefined));
          }
          return checkpoint ? narrativeDraft(prev, checkpoint.meta, { ...row, narrativeDraft: checkpoint.meta.draftKey }) : [...prev, row];
        });
        markVisible(content);
      }
      setNarrativePhase(hasVisible ? '正文已显示，正在核对变量…' : '正在核对变量…');
      parsed.mvu = await requestMvuUpdate(request.mvuUpdate, parsed.text, signal);
      checkCancelled();
    }
    await release();
    checkCancelled();
    const id = streamId ?? checkpoint?.meta.floorId ?? session.nextId();
    const ownsPreview = streamId == null ? undefined : (row: ChatMessage) => checkpoint
      ? isNarrativeDraft(row, checkpoint.meta) : row.id === id && row.role === 'assistant' && !row.narrativeDraft;
    return session.publish(parsed, { id, ownsPreview }, content => {
      provisionalId = undefined;
      setRawResponse(raw);
      markVisible(content);
      apiDebugLog.finish(narrLogId, reply, true, undefined, { model: transport.model, usage, timing: timing.finish() });
    });
  } catch (error) {
    outcome = checkpoint && ac.signal.reason === 'narrative-pause' ? 'paused' : ac.signal.aborted ? 'cancelled' : 'failed';
    if (outcome === 'failed') reportGenerationFailure({
      ...details, status: details.status || undefined, error, ms: Date.now()-started,
      traceId, stage: traceId ? '写入' : details.status ? '响应' : '接口',
    });
    throw error;
  } finally {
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
