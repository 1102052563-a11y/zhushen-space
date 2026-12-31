import { legacyEntryView } from './mvu/entryBaseline';
import { captureEntryReplay } from './worldEntryReplay';
import { useWorldRecord } from '../store/worldRecordStore';
import type { Dispatch, SetStateAction } from 'react';
import { restoreDndChoices } from './dndChoices';
import { useMp } from '../store/multiplayerStore';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import { isMvuMode } from '../store/variableMode';
import { isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';
import { retrySelection } from './mvu/moduleRetry';
import { planAiRepair } from './mvu/aiRepairPlan';
import { rerollMvuUpdate } from './mvu/request';
import { captureReplayProfiles } from './mvu/replayProfiles';
import { parseMvuReply } from './mvu/protocol';
import { saveBeforeReroll } from './mvu/rerollRecovery';
import { saveMvuReplay } from './mvu/replayStore';
import { mvuGuardOptions, mvuGuardMode } from './mvu/guardMode';
import type { MvuIssue } from './mvu/settlementGroups';
import type { MvuBaseline, MvuReroll } from './mvu/narrative';
import { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import type { NarrativeState } from './narrativeState';
import { lastRow } from './recentNarrative';
import { clearReplay, type ReplayReceiver } from './resumeFlag';
import { startupRecovery } from './startupRecovery';
import { loadSlot, UNDO_ID, type InstallTurn } from './saveManager';
import type { TurnActivity, TurnManager } from './turnManager';
import { publishedReply } from './turnSaves';
import { stageRecalculation, stageRegeneration } from './turnReplay';
import { captureTurnTarget, confirmTurn, type ConfirmAction, type TurnConfirmation } from './turnTarget';
import type { useTurnSaves } from './useTurnSaves';

interface Session {
  state: NarrativeState;
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'beforeChange' | 'beforeManual' | 'beforeUndo' | 'refreshCurrent' | 'turnPoint' | 'manualPoint'>;
  messagesRef: { current: ChatMessage[] };
  // 挂载中的游戏可直接接管已恢复的回合。无活动视图时仍由下次启动领取。
  replay?: {
    editing?: boolean;
    install: InstallTurn;
    run(action: ReturnType<typeof startupRecovery>, before: number): Promise<void>;
  };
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

  // 停止结算不等于接受部分结果。只有点击保留才给本轮已发表的正文补登记自动档。
  async function keepInterrupted(record: NonNullable<TurnActivity['unfinished']>) {
    if (record !== turns.snapshot().unfinished || turns.busy || turns.isSettling()) return;
    if (!ctx.ready()) return setGenError('正在同步对话，请稍后再确认保留。');
    await turns.run('recover', async () => {
      const matches = target();
      const current = () => record === turns.snapshot().unfinished && record.turn === turnCountRef.current && matches();
      if (!current()) return setGenError(changed);
      const reply = record.phase === 'settlement' ? publishedReply(messagesRef.current) : undefined;
      if (reply?.content.trim()) {
        // 超长正文可能独占桌面末页。先找回对应的玩家行动，不能误用其他分支的自动档。
        if (ctx.paged() && !lastRow(messagesRef.current, row => row.role === 'user') && !await ctx.ensureFull())
          return setGenError('未能读取本轮行动，请稍后再确认保留。');
        if (!current() || !await saves.beforeChange()) return;
        if (!current() || lastRow(messagesRef.current, row => row.role === 'user')?.id !== record.inputId ||
            publishedReply(messagesRef.current)?.id !== reply.id) return setGenError(changed);
        // refreshCurrent 在首次等待前登记失败恢复信息。之后写盘失败可单独重试，不能重跑结算。
        const saving = saves.refreshCurrent(record.turn, reply.id);
        turns.acknowledge();
        setGenError('');
        await saving;
        return;
      }
      // 正文未生成完、草稿或未成功发表的回合沿用原来的确认语义，不覆盖上一份完整自动档。
      turns.acknowledge();
      setGenError('');
    });
  }

  // 三个操作共用同一次验证。读档成功前，刷新页面也不会误执行重发或重复结算。
  const rollbackTurn = () => restorePreviousTurn('rollback');
  const regenerateTurn = () => restorePreviousTurn('regen');
  const regenerateVarsOnly = () => restorePreviousTurn('revar');

  // 细化以当前存档为准。没有回退点的旧档也可以用，不触发原回合的任何结算步骤。
  function refineMvu(id: number) {
    const last = messagesRef.current.at(-1);
    const original = last?.mvu;
    const update = ctx.updateFloor;
    if (busy() || !isMvuMode() || !update || last?.role !== 'assistant' || last.id !== id ||
      !original || original.pending || !(original.appliedCode || original.code)?.trim() || turns.snapshot().unfinished) return;
    const turn = turnCountRef.current;
    const matches = target();
    const current = () => {
      const live = messagesRef.current.at(-1)?.mvu;
      return matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling() &&
        turn === turnCountRef.current && !!live && !live.pending && live.code === original.code &&
        live.replayId === original.replayId && live.appliedCode === original.appliedCode &&
        live.refinement?.revision === original.refinement?.revision;
    };
    const report = (error: unknown) => {
      if (!current()) return;
      const reason = error instanceof Error && error.name === 'AbortError' ? '已停止细化。'
        : error instanceof Error ? error.message : '请稍后再试。';
      setGenError('MVU 细化未写入。' + reason);
    };
    stopAutoAdvance();
    void import('./mvu/refine').then(({ prepareMvuRefinement }) => {
      if (!current() || busy()) return;
      const plan = prepareMvuRefinement();
      setConfirmAction({
        title: '细化 MVU 变量',
        desc: '将用 MVU API 分 ' + plan.batches + ' 批检查当前存档的 ' + plan.count +
          ' 项资料，包括技能、装备、人物描述和关系图谱。可补充未登场的原著人物关系，保留已有关系、结算和数值。可能产生接口费用。生成后可预览或取消。',
        run() {
          void turns.run('profiles', async () => {
            if (!current()) throw Error(changed);
            setGenError('');
            const result = await turns.generate(async ac => {
              try {
                return await plan.request(ac.signal, current, part => useMvuRollFailure.setState({
                  refining: { id, part, total: plan.batches, stop: () => turns.stop(undefined, ac) },
                }));
              } catch (error) {
                if (!ac.signal.aborted) throw error;
              } finally { useMvuRollFailure.setState({ refining: undefined }); }
            });
            if (!result || !current()) return;
            const count = result.preview.updates.length;
            if (!count) {
              setConfirmAction({ title: '没有新增内容', desc: '已检查 ' + plan.count +
                ' 项资料，模型未提供可追加的新内容。' + (result.preview.skipped.length
                  ? '已过滤 ' + result.preview.skipped.length + ' 项重复或不符合要求的内容。' : '') + '原存档保持不变。', run() {} });
              return;
            }
            setConfirmAction({
              title: '预览 MVU 细化', preview: result.preview,
              desc: '已检查 ' + plan.count + ' 项，拟补充 ' + count + ' 项。确认后写入当前存档，不增加回合。重 Roll 本楼会回退这些补充。',
              run() {
                void turns.run('profiles', async () => {
                  if (!current() || !await saves.beforeChange() || !current()) throw Error(changed);
                  const refinement = { ...result.commit(), revision: (original.refinement?.revision ?? 0) + 1 };
                  const record = { ...messagesRef.current.at(-1)!.mvu!, refinement };
                  update(id, rows => rows.map(m => m.id === id && m.mvu?.code === original.code && m.content === last.content
                    ? { ...m, mvu: record } : m));
                  await saveMvuChanges(turn, id, record);
                }).catch(report);
              },
            });
          }).catch(report);
        },
      });
    }).catch(report);
  }

  function reRollMvu(id: number, issueIndex?: number, action?: 'repair') {
    if (busy()) return;
    const last = messagesRef.current.at(-1);
    if (last?.mvu?.pending && mvuGuardMode() !== 'native' && isMvuStoryRefusal(last.content)) return setGenError(storyRefusalReason);
    const anchor = replayAnchor.current;
    if (!isMvuMode()) return setGenError('请先在单机的「演化调度」中启用「MVU 同步更新」。');
    if (turns.snapshot().unfinished || last?.id !== id || !last.mvu || anchor?.id !== id || !anchor.mvuBefore) {
      return setGenError('只能重 Roll 最新一条有匹配快照的 MVU 回复。');
    }
    const targetIssue = issueIndex === undefined ? undefined : last.mvu.issues?.[issueIndex];
    if (issueIndex !== undefined && !targetIssue?.indices?.length) return setGenError('该模块已处理或无法单独重算。');
    if (action === 'repair') {
      try {
        const plan = planAiRepair(id, last.mvu, issueIndex);
        setConfirmAction({
          title: 'AI 修复 MVU', desc: plan.desc,
          run() {
            if (replayAnchor.current !== anchor || !plan.current(messagesRef.current.at(-1)?.mvu)) return setGenError(changed);
            void restorePreviousTurn('mvu', id, { repair: plan });
          },
        });
      } catch (error) { setGenError(error instanceof Error ? error.message : '无法定位待修复的 MVU 代码。'); }
      return;
    }
    setConfirmAction({
      title: targetIssue ? '只重算「' + targetIssue.module + '」' : '重 Roll MVU',
      desc: targetIssue ? '只请求一次，修正第 ' + targetIssue.indices!.map(i => i + 1).join('、') +
        ' 条操作。其余模块沿用原代码。重算会从行动开始时重放，期间及之后的交易和手动改动可能回退。会先备份当前进度，失败时自动恢复。继续吗？'
        : '保留正文、选项和配图，重新请求一次变量，可能产生接口费用。从行动开始时重放，期间及之后的消费、物品和手动改动可能回退。会先备份当前进度，失败时自动恢复。继续吗？',
      mvuReroll: targetIssue ? 'module' : 'whole',
      run: reminder => { void restorePreviousTurn('mvu', id, { issueIndex, reminder }); },
    });
  }

  // 此时变量事务已经提交。存档失败只能重试写盘，不能再次执行操作或重新请求模型。
  async function saveMvuChanges(turn: number, id: number, record: NonNullable<ChatMessage['mvu']>) {
    try {
      if (await saves.refreshCurrent(turn, id, record)) return;
    } catch (error) { console.warn('[Save] MVU 更新后刷新自动存档失败', error); }
    setGenError('MVU 更新已生效，自动存档未完成。请重试保存或另存手动档，无需再次结算。');
  }

  async function commitRepair(id: number, turn: number,
    action: ReturnType<typeof import('./mvu/localRepair').previewLocalRepair>) {
    const live = messagesRef.current.at(-1);
    if (!live || live.id !== id || turnCountRef.current !== turn || !ctx.updateFloor) throw Error(changed);
    const { book, record } = action.commit(live);
    state.eventBookRef.current = book;
    const anchor = replayAnchor.current;
    let replaySaved = true;
    if (anchor?.id === id && anchor.turn === turn && anchor.mvu) {
      anchor.mvu.pending = undefined;
      if (record.edited && record.appliedCode) {
        // 楼层保留原始回复。以后重算必须沿用已确认的修正版，包括原接口未返回任何代码的情形。
        anchor.mvu.update = record.appliedCode;
        const before = anchor.mvuBefore;
        if (before?.context?.storyIndices) anchor.mvuBefore = { ...before, context: { ...before.context, storyIndices: [] } };
        if (record.replayId && (anchor.point || anchor.opening))
          replaySaved = saveMvuReplay(state, lastRow(messagesRef.current, m => m.role === 'user'), record);
      }
    }
    ctx.updateFloor(id, rows => rows.map(m => m.id === id && m.content === live.content && m.mvu?.replayId === live.mvu?.replayId
      && m.mvu?.pending === live.mvu?.pending && m.mvu?.code === live.mvu?.code ? { ...m, mvu: record } : m));
    useMvuRollFailure.setState({ failure: undefined, fill: undefined, history: undefined });
    setGenError(replaySaved ? '' : 'MVU 更新已生效，但重算快照未能保存。重新读档后可能无法重 Roll。');
    await saveMvuChanges(turn, id, record);
  }

  function repairMvu(id: number) {
    if (busy() || !isMvuMode() || turns.snapshot().unfinished) return;
    const row = messagesRef.current.at(-1);
    if (!row?.mvu?.pending || row.id !== id || !ctx.updateFloor)
      return setGenError('只能修复最新一条未应用的 MVU 回复。');
    const input = lastRow(messagesRef.current, m => m.role === 'user');
    const turn = turnCountRef.current;
    if (!input && (turn !== 1 || ctx.paged())) return setGenError('未找到本轮玩家输入，请先展开历史。');
    if (mvuGuardMode() !== 'native' && isMvuStoryRefusal(row.content)) return setGenError(storyRefusalReason);
    const matches = target();
    const current = () => matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling();
    const anchor = replayAnchor.current;
    if (mvuGuardMode() !== 'native' && anchor?.id === id && anchor.displayed !== row.content) return setGenError('最新正文已编辑，不能应用旧更新。');
    const report = (error: unknown) => {
      if (current()) setGenError('MVU 本地修复未完成。' + (error instanceof Error ? error.message : '请检查原始代码。'));
    };
    stopAutoAdvance();
    void import('./mvu/localRepair').then(({ previewLocalRepair }) => {
      if (!current() || busy()) return;
      const matched = anchor?.id === id && anchor.turn === turn ? anchor : undefined;
      const action = previewLocalRepair({ row, input: matched?.input ?? input?.content ?? '', turn,
        anchor: matched?.mvuBefore, ...mvuGuardOptions() });
      setConfirmAction({
        title: '修复并重新应用 MVU',
        desc: mvuGuardMode() === 'native' ? '原生模式仍要求首轮档案完整。确认后将本楼操作写入当前进度，不核对旧快照，不再请求模型。' : '仅对本楼原始回复进行本地校验，保留正文、选项、配图和原代码。' +
          (action.sameBaseline ? '已匹配本轮行动前的变量。' : '没有匹配的行动前快照，仅允许档案和场景修复，不能重放收支。') +
          '请查看待写入的内容。确认后更新当前进度，不增加回合或请求次数。',
        preview: action.preview,
        run() {
          void turns.run('profiles', async () => {
            if (!current() || !await saves.beforeChange() || !current()) throw Error(changed);
            await commitRepair(id, turn, action);
          }).catch(report);
        },
      });
    }).catch(report);
  }

  type MvuEditResult = { ok: true } | { ok: false; message: string; issues?: MvuIssue[] };

  // 完整重算沿用独立回复的预检，只在行动前快照上解析。正式写入由重放事务完成。
  function checkReplayCode(code: string, data: Record<string, unknown>) {
    if (!/^\s*<UpdateVariable>\s*<Analysis>[\s\S]*?<\/Analysis>\s*<JSONPatch>[\s\S]*?<\/JSONPatch>\s*<\/UpdateVariable>\s*$/i.test(code))
      throw Error('请粘贴本楼完整的 UpdateVariable 更新块，包含 Analysis 和 JSONPatch。');
    let count = 0;
    parseMvuReply(code, data, undefined, undefined, {
      ...mvuGuardOptions(true), separate: true, preview: patch => { count = patch.operations.length; },
    });
    if (!count) throw Error('重算代码没有可写入的操作，已保留原结果。');
    return count;
  }

  /** 人工修正：先验证修改后的代码，再由确认框一次性应用。 */
  async function applyEditedMvu(id: number, code: string, issueIndex?: number, replayOriginal?: string): Promise<MvuEditResult> {
    if (!code.trim()) return { ok: false, message: 'MVU 代码不能为空。' };
    if (busy() || !isMvuMode() || turns.snapshot().unfinished)
      return { ok: false, message: '请等当前操作完成后再人工修正 MVU。' };
    const row = messagesRef.current.at(-1);
    if (replayOriginal !== undefined && (issueIndex !== undefined || row?.id !== id || !row.mvu ||
        row.mvu.pending || row.mvu.issues?.length || row.mvu.code !== replayOriginal ||
        !replayOriginal.trim() && !row.mvu.appliedCode?.trim() || isMvuStoryRefusal(row.content) ||
        useMp.getState().status === 'connected' || ctx.replay?.editing || useMvuRollFailure.getState().failure?.recoveryIncomplete))
      return { ok: false, message: '只能对最新一条完整结算且正文未改的单机回复粘贴重算代码。' };
    if ((issueIndex !== undefined || replayOriginal !== undefined) && row?.id === id && row.mvu && !row.mvu.pending) {
      // 已部分写入时只允许替换未写入组。两种重放均不可直接叠加在当前余额上。
      const anchor = replayAnchor.current;
      if (anchor?.id !== id || !anchor.mvuBefore || !anchor.mvu || anchor.displayed !== row.content ||
          anchor.turn !== turnCountRef.current || !(anchor.point || saves.turnPoint.current || anchor.opening || saves.manualPoint.current))
        return { ok: false, message: '缺少与本轮匹配的回退点，未执行修改。' };
      if (mvuGuardMode() === 'native') return { ok: false, message: '请先切回本轮原用的校验模式再修改。' };
      try {
        const manual = { code, original: row.mvu.code, guard: mvuGuardMode(), whole: replayOriginal !== undefined };
        if (issueIndex === undefined) {
          const count = checkReplayCode(code, anchor.mvuBefore.data);
          setConfirmAction({
            title: '本地重放 MVU',
            desc: '将用粘贴的 ' + count + ' 条操作替换本楼全部变量结算，保留正文，不请求 AI。' +
              '从本轮行动前重放，之后的私信、交易和手动改动可能回退。会先备份当前进度，失败时自动恢复。继续吗？',
            run: () => { void restorePreviousTurn('mvu', id, { manual }); },
          });
          return { ok: true };
        }
        const retry = retrySelection(row.mvu, issueIndex);
        const { selection } = retry.combine(code, anchor.mvuBefore.data, mvuGuardOptions(true));
        setConfirmAction({
          title: '应用「' + selection.target.module + '」的人工修正',
          desc: '本地校验通过，只替换第 ' + selection.indices.map(i => i + 1).join('、') +
            ' 条操作，其余沿用原代码。无需重新请求变量。将从本次行动开始时重放，之后的交易和面板修改可能回退。会先备份当前进度，失败时自动恢复。继续吗？',
          run: () => { void restorePreviousTurn('mvu', id, { issueIndex, manual }); },
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : '未通过分组校验。' };
      }
    }
    if (!row?.mvu?.pending || row.id !== id || !ctx.updateFloor || issueIndex !== undefined)
      return { ok: false, message: '只能人工修正最新一条尚未应用的 MVU 回复。' };
    const input = lastRow(messagesRef.current, m => m.role === 'user');
    const turn = turnCountRef.current;
    if (!input && (turn !== 1 || ctx.paged()))
      return { ok: false, message: '未找到本轮玩家输入，请先展开历史。' };
    if (mvuGuardMode() !== 'native' && isMvuStoryRefusal(row.content)) return { ok: false, message: storyRefusalReason };
    const matches = target();
    const current = () => matches() && isMvuMode() && !turns.snapshot().unfinished && !turns.isSettling();
    const anchor = replayAnchor.current;
    if (mvuGuardMode() !== 'native' && anchor?.id === id && anchor.displayed !== row.content)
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
        anchor: matched?.mvuBefore, code, ...mvuGuardOptions() });
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '修改后的代码仍未通过校验。',
        issues: error instanceof MvuEditError ? error.issues : undefined };
    }
    const report = (error: unknown) => {
      if (current()) setGenError('MVU 人工修正未完成。' + (error instanceof Error ? error.message : '请检查修改后的代码。'));
    };
    setConfirmAction({
      title: '应用人工修正的 MVU',
      desc: mvuGuardMode() === 'native' ? '原生模式仍要求首轮档案完整。按修改后的指令写入，保留原始回复，不再请求模型。' : '已按人工修改后的代码重新校验；原始回复仍保留。确认后更新当前进度，不增加回合，也不再请求模型。',
      preview: action.preview,
      run() {
        void turns.run('profiles', async () => {
          if (!current() || !await saves.beforeChange() || !current()) throw Error(changed);
          await commitRepair(id, turn, action);
          setConfirmAction(null);
        }).catch(report);
      },
    });
    return { ok: true };
  }

  async function restorePreviousTurn(mode: 'rollback' | 'regen' | 'revar' | 'mvu', rollId?: number, options: {
    issueIndex?: number; reminder?: string; repair?: ReturnType<typeof planAiRepair>;
    manual?: { code: string; original: string; guard: string; whole: boolean };
  } = {}) {
    const { issueIndex, reminder, repair, manual } = options;
    if (busy()) return;
    if (mode !== 'rollback' && ctx.replay?.editing) return setGenError('请先保存或取消当前楼层的编辑。');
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
    const opening = turn === 1 && (mode === 'regen' || (mode === 'mvu' && replayAnchor.current?.id === rollId))
      ? replayAnchor.current?.opening : undefined;
    const matchesOpening = (phase?: 'suspended') => {
      if (!opening || !current(phase) || !isMvuMode() || turns.snapshot().unfinished ||
          replayAnchor.current?.opening !== opening || turnCountRef.current !== 1) return false;
      const [user, reply, extra] = messagesRef.current;
      return !extra && user?.role === 'user' && user.id === 1 && (user.raw ?? user.content) === opening.input &&
        (mode !== 'regen' || (!user.inputImages?.length && !user.dice?.length && user.diceBlock === undefined)) &&
        reply?.role === 'assistant' && reply.id === replayAnchor.current.id && reply.content === replayAnchor.current.displayed;
    };
    const original = saves.turnPoint.current ?? (replayAnchor.current?.turn === turn ? replayAnchor.current.point : undefined);
    const replay = mode === 'rollback' ? undefined : ctx.replay;
    let pending: ReturnType<typeof startupRecovery> | undefined;
    let replayContext: MvuBaseline['context'];
    let replayProfiles: ReturnType<typeof captureReplayProfiles> | undefined;
    let receipt: Pick<ReturnType<typeof planAiRepair>, 'bind' | 'failed'> | undefined = repair;
    const receive: ReplayReceiver | undefined = replay && (intent => {
      pending = startupRecovery(intent, turnCountRef.current, !turns.snapshot().unfinished);
      if (pending.kind === 'revar' && pending.data.mvu) {
        if (pending.data.mvu.reroll) receipt?.bind(pending.data.mvu.reroll);
        else if (replayContext) pending.data.mvu.context = replayContext;
      }
    });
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
        const entry = mode !== 'rollback' ? captureEntryReplay(useWorldRecord.getState().getActive(), user) : undefined;
        let activate: (() => void) | undefined;
        if (mode === 'revar' || mode === 'mvu') {
          const anchor = replayAnchor.current;
          if (!anchor || anchor.turn !== turnCountRef.current || last?.role !== 'assistant' ||
              anchor.id !== last.id || lastUserInputRef.current !== anchor.input || !lastRawNarrativeRef.current) {
            setGenError('缺少与本回合匹配的正文原文，无法重算变量。可以使用「重新生成正文」。');
            return;
          }
          if (mode === 'revar' && !!anchor.mvu !== isMvuMode() && !anchor.input.includes('【结算任务】')) {
            setGenError('变量模式已经切换。请切回本回合原用的模式再重算变量，或使用「重新生成正文」开始新结算。');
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
              (!repair || repair.current(messagesRef.current.at(-1)?.mvu)) &&
              (!opening || matchesOpening());
            const before = entry && anchor.mvuBefore && last.mvu?.pending && !last.mvu.receipt
              ? legacyEntryView(anchor.mvuBefore, useWorldRecord.getState().getActive()) : anchor.mvuBefore;
            if (!before || !anchor.mvu || !last.mvu || !user || !valid()) throw Error(changed);
            setGenError('');
            const retry = issueIndex === undefined ? undefined : retrySelection(last.mvu, issueIndex);
            if (manual && (manual.whole === !!retry || last.mvu.code !== manual.original || last.mvu.pending ||
                manual.guard !== mvuGuardMode() || manual.whole && (last.mvu.issues?.length || isMvuStoryRefusal(last.content)))) throw Error(changed);
            if (manual?.whole) checkReplayCode(manual.code, before.data);
            const code = manual ? retry ? retry.combine(manual.code, before.data, mvuGuardOptions(true))
              : { code: manual.code } : await turns.generate(async ac => {
              try {
                if (!opening) replayProfiles = captureReplayProfiles();
                if (repair) return await repair.run(before, anchor.input, lastRawNarrativeRef.current, ac.signal, valid, replayProfiles);
                return await rerollMvuUpdate(before, anchor.input, lastRawNarrativeRef.current, last.id, ac.signal, valid,
                  retry, last.mvu, reminder, value => { receipt = value; }, replayProfiles);
              } catch (error) {
                if (!ac.signal.aborted) throw error;
              }
            });
            if (!code) return;
            if (!valid()) throw Error(changed);
            const { content, raw, think, images } = messagesRef.current.at(-1)!;
            const checkpoint = await saveBeforeReroll(messagesRef.current, turn);
            if (!valid() || manual && manual.guard !== mvuGuardMode()) throw Error(changed);
            if (manual?.whole) useMvuRollFailure.setState({ failure: undefined });
            reroll = { ...code, content, raw, think, images, checkpoint };
            if (manual && reroll.selection) reroll.selection.manual = true;
          }
          // 同页重算不另存重 Roll 备份。只在原楼和回退点都匹配时，经内存交接当时的筛选策略。
          // 不把策略写入重放标志，缺少原视图的旧档仍按保守范围检查。
          if (mode === 'revar' && receive && point && anchor.point?.id === point.id &&
              anchor.point.before === point.before && anchor.mvuBefore?.context?.turn === turn)
            replayContext = anchor.mvuBefore.context;
          activate = stageRecalculation(anchor.turn, user, { entry,
            input: anchor.input, narrative: restoreDndChoices(lastRawNarrativeRef.current, last.dndChoices),
            drops: savedDrops.current, point: point ?? undefined, landReceipt: anchor.landReceipt,
            // 回退标志只记录近况和操作序号，旧设置和索引从重算前的快照核验后读取。
            mvu: anchor.mvu && { ...anchor.mvu, reroll, replayRecent: anchor.mvuBefore?.context?.recent.slice(-5000) ?? '',
              storyIndices: anchor.mvuBefore?.context?.storyIndices },
          }, receive);
        } else if (mode === 'regen') {
          activate = stageRegeneration(turnCountRef.current, user, receive, entry);
        }
        if (!current()) throw Error(changed);
        const onRestored = () => {
          turns.restored(replay ? 'in-place' : 'reload');
          if (replay) pending = { kind: 'error', message: '已恢复上一回合，但未能重放本次行动。' };
          try { activate?.(); }
          catch {
            clearReplay();
            if (!replay) window.alert('已恢复上一回合，但无法自动重放。请重新输入本次行动。');
          }
        };
        const keepCosmos = mode === 'mvu' || (mode === 'revar' && !!replayAnchor.current?.mvu);
        const restored = opening ? await opening.restore(matchesOpening, onRestored, replay?.install, keepCosmos)
          : await loadSlot(UNDO_ID, onRestored, { turn, point, current, ...(mode === 'rollback' && { stepBack: true }),
            ...(keepCosmos && { keepCosmos }), ...(mode === 'mvu' && { keepContacts: true, replayProfiles }) }, replay?.install);
        if (!restored) throw new Error('没有可用的回退点。');
      } catch (error) {
        clearReplay();
        receipt?.failed(error);
        setGenError((repair ? 'MVU AI 修复未完成，已保留原结果。'
          : mode === 'mvu' ? 'MVU 重 Roll 未完成，已保留原结果。' : '回退未完成。') + String(error instanceof Error ? error.message : error));
      }
    });
    // send 和 recover 各自申请操作锁，必须在 restore 释放后再调用。
    if (replay && pending) {
      if (pending.kind === 'error') receipt?.failed(pending.message);
      await replay.run(pending, turn - 1);
    }
  }

  return { setConfirmAction, runSaveAction, keepInterrupted, rollbackTurn, regenerateTurn, regenerateVarsOnly, reRollMvu, refineMvu, repairMvu, applyEditedMvu };
}
