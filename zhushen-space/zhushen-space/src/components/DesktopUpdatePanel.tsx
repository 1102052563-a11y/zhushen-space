import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDesktop } from '../platform';
import { desktopUpdates as updates } from '../platform/desktopUpdates';
import { contentUpdates } from '../platform/contentUpdates';
import ContentUpdatePanel, { useUpdateGuard } from './ContentUpdatePanel';
import { openSettingsPage } from '../systems/navBus';

const button = 'rounded border border-edge px-3 py-1.5 text-sm text-slate-200 hover:border-god/60 hover:text-god disabled:opacity-50';
const primary = 'rounded border border-god/50 bg-god/10 px-3 py-1.5 text-sm text-god hover:bg-god/20 disabled:opacity-50';
const formatSize = (bytes: number) => bytes < 1024 ** 2
  ? (bytes / 1024).toFixed(1) + ' KiB'
  : (bytes / 1024 ** 2).toFixed(1) + ' MiB';

/** 仅由桌面主菜单挂载，离开主菜单时撤销未执行的检查。 */
export function DesktopUpdateNotice({ onOpen }: { onOpen?: () => void } = {}) {
  const { release, notice } = useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const { available } = useSyncExternalStore(contentUpdates.subscribe, contentUpdates.snapshot, contentUpdates.snapshot);
  useEffect(() => updates.scheduleAutomatic(), []);
  if (!isDesktop() || !notice || (!release && !available)) return null;
  return <aside className="fixed bottom-5 left-1/2 z-40 flex w-max max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-god/40 bg-panel px-4 py-3 text-sm text-slate-200 shadow-xl">
    <span role="status">{release ? '桌面客户端 ' + release.version + ' 可用' : '游戏内容修订 ' + available?.revision + ' 可用'}</span>
    <button type="button" className={primary} onClick={() => {
      updates.dismiss();
      if (onOpen) onOpen();
      else openSettingsPage('desktop-updates');
    }}>查看更新</button>
    <button type="button" className="text-dim hover:text-white" onClick={updates.dismiss}>稍后</button>
  </aside>;
}

function ReleaseActions({ size, ready, blocked, reason }: { size: number; ready: boolean; blocked?: string; reason(): string | undefined }) {
  const [confirm, setConfirm] = useState<'download' | 'install'>();
  if (ready && blocked) return <p role="status">{blocked}</p>;
  if (!confirm) return <div className="flex flex-wrap items-center gap-3">
    {ready && <button type="button" className={primary} onClick={() => setConfirm('install')}>安装更新</button>}
    <button type="button" className={ready ? button : primary} onClick={() => setConfirm('download')}>
      {ready ? '重新下载' : '下载更新'}
    </button>
  </div>;
  const installing = confirm === 'install';
  return <div role="group" aria-label={installing ? '确认安装' : '确认下载'}
    className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
    <p className="text-sm leading-relaxed text-amber-100">
      {installing
        ? '将先保存当前进度，再启动安装程序并退出游戏。安装需要 Windows 管理员权限。请先结束正在运行的 AI 请求。'
        : '将从 GitHub Releases 下载 ' + formatSize(size) + ' 的 Windows 安装包。下载后会自动校验，安装前还需再次确认。'}
    </p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} onClick={() => setConfirm(undefined)}>取消</button>
      <button type="button" className={primary} onClick={() => {
        setConfirm(undefined);
        if (installing) void updates.install(reason);
        else void updates.download();
      }}>{installing ? '确认安装并退出' : '确认下载'}</button>
    </div>
  </div>;
}

