import { useSyncExternalStore } from 'react';
import { webBuild, webUpdates as updates, webVersion } from '../platform/webUpdates';
import Icon from './SettingsIcon';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-god/40 bg-god/10 px-4 py-2 text-[var(--pf-accent)] hover:bg-god/20 disabled:opacity-50';
function date(build: string) {
  return /^\d{13}$/.test(build)
    ? new Date(Number(build)).toLocaleString('zh-CN', { hour12: false }) : build;
}

export default function WebUpdatesPage({ blocked, onSave }: { blocked?: string; onSave(): void }) {
  const state = useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const { available, phase, error } = state;
  const enabled = !!webBuild && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  return <section className="space-y-4 text-sm leading-relaxed">
    <div className="pref-card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[var(--pf-title)]">轮回乐园 · {state.installed ? '主屏幕客户端' : '网页版'}</h2>
          <p className="mt-1 select-text break-words text-xs">
            {webBuild ? '当前版本 ' + webVersion + ' · ' + date(webBuild) : '本地预览'}
          </p>
        </div>
        {enabled && <button type="button" disabled={phase !== 'idle'} className={action}
          onClick={() => { void updates.check(); }}><Icon name="update" size={16}/>检查更新</button>}
      </div>
      <div role="status" className="text-[var(--pf-accent)]">
        {!enabled ? '请在支持安装的浏览器中打开正式版 HTTPS 网址。'
          : phase === 'checking' ? '正在检查更新…'
          : phase === 'preparing' ? '正在下载离线启动所需的资源…'
          : phase === 'applying' ? '正在保存进度并切换版本，请保持窗口开启…'
          : error ? <span className="text-[var(--pf-gold)]">{error}</span>
          : available ? '新版已就绪 · ' + available.version + ' · ' + date(available.build)
          : state.pendingFirstStart ? '正在启用离线资源…'
          : state.checked ? '已是最新版本。' : '等待浏览器检查更新…'}
      </div>
      {available && phase === 'idle' && !error && (
        <p role="status">{blocked || '离开设置后，页面会在空闲时自动保存进度并刷新。'}</p>
      )}
      <p className="text-xs">网页版自动更新，无需手动确认。启动和恢复联网时会检查更新，前台运行时每 15 分钟检查一次。生成、联机、编辑或有未发送内容时会暂缓刷新。</p>
    </div>
    {!state.installed && <div className="pref-card space-y-3">
      <h2 className="font-semibold text-[var(--pf-title)]">添加到主屏幕</h2>
      {state.installable && <button type="button" className={action} onClick={() => void updates.install()}>安装轮回乐园</button>}
      {state.installError && <p role="alert">{state.installError}</p>}
      <p><strong>安卓</strong>　用 Chrome 打开此页，点右上角菜单，选择「添加到主屏幕」或「安装应用」。</p>
      <p><strong>iPhone / iPad</strong>　用 Safari 打开此页，点「分享」→「添加到主屏幕」。如有「作为网页 App 打开」，请开启后点「添加」。</p>
    </div>}
    <div className="pref-card space-y-3">
      <h2 className="font-semibold text-[var(--pf-title)]">保护本地存档</h2>
      <p>更新会保留本机存档。浏览器和主屏幕客户端可能使用不同的存储空间。首次安装、换设备或清理网站数据前，请先导出存档，再在新客户端导入。</p>
      <button type="button" className={action} disabled={phase === 'applying'} onClick={onSave}><Icon name="save" size={16}/>存档管理</button>
    </div>
  </section>;
}
