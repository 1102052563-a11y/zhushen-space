export type StartupStep = 'intent' | 'ledger' | 'library' | 'images' | 'checkpoints' | 'chat' | 'restore';
type Active = () => boolean;
type Cleanup = () => void;
type Step = { name: StartupStep; load(active: Active): Promise<void | Cleanup> };

/** 每个加载步骤只成功一次。重试从失败之处继续，卸载后不再安装监听或触发回合。 */
export function startSteps(steps: Step[], failure: (step: StartupStep | null) => void) {
  let disposed = false, running = false, index = 0;
  const cleanup: Cleanup[] = [];
  const active = () => !disposed;
  async function run() {
    if (disposed || running || index === steps.length) return;
    running = true;
    try {
      while (active() && index < steps.length) {
        const off = await steps[index].load(active);
        if (off) {
          if (disposed) off();
          else cleanup.push(off);
        }
        index++;
      }
    } catch (error) {
      if (active()) {
        console.warn('[启动] 读取失败', steps[index].name, error);
        failure(steps[index].name);
      }
    } finally { running = false; }
  }
  // 避免 StrictMode 第一次挂载又立即卸载时提前消费重放记录。
  void Promise.resolve().then(run);
  return {
    retry() {
      if (disposed || running || index === steps.length) return;
      failure(null);
      return run();
    },
    dispose() {
      disposed = true;
      while (cleanup.length) cleanup.pop()!();
    },
  };
}
