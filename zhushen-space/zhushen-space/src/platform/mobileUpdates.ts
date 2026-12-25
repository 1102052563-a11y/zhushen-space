import { webVersion } from './webUpdates';
import { contentUpdates } from './contentUpdates';

const repository = '1102052563-a11y/zhushen-space';
const releaseRoot = `https://github.com/${repository}/releases`;
const endpoint = `https://api.github.com/repos/${repository}/releases/latest`;
type Platform = 'android' | 'ios';
type Package = { version: string; size: number; url: string };
type State = {
  installed: true;
  platform?: Platform;
  checking: boolean;
  checked?: number;
  available?: Package;
  contentRevision?: number;
  missing?: string;
  error?: string;
  openError?: string;
};

function platform(): Platform | undefined {
  if (import.meta.env.MODE !== 'mobile' || typeof window === 'undefined') return;
  const bridge = (window as Window & { Capacitor?: { getPlatform?(): string } }).Capacitor;
  const name = bridge?.getPlatform?.();
  return name === 'android' || name === 'ios' ? name : undefined;
}

// 只认项目的正式发布标签。下载路径根据版本与平台构造，不跟随清单提供的任意地址。
function versionParts(version: string) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error('version');
  const parts = version.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw Error('version');
  return parts;
}

export function mobileRelease(doc: unknown, target: Platform, current: string): Pick<State, 'available' | 'missing'> {
  const release = doc as { tag_name?: string; draft?: boolean; prerelease?: boolean; assets?: unknown[] } | null;
  if (release?.draft !== false || release.prerelease !== false || !Array.isArray(release.assets) ||
      typeof release.tag_name !== 'string' || !release.tag_name.startsWith('desktop-v')) throw Error('release');
  const version = release.tag_name.slice('desktop-v'.length);
  const next = versionParts(version);
  const local = versionParts(current);
  const diff = next.findIndex((part, i) => part !== local[i]);
  if (diff < 0 || next[diff] < local[diff]) return {};
  const suffix = target === 'android' ? 'android.apk' : 'ios-unsigned.ipa';
  const name = `Lunhui-${version}-${suffix}`;
  const url = `${releaseRoot}/download/desktop-v${version}/${name}`;
  for (const row of release.assets) {
    const asset = row as { name?: string; state?: string; browser_download_url?: string; size?: number } | null;
    if (asset?.name === name && asset.state === 'uploaded' && asset.browser_download_url === url &&
        typeof asset.size === 'number' && Number.isSafeInteger(asset.size) && asset.size > 0) {
      return { available: { version, size: asset.size, url } };
    }
  }
  return { missing: version };
}

let state: State = { installed: true, checking: false };
const listeners = new Set<() => void>();
function publish(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

async function check() {
  if (state.checking) return;
  const target = platform();
  if (!target || !webVersion) {
    publish({ error: '无法读取手机系统或安装包版本。' });
    return;
  }
  if (target === 'android' && !contentUpdates.beginCheck()) return;
  publish({ platform: target, checking: true, error: undefined, openError: undefined,
    available: undefined, missing: undefined, contentRevision: undefined });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await globalThis.fetch(endpoint, {
      signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) throw Error('network');
    const result = mobileRelease(await response.json(), target, webVersion);
    if (target === 'android' && result.available) contentUpdates.skipCheck();
    const contentRevision = target === 'android' && !result.available ? await contentUpdates.check() : undefined;
    publish({ available: result.available, missing: result.missing, contentRevision, checked: Date.now(), checking: false });
  } catch {
    if (target === 'android') contentUpdates.skipCheck();
    publish({ checking: false, error: '暂时无法从 GitHub 检查更新，请联网后重试。' });
  } finally { clearTimeout(timer); }
}

let started = false;
function start() {
  if (started || import.meta.env.MODE !== 'mobile') return;
  started = true;
  if (document.readyState === 'complete') void check();
  else window.addEventListener('load', check, { once: true });
}

async function open(download: boolean) {
  if (!platform() || state.checking) return;
  const url = download ? state.available?.url : releaseRoot + '/latest';
  if (!url) return;
  publish({ openError: undefined });
  try {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
  } catch {
    publish({ openError: '无法打开浏览器，请复制 GitHub 地址到系统浏览器打开。' });
  }
}

export const mobileUpdates = {
  start, check, download: () => open(true), showRelease: () => open(false),
  releaseUrl: releaseRoot + '/latest',
  snapshot: (): Readonly<State> => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
