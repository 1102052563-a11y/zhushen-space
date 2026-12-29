import { cancelBackground } from './backgroundTasks';
import { beginBackgroundGeneration } from '../platform/backgroundGeneration';

/** 所有可能替换当前对话的入口共用一个操作锁。 */
export type TurnOperation = 'send' | 'world' | 'create' | 'recover' | 'restore' | 'save' | 'clear' | 'profiles';
type TurnRecord = { turn: number; inputId: number; phase: 'generation' | 'settlement' };
const RECORD_KEY = 'drpg-unfinished-turn-v1';

// 停止、切档、换轮时立即退回排队的行动。真正的写入还没结束，仍需保留结算锁。
function settlementBarrier() {
  let finish!: (success: boolean) => void;
  const result = new Promise<boolean>(resolve => { finish = resolve; });
  return { result, finish };
}

export function hasInterruptedTurn() {
  try { return !!localStorage.getItem(RECORD_KEY); }
  catch { return true; }
}
export type TurnActivity = Readonly<{
  operation?: TurnOperation;
  unfinished?: TurnRecord;
  generating: boolean;
  settling: boolean;
}>;

// React 只订阅快照。事件、快捷键和异步回调同步查同一个实例，避免等下一帧才拦住连发。
export class TurnManager {
  private state: TurnActivity = { generating: false, settling: false };
  private listeners = new Set<() => void>();
  private request?: AbortController;
  private committingRequest = false;
  private barrier?: ReturnType<typeof settlementBarrier>;
  private stopVersion = 0;
  private stopped = false;
  private reloading = false;

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(changes: Partial<TurnActivity>) {
    this.state = { ...this.state, ...changes };
    this.listeners.forEach(listener => listener());
  }

  get busy() { return !!(this.reloading || this.state.operation || this.request); }
  get allStopped() { return this.stopped; }
  get committingGeneration() { return this.committingRequest; }
  isSettling = () => !!this.barrier;

  // 只记回合号、输入楼层与阶段。正文、接口配置和提示词均不进这条记录。
  private record(unfinished?: TurnRecord) {
    try {
      if (unfinished) localStorage.setItem(RECORD_KEY, JSON.stringify(unfinished));
      else localStorage.removeItem(RECORD_KEY);
    } catch { /* 存储不可用时仍保留本页的恢复操作 */ }
    this.update({ unfinished });
  }

  beginTurn(turn: number, inputId: number) {
    this.barrier?.finish(false);
    this.record({ turn, inputId, phase: 'generation' });
  }
  // 核销开始至当前请求返回，停止不能拆开核销与发布。
  protectCommit(expected?: AbortController) {
    if (this.request && (!expected || this.request === expected)) this.committingRequest = true;
  }
  beginCommit() {
    this.protectCommit();
    const { unfinished } = this.state;
    if (unfinished?.phase === 'generation') this.record({ ...unfinished, phase: 'settlement' });
  }
  acknowledge() { this.record(); }
  restored(mode: 'reload' | 'in-place' = 'reload') {
    // 原页重放仍持有 restore/recover 操作锁。只让旧请求失效，下次发送不再等整页重载。
    this.reloading = mode === 'reload';
    this.stopped = false;
    this.stopVersion++;
    this.barrier?.finish(false);
    this.acknowledge();
  }
  restoreInterrupted(turn: number, lastUserId?: number) {
    try {
      const raw = localStorage.getItem(RECORD_KEY);
      if (!raw) return;
      const entry = JSON.parse(raw) as TurnRecord;
      if (lastUserId != null && entry?.turn === turn && entry.inputId === lastUserId &&
          (entry.phase === 'generation' || entry.phase === 'settlement')) {
        this.update({ unfinished: entry });
      } else localStorage.removeItem(RECORD_KEY);
    } catch { /* 旧记录损坏时不推断进度，也不主动重放 */ }
  }

  /** 锁覆盖首次 await、审核弹窗、生成与尾页提交。结算可延续到解锁之后，由存档屏障等待。 */
  async run(operation: TurnOperation, action: () => Promise<void>): Promise<boolean> {
    if (operation === 'save' && (this.barrier || this.state.unfinished)) return false;
    if (this.busy || (this.state.unfinished && !this.barrier && (operation === 'send' || operation === 'world'))) return false;
    this.update({ operation });
    try {
      await action();
      return true;
    } finally {
      this.update({ operation: undefined });
    }
  }

  /** 包括提示词预处理、普通/流式请求和检查点恢复。准备阶段报错也会释放控制器。 */
  async generate<T>(request: (controller: AbortController) => Promise<T>): Promise<T | undefined> {
    if (this.request) return;
    const ac = new AbortController();
    this.request = ac;
    this.resumePhases();
    this.update({ generating: true });
    const release = beginBackgroundGeneration();
    try {
      return await request(ac);
    } finally {
      release();
      this.request = undefined;
      this.committingRequest = false;
      this.update({ generating: false });
    }
  }

  stop(reason?: 'narrative-pause', expected?: AbortController) {
    if (this.committingRequest || (expected && expected !== this.request)) return;
    this.request?.abort(reason);
  }
  stopAll() {
    if (this.committingRequest) return;
    this.stopped = true;
    this.stopVersion++;
    this.barrier?.finish(false);
    cancelBackground();
    this.stop();
  }
  resumePhases() { this.stopped = false; }

  /** 旧请求在停止后即永久失效。重新开始演化也不能让旧的收尾任务重新生效。 */
  phaseGuard() {
    const version = this.stopVersion;
    return () => version === this.stopVersion && !this.stopped && !this.reloading;
  }

  /** 先上锁，再同步启动各阶段。单阶段失败也须等其他关键阶段和最终对账结束。 */
  settle(phases: (Promise<unknown> | (() => Promise<unknown>))[], onComplete?: () => void, onFailure?: (reason: unknown) => void | Promise<void>,
    current?: () => boolean) {
    this.beginCommit();
    const record = this.state.unfinished;
    const version = this.stopVersion;
    const barrier = settlementBarrier();
    const owns = () => this.barrier === barrier && version === this.stopVersion && record === this.state.unfinished;
    this.barrier?.finish(false);
    this.barrier = barrier;
    this.update({ settling: true });
    const running = phases.map(phase => {
      if (typeof phase !== 'function') return phase;
      try {
        if (owns() && (!current || current())) return phase();
      } catch (error) {
        return Promise.reject(error);
      }
    });
    return Promise.allSettled(running).then(async results => {
      let complete = false;
      try {
        if (!owns() || (current && !current())) return;
        const failed = results.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected') await onFailure?.(failed.reason);
        else {
          onComplete?.();
          if (!owns()) return;
          if (record) this.acknowledge();
          complete = true;
        }
      } finally {
        barrier.finish(complete);
        // 错误恢复可能跨过另一次结算。旧回调无权移除后来的屏障。
        if (this.barrier === barrier) {
          this.barrier = undefined;
          this.update({ settling: false });
        }
      }
    });
  }

  /** 超时只取消本次发送。保留旧屏障，迟到的结算不能写进下一轮或被当作完整进度存档。 */
  waitForSettlement = async (timeoutMs: number | null = 10_000): Promise<boolean> => {
    if (this.reloading) return false;
    const barrier = this.barrier;
    if (!barrier) return true;
    const version = this.stopVersion;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const done = timeoutMs === null ? await barrier.result : await Promise.race([
        barrier.result,
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
      ]);
      return done && version === this.stopVersion && !this.barrier && !this.state.unfinished;
    } finally {
      clearTimeout(timer);
    }
  };
}
