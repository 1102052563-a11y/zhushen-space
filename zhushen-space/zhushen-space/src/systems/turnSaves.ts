import type { ChatMessage } from './chatMessage';
import type { MessageWindow } from './messageWindow';
import { previewStamp } from './streamPreview';
import type { TurnPoint } from './turnRecovery';
import { TurnAutoSave, type AutoSaveAttempt, type AutoSaveJob, type AutoSaveSettings } from './turnAutoSave';
import { matchFailure, readSaveFailure, saveFingerprint, type FailureStore } from './turnSaveFailure';

interface TurnSaveServices {
  messagesRef: { current: ChatMessage[] };
  turnCountRef: { current: number };
  settings: () => AutoSaveSettings;
  failures: FailureStore;
  readPrevious: (query: { expected: string; end: number; limit: number }) => Promise<Pick<MessageWindow, 'rows'>>;
  waitForReply: (id: number, matches?: (row: ChatMessage) => boolean) => Promise<void>;
  waitForSettlement: () => Promise<boolean>;
  isSettling: () => boolean;
  flushChat: () => Promise<void>;
  saveAuto: (rows: ChatMessage[], options: { snapshotId?: string; embedUndo: boolean }) => Promise<AutoSaveAttempt>;
  saveUndo: (rows: ChatMessage[], previous?: TurnPoint) => Promise<TurnPoint | void>;
  checkUndo: (rows: ChatMessage[], identify: (point: TurnPoint | null) => void) => Promise<boolean>;
  setFailedSaveTurn: (turn?: number) => void;
  setCanUndo: (canUndo: boolean) => void;
  setSavingPoint: (writing: boolean) => void;
  setGenError: (error: string) => void;
}

// 首个流式占位已占用正式楼号，但首段文本到达前还没有预览标记。
export function publishedReply(rows: ChatMessage[]) {
  const last = rows.at(-1);
  if (last?.role !== 'assistant' || last.narrativeDraft || previewStamp(rows).previous) return;
  // 显示正则可隐藏完整正文。保留原文或结算记录的正式楼层仍可存档。
  if (last.content.trim() || last.raw?.trim() || last.mvu) return last;
}

