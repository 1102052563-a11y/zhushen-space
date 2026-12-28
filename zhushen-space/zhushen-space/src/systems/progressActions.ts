import type { Dispatch, SetStateAction } from 'react';
import { useNpc } from '../store/npcStore';
import { useMp } from '../store/multiplayerStore';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import { isMvuMode } from '../store/variableMode';
import { isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';
import { retrySelection } from './mvu/moduleRetry';
import { rerollMvuUpdate } from './mvu/request';
import { mvuGuardMode } from './mvu/guardMode';
import type { MvuIssue } from './mvu/settlementGroups';
import { StateTransactionError } from './stateTransaction';
import type { MvuReroll } from './mvu/narrative';
import { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import type { NarrativeState } from './narrativeState';
import { lastRow } from './recentNarrative';
import { clearReplay } from './resumeFlag';
import { loadSlot, UNDO_ID } from './saveManager';
import type { TurnManager } from './turnManager';
import { stageRecalculation, stageRegeneration } from './turnReplay';
import { captureTurnTarget, confirmTurn, type ConfirmAction, type TurnConfirmation } from './turnTarget';
import type { useTurnSaves } from './useTurnSaves';

interface Session {
  state: NarrativeState;
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'beforeChange' | 'beforeManual' | 'beforeUndo' | 'turnPoint' | 'manualPoint'>;
  messagesRef: { current: ChatMessage[] };
  updateFloor?(id: number, change: (rows: ChatMessage[]) => ChatMessage[]): void;
  ready(): boolean;
  ensureFull(): Promise<boolean>;
  paged(): boolean;
  stopAutoAdvance(): void;
  showConfirmation(action: TurnConfirmation | null): void;
  setGenError: Dispatch<SetStateAction<string>>;
}

/** 保存及回退共用同一操作锁。重放只在目标进度已提交后激活。 */
export function createProgressActions(ctx: Session) {
  const { turns, state, saves, messagesRef, stopAutoAdvance, setGenError } = ctx;
  const { turnCountRef, replayAnchor, lastUserInputRef, lastRawNarrativeRef, savedDrops } = state;
  const target = () => captureTurnTarget(() => messagesRef.current, state.capturePublication());
  const busy = () => !ctx.ready() || turns.busy || turns.isSettling();
  const changed = '对话或回合已变化，请重新确认。';

  function setConfirmAction(action: ConfirmAction | null) {
    if (!action) return ctx.showConfirmation(null);
    stopAutoAdvance();
    const matches = target();
    const unfinished = turns.snapshot().unfinished;
    ctx.showConfirmation(confirmTurn(action, turnCountRef.current,
      () => matches() && unfinished === turns.snapshot().unfinished && !busy(),
      () => setGenError(busy() ? '请等当前操作完成后重新确认。' : changed)));
  }

  async function runSaveAction(action: (rows: ChatMessage[]) => Promise<void>, replace: boolean) {
    if (busy()) {
      throw new Error('请等当前对话和回合结算完成后再操作。');
    }
    if (!replace && turns.snapshot().unfinished) {
      throw new Error('本回合未完成。请先撤销本次行动或确认保留现状，再保存。');
    }
    const current = target();
    const ran = await turns.run(replace ? 'restore' : 'save', async () => {
      stopAutoAdvance();
      const ready = replace ? await saves.beforeChange() : await saves.beforeManual();
      if (!ready) throw new Error('本回合写入尚未完成，请先检查存档提示。');
      if (!current()) throw Error(changed);
      if (replace) clearReplay();
      await action(messagesRef.current);
      if (replace) turns.restored();
    });
    if (!ran) throw Error('当前操作尚未结束，请稍后重试。');
  }

  // 三个操作共用同一次验证。读档成功前，刷新页面也不会误执行重发或重复结算。
  const rollbackTurn = () => restorePreviousTurn('rollback');
  const regenerateTurn = () => restorePreviousTurn('regen');
  const regenerateVarsOnly = () => restorePreviousTurn('revar');

  function reRollMvu(id: number, issueIndex?: number) {
    if (busy()) return;
    const last = messagesRef.current.at(-1);
    if (last?.mvu?.pending && isMvuStoryRefusal(last.content)) return setGenError(storyRefusalReason);
    const anchor = replayAnchor.current;
    if (!isMvuMode()) return setGenError('请先在单机的「演化调度」中启用「MVU 同步更新」。');
    if (turns.snapshot().unfinished || last?.id !== id || !last.mvu || anchor?.id !== id || !anchor.mvuBefore) {
      return setGenError('只能重 Roll 最新一条有匹配快照的 MVU 回复。');
    }
    const targetIssue = issueIndex === undefined ? undefined : last.mvu.issues?.[issueIndex];
    if (issueIndex !== undefined && !targetIssue?.indices?.length) return setGenError('该模块已处理或无法单独重算。');
    setConfirmAction({
      title: targetIssue ? '只重算「' + targetIssue.module + '」' : '重 Roll MVU',
      desc: targetIssue ? '只请求一次，修正第 ' + targetIssue.indices!.map(i => i + 1).join('、') +
        ' 条操作。其他模块沿用原代码。将恢复行动前的进度并重放本轮，本轮之后的面板交易和手动修改会回退。是否继续？'
        : '保留正文、选项和已有配图，用当前 MVU 接口重新生成一次变量。新代码通过格式检查后会回到行动前重放本轮。本轮之后的手动修改会回退，包含面板消费和获得的物品。继续吗？',
      run: () => { void restorePreviousTurn('mvu', id, issueIndex); },
    });
  }

  function repairMvu(id: number) {
    if (busy() || !isMvuMode() || turns.snapshot().unfinished) return;
    const row = messagesRef.current.at(-1);
    if (!row?.mvu?.pending || row.id !== id || !ctx.updateFloor)
      return setGenError('只能修复最新一条未应用的 MVU 回复。');
    const input = lastRow(messagesRef.current, m => m.role === 'user');
    const turn = turnCountRef.current;
    if (!input && (turn !== 1 || ctx.paged())) return setGenError('未找到本轮玩家输入，请先展开历史。');
    if (isMvuStoryRefusal(row.content)) return setGenError(storyRefusalReason);
    const matches = target();
    const current = () => matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling();
    const anchor = replayAnchor.current;
    if (anchor?.id === id && anchor.displayed !== row.content) return setGenError('最新正文已编辑，不能应用旧更新。');
    const report = (error: unknown) => {
      if (current()) setGenError('MVU 本地修复未完成。' + (error instanceof Error ? error.message : '请检查原始代码。'));
    };
    stopAutoAdvance();
    void import('./mvu/localRepair').then(({ previewLocalRepair }) => {
      if (!current() || busy()) return;
      const matched = anchor?.id === id && anchor.turn === turn ? anchor : undefined;
      const action = previewLocalRepair({ row, input: matched?.input ?? input?.content ?? '', turn,
        anchor: matched?.mvuBefore, strict: mvuGuardMode() === 'manual' });
      setConfirmAction({
        title: '修复并重新应用 MVU',
        desc: '仅对本楼原始回复进行本地校验，保留正文、选项、配图和原代码。' +
          (action.sameBaseline ? '已匹配本轮行动前的变量。' : '没有匹配的行动前快照，仅允许档案和场景修复，不能重放收支。') +
          '请查看待写入的内容。确认后更新当前进度，不增加回合或请求次数。',
        preview: action.preview,
        run() {
          void turns.run('profiles', async () => {
            if (!current() || !await saves.beforeChange() || !current()) throw Error(changed);
            const live = messagesRef.current.at(-1);
            if (!live || !ctx.updateFloor) throw Error(changed);
            const { book, record } = action.commit(live);
            state.eventBookRef.current = book;
            if (anchor?.id === id && anchor.mvu) anchor.mvu.pending = undefined;
            ctx.updateFloor(id, rows => rows.map(m => m.id === id && m.mvu?.pending === live.mvu?.pending
              && m.mvu?.code === live.mvu?.code ? { ...m, mvu: record } : m));
            useMvuRollFailure.setState({ failure: undefined, fill: undefined });
            setGenError('');
          }).catch(report);
        },
      });
    }).catch(report);
  }

  type MvuEditResult = { ok: true } | { ok: false; message: string; issues?: MvuIssue[] };

  /** 人工修正：先严格验证修改后的代码，通过后显示待写预览，再由确认框一次性应用。 */
  async function applyEditedMvu(id: number, code: string): Promise<MvuEditResult> {
    if (!code.trim()) return { ok: false, message: 'MVU 代码不能为空。' };
    if (busy() || !isMvuMode() || turns.snapshot().unfinished)
      return { ok: false, message: '请等当前操作完成后再人工修正 MVU。' };
    const row = messagesRef.current.at(-1);
    if (!row?.mvu?.pending || row.id !== id || !ctx.updateFloor)
      return { ok: false, message: '只能人工修正最新一条尚未应用的 MVU 回复。' };
    const input = lastRow(messagesRef.current, m => m.role === 'user');
    const turn = turnCountRef.current;
    if (!input && (turn !== 1 || ctx.paged()))
      return { ok: false, message: '未找到本轮玩家输入，请先展开历史。' };
    if (isMvuStoryRefusal(row.content)) return { ok: false, message: storyRefusalReason };
    const matches = target();
    const current = () => matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling();
    const anchor = replayAnchor.current;
    if (anchor?.id === id && anchor.displayed !== row.content)
      return { ok: false, message: '最新正文已编辑，不能应用旧更新。' };
    let previewLocalRepair: typeof import('./mvu/localRepair').previewLocalRepair;
    let MvuEditError: typeof import('./mvu/localRepair').MvuEditError;
    try {
      ({ previewLocalRepair, MvuEditError } = await import('./mvu/localRepair'));
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '本地校验模块加载失败。' };
    }
    if (!current() || busy()) return { ok: false, message: changed };
    const matched = anchor?.id === id && anchor.turn === turn ? anchor : undefined;
    let action: ReturnType<typeof previewLocalRepair>;
    try {
      action = previewLocalRepair({ row, input: matched?.input ?? input?.content ?? '', turn,
        anchor: matched?.mvuBefore, code, strict: mvuGuardMode() === 'manual' });
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '修改后的代码仍未通过校验。',
        issues: error instanceof MvuEditError ? error.issues : undefined };
    }
    const report = (error: unknown) => {
      if (current()) setGenError('MVU 人工修正未完成。' + (error instanceof Error ? error.message : '请检查修改后的代码。'));
    };
    setConfirmAction({
      title: '应用人工修正的 MVU',
      desc: '已按人工修改后的代码重新校验；原始回复仍保留。确认后更新当前进度，不增加回合，也不再请求模型。',
      preview: action.preview,
      run() {
        void turns.run('profiles', async () => {
          if (!current() || !await saves.beforeChange() || !current()) throw Error(changed);
          const live = messagesRef.current.at(-1);
          if (!live || !ctx.updateFloor) throw Error(changed);
          const { book, record } = action.commit(live);
          state.eventBookRef.current = book;
          if (anchor?.id === id && anchor.mvu) anchor.mvu.pending = undefined;
          ctx.updateFloor(id, rows => rows.map(m => m.id === id && m.mvu?.pending === live.mvu?.pending
            && m.mvu?.code === live.mvu?.code ? { ...m, mvu: record } : m));
          setConfirmAction(null);
          useMvuRollFailure.setState({ failure: undefined, fill: undefined });
          setGenError('');
        }).catch(report);
      },
    });
    return { ok: true };
  }

  function completeMvuProfiles(id: number, npcId?: string) {
    if (busy() || !isMvuMode() || turns.snapshot().unfinished) return;
    const row = messagesRef.current.at(-1);
    if (!row?.mvu || row.id !== id || row.role !== 'assistant' || !row.content.trim()) {
      return setGenError('只能对最新的 MVU 正文补全档案。');
    }
    const matches = target();
    const current = () => matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling();
    if (isMvuStoryRefusal(row.content)) return setGenError(storyRefusalReason);
    const actor = npcId ? useNpc.getState().npcs[npcId] : undefined;
    if (npcId && !actor?.onScene) return setGenError('所选人物已不在场，请重新选择。');
    setConfirmAction({
      title: actor ? '补录 NPC 技能与装备' : '补全人物档案',
      desc: actor ? '为「' + actor.name.split('|')[0] + '」单独请求一次。根据本轮行动、正文和档案补齐符合身份与阶位的技能、天赋、装备、物品和称号。只追加缺项，不重算剧情或主角收益。若返回不可用，只在本地检查该人物的基础装备和能力缺口。'
        : '一次请求补全空白文字和明确登场的新人物，为每名可补的在场 NPC 补至至少 3 件装备、3 个技能、2 个天赋。只补差额，已有短效果可追加独立说明，保留原文与锁定项。装备、技能、天赋效果分别至少 30、40、30 字，过短的会跳过。回复有误会自动逐项修复。无法采用时，只按职业补已有在场 NPC 的基础装备和能力缺口，不追加请求，不给主角发放奖励。',
      run() {
        void turns.run('profiles', async () => {
          if (!current() || !await saves.beforeChange() || !current()) return;
          const input = lastRow(messagesRef.current, m => m.role === 'user');
          if (!input) throw Error('缺少本轮玩家行动，请先展开历史。');
          setGenError('');
          useMvuRollFailure.setState({ failure: undefined, fill: undefined });
          const result = await turns.generate(async ac => {
            if (npcId) {
              const { fillMvuLoadout } = await import('./mvu/loadoutFill');
              if (ac.signal.aborted || !current()) return;
              const live = useNpc.getState().npcs[npcId];
              if (!live?.onScene || live.name !== actor?.name || live.mvuUid !== actor?.mvuUid)
                throw Error('所选人物已变化，请重新选择。');
              return fillMvuLoadout(input.content, row.content, id, ac.signal, current, npcId, 'automatic');
            }
            const { fillMvuProfiles } = await import('./mvu/profileFill');
            if (ac.signal.aborted || !current()) return;
            return fillMvuProfiles(input.content, row.content, id, ac.signal, current, 'automatic');
          });
          if (result && current()) useMvuRollFailure.setState({ fill: { id, ...result }, failure: undefined });
        }).catch(e => {
          if (!current()) return;
          const reason = e instanceof Error ? e.message : '请检查 MVU 接口和预设。';
          const previous = useMvuRollFailure.getState().failure;
          const code = previous?.action === 'fill' && previous.id === id && previous.npcId === npcId ? previous.code : '';
          useMvuRollFailure.setState({ failure: { id, code, reason, action: 'fill', npcId,
            recoveryIncomplete: e instanceof StateTransactionError && e.rollbackErrors.length > 0 } });
          setGenError('档案补全未完成。' + reason);
        });
      },
    });
  }

  async function restorePreviousTurn(mode: 'rollback' | 'regen' | 'revar' | 'mvu', rollId?: number, issueIndex?: number) {
    if (busy()) return;
    if (useMp.getState().status === 'connected') {
      setGenError('请先离开联机房间，再回退、重新生成或重算变量。');
      return;
    }
    // 进入恢复写入时会主动取消旧局后台任务。随后沿用同一份回合及楼层校验，
    // 不能再把被自己取消的后台信号当成回合变化。
    const live = captureBackground();
    const sameTarget = captureTurnTarget(() => messagesRef.current, state.captureTurnIdentity());
    const current = (phase?: 'suspended') => (phase === 'suspended' || live()) && sameTarget();
    const turn = turnCountRef.current;
    const expected = saves.manualPoint.current;
    const opening = mode === 'mvu' && turn === 1 && replayAnchor.current?.id === rollId
      ? replayAnchor.current?.opening : undefined;
    const matchesOpening = (phase?: 'suspended') => {
      if (!opening || !current(phase) || !isMvuMode() || turns.snapshot().unfinished ||
          replayAnchor.current?.opening !== opening || turnCountRef.current !== 1) return false;
      const [user, reply, extra] = messagesRef.current;
      return !extra && user?.role === 'user' && user.id === 1 && (user.raw ?? user.content) === opening.input &&
        reply?.role === 'assistant' && reply.id === rollId && reply.content === replayAnchor.current.displayed;
    };
    const original = saves.turnPoint.current ?? (replayAnchor.current?.turn === turn ? replayAnchor.current.point : undefined);
    await turns.run('restore', async () => {
      stopAutoAdvance();
      clearReplay();
      try {
        if (mode !== 'rollback' && ctx.paged() && !await ctx.ensureFull()) return;
        if (!current()) throw Error(changed);
        if (opening) {
          if (!matchesOpening() || !await saves.beforeChange() || !matchesOpening()) throw Error(changed);
        } else if (!await saves.beforeUndo()) return;
        if (!current()) throw Error(changed);
        const point = opening ? undefined : expected !== undefined ? expected : original ?? saves.manualPoint.current;
        const last = messagesRef.current.at(-1);
        const user = lastRow(messagesRef.current, row => row.role === 'user');
        let activate: (() => void) | undefined;
        if (mode === 'revar' || mode === 'mvu') {
          const anchor = replayAnchor.current;
          if (!anchor || anchor.turn !== turnCountRef.current || last?.role !== 'assistant' ||
              anchor.id !== last.id || lastUserInputRef.current !== anchor.input || !lastRawNarrativeRef.current) {
            setGenError('缺少与本回合匹配的正文原文，无法重算变量。可以使用「重新生成」。');
            return;
          }
          if (mode === 'revar' && !!anchor.mvu !== isMvuMode() && !anchor.input.includes('【结算任务】')) {
            setGenError('变量模式已经切换。请切回本回合原用的模式再重算变量，或使用「重新生成」开始新结算。');
            return;
          }
          if (last.content !== anchor.displayed) {
            setGenError('本回合正文已经编辑。为保留修改，已取消用旧正文重算全部变量。可单独重算需要的项目。');
            return;
          }
          let reroll: MvuReroll | undefined;
          if (mode === 'mvu') {
            const valid = () => current() && isMvuMode() && !turns.snapshot().unfinished &&
              replayAnchor.current === anchor && anchor.id === rollId && turn === turnCountRef.current &&
              (!opening || matchesOpening());
            const before = anchor.mvuBefore;
            if (!before || !anchor.mvu || !last.mvu || !user || !valid()) throw Error(changed);
            setGenError('');
            const retry = issueIndex === undefined ? undefined : retrySelection(last.mvu, issueIndex);
            const code = await turns.generate(async ac => {
              try {
                return await rerollMvuUpdate(before, anchor.input, lastRawNarrativeRef.current, last.id, ac.signal, valid, retry);
              } catch (error) {
                if (!ac.signal.aborted) throw error;
              }
            });
            if (!code) return;
            if (!valid()) throw Error(changed);
            const { content, raw, think, images, choices } = messagesRef.current.at(-1)!;
            reroll = { ...code, content, raw, think, images, choices };
          }
          activate = stageRecalculation(anchor.turn, user, {
            input: anchor.input, narrative: lastRawNarrativeRef.current, drops: savedDrops.current, point: point ?? undefined,
            mvu: anchor.mvu && {
              ...anchor.mvu, reroll,
              replayOptions: anchor.mvuBefore?.context?.options,
              replayRecent: anchor.mvuBefore?.context?.recent ?? '',
              storyIndices: anchor.mvuBefore?.context?.storyIndices,
            },
          });
        } else if (mode === 'regen') {
          activate = stageRegeneration(turnCountRef.current, user);
        }
        if (!current()) throw Error(changed);
        const onRestored = () => {
          turns.restored();
          try { activate?.(); }
          catch {
            clearReplay();
            window.alert('已恢复上一回合，但无法自动重放。请重新输入本次行动。');
          }
        };
        const restored = opening ? await opening.restore(matchesOpening, onRestored)
          : await loadSlot(UNDO_ID, onRestored, { turn, point, current });
        if (!restored) throw new Error('没有可用的回退点。');
      } catch (error) {
        clearReplay();
        setGenError((mode === 'mvu' ? 'MVU 重 Roll 未完成，已保留原结果。' : '回退未完成。') + String(error instanceof Error ? error.message : error));
      }
    });
  }

  return { setConfirmAction, runSaveAction, rollbackTurn, regenerateTurn, regenerateVarsOnly, reRollMvu, repairMvu, applyEditedMvu, completeMvuProfiles };
}
