import { afterEach, expect, it } from 'vitest';
import { TurnManager } from '../turnManager';
import { mvuAvailability } from './availability';

const idle = { forNewGame: false, generating: false, settling: false, pending: false, advancing: false, writing: false, images: false };
afterEach(() => localStorage.removeItem('drpg-unfinished-turn-v1'));

it('重启后设置不被中断记录锁死，重放仍需处理原回合，查询不会替玩家确认', () => {
  const session = new TurnManager();
  session.beginTurn(1, 1);
  session.beginCommit();
  const restarted = new TurnManager();
  restarted.restoreInterrupted(1, 1);
  const status = { ...idle, ...restarted.snapshot() };
  const gate = mvuAvailability(status);
  expect(gate.modeBlock).toBeUndefined();
  expect(gate.recovery).toContain('第 1 回合结算中断');
  expect(gate.replayBlock).toContain('核对');
  expect(mvuAvailability({ ...status, forNewGame: true }).recovery).toBeUndefined();
  expect(localStorage.getItem('drpg-unfinished-turn-v1')).toBeTruthy();
  restarted.acknowledge();
  expect(mvuAvailability({ ...idle, ...restarted.snapshot() }).replayBlock).toBeUndefined();
});

it('正在生成、结算、等待检查点、演化和推进时均不能切换或重算', () => {
  for (const key of ['generating', 'settling', 'pending', 'advancing', 'writing'] as const) {
    const gate = mvuAvailability({ ...idle, [key]: true });
    expect(gate.modeBlock).toBeTruthy();
    expect(gate.replayBlock).toBeTruthy();
  }
  expect(mvuAvailability({ ...idle, operation: 'profiles' }).modeBlock).toContain('核对 MVU 变量');
  expect(mvuAvailability({ ...idle, forNewGame: true, operation: 'create' }).modeBlock).toContain('创建');
});

it('独立的下局选项不被旧档阻塞，后台配图只拦住会回退的动作', () => {
  expect(mvuAvailability({ ...idle, pending: true, forNewGame: true }).modeBlock).toBeUndefined();
  const gate = mvuAvailability({ ...idle, images: true });
  expect(gate.modeBlock).toBeUndefined();
  expect(gate.replayBlock).toContain('配图');
});
