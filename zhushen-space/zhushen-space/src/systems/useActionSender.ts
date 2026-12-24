import { flushSync } from 'react-dom';
import type { Dispatch, SetStateAction } from 'react';
import { isDesktop } from '../platform';
import { useComposer } from '../store/composerStore';
import { useMp } from '../store/multiplayerStore';
import { setLastUserMessage } from '../store/promptOverrideStore';
import { useSettings } from '../store/settingsStore';
import { runAutoDice } from './autoDice';
import { captureBackground } from './backgroundTasks';
import { ensureBuiltins } from './builtinPresets';
import type { ImageQueue } from './inputImages';
import type { ChatMessage } from './chatMessage';
import { canSendFromTail } from './messageWindow';
import { prepareRoomAction, useHostWait, type QueuedInput } from './mpActions';
import type { useMpEvents } from './mpEvents';
import { sameRoomTurn } from './mpSession';
import type { createNarrativePipeline } from './narrativePipeline';
import type { NarrativePlanning } from './narrativePlanning';
import type { NarrativeState } from './narrativeState';
import type { createNarrativeViews } from './narrativeViews';
import { resolveActivePreset } from './presetStartup';
import type { TurnManager } from './turnManager';
import { returnTurnDraft, submitTurn } from './turnSubmission';
import { captureTurnTarget } from './turnTarget';
import type { useConversation } from './useConversation';
import type { useTurnReviews } from './useTurnReviews';
import type { useTurnSaves } from './useTurnSaves';

type SendOptions = { auto?: () => boolean; queued?: QueuedInput; forceMpSend?: boolean; replay?: { images?: string[]; submitted(): void } };

interface Session {
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'beforeChange' | 'beforeTurn'>;
  state: NarrativeState;
  conversation: Pick<ReturnType<typeof useConversation>, 'pageRef' | 'hydrated' | 'turn' | 'beginTail' | 'endTail' | 'ensureFull' | 'setMessages'>;
  messagesRef: { current: ChatMessage[] };
  msgId: { current: number };
  attachments: ImageQueue;
  setGenError: Dispatch<SetStateAction<string>>;
  pending(): boolean;
  editing: boolean;
  reviewing: boolean;
  planning: NarrativePlanning;
  reviews: ReturnType<typeof useTurnReviews>;
  views: Pick<ReturnType<typeof createNarrativeViews>, 'renderInput'>;
  callApi: ReturnType<typeof createNarrativePipeline>['callApi'];
  runPovTurn: ReturnType<typeof useMpEvents>['runPovTurn'];
  stopGeneration(): void;
  stopAutoAdvance(): void;
}

