import { acceptMiefaStory } from './miefaRuntime';
import { acceptMolianStory } from './molianRuntime';
import { useCombat } from '../store/combatStore';
import { stripLocalImages } from '../plugins/metheusRegex';
import { combatAftercare } from './narrativeVitals';
import { useEnhance } from '../store/enhanceStore';
import { useItems } from '../store/itemStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { failedRoll, publishedRoll } from './mvu/rerollFeedback';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import type { TextGenPreset } from '../store/settingsStore';
import { pushSceneNotice } from './allocNotice';
import { playSfx } from './audio';
import { cancelBackground } from './backgroundTasks';
import { captureCanonSettlement } from './canonRoute';
import { isSettlementCard } from './settlementCard';
import { currentStudio, studioKey } from './advisorDirection';
import { rememberDeliveries } from './taskDelivery';
import { prepareSettlementAccount, rememberTaskPayments, type SettlementReceipt } from './settlementAccounting';
import { settlementReturns } from './settlementReturns';
import { returnFromWorld } from './worldEntry';
import { captureTurnSnapshot } from './captureTurnSnapshot';
import type { ChatMessage } from './chatMessage';
import { jewelRoughReward } from './jewelReward';
import { rollGemDrops } from './gemDrop';
import { mpHostExcludeRule } from './mpParty';
import { finalizeNarrative, parseNarrativeReply, placeNarrative, validateNarrativeTarget, type NarrativeFilter, type NarrativeTarget } from './narrativeOutput';
import type { NarrativeState, TurnGemDrops } from './narrativeState';
import { refreshNpcPreferredOwners } from './npcEvolution';
import { clearMvuReplay, saveMvuReplay } from './mvu/replayStore';
import { lastRow, recentNarrative } from './recentNarrative';
import { clearReplay } from './resumeFlag';
import { loadSlot, UNDO_ID } from './saveManager';
import { onStateCommit, onStateRollback, runStateTransaction, StateTransactionError } from './stateTransaction';
import { prepareMvuSettlement, type MvuBaseline, type MvuSettlement, type MvuSource } from './mvu/narrative';
import { mvuCode, stripMvuUpdates } from './mvu/protocol';
import { issue } from './mvu/settlementGroups';
import { MvuReplayWriteError, reportMvuSettlement } from './mvu/settlementDiagnostics';
import { changedOutcome } from './mvu/moduleRetry';
import { MvuValidationError } from './mvu/validation';
import { mvuGuardOptions } from './mvu/guardMode';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { coordinateTurn } from './turnCoordinator';
import type { TurnManager } from './turnManager';
import { stageReturnedAction, type TurnRollback } from './turnRecovery';
import type { useTurnSaves } from './useTurnSaves';

type TurnContext = Parameters<typeof coordinateTurn>[0];
type Preset = TextGenPreset | undefined;
interface Publication {
  state: NarrativeState;
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'waitForReply' | 'arm' | 'turnPoint' | 'undoTurn'>;
  messagesRef: { current: ChatMessage[] };
  combatSettledRef: { current: TurnContext['combat'] };
  facilityGrantedRef: { current: string[] };
  itemPhaseWillRunThisTurn(): boolean;
  narrativeFilter(preset: Preset): NarrativeFilter;
  runners(assistantMsgId: number | undefined, displayed: string, memoryInput: string, settled?: ChatMessage): TurnContext['runners'];
  setMessages(update: (rows: ChatMessage[]) => ChatMessage[]): void;
  setPhaseFail(flags: Record<string, boolean>): void;
  setCanonSettleNotice(notice: string): void;
  setTerritoryPhaseLog(notice: string): void;
  setItemRecoverNotice(notice: string): void;
  setGenError(message: string): void;
  stopAutoAdvance(): void;
}

/** 正文击杀 → 结算掉落宝石：掷落 → 入背包 + 场外通报（供 AI 一致性），返回追加到展示正文末尾的战利品行（无掉落=''）。
 *  前端确定性、掉率与开关读 enhanceStore 设置；品级随主角阶位/等级缩放（见 systems/gemDrop）。 */
