import { useEffect, useState, useSyncExternalStore } from 'react';
import { isDesktop } from '../platform';
import { formatPackSize as size, packInstallAction, packMeta, resourcePacks as manager, type PackInfo } from '../platform/resourcePacks';

const base = 'rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
const button = base + ' border-edge text-slate-200 enabled:hover:border-god/60 enabled:hover:text-god';
const primary = base + ' border-god/50 bg-god/10 text-god enabled:hover:bg-god/20';
const danger = base + ' border-rose-400/40 text-rose-300 enabled:hover:bg-rose-400/10';
const totalSize = (packs: PackInfo[]) => packs.reduce((n, p) => n + p.size, 0);
type State = ReturnType<typeof manager.snapshot>;

function CurrentTask({ state }: { state: State }) {
  const { current, progress, phase } = state;
  if (!current || !progress) return null;
  const { id, index, count, action } = current;
  const labels = { install: '正在安装', repair: '正在修复', verify: '正在校验', remove: '正在移除', clearPartial: '正在清除断点' };
  const cancel = action !== 'remove' && action !== 'clearPartial';
  return <div className="sticky top-0 z-10 rounded-lg border border-god/50 bg-panel p-3 shadow-xl">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-semibold text-god" role="status">{count > 1 && `[${index} / ${count}] `}{labels[action]} · {packMeta(id).name}</span>
      {cancel && <button type="button" className={button} disabled={phase === 'cancelling'} onClick={() => void manager.cancel()}>
        {phase === 'cancelling' ? '正在取消…' : count > 1 ? '取消批量任务' : action === 'verify' ? '取消校验' : '取消并保留断点'}
      </button>}
    </div>
    {cancel && <>
      <progress aria-label="当前资源包进度" value={progress.done} max={progress.total || 1} className="mt-2 block h-2 w-full accent-teal-400" />
      <p className="mt-2 text-xs tabular-nums text-dim">
        {size(progress.done)} / {size(progress.total)}
        {progress.reused > 0 && ' · 复用 ' + size(progress.reused)}
        {progress.total > 0 && progress.done === progress.total && ' · 正在确认结果…'}
      </p>
    </>}
  </div>;
}

function actionText(pack: PackInfo) {
  if (pack.partial > 0) return pack.local ? '继续离线安装' : '继续下载';
  const verb = packInstallAction(pack) === 'repair' ? '修复' : pack.installedVersion ? '更新' : '安装';
  return (pack.local ? '离线' : '下载并') + verb;
}

