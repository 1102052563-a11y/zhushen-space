import { useSyncExternalStore } from 'react';
import { mobileUpdates as updates } from '../platform/mobileUpdates';
import { webVersion } from '../platform/webUpdates';
import { contentUpdates } from '../platform/contentUpdates';
import ContentUpdatePanel from './ContentUpdatePanel';
import Icon from './SettingsIcon';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-god/40 bg-god/10 px-4 py-2 text-[var(--pf-accent)] hover:bg-god/20 disabled:opacity-50';

export default function MobileUpdatesPage({ blocked, onSave }: { blocked?: string; onSave(): void }) {
  const { available, missing, platform, checking, checked, error, openError } =
    useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const android = platform === 'android';
  const content = useSyncExternalStore(contentUpdates.subscribe, contentUpdates.snapshot, contentUpdates.snapshot);
  const contentBusy = android && (content.phase !== 'idle' || content.pendingReload !== undefined);
  const name = android ? '安卓' : platform === 'ios' ? 'iOS' : '手机';
  return <section className="space-y-4 text-sm leading-relaxed">
    <div className="pref-card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[var(--pf-title)]">轮回乐园 · {name}客户端</h2>
          <p className="mt-1 select-text text-xs">已安装版本 {webVersion}</p>
        </div>
        <button type="button" disabled={checking || contentBusy} onClick={() => void updates.check()} className={action}>
          <Icon name="update" size={16}/>检查更新
        </button>
      </div>
      <div role="status" className="text-[var(--pf-accent)]">
        {checking ? '正在检查更新…'
          : error ? <span className="text-[var(--pf-gold)]">{error}</span>
          : available ? `发现新版 ${available.version} · ${(available.size / 1024 ** 2).toFixed(1)} MiB`
          : missing ? `GitHub 已发布 ${missing}，暂未提供对应的${name}包。`
          : checked ? '客户端已是最新版本。' : '等待检查更新…'}
      </div>
      {available && !checking && !error && (blocked ? <p role="status">{blocked}</p> :
        <button type="button" disabled={contentBusy} className={action} onClick={() => void updates.download()}>
          {android ? '下载新版 APK' : '下载未签名 IPA（需自行签名）'}
        </button>)}
      <p className="text-xs">每次启动会向 GitHub 查询版本。点击下载后用浏览器打开，不会自动安装或刷新游戏。</p>
      <button type="button" className="min-h-11 text-[var(--pf-accent)] underline" disabled={checking || contentBusy}
        onClick={() => void updates.showRelease()}>查看 GitHub 发行页</button>
      {openError && <p role="alert" className="break-all select-text">{openError} {updates.releaseUrl}</p>}
    </div>
    {android && <ContentUpdatePanel blocked={blocked} full={!!available} />}
    <div className="pref-card space-y-3">
      <h2 className="font-semibold text-[var(--pf-title)]">升级前先备份存档</h2>
      <p>请先在存档管理中导出备份，升级时保留原应用。卸载或清除应用数据会丢失本机进度。</p>
      {android && <p>下载完成后打开 APK，按系统提示覆盖安装。请使用同一应用标识和签名的安装包。</p>}
      {platform === 'ios' && <p>GitHub 的未签名 IPA 仅供自行签名，无法直接安装。更新时请沿用原签名身份和应用标识，再用原签名工具安装。</p>}
      <button type="button" className={action} disabled={content.phase === 'applying'} onClick={onSave}><Icon name="save" size={16}/>存档管理</button>
    </div>
  </section>;
}
