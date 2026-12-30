import { Channel, invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';
import { setLocalResourcePacks } from './resourceUrl';

export interface PackInfo {
  id: string;
  version: string;
  size: number;
  files: number;
  installedVersion: string | null;
  installedSize: number;
  local: boolean;
  partial: number;
  damaged: boolean;
}
export interface PackCatalog { release: string; inbox: string; packs: PackInfo[] }

const descriptions: Record<string, [string, string]> = {
  wiki: ['轮回乐园百科', '离线查阅世界观、角色与能力设定'],
  'wiki-shenmi': ['神秘复苏百科', '离线查阅厉鬼、人物与灵异事件'],
  worlddetail: ['世界详情', '任务世界的剧情背景与切入点'],
  portraits: ['人物立绘', '内置角色的肖像素材'],
  'joy-girls': ['欢愉宫立绘', '欢愉宫角色图集'],
  'enhance-bosses': ['强化老板立绘', '强化店老板在不同阶段的角色图像'],
  'outfit-packs': ['换装资源', '换装工坊的内置成衣包'],
  'novel-vectors': ['原著向量库', '按剧情语义检索小说片段'],
  'wiki-vectors': ['百科向量库', '按剧情语义检索轮回乐园百科'],
  'worldbook-vectors': ['世界书向量库', '按剧情语义检索世界书条目'],
  bgm: ['背景音乐', '游戏内可播放的音乐曲目'],
};
export function packMeta(id: string) {
  const [name, description] = Object.hasOwn(descriptions, id) ? descriptions[id] : [id, '可选游戏资源'];
  return { name, description };
}

type Action = 'install' | 'repair' | 'verify' | 'remove' | 'clearPartial';
interface Task { id: string; action: Action }
interface Progress { done: number; total: number; reused: number }
interface Result { damaged: boolean; reused: number }
interface State {
  phase: 'idle' | 'reading' | 'checking' | 'opening' | 'running' | 'cancelling';
  catalog?: PackCatalog;
  current?: Task & { index: number; count: number };
  progress?: Progress;
  notice?: string;
  error?: string;
  failures: Record<string, string>;
}
const canAct = (pack: PackInfo, action: Action) => {
  if (action === 'clearPartial') return pack.partial > 0;
  if (action === 'install') return pack.installedVersion !== pack.version;
  if (action === 'repair') return pack.damaged && (!pack.installedVersion || pack.installedVersion === pack.version);
  if (action === 'remove') return !!pack.installedVersion || pack.damaged;
  return !!pack.installedVersion;
};
export const packInstallAction = (pack: PackInfo) =>
  canAct(pack, 'repair') ? 'repair' : canAct(pack, 'install') ? 'install' : undefined;

// 资源任务跟随客户端运行，离开设置页再返回仍能查看进度、取消。启动时不发起网络请求。
let state: State = { phase: 'idle', failures: {} };
const listeners = new Set<() => void>();
const snapshot = (): Readonly<State> => state;
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);
function publish(patch: Partial<State>) {
  if (patch.catalog) setLocalResourcePacks(patch.catalog.packs);
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

async function refresh(online = false) {
  if (!isDesktop() || state.phase !== 'idle') return;
  publish({ phase: online ? 'checking' : 'reading', error: undefined });
  try {
    const catalog = await invoke<PackCatalog>(online ? 'check_resource_packs' : 'resource_packs');
    publish({ phase: 'idle', catalog, failures: {}, notice: online ? '已检查资源清单，未下载资源包。' : undefined });
  } catch (error) {
    publish({ phase: 'idle', notice: undefined, error: reason(error) });
  }
}

async function openInbox() {
  if (!isDesktop() || state.phase !== 'idle') return;
  publish({ phase: 'opening', error: undefined });
  try {
    await invoke('open_pack_inbox');
    publish({ phase: 'idle', notice: '复制 .lhpack 文件后，点击「刷新本地」即可安装。' });
  } catch (error) {
    publish({ phase: 'idle', notice: undefined, error: reason(error) });
  }
}

let pendingCancel: Promise<void> | undefined;
async function cancel() {
  if (!isDesktop() || state.phase !== 'running' || !state.current ||
    !['install', 'repair', 'verify'].includes(state.current.action)) return;
  publish({ phase: 'cancelling' });
  pendingCancel = invoke<void>('cancel_resource_pack').catch(error => {
    publish({ phase: 'running', error: reason(error) });
  });
  await pendingCancel;
}

export function formatPackSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
}

