import { settlementUnavailable } from './settlementDraft';
import { replayWorldEntry } from './worldEntry';
import { flushSync } from 'react-dom';
import type { Dispatch, SetStateAction } from 'react';
import { isDesktop } from '../platform';
import { useComposer } from '../store/composerStore';
import { useDice } from '../store/diceStore';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { isMvuMode } from '../store/variableMode';
import { commitStoryHistory, runAutoDice, storyActorKey, type AutoDiceOut } from './autoDice';
import { repeatsFailedCheck, storyContext } from './storyTurn';
import { captureBackground } from './backgroundTasks';
import { ensureBuiltins } from './builtinPresets';
import type { ImageQueue } from './inputImages';
import type { ChatMessage } from './chatMessage';
import { canSendFromTail } from './messageWindow';
import { prepareRoomAction, useHostWait, type QueuedInput } from './mpActions';
import type { useMpEvents } from './mpEvents';
import { sameRoomTurn } from './mpSession';
import type { createNarrativePipeline } from './narrativePipeline';
import type { NarrativeState } from './narrativeState';
import type { createNarrativeViews } from './narrativeViews';
import { resolveActivePreset } from './presetStartup';
import type { TurnManager } from './turnManager';
import { returnTurnDraft, submitTurn } from './turnSubmission';
import { captureTurnTarget } from './turnTarget';
import type { useConversation } from './useConversation';
import type { useTurnReviews } from './useTurnReviews';
import type { useTurnSaves } from './useTurnSaves';

type SendOptions = { auto?: () => boolean; queued?: QueuedInput; forceMpSend?: boolean; replay?: { entry?: import('./worldEntryReplay').EntryReplay; images?: string[]; decision?: AutoDiceOut; submitted(): void } };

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
  reviews: ReturnType<typeof useTurnReviews>;
  views: Pick<ReturnType<typeof createNarrativeViews>, 'renderInput'>;
  callApi: ReturnType<typeof createNarrativePipeline>['callApi'];
  runPovTurn: ReturnType<typeof useMpEvents>['runPovTurn'];
  stopAutoAdvance(): void;
  onActionPosted?(id: number): void;
}

