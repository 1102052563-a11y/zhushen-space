// 给普通封面一次绘制机会。隐藏窗口的动画帧可能不运行，超时兜底以便执行恢复和更新检查。
export function afterFirstPaint(begin: () => void) {
  let pending = true;
  let frame = 0;
  const timeout = setTimeout(run, 180);
  function cancel() {
    pending = false;
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
  }
  function run() {
    if (!pending) return;
    cancel();
    begin();
  }
  frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run); });
  return cancel;
}
