import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';
import { webVersion } from './webUpdates';

type Action = 'status' | 'confirm' | 'check' | 'download' | 'apply' | 'rollback';
type Offer = { revision: number; size: number; notes: string };
type Result = { shell: string; active: number; available?: Offer | null; ready?: number | null };
type Plugin = { run(input: { action: Action; revision: number }): Promise<Result> };
type State = {
  active?: number;
  available?: Offer;
  ready?: number;
  phase: 'idle' | 'checking' | 'downloading' | 'applying';
  checked?: boolean;
  pendingReload?: number;
  error?: string;
};

let state: State = { phase: 'idle' };
const listeners = new Set<() => void>();
function publish(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
let plugin: Plugin | undefined;
function supported() {
  if (isDesktop()) return true;
  if (import.meta.env.MODE !== 'mobile' || typeof window === 'undefined') return false;
  return (window as Window & { Capacitor?: { getPlatform?(): string } }).Capacitor?.getPlatform?.() === 'android';
}

async function run(action: Action, revision = 0): Promise<Result> {
  if (!supported()) throw Error('此客户端不支持内容更新。');
  const input = { action, revision };
  let result: Result;
  if (isDesktop()) result = await invoke<Result>('content_update', input);
  else {
    const { registerPlugin } = await import('@capacitor/core');
    plugin ??= registerPlugin<Plugin>('ContentUpdate');
    result = await plugin.run(input);
  }
  if (!result?.shell || (webVersion && result.shell !== webVersion) ||
      !Number.isSafeInteger(result.active) || result.active < 0) throw Error('内容与客户端版本不匹配，请重新检查更新。');
  return result;
}

// 只确认实际挂载的页面，绝不能用原生层正在试运行的版本号代替页面凭据。
let confirmed = false;
async function confirm() {
  if (confirmed || !supported()) return;
  confirmed = true;
  const raw = document.querySelector('meta[name="lunhui-revision"]')?.getAttribute('content') ?? '0';
  if (!/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(Number(raw))) return;
  try {
    const { active } = await run('confirm', Number(raw));
    if (state.active === undefined) publish({ active });
  } catch { /* 启动确认失败时保留原生层的下次启动回退机制。 */ }
}

async function readStatus() {
  if (!supported() || state.active !== undefined || state.phase !== 'idle') return;
  const original = state;
  try {
    const { active } = await run('status');
    if (state === original) publish({ active });
  } catch (error) {
    if (state === original) publish({ error: message(error) });
  }
}

// 整包与内容共用一次检查。先撤下旧的内容提示，确认没有适用的新安装包后才查询增量。
function beginCheck() {
  if (state.phase !== 'idle' || state.pendingReload !== undefined) return false;
  publish({ phase: 'checking', checked: false, error: undefined, available: undefined, ready: undefined });
  return true;
}
function skipCheck() {
  if (state.phase === 'checking') publish({ phase: 'idle' });
}
async function check() {
  if (state.phase !== 'checking') return;
  try {
    const { active, available, ready } = await run('check');
    if (available && (!Number.isSafeInteger(available.revision) || available.revision <= active ||
        !Number.isSafeInteger(available.size) || available.size <= 0 || typeof available.notes !== 'string')) {
      throw Error('内容更新信息无效，请重新检查。');
    }
    publish({ phase: 'idle', checked: true, active, available: available ?? undefined,
      ready: available && available.revision === ready ? ready : undefined });
    return available?.revision;
  } catch (error) {
    publish({ phase: 'idle', error: message(error) });
  }
}

async function download() {
  const revision = state.available?.revision;
  if (!revision || state.phase !== 'idle' || state.pendingReload !== undefined || state.ready === revision) return;
  publish({ phase: 'downloading', error: undefined });
  try {
    const result = await run('download', revision);
    if (result.ready !== revision || result.active !== state.active) throw Error('内容校验未通过，请重新检查。');
    publish({ phase: 'idle', ready: revision });
  } catch (error) {
    publish({ phase: 'idle', error: message(error) });
  }
}

async function apply(revision: number, blocked: () => string | undefined) {
  if (state.phase !== 'idle') return;
  const resuming = state.pendingReload !== undefined;
  if (resuming ? revision !== state.pendingReload
    : revision === 0 ? !state.active : revision !== state.ready || revision !== state.available?.revision) return;
  publish({ phase: 'applying', error: undefined });
  try {
    const { saveForUpdate, reloadAfterUpdate } = await import('./updateSafety');
    await saveForUpdate(blocked);
    if (!resuming) {
      const { active } = await run(revision ? 'apply' : 'rollback', revision);
      if (active !== revision) throw Error('内容切换未完成，请重新检查。');
      // 原生路由已切换。如果切换期间出现新任务或玩家离开页面，必须再次确认后才能重载。
      publish({ pendingReload: active });
      await saveForUpdate(blocked);
    }
    reloadAfterUpdate(blocked);
  } catch (error) {
    publish({ phase: 'idle', error: message(error) });
  }
}

export const contentUpdates = {
  snapshot: (): Readonly<State> => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  confirm, readStatus, beginCheck, skipCheck, check, download, apply,
};
