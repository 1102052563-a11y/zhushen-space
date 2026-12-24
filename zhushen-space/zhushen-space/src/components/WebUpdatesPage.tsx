import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { webBuild, webUpdates as updates, webVersion } from '../platform/webUpdates';
import { flushChatWrites } from '../systems/chatDb';
import { flushPersistWrites, persistWritesSuspended } from '../systems/compressedStorage';
import { prepareChunkReload } from '../systems/resumeFlag';
import Icon from './SettingsIcon';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-god/40 bg-god/10 px-4 py-2 text-[var(--pf-accent)] hover:bg-god/20 disabled:opacity-50';
function date(build: string) {
  return /^\d{13}$/.test(build)
    ? new Date(Number(build)).toLocaleString('zh-CN', { hour12: false }) : build;
}

export default function WebUpdatesPage({ blocked, onSave }: { blocked?: string; onSave(): void }) {
  const state = useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const [confirm, setConfirm] = useState<string>();
  const stop = useRef(blocked);
  useLayoutEffect(() => {
    stop.current = blocked;
    return () => { stop.current = '已离开更新页面，请重新确认。'; };
  }, [blocked]);
  const save = async () => {
    if (stop.current) throw new Error(stop.current);
    if (persistWritesSuspended()) throw new Error('正在切换存档，请稍后重试。');
    try {
      flushPersistWrites();
      await flushChatWrites();
      flushPersistWrites();
    } catch { throw new Error('进度写入失败，已暂停更新。请检查存储空间并备份存档。'); }
    if (stop.current || persistWritesSuspended()) throw new Error(stop.current || '正在切换存档，请稍后重试。');
  };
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
          onClick={() => { setConfirm(undefined); void updates.check(); }}><Icon name="update" size={16}/>检查更新</button>}
      </div>
      <div role="status" className="text-[var(--pf-accent)]">
        {!enabled ? '请在支持安装的浏览器中打开正式版 HTTPS 网址。'
          : phase === 'checking' ? '正在检查更新…'
          : phase === 'preparing' ? '正在下载离线启动所需的资源…'
          : phase === 'applying' ? '正在保存进度并切换版本，请保持窗口开启…'
          : error ? <span className="text-[var(--pf-gold)]">{error}</span>
          : available ? '新版已就绪 · ' + available.version + ' · ' + date(available.build)
          : state.pendingFirstStart ? '离线资源已就绪。关闭本站的所有窗口再打开，即可离线启动。'
          : state.checked ? '已是最新版本。' : '等待浏览器检查更新…'}
      </div>
      {available && phase === 'idle' && (blocked
        ? <p role="status">{blocked}</p>
        : confirm !== available.build
          ? <button type="button" className={action} onClick={() => setConfirm(available.build)}>应用更新</button>
          : <div className="space-y-3">
            <p>更新会重新打开游戏。请先保存进度，未发送的输入会丢失。</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" className={action} onClick={() => setConfirm(undefined)}>稍后</button>
              <button type="button" className={action} onClick={() => {
                setConfirm(undefined);
                void updates.apply(save, () => { prepareChunkReload(); location.reload(); });
              }}>确认更新并刷新</button>
            </div>
          </div>)}
      <p className="text-xs">启动时自动检查更新。距上次检查 15 分钟后，回到前台时会再次检查。游戏中不会强制刷新。离线时可使用已缓存的内容，生成剧情仍需要网络。</p>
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
