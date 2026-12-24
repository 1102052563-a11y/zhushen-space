// 一个事务只覆盖一段同步写入。网络请求和并行演化必须在外面等待，避免撤销别的阶段。
type Effect = () => void;
type Batch = {
  restore: Effect[];
  undo: Effect[];
  captured: Set<object>;
  writes: Map<object | string, Effect>;
  delivered: Set<object | string>;
  effects: Set<Effect>;
  rollingBack: boolean;
  failure?: { cause: unknown };
};
let active: Batch | undefined;

export class StateTransactionError extends Error {
  constructor(readonly label: string, readonly cause: unknown, readonly rollbackErrors: unknown[]) {
    const status = rollbackErrors.length ? '恢复不完整，请读取可靠存档' : '本次写入已撤销';
    super(label + '失败，' + status + '。' + (cause instanceof Error ? cause.message : String(cause)));
    this.name = 'StateTransactionError';
  }
}

export function isStateTransactionActive() { return !!active && !active.rollingBack; }
export function isRestoringState() { return !!active?.rollingBack; }

/** 旧解析器常会捕获写入异常。事务中的异常即使被上层再次捕获也不得提交。 */
export function rethrowInStateTransaction(error: unknown) {
  if (!active || active.rollingBack) return;
  active.failure ??= { cause: error };
  throw error;
}

export function onStateRollback(restore: Effect) {
  if (active && !active.rollingBack) active.undo.push(restore);
}

/** 长账本在本批第一次写入前记录一次，避免每笔交易都复制完整的去重索引。 */
export function checkpointOnce(key: object, capture: () => Effect) {
  if (!active || active.rollingBack || active.captured.has(key)) return;
  active.undo.push(capture());
  active.captured.add(key);
}

/** 不可逆的通知、音效和影子日志落库等，推迟到状态与持久化排程均成功之后。 */
export function onStateCommit(effect: Effect) {
  if (!active) effect();
  else if (!active.rollingBack) active.effects.add(effect);
}

/** 每个持久化目标只提交最后一份值。如果排程本身出错，只需补偿已尝试提交的目标。 */
export function stageStateWrite(key: object | string, write: Effect) {
  if (!active) return write();
  if (active.rollingBack) {
    if (active.delivered.has(key)) write();
    return;
  }
  active.writes.set(key, write);
}

function checked<T>(write: () => T) {
  const result = write();
  if (result != null && typeof (result as { then?: unknown }).then === 'function') {
    throw new TypeError('状态事务只允许同步写入，请在事务外等待异步操作。');
  }
  return result;
}

/** 子事务共享根事务的检查点。某个子事务失败时禁止外层吞错后继续提交。 */
export function commitStateBatch<T>(
  label: string, write: () => T,
  prepare: (restoreStore: (undo: Effect) => void, cleanup: (release: Effect) => void) => void,
): T {
  if (active) {
    if (active.rollingBack) throw new Error('恢复状态期间不能开始结算');
    try { return checked(write); }
    catch (error) { active.failure ??= { cause: error }; throw error; }
  }
  const batch: Batch = {
    restore: [], undo: [], captured: new Set(), writes: new Map(), delivered: new Set(), effects: new Set(), rollingBack: false,
  };
  const cleanup: Effect[] = [];
  active = batch;
  let result: T;
  try {
    prepare(fn => batch.restore.push(fn), fn => cleanup.push(fn));
    result = checked(write);
    if (batch.failure) throw batch.failure.cause;
    for (const [key, save] of batch.writes) {
      batch.delivered.add(key);
      save();
    }
  } catch (cause) {
    batch.rollingBack = true;
    const errors: unknown[] = [];
    for (const restore of [...batch.restore.reverse(), ...batch.undo.reverse()]) {
      try { restore(); } catch (error) { errors.push(error); }
    }
    throw new StateTransactionError(label, cause, errors);
  } finally {
    try { for (const release of cleanup.reverse()) release(); }
    finally { active = undefined; }
  }
  for (const effect of batch.effects) {
    try { effect(); } catch (error) { console.warn('[结算] 提交后的通知或辅助记录失败', error); }
  }
  return result;
}