function PackRow({ pack, busy, failure }: { pack: PackInfo; busy: boolean; failure?: string }) {
  const [confirm, setConfirm] = useState<'remove' | 'clearPartial' | 'download'>();
  const { id, version, installedVersion, installedSize, damaged, local, partial } = pack;
  const { name, description } = packMeta(id);
  const update = installedVersion && installedVersion !== version;
  const action = packInstallAction(pack);
  const onDemand = id !== 'bgm' && (!installedVersion || damaged);
  const state = damaged ? '需要修复' : update ? '可更新' : installedVersion ? '已安装' : '未安装';
  const tone = damaged ? 'text-amber-300' : update ? 'text-god' : installedVersion ? 'text-emerald-300' : 'text-dim';
  return <li className="p-4 max-sm:p-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-auto">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-semibold text-slate-100">{name}</h3>
          <span className={'text-xs ' + tone}>{state}</span>
          {onDemand && <span className="text-xs text-god">按需联网</span>}
          {local && <span className="text-xs text-sky-300">可从本机导入</span>}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">{description}</p>
        <p className="mt-1 select-text break-words text-xs tabular-nums text-dim">
          {size(pack.size)} · {pack.files.toLocaleString('zh-CN')} 个文件 · 版本 <span className="font-mono">{version}</span>
        </p>
        {update && <p className="mt-1 select-text text-xs text-dim">已装版本 <span className="font-mono">{installedVersion}</span> · {size(installedSize)}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {installedVersion &&
          <button type="button" className={button} disabled={busy} aria-label={'校验' + name}
            onClick={() => void manager.manage(id, 'verify')}>校验</button>}
        {(installedVersion || damaged) &&
          <button type="button" className={button} disabled={busy} aria-label={'移除' + name}
            onClick={() => setConfirm('remove')}>移除</button>}
        {action && <button type="button" className={button} disabled={busy}
          aria-label={actionText(pack) + name} onClick={() => local ? void manager.manage(id, action) : setConfirm('download')}>{actionText(pack)}</button>}
      </div>
    </div>
    {partial > 0 && <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-amber-200">
      <span>已保留 {size(partial)} 的断点</span>
      <button type="button" className="underline disabled:opacity-40" disabled={busy} onClick={() => setConfirm('clearPartial')}>清除断点</button>
    </div>}
    {failure && <p role="alert" className="mt-2 select-text break-words text-xs text-amber-200">{failure}</p>}
    {confirm === 'download' && action && !local && !busy && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-god/30 bg-void/50 p-3">
      <p className="text-xs leading-relaxed text-slate-200">
        「{name}」完整离线包为 {size(pack.size)}，下载时将复用可用的本地文件。
        {onDemand && '只想在线使用时可以取消。'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => setConfirm(undefined)}>取消</button>
        <button type="button" className={primary} onClick={() => { setConfirm(undefined); void manager.manage(id, action); }}>
          确认{actionText(pack)}
        </button>
      </div>
    </div>}
    {(confirm === 'remove' || confirm === 'clearPartial') && !busy && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-void/50 p-3">
      <span className="text-xs leading-relaxed text-slate-200">{confirm === 'remove'
        ? `移除「${name}」的离线包后，${id === 'bgm' ? '需重新安装才能使用' : '将按需联网加载'}。存档会保留。`
        : `清除「${name}」的断点后，这部分进度无法恢复。`}</span>
      <div className="flex gap-2">
        <button type="button" className={button} onClick={() => setConfirm(undefined)}>返回</button>
        <button type="button" className={danger} onClick={() => { setConfirm(undefined); void manager.manage(id, confirm); }}>
          {confirm === 'remove' ? '确认移除' : '确认清除'}
        </button>
      </div>
    </div>}
  </li>;
}

function BatchActions({ packs, busy }: { packs: PackInfo[]; busy: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const pending = packs.filter(packInstallAction);
  const offline = pending.filter(p => p.local);
  const online = pending.filter(p => !p.local);
  const installed = packs.filter(p => p.installedVersion);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">
      {!!offline.length && <button type="button" className={button} disabled={busy} onClick={() => void manager.installAll(true)}>
        导入本地离线包 · {offline.length}
      </button>}
      {!!online.length && <button type="button" className={button} disabled={busy}
        onClick={() => setConfirm(true)}>批量安装与更新 · {pending.length} 个包 · {size(totalSize(online))} 需联网</button>}
      {!!installed.length && <button type="button" className={button} disabled={busy} onClick={() => void manager.verifyAll()}>校验全部已安装包</button>}
    </div>
    {confirm && !busy && <div className="space-y-2 rounded-md border border-god/30 bg-void/60 p-3">
      <p className="text-xs leading-relaxed text-slate-200">
        将按顺序安装、更新或修复 {pending.length} 个包。其中 {online.length} 个需联网下载，完整包合计 {size(totalSize(online))}，已有的完整片段会优先复用。
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} onClick={() => { setConfirm(false); void manager.installAll(); }}>确认下载并安装</button>
        <button type="button" className={button} onClick={() => setConfirm(false)}>返回</button>
      </div>
    </div>}
  </div>;
}

export default function ResourcePacksPanel() {
  const state = useSyncExternalStore(manager.subscribe, manager.snapshot, manager.snapshot);
  useEffect(() => { void manager.refresh(); }, []);
  if (!isDesktop()) return null;
  const { phase, catalog, failures, notice, error } = state;
  const packs = catalog?.packs ?? [];
  const installed = packs.filter(p => p.installedVersion);
  const used = installed.reduce((n, p) => n + p.installedSize, 0);
  const busy = phase !== 'idle';
  return <section aria-label="资源管理中心" className="space-y-4 text-sm">
    <div className="space-y-3 rounded-xl border border-edge bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-100">按需使用与离线包{catalog && <span className="ml-3 text-xs font-normal text-dim">清单 v{catalog.release}</span>}</h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            百科、世界详情和立绘等资源可直接联网使用。需要离线使用时，选择下方对应的资源包即可。
          </p>
          {catalog && <p className="mt-1 text-xs tabular-nums text-dim">
            已安装 <span className="text-god">{installed.length} / {packs.length}</span> 个离线包 · 占用 {size(used)}
          </p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy} onClick={() => void manager.refresh()}>
            {phase === 'reading' ? '正在读取…' : '刷新本地'}
          </button>
          <button type="button" className={button} disabled={busy} onClick={() => void manager.check()}>
            {phase === 'checking' ? '正在检查…' : '检查资源更新'}
          </button>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-dim">优先使用已安装的离线包。检查更新只读取清单，不会下载整包。</p>
      {catalog && <details className="rounded-lg border border-edge bg-void/50 p-3">
        <summary className="cursor-pointer text-xs text-slate-300">从本机导入离线包</summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 text-xs leading-relaxed text-slate-300">
            <p>把 .lhpack 文件放入导入目录，再点「刷新本地」。检查更新时优先读取这里的签名清单，未找到时会连接 GitHub。</p>
            <p className="mt-1 select-text break-all font-mono text-dim">{catalog.inbox}</p>
          </div>
          <button type="button" className={button} disabled={busy} onClick={() => void manager.openInbox()}>打开导入目录</button>
        </div>
      </details>}
      {!!packs.length && <BatchActions key={catalog?.release} packs={packs} busy={busy} />}
      {catalog && !packs.length && <p className="text-xs text-dim">清单里暂无可安装的资源。</p>}
      {notice && <p role="status" className="text-xs text-god">{notice}</p>}
      {error && <p role="alert" className="select-text break-words text-amber-200">{error}</p>}
    </div>
    <CurrentTask state={state} />
    {!!packs.length && <ul className="divide-y divide-edge rounded-xl border border-edge bg-panel">
      {packs.map(p => <PackRow key={p.id + p.version} pack={p} busy={busy} failure={failures[p.id]} />)}
    </ul>}
  </section>;
}
