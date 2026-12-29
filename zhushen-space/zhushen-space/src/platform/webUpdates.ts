// 网站部署与桌面发行版可独立更新，同一个版本号的两次部署也有不同的 build。
type Release = { build: string; version: string };
type InstallEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};
type State = {
  phase: 'idle' | 'checking' | 'preparing' | 'applying';
  installed: boolean;
  installable: boolean;
  pendingFirstStart?: boolean;
  available?: Release;
  checked?: number;
  error?: string;
  installError?: string;
};
export const webVersion = import.meta.env.VITE_WEB_VERSION as string | undefined;
export const webBuild = import.meta.env.VITE_WEB_BUILD as string | undefined;
let state: State = { phase: 'idle', installed: false, installable: false };
let registration: ServiceWorkerRegistration | undefined;
let installEvent: InstallEvent | undefined;
let started = false;
const listeners = new Set<() => void>();
function publish(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach(listener => listener());
}

function readVersion(worker: ServiceWorker): Promise<Release> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(fail, 4000);
    function fail() {
      clearTimeout(timer);
      channel.port1.close();
      reject(new Error('无法读取客户端版本。请联网后重新检查。'));
    }
    channel.port1.onmessage = ({ data }) => {
      if (typeof data?.build !== 'string' || typeof data.version !== 'string') return fail();
      clearTimeout(timer);
      channel.port1.close();
      resolve(data);
    };
    try { worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]); }
    catch { fail(); }
  });
}

let inspection = 0;
async function inspect() {
  if (!registration || state.phase === 'applying') return;
  const id = ++inspection;
  const incoming = registration.installing;
  if (incoming) {
    publish({ phase: 'preparing' });
    const changed = () => {
      if (incoming.state === 'installing') return;
      incoming.removeEventListener('statechange', changed);
      if (id !== inspection || state.phase === 'applying') return;
      if (incoming.state === 'redundant') {
        publish({ phase: 'idle', error: '新版资源未能下载完整。请检查网络和剩余空间，再试一次。' });
      } else void inspect();
    };
    incoming.addEventListener('statechange', changed);
    return;
  }
  const worker = registration.waiting ?? registration.active;
  try {
    if (!worker) throw new Error();
    const release = await readVersion(worker);
    if (id !== inspection) return;
    publish({ phase: 'idle', checked: Date.now(), error: undefined,
      pendingFirstStart: worker === registration.waiting && release.build === webBuild,
      // 部署期间，首页可能比浏览器中仍在运行的 worker 新。不要来回刷新。
      available: /^\d+$/.test(release.build) && Number(release.build) > Number(webBuild) ? release : undefined });
  } catch {
    if (id === inspection) publish({ phase: 'idle', error: '未能读取版本，请联网后重新检查。' });
  }
}

let lastCheck = 0;
const checkInterval = 15 * 60 * 1000;
async function check() {
  if (!started || state.phase !== 'idle') return;
  lastCheck = Date.now();
  publish({ phase: 'checking', error: undefined });
  try {
    if (registration) await registration.update();
    else {
      registration = await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' });
      registration.addEventListener('updatefound', inspect);
      // 对已注册的同一脚本，浏览器可能直接返回现有注册信息。
      if (registration.active && !registration.waiting && !registration.installing) await registration.update();
    }
    await inspect();
  } catch {
    publish({ phase: 'idle', error: '未能检查更新。请确认网络正常，并允许浏览器保存本站数据。' });
  }
}

// 浏览器可能在加载页面时就提供安装提示。保留事件，直到玩家主动点击安装。
function start() {
  if (started) return;
  started = true;
  const mode = window.matchMedia('(display-mode: standalone)');
  const syncMode = () => publish({ installed: mode.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone });
  syncMode();
  mode.addEventListener('change', syncMode);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installEvent = event as InstallEvent;
    publish({ installable: true, installError: undefined });
  });
  window.addEventListener('appinstalled', () => {
    installEvent = undefined;
    publish({ installable: false, installed: true });
  });
  // 其他窗口切换版本时只更新状态，由本页在进度可安全保存时切换。
  navigator.serviceWorker.addEventListener('controllerchange', inspect);
  const checkWhenVisible = () => {
    if (!document.hidden && Date.now() - lastCheck >= checkInterval) void check();
  };
  document.addEventListener('visibilitychange', checkWhenVisible);
  window.addEventListener('online', check);
  const loaded = () => {
    void check();
    window.setInterval(checkWhenVisible, checkInterval);
  };
  if (document.readyState === 'complete') loaded();
  else window.addEventListener('load', loaded, { once: true });
}

async function install() {
  const event = installEvent;
  if (!event) return;
  installEvent = undefined;
  publish({ installable: false });
  try {
    await event.prompt();
    await event.userChoice;
  } catch { publish({ installError: '未能打开安装提示，请通过浏览器菜单添加。' }); }
}

function activate(worker: ServiceWorker) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(false), 15000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      worker.removeEventListener('statechange', changed);
      if (ok) resolve();
      else reject(new Error('更新未完成。请关闭本站的其他窗口后重试。'));
    }
    function changed() {
      if (worker.state === 'activated') finish(true);
      if (worker.state === 'redundant') finish(false);
    }
    worker.addEventListener('statechange', changed);
    if (worker.state === 'installed') {
      try { worker.postMessage({ type: 'SKIP_WAITING' }); }
      catch { finish(false); }
    } else changed();
  });
}

async function apply(save: () => Promise<void>, reload: () => void) {
  if (!registration || !state.available || state.phase !== 'idle') return;
  ++inspection;
  const target = state.available;
  publish({ phase: 'applying', error: undefined });
  // 保存期间可能又有新部署。此时 controllerchange 被暂停，需要主动读取最终版本。
  function changed() {
    publish({ phase: 'idle', available: undefined });
    return inspect();
  }
  try {
    await save();
    const worker = registration.waiting ?? registration.active;
    if (!worker || (await readVersion(worker)).build !== target.build) {
      return changed();
    }
    if (worker.state !== 'activated') await activate(worker);
    await save();
    if (registration.installing || (registration.waiting ?? registration.active) !== worker) {
      return changed();
    }
    reload();
  } catch (error) {
    publish({ phase: 'idle', error: error instanceof Error ? error.message : '更新已暂停，请先确认进度已保存。' });
  }
}

export const webUpdates = {
  start, check, install, apply,
  snapshot: (): Readonly<State> => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
