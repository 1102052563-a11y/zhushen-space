import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { contentUpdates as updates } from '../platform/contentUpdates';

const action = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-god/40 bg-god/10 px-4 py-2 text-[var(--pf-accent)] hover:bg-god/20 disabled:opacity-50';
const useClientLayoutEffect = typeof document !== 'undefined' && typeof document.createElement === 'function' ? useLayoutEffect : useEffect;

export function useUpdateGuard(blocked?: string) {
  const reason = useRef(blocked);
  useClientLayoutEffect(() => {
    reason.current = blocked;
    return () => { reason.current = '已离开更新页面，请重新确认。'; };
  }, [blocked]);
  return () => reason.current;
}

export default function ContentUpdatePanel({ blocked, full }: { blocked?: string; full?: boolean }) {
  const { phase, active, available, checked, error, ready, pendingReload } =
    useSyncExternalStore(updates.subscribe, updates.snapshot, updates.snapshot);
  const [confirm, setConfirm] = useState<number>();
  const reason = useUpdateGuard(blocked);
  useEffect(() => { void updates.readStatus(); }, [phase]);
  useEffect(() => { setConfirm(undefined); }, [blocked, phase]);
  const target = pendingReload ?? ready;
  const applying = phase === 'applying';
  return <div className="pref-card space-y-3">
    <h3 className="font-semibold text-[var(--pf-title)]">游戏内容
      <span className="ml-2 text-xs font-normal">{active === undefined ? '' : active ? '修订 ' + active : '内置版'}</span>
    </h3>
    <div role="status" className="space-y-2 break-words">
      {error && <p className="text-amber-400">{error}</p>}
      {applying ? '正在保存进度并切换内容，请保持窗口开启…'
        : pendingReload !== undefined ? '内容已切换，请在当前任务结束后重新加载。'
        : full ? '请优先更新客户端，再检查适用的游戏内容。'
        : phase === 'checking' ? '正在检查更新…'
        : phase === 'downloading' ? '正在下载并校验游戏内容…'
        : available ? <div className="space-y-2">
          <p className="text-[var(--pf-accent)]">修订 {available.revision} · {
            ready ? '已下载并通过校验' : (available.size / 1024 ** 2).toFixed(1) + ' MiB'}</p>
          {available.notes && <p className="max-h-[26dvh] select-text overflow-y-auto whitespace-pre-wrap">{available.notes}</p>}
        </div> : checked ? '游戏内容已是最新版本。' : '点击上方「检查更新」可同时检查客户端和游戏内容。'}
    </div>
    {phase === 'idle' && !full && available && target === undefined &&
      <button className={action} type="button" onClick={() => void updates.download()}>下载内容更新</button>}
    {phase === 'idle' && (target !== undefined || !!active) && (blocked
      ? <p role="status">{blocked}</p>
      : confirm === undefined
        ? <div className="flex flex-wrap gap-3">
          {target !== undefined && <button className={action} type="button" onClick={() => setConfirm(target)}>
            {pendingReload !== undefined ? '重新加载' : '应用内容更新'}
          </button>}
          {!!active && pendingReload === undefined && <button type="button" className={action}
            onClick={() => setConfirm(0)}>恢复内置内容</button>}
        </div>
        : <div className="space-y-3" role="group" aria-label="确认重新加载">
          <p>{confirm === 0 ? '恢复内置内容前请先备份存档，旧版可能无法读取新版进度。' : '将使用内容修订 ' + confirm + '。'}
            游戏会在保存进度后重新加载，未发送的输入会丢失。</p>
          <div className="flex flex-wrap gap-3">
            <button className={action} type="button" onClick={() => setConfirm(undefined)}>取消</button>
            <button className={action} type="button" onClick={() => void updates.apply(confirm, reason)}>
              确认并重新加载
            </button>
          </div>
        </div>)}
    <p className="text-xs">内容更新只下载变动文件。下载完成后由你确认重新加载，游戏中不会自动切换。</p>
  </div>;
}
