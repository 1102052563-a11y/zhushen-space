import { describe, expect, it, vi } from 'vitest';
import { TurnAutoSave } from './turnAutoSave';

const success = { saved: true, snapshot: true, snapshotId: 'autosnap_1' };

describe('回合自动存档', () => {
  it('读档、配图、选项不产生新任务。连续发送不需要留空闲时间', async () => {
    const saves = new TurnAutoSave();
    const written: number[] = [];
    const write = async (job: { turn: number }) => {
      written.push(job.turn);
      return success;
    };
    await saves.flush(write);
    for (let turn = 1; turn <= 8; ++turn) {
      saves.arm(turn, turn * 2, {});
      const settled = saves.flush(write);
      expect(saves.flush(write)).toBe(settled);
      expect(await settled).toBe(true);
      await saves.flush(write);
    }
    expect(written).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('每两回合写一次，关闭时不写，新局允许相同回合号', async () => {
    const saves = new TurnAutoSave();
    const write = vi.fn(async () => success);
    for (let turn = 1; turn <= 6; ++turn) {
      saves.arm(turn, turn * 2, { autoSaveEvery: 2, autoSaveEnabled: turn < 6 });
      await saves.flush(write);
    }
    saves.arm(4, 8, {});
    await saves.flush(write);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('下一次发送等待写入完成，写入时不能丢弃', async () => {
    const saves = new TurnAutoSave();
    saves.arm(4, 8, {});
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const write = vi.fn(async () => { await pending; return success; });
    const settled = saves.flush(write);
    const next = saves.flush(write);
    saves.discard();
    saves.arm(5, 10, {});
    expect(saves.job?.messageId).toBe(8);
    release();
    expect(await Promise.all([settled, next])).toEqual([true, true]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(saves.job).toBeUndefined();
  });

  it.each(['saved', 'snapshot'])('部分失败时重试 %s，复用相同快照编号', async field => {
    const saves = new TurnAutoSave();
    const reserved = saves.arm(3, 6, {})?.snapshotId;
    expect(reserved).toMatch(/^autosnap_\d+$/);
    const attempts: (string | undefined)[] = [];
    const ok = await saves.flush(async job => {
      attempts.push(job.snapshotId);
      return { ...success, snapshotId: job.snapshotId, [field]: attempts.length > 1 };
    });
    expect(ok).toBe(true);
    expect(attempts).toEqual([reserved, reserved]);
    expect(saves.job).toBeUndefined();
  });

  it('同一毫秒登记的不同回合仍有独立的滚动快照编号', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
      const saves = new TurnAutoSave();
      const first = saves.arm(3, 6, {})?.snapshotId;
      expect(await saves.flush(async job => ({ ...success, snapshotId: job.snapshotId }))).toBe(true);
      const next = saves.arm(4, 8, {})?.snapshotId;
      expect(next).not.toBe(first);
    } finally { clock.mockRestore(); }
  });

  it('持久失败不误报成功，允许原回合重试或显式跳过', async () => {
    const saves = new TurnAutoSave();
    saves.arm(5, 10, {});
    const fail = vi.fn(async () => ({ ...success, saved: false }));
    expect(await saves.flush(fail)).toBe(false);
    expect(fail).toHaveBeenCalledTimes(2);
    saves.arm(6, 12, {});
    expect(saves.job).toMatchObject({ turn: 5, failed: true, snapshotId: success.snapshotId });
    expect(await saves.flush(async () => success)).toBe(true);
    expect(saves.job).toBeUndefined();
    saves.arm(6, 12, {});
    await saves.flush(fail);
    saves.discard();
    expect(saves.job).toBeUndefined();
  });
});
