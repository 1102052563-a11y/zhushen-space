type Config = { maxLoops: number; delayMs: number };
type Step = (current: () => boolean) => Promise<boolean>;

/** 每次启动独占自己的计时器。停止后，仍在等待的旧回合不能为新循环续排或关掉新循环。 */
export class AutoAdvance {
  private run?: { timer?: ReturnType<typeof setTimeout> };

  constructor(private changed: (running: boolean) => void) {}

  stop = () => {
    if (!this.run) return;
    clearTimeout(this.run.timer);
    this.run = undefined;
    this.changed(false);
  };

  toggle(config: Config, step: Step, failed: (error: unknown) => void) {
    if (this.run) return this.stop();
    const run: NonNullable<AutoAdvance['run']> = {};
    this.run = run;
    this.changed(true);
    const current = () => this.run === run;
    let left = Number.isSafeInteger(Math.floor(config.maxLoops)) ? Math.max(1, Math.floor(config.maxLoops)) : 1;
    // 超过计时器的有符号整数范围会被浏览器当成 0ms。
    const delay = Number.isFinite(config.delayMs) ? Math.min(2_147_483_647, Math.max(0, config.delayMs)) : 1500;

    const next = async () => {
      if (!current()) return;
      try {
        const complete = await step(current);
        if (!current()) return;
        if (!complete || --left === 0) return this.stop();
        run.timer = setTimeout(next, delay);
      } catch (error) {
        if (!current()) return;
        this.stop();
        failed(error);
      }
    };
    void next();
  }
}
