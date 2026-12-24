import { afterEach, expect, it, vi } from 'vitest';
import { abortAllApiCalls } from './apiChat';
import { cancelBackground } from './backgroundTasks';
import { abortAllImageGen } from './imageGen';
import { TurnManager } from './turnManager';
import { createTurnStop } from './useTurnStop';

vi.mock('./apiChat', () => ({ abortAllApiCalls: vi.fn() }));
vi.mock('./imageGen', () => ({ abortAllImageGen: vi.fn() }));

const releases: Array<() => void> = [];
afterEach(() => {
  releases.splice(0).forEach(release => release());
  vi.clearAllMocks();
  vi.useRealTimers();
});

function setup() {
  let error = '';
  const session = {
    turns: new TurnManager(),
    saves: { isSavingPoint: vi.fn(() => false) },
    planning: { resolveReview: vi.fn(), clearDraft: vi.fn() },
    reviews: { cancel: vi.fn() }, reviewLoading: false,
    stopAutoAdvance: vi.fn(), setGenError(value: string | ((old: string) => string)) {
      error = typeof value === 'function' ? value(error) : value;
    },
    resetImagePhases: vi.fn(), resetChoicesPhase: vi.fn(), resetEvolution: vi.fn(), clearPhaseStatus: vi.fn(),
  };
  const control = createTurnStop(() => session);
  const release = control.bind();
  releases.push(release);
  return { session, control, release, error: () => error };
}

it('仅暂停正文会停止自动推进，保留原暂停原因，不清理后台演化和配图', async () => {
  const { session, control } = setup();
  await session.turns.generate(async ac => {
    control.stopGeneration('narrative-pause');
    control.stopGeneration();
    expect(ac.signal.reason).toBe('narrative-pause');
    expect(session.stopAutoAdvance).toHaveBeenCalled();
    expect(abortAllApiCalls).not.toHaveBeenCalled();
    expect(session.resetEvolution).not.toHaveBeenCalled();
  });
});

it('关闭面板只取消审核所占用的请求，不误停普通正文', async () => {
  const { session, control } = setup();
  await session.turns.generate(async ac => {
    control.cancelReviews();
    expect(ac.signal.aborted).toBe(false);
    session.reviewLoading = true;
    control.cancelReviews();
    expect(ac.signal.aborted).toBe(true);
    expect(session.reviews.cancel).toHaveBeenCalled();
    expect(session.planning.resolveReview).toHaveBeenCalledWith(null);
  });
});

it('切换世界同步释放旧审核和规划请求，不影响之后的正文', async () => {
  const { session, error } = setup();
  await session.turns.generate(async ac => {
    session.reviewLoading = true;
    cancelBackground();
    expect(session.reviews.cancel).toHaveBeenCalledOnce();
    expect(session.planning.clearDraft).toHaveBeenCalledOnce();
    expect(ac.signal.aborted).toBe(true);
    expect(error()).toBe('');
  });
  await session.turns.generate(async ac => {
    expect(ac.signal.aborted).toBe(false);
  });
});

it('全部停止保护写入中的回退点，正常停止后新请求不沿用旧信号', async () => {
  const { session, control, error } = setup();
  session.saves.isSavingPoint.mockReturnValueOnce(true);
  await session.turns.generate(async ac => {
    control.stopAllPhases();
    expect(ac.signal.aborted).toBe(false);
    expect(error()).toBe('');
    control.stopAllPhases();
    expect(ac.signal.aborted).toBe(true);
    expect(abortAllApiCalls).toHaveBeenCalledOnce();
    expect(abortAllImageGen).toHaveBeenCalledOnce();
    expect(session.resetImagePhases).toHaveBeenCalledOnce();
    expect(session.resetChoicesPhase).toHaveBeenCalledOnce();
    expect(session.resetEvolution).toHaveBeenCalledOnce();
    expect(session.clearPhaseStatus).toHaveBeenCalledOnce();
    expect(session.reviews.cancel).toHaveBeenCalledOnce();
    expect(session.planning.clearDraft).toHaveBeenCalledOnce();
  });
  await session.turns.generate(async ac => {
    expect(session.turns.allStopped).toBe(false);
    expect(ac.signal.aborted).toBe(false);
  });
});

it('重复停止重计提示时间，旧定时器不擦除新错误，卸载释放监听', () => {
  vi.useFakeTimers();
  const { session, control, release, error } = setup();
  control.stopAllPhases();
  vi.advanceTimersByTime(2500);
  control.stopAllPhases();
  vi.advanceTimersByTime(500);
  expect(error()).toBe('已停止所有变量生成');
  session.setGenError('新回合失败');
  vi.advanceTimersByTime(2500);
  expect(error()).toBe('新回合失败');
  control.stopAllPhases();
  release();
  expect(vi.getTimerCount()).toBe(0);
  cancelBackground();
  expect(session.resetEvolution).toHaveBeenCalledTimes(3);
});
