// 一局可以跨多个正常回合。停止或替换进度时，旧回调即使忽略了网络取消也不能继续写入。
let lifetime = new AbortController();
let paused = 0;
const listeners = new Set<() => void>();

export function captureBackground(parent?: AbortSignal) {
  // 流式配图也从属于发起它的正文。只停正文时，不中断前一回合的任务。
  const signal = parent && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([lifetime.signal, parent]) : lifetime.signal;
  const allowed = paused === 0;
  return Object.assign(() => allowed && !signal.aborted && !parent?.aborted, { signal });
}

export function onCancelBackground(cleanup: () => void) {
  listeners.add(cleanup);
  return () => { listeners.delete(cleanup); };
}

export function cancelBackground() {
  // 先让已有检查失效。取消事件里同步派生的任务也不能拿到下一局的许可。
  lifetime.abort();
  for (const cleanup of listeners) {
    try { cleanup(); } catch (error) { console.warn('[后台任务] 取消清理失败', error); }
  }
  lifetime = new AbortController();
}

/** 读档提交期间和清空期间禁止新任务。失败后可以重试，但之前的回调仍永久失效。 */
export function pauseBackground() {
  paused++;
  cancelBackground();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    paused--;
  };
}

export async function replaceProgress<T>(action: () => Promise<T>): Promise<T> {
  const resume = pauseBackground();
  try { return await action(); }
  finally { resume(); }
}
