import { Channel, invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';
import { contentUpdates } from './contentUpdates';
import { saveForUpdate } from './updateSafety';

interface Release { version: string; size: number; notes: string }
interface UpdateState {
  version?: string;
  versionError?: string;
  automatic: boolean;
  phase: 'idle' | 'checking' | 'downloading' | 'cancelling' | 'installing';
  release?: Release;
  checked?: number;
  received: number;
  ready: boolean;
  notice: boolean;
  error?: string;
  cancelled?: boolean;
}

// 设备偏好和检查日期独立于游戏存储。下载进度仅在当前进程的页面切换间保留。
const AUTO = 'lunhui-desktop-auto-update-v1';
const DAY = 'lunhui-desktop-last-auto-check-v1';
function automaticEnabled() {
  try { return isDesktop() && localStorage.getItem(AUTO) !== '0'; }
  catch { return false; }
}
let state: UpdateState = {
  automatic: automaticEnabled(), phase: 'idle', received: 0, ready: false, notice: false,
};
const listeners = new Set<() => void>();
const snapshot = (): Readonly<UpdateState> => state;
function publish(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

let readingVersion = false;
async function readVersion() {
  if (!isDesktop() || state.version || readingVersion) return;
  readingVersion = true;
  publish({ versionError: undefined });
  try {
    const { version } = await invoke<{ version: string }>('desktop_update_info');
    publish({ version });
  } catch (error) {
    publish({ versionError: reason(error) });
  } finally { readingVersion = false; }
}

function setAutomatic(enabled: boolean) {
  if (!isDesktop()) return;
  try {
    localStorage.setItem(AUTO, enabled ? '1' : '0');
    publish({ automatic: enabled, notice: false });
  } catch {
    publish({ error: '无法保存本机更新偏好，请检查本机存储权限。' });
  }
}

async function check(automatic = false) {
  if (!isDesktop() || state.phase !== 'idle') return;
  const content = contentUpdates.snapshot();
  if (content.phase !== 'idle' || content.pendingReload !== undefined) return;
  if (automatic) {
    if (!state.automatic || !automaticEnabled() || state.ready) return;
    const date = new Date();
    const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
    try {
      if (localStorage.getItem(DAY) === today) return;
      // 请求前占用当日次数。离线或无正式发布时，回到主菜单不会不断重试。
      localStorage.setItem(DAY, today);
    } catch { return; }
  }
  if (!contentUpdates.beginCheck()) return;
  publish({ phase: 'checking', notice: false, error: undefined, cancelled: false });
  try {
    const release = await invoke<Release | null>('check_desktop_update');
    const revision = release ? contentUpdates.skipCheck() : await contentUpdates.check();
    // 原生层在检查成功时会清理上次的临时包。版本号相同也需要重新校验本次下载。
    publish({
      phase: 'idle', release: release ?? undefined, checked: Date.now(),
      notice: automatic && state.automatic && !!(release || revision), ready: false, received: 0,
    });
  } catch (error) {
    contentUpdates.skipCheck();
    publish({ phase: 'idle', error: reason(error) });
  }
}

function scheduleAutomatic() {
  if (!isDesktop() || !state.automatic) return;
  const timer = setTimeout(() => { void check(true); }, 6000);
  return () => clearTimeout(timer);
}

let transfer = 0;
async function download() {
  const { release } = state;
  if (!isDesktop() || state.phase !== 'idle' || !release || contentUpdates.snapshot().phase !== 'idle') return;
  const id = ++transfer;
  publish({ phase: 'downloading', received: 0, ready: false, error: undefined, cancelled: false, notice: false });
  try {
    const progress = new Channel<number>((bytes) => {
      if (transfer !== id || state.phase !== 'downloading' || !Number.isSafeInteger(bytes) || bytes <= state.received) return;
      publish({ received: Math.min(bytes, release.size) });
    });
    await invoke('download_desktop_update', { version: release.version, progress });
    // 收到全部字节后仍须等待原生校验完成。
    publish({ phase: 'idle', ready: true, received: release.size, error: undefined });
  } catch (error) {
    const text = reason(error);
    if (snapshot().phase === 'cancelling' && /取消|cancel/i.test(text)) {
      publish({ phase: 'idle', received: 0, cancelled: true });
    } else {
      publish({ phase: 'idle', received: 0, error: text });
    }
  }
}

async function cancel() {
  if (!isDesktop() || state.phase !== 'downloading') return;
  const id = transfer;
  publish({ phase: 'cancelling' });
  try {
    // 只有原下载命令结束后才能开始新的传输，避免迟到的进度覆盖下一次下载。
    await invoke('cancel_desktop_update');
  } catch (error) {
    if (id === transfer && snapshot().phase === 'cancelling') {
      publish({ phase: 'downloading', error: reason(error) });
    }
  }
}

async function install(blocked: () => string | undefined = () => undefined) {
  const { release } = state;
  if (!isDesktop() || state.phase !== 'idle' || !release || !state.ready || contentUpdates.snapshot().phase !== 'idle') return;
  publish({ phase: 'installing', error: undefined });
  let launched = false;
  try {
    await saveForUpdate(blocked);
    launched = true;
    await invoke('install_desktop_update', { version: release.version });
  } catch (error) {
    // 进入原生安装流程后临时包会被取走。写入失败或有未完成请求时仍可直接重试安装。
    publish({ phase: 'idle', error: reason(error), ...(launched && { ready: false, received: 0 }) });
  }
}

export const desktopUpdates = {
  snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  readVersion, setAutomatic, scheduleAutomatic, check: () => check(false), download, cancel, install,
  dismiss: () => { if (state.notice) publish({ notice: false }); },
};