/** 联机等待、手动发送、循环推进与回退重发只在这里申请发送锁。 */
export function useActionSender(session: Session) {
  const { turns, state, saves, messagesRef, msgId, attachments, setGenError,
    callApi, planning, reviews, runPovTurn, stopGeneration, stopAutoAdvance } = session;
  const { pageRef, hydrated, turn: tailTurn, beginTail, endTail, ensureFull, setMessages } = session.conversation;
  const { lastUserInputRef, invalidateReplay } = state;
  const { renderInput } = session.views;
  const { waitingSubmit, forceHostSend, cancelHostSend, queued, hold } = useHostWait(
    turns.busy,
    (input, force) => sendMessage(input.text, { queued: input, forceMpSend: force }),
    (text, images) => {
      useComposer.getState().update(draft => returnTurnDraft(draft, text));
      if (images.length) attachments.append(images);
    },
  );

  async function sendMessage(textArg?: string, sendOpts: SendOptions = {}) {
    const startedAt = performance.now();
    const fromAuto = !!sendOpts.auto;
    if (!fromAuto) stopAutoAdvance();
    if (session.pending() || turns.snapshot().operation === 'recover') {
      stopAutoAdvance();
      setGenError('请先处理未完成的正文，再发送新的行动。');
      return;
    }
    const draft = useComposer.getState();
    const text = (textArg ?? draft.value).trim();
    if (!text || !hydrated.current || turns.busy || session.reviewing) return;
    if (session.editing) {
      setGenError('请先保存或取消当前楼层的编辑。');
      return;
    }
    if (turns.snapshot().unfinished && !turns.isSettling()) {
      stopAutoAdvance();
      setGenError('本回合尚未完成，请先重试、回退或确认保留当前进度。');
      return;
    }
    if (queued()) { setGenError('已有行动等待队友，请先直接发送或取消等待。'); return; }
    const input = textArg == null ? attachments.capture() : undefined;
    if (textArg == null && !input) return;
    const room = useMp.getState();
    await turns.run('send', async () => {
      const active = captureBackground();
      const current = () => active() && sameRoomTurn(room);
      try {
        if (sendOpts.replay) await ensureBuiltins();
        if (current()) await sendAction(text, input && { ...input, draft }, startedAt, sendOpts, current);
      } catch (error) {
        stopAutoAdvance();
        if (current()) setGenError('本次行动未完成。' + (error instanceof Error ? error.message : String(error)));
      } finally {
        planning.clearDraft();
        if (tailTurn.current) endTail();
        if (turns.snapshot().unfinished && !turns.isSettling()) stopAutoAdvance();
      }
    });
  }

  async function sendAction(text: string, input: { draft: ReturnType<typeof useComposer.getState>; images: string[]; consume(): void } | undefined,
    startedAt: number, sendOpts: SendOptions, live: () => boolean) {
    // 写入回退点之前可以撤销自动发送。落盘开始后，停止循环只取消后续回合。
    let reserved = false;
    const current = () => live() && (reserved || !sendOpts.auto || sendOpts.auto());
    if (pageRef.current) {
      const settings = useSettings.getState();
      const reads = Object.values(settings.phaseSched ?? {}).map(schedule => schedule?.read ?? 1);
      if (useMp.getState().status === 'connected' ||
          !canSendFromTail(messagesRef.current, settings.historyLimit, reads) || !beginTail()) {
        if (!await ensureFull()) return;
      }
    }
    if (!current()) return;
    const draft = input?.draft;
    const turnImages = input?.images ?? sendOpts.queued?.images ?? sendOpts.replay?.images ?? [];
    const canCommit = () => current() && !turns.snapshot().unfinished;
    function submitted() {
      // 新草稿与旧草稿即使同文同图，也只消费发送前捕获的那份。
      if (draft && draft === useComposer.getState()) draft.clear();
      input?.consume();
      sendOpts.queued?.sent();
    }
    const route = await prepareRoomAction({
      text, images: turnImages, current, canCommit, error: setGenError, force: sendOpts.forceMpSend,
      hold, saves, consume: submitted, pov: runPovTurn, invalidate: invalidateReplay, stop: stopAutoAdvance,
      append(content) {
        const id = ++msgId.current;
        setMessages(rows => [...rows, { id, role: 'user', content }]);
      },
      remember(input) { lastUserInputRef.current = input; },
    });
    if (!route || !current()) return;
    const { connected, effectiveText } = route;

    const history = messagesRef.current;
    const matching = captureTurnTarget(() => messagesRef.current, state.capturePublication());
    const valid = () => current() && matching();
    // 检定和审核期间允许取消，但不能把旧历史的决定提交到编辑后的新对话。
    try { planning.startMindflowForTurn(text, history); }
    catch (error) { console.warn('[心流] 本回合跳过', error); }
    const { userDisplayText, userPromptText } = renderInput(effectiveText, resolveActivePreset(useSettings.getState()));
    const narrative = await submitTurn({
      text, prompt: userPromptText, history, images: turnImages, startedAt,
      connected, auto: !!sendOpts.auto, skipOutline: !!sendOpts.replay,
      current: valid, roll: input => runAutoDice(input, valid), generate: callApi,
      settings() {
        const s = useSettings.getState();
        return { outline: s.outlineEnabled, planningReview: s.planningReview,
          guidance: s.plotGuidance };
      },
      reviewDice: result => reviews.reviewDice(text, result, valid),
      review: (mode, apiText, dice) => mode === 'outline'
        ? reviews.reviewOutline(apiText, history, dice, turnImages, callApi, stopGeneration)
        : planning.runPlanReview(apiText, history),
      async checkpoint() {
        if (turns.snapshot().generating) {
          setGenError('上一份审核稿正在停止，请稍后重新发送。');
          return false;
        }
        if (!await saves.beforeTurn(() => {
          if (!canCommit() || !matching()) return false;
          reserved = true;
          return true;
        })) {
          stopAutoAdvance();
          return false;
        }
        return true;
      },
      append(cards) {
        const userMsg: ChatMessage = {
          id: ++msgId.current, role: 'user', content: userDisplayText,
          ...(userDisplayText !== effectiveText && { raw: effectiveText }),
          ...(turnImages.length && { inputImages: turnImages }),
          ...(cards.length && { dice: cards }),
        };
        const add = () => setMessages(prev => [...prev, userMsg]);
        submitted();
        sendOpts.replay?.submitted();
        if (isDesktop() && !connected) {
          flushSync(add);
          return userMsg.id;
        }
        add();
      },
      withdraw() {
        if (!live()) return;
        if (!matching()) {
          setGenError('对话在审核期间已改变，本次行动未发送。请检查后重新发送。');
          return;
        }
        // 细纲和规划暂借提示词里的玩家输入。审核取消后，手动重算仍使用上次已提交的行动。
        setLastUserMessage(lastUserInputRef.current);
        if (draft && useComposer.getState() !== draft) useComposer.getState().update(value => returnTurnDraft(value, text));
      },
    });
    route.publish(narrative);
  }

  return { sendMessage, waitingSubmit, forceHostSend, cancelHostSend };
}
