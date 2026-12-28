import type { TurnManager } from './turnManager';

/** 普通正文的单次调用计时。单位为毫秒，未观察到的事件留空，0 表示发生在同一毫秒。 */
export interface NarrativeTiming {
  prepareMs?: number;     // 点击至首次发起请求
  firstByteMs?: number;   // 首次请求至成功响应的首个数据块，可能是心跳
  reasoningMs?: number;   // 首次请求至首个推理标记
  reasoningEndMs?: number; // 首次请求至推理块结束信号，缺少明确结束事件时以推理后的首段文本为准
  visibleMs?: number;     // 首次请求至首次显示正文
  storyCompleteMs?: number; // 点击至收完正文回复
  variablesMs?: number;  // 点击至本轮关键结算完成
  readyMs?: number;      // 点击至操作锁与结算屏障均已释放
  totalMs: number;        // 点击至完成、中止或失败
  attempts: number;
  aborted: boolean;
}

/** 使用 performance.now() 的时间基准。重试沿用首个请求的起点，只保留时间和次数。 */
export class NarrativeTimer {
  private readonly marks: Omit<NarrativeTiming, 'totalMs' | 'aborted'> = { attempts: 0 };
  private result?: NarrativeTiming;

  constructor(private readonly clickedAt = performance.now()) {}

  elapsed() {
    return Math.max(0, Math.round(performance.now() - this.clickedAt));
  }

  request() {
    if (this.result) return;
    this.marks.prepareMs ??= this.elapsed();
    this.marks.attempts++;
  }

  private mark(event: 'firstByteMs' | 'reasoningMs' | 'reasoningEndMs' | 'visibleMs') {
    if (this.result || this.marks.prepareMs === undefined) return;
    this.marks[event] ??= this.elapsed() - this.marks.prepareMs;
  }

  firstByte() { this.mark('firstByteMs'); }
  reasoning() { this.mark('reasoningMs'); }
  reasoningEnd() {
    if (this.marks.reasoningMs !== undefined) this.mark('reasoningEndMs');
  }
  storyComplete() {
    if (!this.result) this.marks.storyCompleteMs ??= this.elapsed();
  }
  visible() { this.mark('visibleMs'); }

  /** 不阻塞发送。失败、回退或切档不补记旧回合的成功时间。 */
  observeSettlement(turns: TurnManager, current: () => boolean, update: (times: Partial<NarrativeTiming>) => void) {
    void turns.waitForSettlement(null).then(ok => {
      if (!ok || !current() || turns.snapshot().unfinished) return;
      update({ variablesMs: this.elapsed() });
      const check = () => {
        const s = turns.snapshot();
        if (!current() || s.unfinished || s.settling) return unsubscribe();
        if (s.operation || s.generating) return;
        unsubscribe();
        update({ readyMs: this.elapsed() });
      };
      const unsubscribe = turns.subscribe(check);
      check();
    });
  }

  finish(aborted = false): NarrativeTiming {
    return this.result ??= { ...this.marks, totalMs: this.elapsed(), aborted };
  }
}
