export type AutoSaveSettings = { autoSaveEnabled?: boolean; autoSaveEvery?: number };
export type AutoSaveAttempt = { saved: boolean; snapshot: boolean; snapshotId: string };
export type AutoSaveJob = { turn: number; messageId: number; snapshotId: string; failed?: boolean };

export const AUTOSNAP_PREFIX = 'autosnap_';
export const UNDO_PAIR_ID = 'undo-with-previous';

// 开局「继续」和存档列表共用过滤条件，不能直接读入内部回退记录。
export function ordinarySave(id: string) {
  return typeof id === 'string' && !!id.trim() && id !== 'undo-point' && id !== UNDO_PAIR_ID && !id.startsWith(AUTOSNAP_PREFIX);
}
let lastSnapshotTime = 0;

// 写入前就确定滚动槽编号。两个槽分开提交，中途刷新时重试要覆盖原槽。
function nextSnapshotId() {
  lastSnapshotTime = Math.max(Date.now(), lastSnapshotTime + 1);
  return AUTOSNAP_PREFIX + lastSnapshotTime;
}

// 只登记已经生成的正文。下一回合开始前必须等同一笔写入结束，不能让后来的消息顶掉旧回合。
export class TurnAutoSave {
  private pending?: AutoSaveJob;
  private writing?: Promise<boolean>;

  arm(turn: number, messageId: number, settings: AutoSaveSettings) {
    // 重复通知不能覆盖在途写入，也不能抹掉重试时要复用的快照编号。
    if (this.pending) return;
    const every = Math.max(1, Math.trunc(settings.autoSaveEvery || 1));
    if (settings.autoSaveEnabled === false || turn % every !== 0) return;
    this.pending = { turn, messageId, snapshotId: nextSnapshotId() };
    return this.pending;
  }

  get job() { return this.pending; }
  get isWriting() { return !!this.writing; }

  restoreFailure(turn: number, messageId: number, snapshotId?: string) {
    if (!this.pending) this.pending = { turn, messageId, snapshotId: snapshotId ?? nextSnapshotId(), failed: true };
  }

  discard() {
    if (!this.writing) this.pending = undefined;
  }

  flush(write: (job: Readonly<AutoSaveJob>) => Promise<AutoSaveAttempt>): Promise<boolean> {
    if (this.writing) return this.writing;
    const job = this.pending;
    if (!job) return Promise.resolve(true);
    this.writing = this.save(job, write).finally(() => { this.writing = undefined; });
    return this.writing;
  }

  private async save(job: AutoSaveJob, write: (job: Readonly<AutoSaveJob>) => Promise<AutoSaveAttempt>) {
    // 分页版本变化、瞬时写入失败时重读当前末页再试一次。部分成功时覆盖原快照。
    for (let i = 0; i < 2 && this.pending === job; i++) {
      try {
        const result = await write(job);
        job.snapshotId = result.snapshotId;
        if (result.saved && result.snapshot) {
          if (this.pending === job) this.pending = undefined;
          return true;
        }
      } catch (error) {
        console.warn('[Save] 第 ' + job.turn + ' 回合自动存档失败', error);
      }
    }
    job.failed = true;
    return false;
  }
}