function rollAndApplyGemDrops(rawNarrative: string, saved: { current: TurnGemDrops }, replay?: TurnGemDrops): string {
  const st = useEnhance.getState().settings;
  if (!replay && st.gemDropEnabled === false) return '';
  const p = usePlayer.getState().profile;
  const drops = replay ?? rollGemDrops(rawNarrative, {
    tier: p?.tier, level: p?.level,
    config: { enabled: true, rate: st.gemDropRate ?? 0.2, maxPerTurn: 1 },   // 仅击杀强敌可能掉·每回合至多 1 颗
  }).map(d=>jewelRoughReward(d,'roughDrop'));
  const previous = saved.current;
  onStateRollback(() => { saved.current = previous; });
  saved.current = drops;
  if (!drops.length) return '';
  const I = useItems.getState();
  for (const d of drops) I.addItem(d);
  const names = drops.map((d) => d.name).join('、');
  if(drops.some(d=>d.jewel?.kind==='rough'))pushSceneNotice(`【场外·掉落】已按偏好改领同档原石 ${names}，可在宝石工坊切割，不另发成石。`);
  else pushSceneNotice(`【场外·掉落】击败强敌后，从其身上拾得宝石：${names}（已入背包，可到💎镶嵌所镶嵌；集齐同套装宝石激活套装加成）`);
  onStateCommit(() => playSfx('coin'));
  return `\n\n> 💎 **战利品** · 击杀强敌掉落：${drops.map((d) => `**${d.name}**`).join('、')}（已入背包）`;
}

