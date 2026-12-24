import { afterEach, expect, it, vi } from 'vitest';
import { cancelBackground, captureBackground, onCancelBackground, pauseBackground, replaceProgress } from './backgroundTasks';
import { bumpEvoEpoch } from './evoGuard';
import { TurnManager } from './turnManager';

afterEach(() => {
  cancelBackground();
  localStorage.clear();
  vi.restoreAllMocks();
});

it('正常发送和新回合结算允许上轮补图，停止后重启不会让旧请求恢复', async () => {
  const turns = new TurnManager();
  const old = captureBackground(), aborted = vi.fn();
  old.signal.addEventListener('abort', aborted);
  await turns.run('send', async () => {
    turns.beginTurn(2, 3);
    await turns.settle([Promise.resolve()]);
  });
  expect(old()).toBe(true);
  turns.stopAll();
  turns.resumePhases();
  expect(aborted).toHaveBeenCalledOnce();
  expect(old()).toBe(false);
  expect(captureBackground()()).toBe(true);
});

it('切换世界中止旧世界工作，不能在清理回调内重新登记任务', () => {
  const old = captureBackground();
  let inside: (() => boolean) | undefined;
  const off = onCancelBackground(() => { inside = captureBackground(); });
  try { bumpEvoEpoch(); } finally { off(); }
  expect(old()).toBe(false);
  expect(inside?.()).toBe(false);
  expect(captureBackground()()).toBe(true);
});

it('清空过程中启动的任务永久失效，失败后可以重新请求', async () => {
  const old = captureBackground();
  let during: (() => boolean) | undefined;
  await expect(replaceProgress(async () => {
    during = captureBackground();
    expect(old()).toBe(false);
    expect(during()).toBe(false);
    throw Error('写盘失败');
  })).rejects.toThrow('写盘失败');
  expect(during?.()).toBe(false);
  expect(old()).toBe(false);
  expect(captureBackground()()).toBe(true);
});

it('只停止流式正文时一并作废逐段配图，上一回合的配图仍然有效', () => {
  const previous = captureBackground(), controller = new AbortController();
  const images = captureBackground(controller.signal);
  controller.abort();
  expect(images()).toBe(false);
  expect(previous()).toBe(true);
});

it('嵌套挂起时不能提前恢复，重复释放安全', () => {
  const resume = pauseBackground(), inner = pauseBackground();
  try {
    resume();
    resume();
    expect(captureBackground()()).toBe(false);
  } finally { inner(); }
  expect(captureBackground()()).toBe(true);
});
