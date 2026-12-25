import { invoke } from '@tauri-apps/api/core';
import { registerPlugin } from '@capacitor/core';
import { isDesktop } from './index';

const key = 'lunhui-background-generation-v1';
const limit = 30 * 60 * 1000;
type Status = 'idle' | 'starting' | 'active' | 'failed' | 'expired';
type Snapshot = { enabled: boolean; busy: boolean; status: Status; unsaved: boolean };
const android = import.meta.env.MODE === 'mobile'
  ? registerPlugin<{
    setActive(options: { active: boolean }): Promise<{ active: boolean }>;
    addListener(name: 'stopped', onStop: () => void): Promise<unknown>;
  }>('BackgroundGeneration')
  : undefined;

export function backgroundPlatform() {
  if (typeof window === 'undefined') return;
  if (isDesktop()) return 'desktop';
  const bridge = (window as Window & { Capacitor?: { getPlatform?(): string } }).Capacitor;
  if (import.meta.env.MODE === 'mobile' && bridge?.getPlatform?.() === 'android') return 'android';
}

let state: Snapshot | undefined;
let tasks = 0;
let sequence = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function snapshot(): Snapshot {
  if (state) return state;
  let enabled = false;
  try { enabled = localStorage.getItem(key) === '1'; } catch { /* 当前会话仍可用 */ }
  state = { enabled, busy: false, status: 'idle', unsaved: false };
  // Windows 的重载与退出由原生窗口直接处理，不额外监听页面事件。
  if (backgroundPlatform() !== 'android') return state;
  void android?.addListener('stopped', () => {
    if (snapshot().status === 'active') {
      clearTimeout(timer);
      publish({ status: 'expired' });
    }
  }).catch(() => {});
  window.addEventListener?.('pagehide', () => {
    if (snapshot().status !== 'idle') stop(false);
  });
  window.addEventListener?.('pageshow', () => {
    if (tasks && snapshot().enabled && snapshot().status === 'idle') start();
  });
  return state;
}

function publish(change: Partial<Snapshot>) {
  state = { ...snapshot(), ...change, busy: tasks > 0 };
  for (const listener of listeners) listener();
}

async function setNative(active: boolean, notify: boolean) {
  if (backgroundPlatform() === 'desktop') {
    await invoke('set_background_generation', { active, notify });
  } else if (android) {
    const result = await android.setActive({ active });
    if (result.active !== active) throw Error('后台运行状态未改变');
  }
}

function stop(notify: boolean, status: Status = 'idle') {
  const previous = snapshot().status;
  const token = ++sequence;
  clearTimeout(timer);
  timer = undefined;
  publish({ status });
  // 授权弹窗尚未返回也要发出停止指令，防止任务完成后才拉起服务。
  if (previous === 'active' || previous === 'starting' || previous === 'failed') {
    void setNative(false, notify && previous === 'active').catch(() => {
      if (token === sequence) publish({ status: 'failed' });
    });
  }
}

function start() {
  const token = ++sequence;
  publish({ status: 'starting' });
  timer = setTimeout(() => stop(false, 'expired'), limit);
  void setNative(true, false).then(() => {
    if (token === sequence) publish({ status: 'active' });
  }).catch(() => {
    if (token !== sequence) return;
    clearTimeout(timer);
    publish({ status: 'failed' });
  });
}

export const backgroundGeneration = {
  snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setEnabled(enabled: boolean) {
    if (!backgroundPlatform() || enabled === snapshot().enabled) return;
    let unsaved = false;
    try { localStorage.setItem(key, enabled ? '1' : '0'); } catch { unsaved = true; }
    publish({ enabled, unsaved });
    if (!enabled) stop(false);
    else if (tasks) start();
  },
};

// 保持到最后一个并发任务收尾。由请求生命周期驱动，不依赖页面可见性或动画帧。
export function beginBackgroundGeneration(): () => void {
  if (!backgroundPlatform()) return () => {};
  if (++tasks === 1) {
    if (snapshot().enabled) start();
    else publish({ status: 'idle' });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--tasks === 0) stop(true);
  };
}