async function run(tasks: Task[]) {
  if (!isDesktop() || state.phase !== 'idle' || !state.catalog || !tasks.length) return;
  const { packs } = state.catalog;
  const failures: Record<string, string> = {};
  let completed = 0, damaged = 0, reused = 0, cancelled = false;
  for (const [i, task] of tasks.entries()) {
    const pack = packs.find(p => p.id === task.id);
    if (!pack || !canAct(pack, task.action)) continue;
    const current = { ...task, index: i + 1, count: tasks.length };
    const total = task.action === 'verify' ? pack.installedSize : pack.size;
    pendingCancel = undefined;
    publish({ phase: 'running', current, progress: { done: 0, total, reused: 0 },
      notice: undefined, error: undefined, failures: { ...failures } });
    const onProgress = new Channel<Progress>(progress => {
      // 迟到的上一包事件不能修改下一包进度。当前包的坏分片重传可能导致 done 回退。
      if (state.current !== current || state.phase !== 'running') return;
      if (![progress.total, progress.done, progress.reused].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !progress.total || progress.done > progress.total || progress.reused > progress.done) return;
      publish({ progress });
    });
    try {
      // 本地包在列清单后可能被移走。只有明确点击了下载动作才允许原生层联网。
      const localOnly = pack.local || (task.action !== 'install' && task.action !== 'repair');
      const result = await invoke<Result>('manage_resource_pack', { id: task.id, action: task.action, localOnly, onProgress });
      completed++;
      if (task.action === 'verify' && result.damaged) damaged++;
      if (task.action === 'install' || task.action === 'repair') reused += result.reused;
    } catch (error) {
      if (!(snapshot().phase === 'cancelling' && /取消|cancel/i.test(reason(error)))) {
        failures[task.id] = reason(error);
      }
    }
    // 先等取消命令结束，防止上一包的取消请求打断下一包。
    if (pendingCancel) { await pendingCancel; cancelled = true; break; }
  }

  const failed = Object.keys(failures).length;
  const kind = tasks[0].action;
  const status = kind === 'verify' ? '已校验' : kind === 'remove' ? '已移除' :
    kind === 'clearPartial' ? '已清除断点' : '已安装';
  const parts = [status + ' ' + completed + ' 个包'];
  if (cancelled) parts.unshift('已取消后续任务');
  if (failed) parts.push(failed + ' 个失败');
  if (damaged) parts.push(damaged + ' 个需要修复');
  if (reused) parts.push('复用 ' + formatPackSize(reused));
  publish({ phase: 'reading', current: undefined, progress: undefined, failures,
    notice: parts.join(' · '), error: failed ? '请查看对应资源包的错误提示。' : state.error });
  // 即使被取消或检验失败，磁盘上也可能出现可恢复的断点或已损坏标记。
  try {
    publish({ catalog: await invoke<PackCatalog>('resource_packs'), phase: 'idle' });
  } catch (error) {
    publish({ phase: 'idle', catalog: undefined, error: '请刷新本地清单。' + reason(error) });
  }
}

export const resourcePacks = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot,
  refresh: () => refresh(),
  check: () => refresh(true),
  openInbox,
  cancel,
  manage: (id: string, action: Action) => run([{ id, action }]),
  installAll: (localOnly = false) => run((state.catalog?.packs ?? []).flatMap(pack => {
    const action = packInstallAction(pack);
    return action && (!localOnly || pack.local) ? [{ id: pack.id, action }] : [];
  })),
  verifyAll: () => run((state.catalog?.packs ?? []).filter(pack => pack.installedVersion)
    .map(pack => ({ id: pack.id, action: 'verify' }))),
};