/** 一局共用一个调度器。每次异步操作结束后从当前对话取值，避免使用发起时的旧分页。 */
export function createTurnSaves(services: TurnSaveServices) {
  const { messagesRef, turnCountRef, setGenError } = services;
  const auto = new TurnAutoSave();
  const undoTurn = { current: undefined as number | undefined };
  const turnPoint = { current: undefined as TurnPoint | undefined };
  // 刷新后确认的网页回退点只供手动回退比对，不能当成本轮新建的自动恢复点。
  const manualPoint = { current: undefined as TurnPoint | null | undefined };
  let revision = 0;
  let savingPoint = false;
  let recovery: string | undefined;
  let lastSaved: AutoSaveJob | undefined;
  let amended: { job: AutoSaveJob; matches: (row: ChatMessage) => boolean } | undefined;

  function setUndo(turn?: number) {
    revision++;
    turnPoint.current = undefined;
    manualPoint.current = undefined;
    undoTurn.current = turn;
    services.setCanUndo(turn != null);
  }

  async function refreshUndo(rows = messagesRef.current, disposed = () => false) {
    const check = ++revision;
    const turn = turnCountRef.current;
    const lastId = rows.at(-1)?.id;
    let valid = false;
    let verified: TurnPoint | null | undefined;
    try { valid = await services.checkUndo(rows, value => { verified = value; }); }
    catch (error) {
      // 读取失败没有证明原回退点失效，保留已确认的编号和重试入口。
      console.warn('[Undo] 校验回退点失败', error);
      return false;
    }
    if (disposed() || check !== revision || turn !== turnCountRef.current || lastId !== messagesRef.current.at(-1)?.id) return false;
    const previous = manualPoint.current === undefined ? turnPoint.current : manualPoint.current;
    // 另一页可能临时覆盖了同一轮的回退槽。不能接纳替换后的编号，也不能丢掉原编号，
    // 否则原槽恢复后无法重试，或下一次点击反而接受了另一分支。
    if (valid && verified !== undefined && previous !== undefined && verified?.id !== previous?.id) return false;
    if (verified && verified.before !== turn - 1) valid = false;
    setUndo(valid ? turn : undefined);
    if (valid) manualPoint.current = verified;
    return valid;
  }

  // 登记必须早于结算完成标记的移除，不能等异步写入失败才开始记录。
  // React 尚未提交正文时使用发布者传入的最终显示文本，避免给流式预览取指纹。
  function remember(job: AutoSaveJob, displayed?: string) {
    if (job.turn !== turnCountRef.current) return;
    const rows = messagesRef.current;
    const last = rows.at(-1);
    const reply: ChatMessage | undefined = displayed === undefined ? publishedReply(rows)
      : { id: job.messageId, role: 'assistant', content: displayed };
    if (reply?.id !== job.messageId) return;
    const previous = last?.id === job.messageId ? rows.at(-2) : last;
    const saved = saveFingerprint(job.turn, reply, job.snapshotId, previous);
    if (!saved) return;
    // 大楼层独占末页时，重试不能把启动时已经核对过的行动指纹抹掉。
    if (!previous && recovery) saved.action = readSaveFailure(recovery)?.action;
    const value = JSON.stringify(saved);
    if (value === recovery || (recovery !== undefined && services.failures.read() !== recovery)) return;
    services.failures.write(value);
    recovery = services.failures.read() === value ? value : undefined;
  }

  function clearRecovery() {
    // 已被其他页面替换的标记不属于本次写入。
    if (recovery !== undefined && services.failures.read() === recovery) services.failures.write(null);
    recovery = undefined;
  }

  function restoreFailure(rows: ChatMessage[], page?: Pick<MessageWindow, 'start' | 'version'>, active = () => true) {
    if (auto.job) return true;
    const value = services.failures.read();
    if (value === null) return false;
    const turn = turnCountRef.current;
    const last = rows.at(-1);
    const verify = (previous?: ChatMessage) => {
      const saved = matchFailure(value, turn, last, previous);
      if (!saved) { services.failures.write(null); return false; }
      recovery = value;
      auto.restoreFailure(saved.turn, saved.messageId, saved.snapshotId);
      services.setFailedSaveTurn(saved.turn);
      return true;
    };
    // 桌面端分页还受字节数限制。末页可能只有正文，不能把没读到的行动当作另一条分支。
    if (page?.start && rows.length === 1 && last?.role === 'assistant') {
      const marker = readSaveFailure(value);
      if (marker?.action && marker.turn === turn && marker.messageId === last.id) {
        const check = revision;
        return services.readPrevious({ expected: page.version, end: page.start, limit: 1 }).then(prior => {
          if (!active() || check !== revision || turn !== turnCountRef.current || rows !== messagesRef.current ||
              services.failures.read() !== value) return false;
          return verify(prior.rows[0]);
        });
      }
    }
    return verify(rows.at(-2));
  }

  function discard() {
    auto.discard();
    if (auto.job) return;
    amended = undefined;
    clearRecovery();
    services.setFailedSaveTurn(undefined);
  }

  function awaitingReply({ turn, messageId }: AutoSaveJob) {
    const rows = messagesRef.current;
    const last = rows.at(-1);
    return turn === turnCountRef.current && !!last && last.id <= messageId && publishedReply(rows)?.id !== messageId;
  }

  async function flush(retry = false) {
    const job = auto.job;
    if (!job) return true;
    // 关闭自动存档仅取消尚未开始的计划。已经失败的存档须由玩家重试或明确跳过。
    const joined = auto.isWriting;
    if (job.failed && !retry && !joined) return false;
    if (!job.failed && !joined && services.settings().autoSaveEnabled === false) { discard(); return true; }
    // 下一次发送或手动另存可能先于 React 的对话 effect 到达。两次写入尝试共用一次发表等待。
    let publication: Promise<void> | undefined;
    const matches = amended?.job === job ? amended.matches : undefined;
    const ok = await auto.flush(async ({ turn, messageId, snapshotId }) => {
      if (matches) await (publication ??= services.waitForReply(messageId, matches));
      else if (awaitingReply(job)) await (publication ??= services.waitForReply(messageId));
      await services.flushChat();
      const rows = messagesRef.current;
      const reply = publishedReply(rows);
      if (turn !== turnCountRef.current || reply?.id !== messageId || (matches && !matches(reply))) {
        throw new Error('回合正文已经变化，请检查当前对话。');
      }
      // 兼容没有快照编号的旧失败记录，也核对来宾视角改写后的正式楼层。
      remember(job);
      return services.saveAuto(rows, { snapshotId, embedUndo: undoTurn.current === turn });
    });
    // 发送屏障和写盘 effect 可以同时等待同一笔写入，只由发起者更新恢复标记。
    if (joined || (auto.job && auto.job !== job)) return ok;
    if (ok) {
      lastSaved = job;
      amended = undefined;
      clearRecovery();
    } else remember(job);
    services.setFailedSaveTurn(ok ? undefined : job.turn);
    return ok;
  }

  function arm(turn: number, messageId: number, displayed?: string) {
    if (turn !== turnCountRef.current) return;
    const job = auto.arm(turn, messageId, services.settings());
    if (job) remember(job, displayed);
  }

  // 在同一操作锁内、beforeChange 后刷新已结算的回合。既不回放正文，也不改动行动前回退点。
  // 只复用本次会话中已确认的同一楼快照，不按回合号寻找其他分支的存档。
  async function refreshCurrent(turn: number, messageId: number, record?: ChatMessage['mvu']) {
    if (turn !== turnCountRef.current || publishedReply(messagesRef.current)?.id !== messageId ||
        auto.job || services.isSettling()) return false;
    const job = auto.arm(turn, messageId, services.settings());
    if (!job) return true;
    if (lastSaved?.turn === turn && lastSaved.messageId === messageId) job.snapshotId = lastSaved.snapshotId;
    if (record) amended = { job, matches: row => !!row.mvu && row.mvu.pending === record.pending &&
      row.mvu.refinement?.revision === record.refinement?.revision &&
      row.mvu.replayId === record.replayId && row.mvu.code === record.code && row.mvu.appliedCode === record.appliedCode };
    remember(job);
    return flush();
  }

  function flushReady(lastId: number | undefined) {
    const job = auto.job;
    if (job && !job.failed && job.messageId === lastId && !services.isSettling()) return flush();
  }

  // 来宾演化可能在 React 已经提交正文之后才完成，此时不再有下一次渲染来触发保存。
  async function armGuest(turn: number, messageId: number, displayed?: string) {
    if (auto.job && !await flush()) return;
    arm(turn, messageId, displayed);
    await flushReady(messagesRef.current.at(-1)?.id);
  }

  /** 切档、清空或覆盖回退点前，先确认本回合结算和写入均已完成。 */
  async function settleWrites(mode: 'change' | 'retry' | 'manual') {
    try {
      if (!await services.waitForSettlement() || services.isSettling()) return false;
      if (!await flush(mode === 'retry') && mode !== 'manual') return false;
      // 即使本回合未达到自动存档间隔，对话本身的增量写入也必须完成。
      await services.flushChat();
      // 失败后可另存手动档救援，仍由玩家决定是否重试或跳过自动档。
      const manualRescue = mode === 'manual' && auto.job?.failed === true && !auto.isWriting && !awaitingReply(auto.job);
      return !services.isSettling() && (!auto.job || manualRescue);
    } catch (error) {
      console.warn('[Save] 等待回合写入失败', error);
      setGenError('当前回合尚未保存，已取消操作。请检查存储空间后重试。');
      return false;
    }
  }

  const beforeChange = () => settleWrites('change');

  async function beforeTurn(current: () => boolean = () => true) {
    if (savingPoint || !await beforeChange()) return false;
    // 等待上一轮期间仍可停止。只有本次写回退点无法分割，锁定到存储层明确成功或失败。
    if (savingPoint || !current()) return false;
    const rows = messagesRef.current;
    if (!rows.length) { setUndo(); return true; }
    const turn = turnCountRef.current;
    const lastId = rows.at(-1)?.id;
    const capture = ++revision;
    savingPoint = true;
    try {
      services.setSavingPoint(true);
      const previous = turnPoint.current ?? manualPoint.current;
      const point = previous?.before === turn - 1 ? await services.saveUndo(rows, previous) : await services.saveUndo(rows);
      if (capture !== revision) return false;
      if (turn !== turnCountRef.current || lastId !== messagesRef.current.at(-1)?.id || services.isSettling()) {
        setUndo();
        setGenError('保存回退点时对话发生变化，本次行动未发送。请确认当前回合后重试。');
        return false;
      }
      setUndo(turn + 1);
      if (point && point.before === turn) turnPoint.current = point;
      return true;
    } catch (error) {
      console.warn('[Undo] 记录回退点失败', error);
      setGenError('未能保存回退点，本次行动未发送。请检查存储空间后重试。');
      return false;
    } finally {
      savingPoint = false;
      services.setSavingPoint(false);
    }
  }

  async function beforeUndo() {
    if (!await beforeChange()) return false;
    if (await refreshUndo()) return true;
    setGenError(undoTurn.current === turnCountRef.current
      ? '回退点已变化或不属于上一回合，已取消回退。'
      : '找不到与当前对话匹配的上一回合，已取消操作。');
    return false;
  }

  return {
    undoTurn, turnPoint, manualPoint, arm, armGuest, refreshCurrent, flushReady, refreshUndo, restoreFailure, beforeChange, beforeTurn, beforeUndo, discard,
    isSavingPoint: () => savingPoint,
    beforeManual: () => settleWrites('manual'),
    retry: () => settleWrites('retry'),
    // 仅重算变量时已恢复到上一回合，接下来复用这份回退点重放正文。
    resumeReplay(point?: TurnPoint) {
      lastSaved = undefined;
      setUndo(turnCountRef.current + 1);
      if (point?.before === turnCountRef.current) turnPoint.current = point;
    },
    reset: () => { lastSaved = undefined; setUndo(); discard(); },
  };
}