/** 联机等待、手动发送、循环推进与回退重发只在这里申请发送锁。 */
export function useActionSender(session: Session) {
  const { turns, state, saves, messagesRef, msgId, attachments, setGenError,
    callApi, reviews, runPovTurn, stopAutoAdvance } = session;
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
    const unavailable = settlementUnavailable(text);
    if (unavailable) { stopAutoAdvance(); setGenError(unavailable); return; }
    const input = textArg == null ? attachments.capture() : undefined;
    if (textArg == null && !input) return;
    const room = useMp.getState();
    await turns.run('send', async () => {
      const active = captureBackground();
      const current = () => active() && sameRoomTurn(room);
      try {
        if (sendOpts.replay) await ensureBuiltins();
        // 开局快照恢复到创角完成、首楼尚未写入的时刻。沿用创角原文和楼号，跳过普通行动的正则与掷骰。
        if (sendOpts.replay && !sendOpts.replay.entry && !messagesRef.current.length && state.turnCountRef.current === 0) {
          if (!current() || msgId.current !== 0 || !isMvuMode() || !textArg ||
              sendOpts.replay.images?.length || sendOpts.replay.decision) return;
          msgId.current = 1;
          flushSync(() => setMessages([{ id: 1, role: 'user', content: textArg }]));
          sendOpts.replay.submitted();
          await callApi(textArg, [], { anchorId: 1 });
          return;
        }
        if (current()) await sendAction(text, input && { ...input, draft }, startedAt, sendOpts, current);
      } catch (error) {
        stopAutoAdvance();
        if (current() && sendOpts.replay?.entry) throw error;
        if (current()) setGenError('本次行动未完成。' + (error instanceof Error ? error.message : String(error)));
      } finally {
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
      settled: () => turns.waitForSettlement(null),
      text, images: turnImages, current, canCommit, error: setGenError, force: sendOpts.forceMpSend,
      hold, saves, consume: submitted, pov: runPovTurn, invalidate: invalidateReplay, stop: stopAutoAdvance,
      append(content) {
        const mp = useMp.getState();
        const mpActionKey = mp.role === 'player' && mp.room && mp.mySeatId && mp.turn
          ? [mp.room.roomId, mp.mySeatId, mp.turn.turnId].join('/') : undefined;
        const id = ++msgId.current;
        setMessages(rows => {
          if (mpActionKey && rows.some(row => row.mpActionKey === mpActionKey))
            return rows.map(row => row.mpActionKey === mpActionKey ? { ...row, content } : row);
          return [...rows, { id, role: 'user', content, mpActionKey }];
        });
      },
      remember(input) { lastUserInputRef.current = input; },
    });
    if (!route) return;
    try {
      if (!current()) return;
      const { connected, effectiveText } = route;

      const history = messagesRef.current;
      // 继续发送会替换首轮重算快照。保留草稿和快照，先让玩家修正这次建档。
      // 没有匹配快照的旧档无法重算，不能把玩家困在旧楼。
      const latest = history.at(-1);
      if (!connected && !sendOpts.replay && latest?.role === 'assistant' && latest.mvu?.pending &&
          isMvuMode() && state.turnCountRef.current === 1) {
        const anchor = state.replayAnchor.current;
        if (anchor?.opening && anchor.mvuBefore && anchor.id === latest.id && anchor.displayed === latest.content) {
          stopAutoAdvance();
          setGenError('首轮 MVU 建档尚未完成。请先展开「MVU 结算」，重 Roll MVU 或修正本楼变量，再发送下一轮行动。');
          return;
        }
      }
      const diceSettings = useDice.getState().settings;
      if (!connected && !sendOpts.replay && diceSettings.enabled && diceSettings.autoMode &&
          repeatsFailedCheck(history, text, turnImages, diceSettings.mode, storyActorKey)) {
        stopAutoAdvance();
        setGenError('这次行动已检定失败。请换一种做法，或写明新的条件再尝试。');
        return;
      }
      const context = !connected && !sendOpts.replay?.decision ? storyContext(history) : '';
      const matching = captureTurnTarget(() => messagesRef.current, state.capturePublication());
      const valid = () => current() && matching();
      // 检定和审核期间允许取消，但不能把旧历史的决定提交到编辑后的新对话。
      // 世界卡首次由入场流程原样发送，重发也保留原文，避免普通输入正则改写目标世界。
      const { userDisplayText, userPromptText } = sendOpts.replay?.entry
        ? { userDisplayText: text, userPromptText: text }
        : renderInput(effectiveText, resolveActivePreset(useSettings.getState()));
      const narrative = await submitTurn({
        text, prompt: userPromptText, history, images: turnImages, startedAt,
        connected,
        decision: sendOpts.replay?.decision,
        current: valid, roll: input => runAutoDice(input, valid, context, history, !!sendOpts.auto), generate: callApi,
        reviewDice: result => reviews.reviewDice(text, result, valid, context),
        async checkpoint() {
          if (turns.snapshot().generating) {
            setGenError('上一轮正文正在停止，请稍后重新发送。');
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
        append(cards, block) {
          if (sendOpts.replay?.entry) replayWorldEntry(sendOpts.replay.entry, msgId.current + 1);
          const userMsg: ChatMessage = {
            id: ++msgId.current, role: 'user', content: userDisplayText,
            ...(!sendOpts.replay?.entry && userDisplayText !== effectiveText && { raw: effectiveText }),
            ...(turnImages.length && { inputImages: turnImages }),
            ...(cards.length && { dice: cards }),
            ...(!connected && { diceBlock: block }),
          };
          const add = () => setMessages(prev => [...prev, userMsg]);
          submitted();
          sendOpts.replay?.submitted();
          const anchor = isDesktop() && !connected;
          if (anchor) flushSync(add);
          else add();
          if (!sendOpts.replay?.decision && cards.length) commitStoryHistory(cards);
          session.onActionPosted?.(userMsg.id);
          if (anchor) return userMsg.id;
        },
        withdraw() {
          if (!live()) return;
          if (!matching()) {
            setGenError('对话在审核期间已改变，本次行动未发送。请检查后重新发送。');
            return;
          }
          if (draft && useComposer.getState() !== draft) useComposer.getState().update(value => returnTurnDraft(value, text));
        },
      });
      await route.publish(narrative);
    } finally { route.release?.(); }
  }

  return { sendMessage, waitingSubmit, forceHostSend, cancelHostSend };
}
