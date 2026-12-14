import { useRef, useState } from 'react';
import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import { getBackupDirectoryName, openBackupDirectory } from '../systems/folderBackup';
import { fmtBytes } from '../systems/imageCleanup';
import { clearResumeFlag } from '../systems/resumeFlag';

type Backup = { name: string; size: number; createdAt: number };
const button = 'shrink-0 rounded border border-edge px-2.5 py-1 text-xs text-dim hover:border-god/50 hover:text-god disabled:opacity-40';
const primary = 'rounded border border-god/50 bg-god/10 px-3 py-1.5 text-xs text-god hover:bg-god/20 disabled:opacity-40';
const describe = (file: Backup) => new Date(file.createdAt).toLocaleString('zh-CN', { hour12: false }) + ' · ' + fmtBytes(file.size);

export async function createFullBackup() {
  await flushDesktopWrites();
  return sqlite<Backup>({ op: 'fullBackup' });
}

export async function restoreFullBackup(name: string) {
  // 切换目录前先加载所需代码。成功后不能再把旧页面上的状态写回新目录。
  const { flagCoresReseed } = await import('../systems/ledger/preloadCores');
  await flushDesktopWrites();
  await sqlite({ op: 'fullRestore', name });
  for (const key of ['drpg-pending-started', 'drpg-pending-regen', 'drpg-pending-revar']) {
    clearResumeFlag(key);
  }
  flagCoresReseed();
  location.reload();
}

export default function FullBackup() {
  const dialog = useRef<HTMLDialogElement>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState('');
  const [path, setPath] = useState<string | null>(null);
  const [files, setFiles] = useState<Backup[]>();
  const [selected, setSelected] = useState<Backup>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  if (!isDesktop()) return null;

  async function run(label: string, task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setStatus('');
    setError('');
    try { await task(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { locked.current = false; setBusy(''); }
  }

  function refresh() {
    void run('正在读取备份列表…', async () => {
      setFiles(undefined);
      setPath(null);
      const [list, folder] = await Promise.all([
        sqlite<Backup[]>({ op: 'fullList' }), getBackupDirectoryName().catch(() => null),
      ]);
      setFiles(list);
      setPath(folder);
    });
  }

  function show() {
    if (locked.current) return;
    setSelected(undefined);
    dialog.current?.showModal();
    refresh();
  }

  function create() {
    void run('正在创建完整备份，请保持窗口开启…', async () => {
      const file = await createFullBackup();
      setFiles((old) => [file, ...(old ?? []).filter((entry) => entry.name !== file.name)]);
      setStatus('已创建备份，' + describe(file));
    });
  }

  return <>
    <button type="button" className={button} onClick={show}>完整备份</button>
    <dialog ref={dialog} aria-labelledby="full-backup-title"
      className="m-auto w-[min(92vw,32rem)] max-h-[88dvh] overflow-y-auto rounded-2xl border border-edge bg-void p-5 text-sm leading-6 text-slate-200 backdrop:bg-black/80"
      onCancel={(event) => { if (locked.current) event.preventDefault(); }}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="full-backup-title" className="font-bold text-base">完整本机备份</h2>
        <button type="button" className={button} disabled={!!busy} onClick={() => dialog.current?.close()}>关闭</button>
      </div>
      <p className="mt-3 text-xs leading-5 text-dim">备份游戏数据库，包含全部存档、聊天与配置，并保存图片、世界书和预设。</p>
      <p className="mt-2 rounded border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs leading-5 text-amber-200">
        密钥和备份清单由 Windows DPAPI 保护，仅限本机同一 Windows 用户恢复。聊天和图片仍为明文，请勿分享。换电脑请使用「跨设备迁移」导出脱敏包。
      </p>
      {busy && <p role="status" className="mt-2 text-xs text-god">{busy}</p>}
      {status && <p role="status" className="mt-2 break-all text-xs text-god">{status}</p>}
      {error && <p role="alert" className="mt-2 break-all text-xs text-blood">{error}</p>}
      <fieldset disabled={!!busy} className="mt-3 min-w-0 space-y-3">
        {selected ? (
          <div className="space-y-2 rounded-lg border border-amber-500/40 bg-panel p-3">
            <h3 className="font-bold text-amber-300">恢复这份完整备份？</h3>
            <div className="text-sm">{describe(selected)}</div>
            <div className="select-text break-all font-mono text-xs text-dim">{selected.name}</div>
            <p className="text-xs leading-5 text-dim">校验通过后，应用将切换到新的数据目录并重新加载。当前全部进度和配置会被备份中的内容替换，原目录仍会保留。</p>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button type="button" className={button} onClick={() => { setSelected(undefined); setError(''); }}>取消</button>
              <button type="button" className="rounded border border-amber-500/50 bg-amber-500/10 px-3 py-1 text-xs text-amber-200 hover:bg-amber-500/20"
                onClick={() => void run('正在校验并恢复，请保持窗口开启…', () => restoreFullBackup(selected.name))}>确认恢复并重新加载</button>
            </div>
          </div>
        ) : <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={create} className={primary}>创建完整备份</button>
            <button type="button" className={button} onClick={() => void run('正在打开备份目录…', openBackupDirectory)}>打开备份目录</button>
            <button type="button" className={button} onClick={() => void run('正在打开资源目录…', () => sqlite<void>({ op: 'openResources' }))}>打开资源目录</button>
          </div>
          {path && <div className="break-all select-text text-xs leading-5 text-dim/80">{path}</div>}
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xs font-bold">可恢复的完整备份{files && ' · ' + files.length}</h3>
            <button type="button" className={button} onClick={refresh}>刷新</button>
          </div>
          {files?.length === 0 && <p className="text-center text-xs text-dim">暂无完整备份</p>}
          {!!files?.length && <ul className="max-h-[34dvh] space-y-1.5 overflow-y-auto">
            {files.map((file) => <li key={file.name} className="flex items-center gap-3 rounded-lg border border-edge bg-panel p-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-xs">{describe(file)}</div>
                <div className="mt-1 truncate font-mono text-xs text-dim/70" title={file.name}>{file.name}</div>
              </div>
              <button type="button" className={button} onClick={() => { setSelected(file); setStatus(''); setError(''); }}>恢复…</button>
            </li>)}
          </ul>}
        </>}
      </fieldset>
    </dialog>
  </>;
}