export default function DesktopUpdatePanel({ blocked }: { blocked?: string } = {}) {
  const state = useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const reason = useUpdateGuard(blocked);
  const content = useSyncExternalStore(contentUpdates.subscribe, contentUpdates.snapshot, contentUpdates.snapshot);
  const { version, automatic, phase, release, ready, received, checked, error, versionError } = state;
  useEffect(() => { if (state.notice) updates.dismiss(); }, [state.notice]);
  useEffect(() => { void updates.readVersion(); }, []);
  if (!isDesktop()) return null;
  const downloading = phase === 'downloading' || phase === 'cancelling';
  const checking = phase === 'checking';
  const installing = phase === 'installing';
  return <section className="space-y-5 pb-8 text-sm leading-relaxed">
    <div className="rounded-xl border border-edge bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium text-slate-100">轮回乐园 · Windows 客户端</h2>
          <p className="mt-1 text-xs text-dim">当前客户端版本 <span className="select-text font-mono text-god">
            {version ?? (versionError ? '未能读取' : '读取中…')}
          </span></p>
        </div>
        <button type="button" className={primary} disabled={phase !== 'idle' || content.phase !== 'idle' || content.pendingReload !== undefined} onClick={() => void updates.check()}>
          {checking ? '正在检查…' : '检查更新'}
        </button>
      </div>
      {versionError && <p role="alert" className="mt-3 break-words text-amber-200">{versionError}
        <button type="button" className="ml-2 underline" onClick={() => void updates.readVersion()}>重新读取</button>
      </p>}
      <p className="mt-3 text-xs text-dim">更新来自 GitHub Releases。下载完成后会自动校验安装包签名。</p>
      <p className="mt-1 select-text break-all font-mono text-xs text-slate-400">1102052563-a11y/zhushen-space</p>
      {checked !== undefined && <p className="mt-2 text-xs text-dim">
        上次成功检查于 {new Date(checked).toLocaleString('zh-CN', { hour12: false })}
      </p>}
      {ready && !installing && <p className="mt-2 text-xs text-amber-200">再次检查成功会清除已下载的临时安装包。</p>}
    </div>
    <div className="space-y-2" aria-live="polite">
      {!checking && !error && checked !== undefined && !release && <p className="text-god">客户端已是最新版本。</p>}
      {error && <p role="alert" className="break-words rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-amber-200">{error}</p>}
      {installing && <p className="text-god">正在保存进度并启动安装程序，请保持窗口开启…</p>}
      {state.cancelled && <p className="text-dim">下载已取消，可以重新下载。</p>}
    </div>
    {release && <div className="space-y-3 rounded-xl border border-god/30 bg-panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium text-god">新版本 {release.version}</h3>
        <span className="text-xs tabular-nums text-dim">{formatSize(release.size)}</span>
      </div>
      {release.notes && <div className="max-h-[28dvh] select-text overflow-y-auto whitespace-pre-wrap break-words text-slate-300">{release.notes}</div>}
      {downloading && <div className="space-y-2">
        <progress aria-label="更新下载进度" value={received} max={release.size} className="w-full accent-teal-400" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-dim">
            {received >= release.size ? '正在校验安装包…' : formatSize(received) + ' / ' + formatSize(release.size)}
          </span>
          <button type="button" className={button} disabled={phase === 'cancelling'} onClick={() => void updates.cancel()}>
            {phase === 'cancelling' ? '正在取消…' : '取消下载'}
          </button>
        </div>
      </div>}
      {ready && !installing && <p className="text-xs text-god">安装包已通过校验。</p>}
      {phase === 'idle' && content.phase === 'idle' && content.pendingReload === undefined &&
        <ReleaseActions key={release.version} size={release.size} ready={ready} blocked={blocked} reason={reason} />}
    </div>}
    <ContentUpdatePanel blocked={phase !== 'idle' ? '请等待客户端更新操作结束。' : blocked} full={!!release} />
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-edge p-4">
      <input type="checkbox" className="mt-1 accent-teal-400" checked={automatic}
        onChange={event => updates.setAutomatic(event.target.checked)} />
      <span>
        <span className="block font-medium text-slate-200">在主菜单自动检查更新</span>
        <span className="mt-1 block text-xs leading-relaxed text-dim">
          每天最多自动检查一次，仅在发现新版时提醒。开关只保存在本机。检查不会上传存档或自动下载。
        </span>
      </span>
    </label>
    <p className="text-xs leading-relaxed text-dim">
      便携版更新时会另行安装客户端，原便携目录会保留。安装需要 Windows 管理员权限。建议更新前在「本地备份与恢复」中创建完整备份。
    </p>
  </section>;
}
