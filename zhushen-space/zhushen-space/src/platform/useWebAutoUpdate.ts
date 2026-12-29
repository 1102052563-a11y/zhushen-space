import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { reloadAfterUpdate, saveForUpdate, updateBlock } from './updateSafety';
import { webBuild, webUpdates } from './webUpdates';

type Game = { busy(): boolean; beforeChange(): Promise<boolean> };
const pendingBuild = () => webUpdates.snapshot().available?.build;
const lastReload = 'lunhui-web-reload';

// 仅在有新版时等待空闲。即使 worker 已接管所有标签页，每个窗口仍各自决定何时刷新。
export function waitForIdle(target: string, game: () => Game) {
  const attempt = webBuild + '>' + target;
  try {
    // 带参数的地址可能仍由 CDN 返回旧首页，禁止对同一构建反复刷新。
    if (sessionStorage.getItem(lastReload) === attempt) return;
  } catch { return; }
  let stopped = false;
  let lastInput = Date.now();
  const activity = () => { lastInput = Date.now(); };
  const events = ['pointerdown', 'keydown', 'input', 'scroll'] as const;
  for (const event of events) document.addEventListener(event, activity, true);
  const blocked = () => stopped || pendingBuild() !== target || document.hidden ||
    Date.now() - lastInput < 3000 || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') ||
    game().busy() ? '等待当前操作结束后自动更新。' : undefined;
  async function save() {
    const reason = blocked() || updateBlock();
    if (reason) throw Error(reason);
    if (!await game().beforeChange()) throw Error('进度尚未保存，已暂停自动更新。');
    await saveForUpdate(blocked);
  }
  function reload() {
    sessionStorage.setItem(lastReload, attempt);
    try { reloadAfterUpdate(blocked); }
    catch (error) { sessionStorage.removeItem(lastReload); throw error; }
  }
  async function check() {
    if (!blocked() && !updateBlock() && webUpdates.snapshot().phase === 'idle') {
      await webUpdates.apply(save, reload);
    }
    if (!stopped && webUpdates.snapshot().phase !== 'applying') {
      timer = window.setTimeout(check, webUpdates.snapshot().error ? 30000 : 3000);
    }
  }
  let timer = window.setTimeout(check, 3000);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    for (const event of events) document.removeEventListener(event, activity, true);
  };
}

export function useWebAutoUpdate(game: Game) {
  const current = useRef(game);
  useLayoutEffect(() => { current.current = game; });
  const target = useSyncExternalStore(webUpdates.subscribe, pendingBuild);
  useLayoutEffect(() => {
    if (target) return waitForIdle(target, () => current.current);
  }, [target]);
}