/** 一次发布调用只对应一次正文事务。显示、后续演化和存档均使用该事务的同一份结果。 */
export function createNarrativePublication(ctx: Publication) {
  const { state, turns, saves, messagesRef, combatSettledRef, facilityGrantedRef,
    itemPhaseWillRunThisTurn, narrativeFilter, setMessages, setPhaseFail, setCanonSettleNotice,
    setTerritoryPhaseLog, setItemRecoverNotice, setGenError, stopAutoAdvance } = ctx;
  const { lastRawNarrativeRef, lastNarrativeRef, savedDrops, replayAnchor,
    eventBook, eventBookRef, turnCountRef, lastUserInputRef } = state;
  const { undoTurn } = saves;

  function commitNarrative(original: string, messageId: number, replay?: TurnGemDrops, mvu?: MvuSettlement,
    receipt?: (value: SettlementReceipt) => void) {
    const returning = !mvu && isSettlementCard(lastUserInputRef.current, original);
    turns.beginCommit();
    const oldText = lastRawNarrativeRef.current;
    onStateRollback(() => { lastRawNarrativeRef.current = oldText; });
    lastRawNarrativeRef.current = original;
    const text = stripLocalImages(mvu ? stripMvuUpdates(original) : original);
    const opening = captureTurnValues();
    const account = returning ? prepareSettlementAccount(text, messagesRef.current, opening, lastUserInputRef.current) : undefined;
    if (returning) {
      useMisc.getState().markWorldSettled();
      const progress = captureCanonSettlement(text, account?.plan);
      onStateCommit(() => {
        if (progress) setCanonSettleNotice(progress);
        playSfx('fanfare');
      });
    }
    const book = eventBook();
    // 仅正式发表推进形态。战斗已逐次结算，任务清算和补档也不额外占用剧情回合。
    const storyAction = !combatSettledRef.current && !useCombat.getState().battle.active &&
      !lastUserInputRef.current.includes('【结算任务】') && !text.includes('<世界结算>');
    const returns = returning ? settlementReturns(text) : undefined;
    book.apply(account?.commands ?? text, 'narrative', { mvu, storyAction, playerAction:lastUserInputRef.current, returning, returns, deferItemCreate: !returning && !mvu && !book.mvuMode && itemPhaseWillRunThisTurn(),
      settlementChests: account?.settlementChests, suppressCreateNames: facilityGrantedRef.current });
    if (!returning && (useMisc.getState().archivedTasks.length || useMisc.getState().tasks.length)) {
      rememberTaskPayments(opening, captureTurnValues(), text, lastUserInputRef.current);
      rememberDeliveries(opening,captureTurnValues(),lastUserInputRef.current,text);
    }
    if (returning) {
      account?.verify(captureTurnValues, book.turn);
      const notice = returns?.notice();
      if (notice) onStateCommit(() => setItemRecoverNotice(notice));
      const before = captureTurnValues();
      returnFromWorld(book.turn, messageId);
      if (account) receipt?.(account.receipt(captureTurnValues(), notice));
      recordTurnChanges(before, { turn: book.turn, source: 'settlement', eventId: 'home:' + book.turn, reason: '世界结算回归' });
    }
    const beforeDrop = captureTurnValues();
    const line = returning ? '' : rollAndApplyGemDrops(text, savedDrops, replay);
    if (line) recordTurnChanges(beforeDrop, { turn: book.turn, source: 'settlement', eventId: 'drop:' + book.turn, reason: '击杀掉落' });
    return line;
  }

  function reportSettlementFailure(error: unknown) {
    console.warn('[结算] 关键阶段未完成', error);
    const reason = error instanceof StateTransactionError ? error.message : '关键结算异常。';
    setGenError(reason + '本回合未自动存档，请核对变更记录。');
  }

  // 只有已正式发表的单机回复才能触发跨阶段恢复。开局、联机和未确认的旧回退点保留手动处理。
  async function recoverFailedSettlement(error: unknown, rollback?: TurnRollback) {
    stopAutoAdvance();
    if (!(error instanceof StateTransactionError) || !rollback?.current()) {
      reportSettlementFailure(error);
      return;
    }
    try {
      await saves.waitForReply(rollback.replyId);
      if (!rollback.current()) return;
      const user = rollback.rows().find(row => row.role === 'user' && row.id === rollback.inputId);
      if (!user) throw Error('未找到本回合的行动。');
      const activate = stageReturnedAction(rollback.point.before + 1, user);
      cancelBackground();
      setGenError('关键结算写入失败，正在核对行动前的回退点…');
      const loaded = await loadSlot(UNDO_ID, () => {
        turns.restored();
        activate();
      }, rollback);
      if (!loaded) throw Error('没有可用的回退点。');
    } catch (cause) {
      clearReplay();
      console.warn('[结算] 自动恢复未完成', error, cause);
      setGenError('本回合未自动存档。自动恢复未完成，' +
        (cause instanceof Error ? cause.message : String(cause)) + ' 请核对进度或读取上一次完整存档。');
    }
  }

  function runPostNarrativePhases(narrative: string, assistantMsgId?: number, displayed = narrative,
    update?: string, mvuBefore?: MvuBaseline, record?: ChatMessage['mvu'], replayUser?: ChatMessage, raw?: string,
    settlementReceipt?: SettlementReceipt) {
    const memoryInput = lastUserInputRef.current;
    setPhaseFail({});   // 新回合重跑全部演化：先清空上轮的「更新失败」标记，本轮哪个再失败由其状态日志重新标记
    const book = eventBook();
    const opening = book.turn === 1 && book.mvu && mvuBefore && state.opening.current?.input === memoryInput
      ? state.opening.current : undefined;
    if (assistantMsgId != null && lastRawNarrativeRef.current && (undoTurn.current === book.turn || opening)) replayAnchor.current = {
      id: assistantMsgId, turn: book.turn, input: memoryInput, displayed, point: opening ? undefined : saves.turnPoint.current, opening,
      mvu: book.mvu ? { pending: book.mvu.pending, update, world: mvuBefore?.worldBookText, teamReply: book.teamReply } : undefined, mvuBefore,
    };
    // 在自动存档排队前提交，快照和楼层通过独立编号关联，避免旧槽或跨分支误用。
    const anchor = replayAnchor.current;
    if (anchor && anchor.id === assistantMsgId && book.landReceipt) anchor.landReceipt = book.landReceipt;
    function persistReplay() {
      if (!record || !mvuBefore || assistantMsgId == null || anchor?.id !== assistantMsgId ||
          (!anchor.opening && !anchor.point)) {
        clearMvuReplay();
        return;
      }
      const user = replayUser ?? lastRow(messagesRef.current, row => row.role === 'user' && row.id < assistantMsgId);
      if (!saveMvuReplay(state, user, record)) {
        clearMvuReplay();
        setGenError('正文已保留，但本轮重算快照未能保存。重新读档后可能无法重 Roll。');
      }
    }
    persistReplay();
    const combat = combatAftercare(combatSettledRef.current, narrative, book.mvu);
    const studio = currentStudio(), scope = studioKey();
    // 当前楼可能尚未提交到 messagesRef，记忆提示直接使用本次已落账的回执。
    const runners = ctx.runners(assistantMsgId, displayed, memoryInput, settlementReceipt && assistantMsgId != null
      ? { id: assistantMsgId, role: 'assistant', content: displayed, settlementReceipt } : undefined);
    combatSettledRef.current = null;
    void coordinateTurn({
      turns, book, narrative, assistantMsgId, combat, facilityGranted: facilityGrantedRef.current,
      currentBook: () => eventBookRef.current === book && turnCountRef.current === book.turn,
      connected: () => useMp.getState().status === 'connected',
      rows: () => messagesRef.current, point: () => saves.turnPoint.current,
      buildRecentNarrative: (latest, n) => recentNarrative(messagesRef.current, latest, n, assistantMsgId),
      hostExcludeRule: mpHostExcludeRule,
      refreshOwners: refreshNpcPreferredOwners, captureSnapshot: report => captureTurnSnapshot(book.turn, report),
      onTerritoryNotice: setTerritoryPhaseLog, onItemNotice: setItemRecoverNotice,
      // React 提交前 messagesRef 还可能是流式草稿。仅配图读取不含结算指令的原稿。
      runners: raw?.includes('local_img') ? { ...runners, storyImg: (text, id) => runners.storyImg(text, id, raw) } : runners,
      reviewPlan: studio.active && studio.dynamic ? async current => {
        const { reviewStudio } = await import('./advisorPlan');
        await reviewStudio(book.turn, memoryInput, displayed,
          () => current() && scope === studioKey() && studio === currentStudio());
      } : undefined,
      complete(turn, messageId) {
        // 团队演化晚于正文。只给同一个重算点补上已提交的指令，且要先于自动存档。
        if (anchor && anchor === replayAnchor.current && anchor.id === messageId) {
          const teamChanged = book.teamReply && anchor.mvu && anchor.mvu.teamReply !== book.teamReply;
          const landChanged = book.landReceipt && anchor.landReceipt !== book.landReceipt;
          if (teamChanged && anchor.mvu) anchor.mvu.teamReply = book.teamReply;
          if (landChanged) anchor.landReceipt = book.landReceipt;
          if (anchor.mvu && (teamChanged || landChanged)) persistReplay();
        }
        if (messageId != null) saves.arm(turn, messageId, displayed);
      },
      fail: recoverFailedSettlement,
    });
  }

  // 只有正式成稿进入此处。流式正文 替换自己的草稿，普通正文和重算追加新楼层。
  function publishNarrative(
    parsed: ReturnType<typeof parseNarrativeReply>, preset: Preset,
    target: NarrativeTarget, onPublished?: (content: string) => void, replay?: TurnGemDrops, signal?: AbortSignal,
  ) {
    if (signal?.aborted) throw new DOMException('本次正文已停止', 'AbortError');
    validateNarrativeTarget(messagesRef.current, target);
    // 即便重复回调分配了另一个楼号，也不能二次结算世界、发掉落或追加楼层。
    const book = eventBook();
    if (book.narrativeCommitted) throw Error('本回合正文已结算，已阻止重复发表。');
    const reroll = parsed.mvu?.reroll;
    const plan = (source: MvuSource, strict = false) => {
      const actionId = turns.snapshot().unfinished?.inputId ?? target.id;
      const settlement = prepareMvuSettlement(parsed.text, { ...source, actionId }, lastUserInputRef.current,
        facilityGrantedRef.current, mvuGuardOptions(strict));
      if (reroll) settlement.plan.reroll = true;
      return settlement;
    };
    let rejected = '';
    let rolledBack = false;
    // 联合楼仅选中组改由独立请求处理。其余原始操作仍沿用此前各自收到的条目。
    const previous = parsed.mvu?.context?.storyIndices ?? parsed.mvu?.storyIndices ?? (parsed.mvu?.update === undefined ? [] : undefined);
    const storyIndices = previous && reroll?.selection ? [...new Set([...previous, ...reroll.selection.indices])] : undefined;
    let mvu = parsed.mvu && plan(reroll ? {
      update: reroll.code, world: parsed.mvu.world, replayRecent: parsed.mvu.context?.recent ?? parsed.mvu.replayRecent ?? '',
      context: parsed.mvu.context && { ...parsed.mvu.context, storyIndices },
      deferredIssues: reroll.selection?.remaining,
      storyIndices,
    } : parsed.mvu, !!reroll && !reroll.selection && (!!reroll.repair || !parsed.mvu.pending));
    // 保留原补丁直至候选通过业务校验及事务。失败时仍然只结算一次。
    if (reroll && mvu) {
      rejected = mvu.plan.pending || ((!mvu.native || reroll.repair) && reroll.selection && changedOutcome(reroll.selection, mvu.issues)) ||
        (reroll.repair && !reroll.selection && mvu.issues?.[0]?.reason) || '';
      // 新重算已有完整现场。拒绝时直接取回，不能再用行动前数据重放一次旧代码。
      if (rejected && reroll.checkpoint) throw Error(rejected);
      if (rejected) mvu = plan(parsed.mvu!);
    }
    let settlementReceipt: SettlementReceipt | undefined;
    const publish = () => runStateTransaction('正文结算', () => {
      const result = finalizeNarrative(parsed, narrativeFilter(preset), text => commitNarrative(text, target.id, replay, mvu, value => { settlementReceipt = value; }));
      if (acceptMiefaStory(result.content, book.turn, lastUserInputRef.current)) {
        const marker = /【试炼通过·[A-Z0-9]+】/g;
        result.content = result.content.replace(marker,'【灭法试炼通过，请回传承页交付】');
        result.evolution = result.evolution.replace(marker,'【灭法试炼通过】');
        result.raw = result.raw?.replace(marker,'【灭法试炼通过】');
      }
      if (acceptMolianStory(result.content, book.turn, lastUserInputRef.current)) {
        const marker = /【魔镰试炼通过·[A-Z0-9]+】/g;
        result.content = result.content.replace(marker,'【魔镰试炼通过，请回魔镰传承交付】');
        result.evolution = result.evolution.replace(marker,'【魔镰试炼通过】');
        result.raw = result.raw?.replace(marker,'【魔镰试炼通过】');
      }
      return result;
    });
    let result: ReturnType<typeof finalizeNarrative>;
    try {
      for (;;) {
        try {
          result = publish();
          break;
        } catch (error) {
          // 换装时可能不再满足门槛。只有整批写入已撤回，才能尝试原补丁或待核对分支。
          if (!mvu || mvu.plan.pending || !(error instanceof StateTransactionError) ||
              error.rollbackErrors.length || !(error.cause instanceof MvuValidationError)) throw error;
          const reason = error.cause.message;
          rolledBack = true;
          if (reroll && !rejected) {
            if (reroll.checkpoint) throw new MvuReplayWriteError(reason);
            rejected = reason;
            mvu = plan(parsed.mvu!);
          } else {
            let fallback: MvuSettlement | undefined;
            try { fallback = mvu.afterRollback?.(reason); }
            catch (failure) { console.warn('[MVU] 无法隔离写入冲突', failure); }
            mvu = fallback ?? { commands: '', before: mvu.before, issues: [issue(130, reason)], plan: { ...mvu.plan, pending: reason } };
          }
        }
      }
    } catch (error) {
      // 开局无上一回合可撤销。只有整批正文写入已还原，才允许原地重试开局。
      const entry = turns.snapshot().unfinished;
      if (entry?.turn === 1 && error instanceof StateTransactionError && !error.rollbackErrors.length) {
        turns.beginTurn(entry.turn, entry.inputId);
      }
      throw error;
    }
    // 只在事务（含撤回后的待核对分支）结束后固定状态。原文不放进历史提示词或小说正文。
    if (reroll || replay !== undefined) {
      book.replayLand = true;
      book.landReceipt = target.landReceipt;
    }
    if (parsed.mvu && (reroll || replay !== undefined)) {
      book.replayTeam = true;
      book.teamReply = parsed.mvu.teamReply;
    }
    const update = reroll && !rejected ? reroll.code : parsed.mvu?.update;
    if (reroll) {
      result = { ...result, content: reroll.content, raw: reroll.raw, think: reroll.think };
      if (rejected) {
        useMvuRollFailure.setState({ failure: { id: target.id, code: reroll.selection?.response ?? reroll.code,
          reason: rejected, group: reroll.selection?.indices.join() } });
        setGenError('MVU 重 Roll 未通过校验，已沿用原更新。' + rejected);
      }
    }
    // 原楼已经完全失败时，旧 pending 会阻止再次解析。保留它的分组与原序号，玩家仍可重试。
    if (rejected && reroll?.selection && mvu?.plan.pending === parsed.mvu?.pending && mvu?.plan.pending) {
      mvu.issues = [reroll.selection.target, ...reroll.selection.remaining]
        .sort((a, b) => (a.indices?.[0] ?? Infinity) - (b.indices?.[0] ?? Infinity));
    }
    const correction = !reroll ? parsed.mvu?.correction : !rejected && reroll.repair
      ? { ...reroll.repair, kind: 'AI 修复' as const, accepted: true } : undefined;
    const record = mvu && { ...(correction ? { correction } : {}), replayId: globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), code: update ?? mvuCode(parsed.text), pending: mvu.plan.pending, separate: update !== undefined,
      ...(mvu.issues?.length ? { issues: mvu.issues } : {}),
      ...(!rejected && reroll?.selection ? { retry: { original: reroll.selection.original, response: reroll.selection.response,
        indices: reroll.selection.indices, ...(reroll.selection.manual && { manual: true }) } } : {}),
      ...(!mvu.plan.pending && mvu.receipt ? { receipt: mvu.receipt } : {}) };
    if (reroll?.history && record) {
      const history = rejected
        ? failedRoll({ ...reroll.history, id: target.id, replayId: record.replayId }, rejected, reroll.selection?.indices.join())
        : publishedRoll(reroll.history, target.id, record, !!reroll.selection);
      useMvuRollFailure.setState({ history });
    }
    setMessages(rows => placeNarrative(rows, target, result, record, reroll, settlementReceipt));
    lastNarrativeRef.current = result.evolution;
    if (parsed.mvu && mvu) reportMvuSettlement(parsed.mvu, mvu, rolledBack, record, rejected);
    if (mvu?.plan.pending) {
      stopAutoAdvance();
      const kept = mvu.before?.pendingEnemies ? 'MVU 未更新，已按正文同步敌方 NPC，其他变量保留原值。' : 'MVU 未更新，已保留正文和原变量。';
      setGenError(kept + mvu.plan.pending.trimEnd().replace(/。+$/, '') + '。请展开「MVU 结算」查看原始代码和修复选项。' + (correction ? '本轮已请求一次自动' + correction.kind + '。' : '本轮未自动补算。'));
    }
    if (!rejected && !mvu?.plan.pending && mvu?.issues?.length) {
      const first = mvu.issues[0];
      setGenError('MVU 已应用可用更新，' + mvu.issues.length + ' 项待核对。' + first.code + ' · ' + first.module + ' · ' +
        first.reason.trimEnd().replace(/。+$/, '') + '。详见「MVU 结算」。' + (reroll?.repair ? '所选项已通过 AI 修复。'
          : correction ? '已请求一次自动' + correction.kind + '。' : '本次处理未追加 AI 请求。'));
    }
    // 诊断/展示回调异常不可阻断已成功提交的关键结算及存档。
    try { onPublished?.(result.content); }
    catch (error) { console.warn('[正文] 发布通知失败', error); }
    runPostNarrativePhases(result.evolution, target.id, result.content, update, mvu?.before, record, target.replayUser?.row, result.raw, settlementReceipt);
    return result.content;
  }
  return { publishNarrative, runPostNarrativePhases, reportSettlementFailure };
}
