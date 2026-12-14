import { useEffect, useState } from 'react';
import { sqlite, type StorageInfo } from '../platform/sqlite';

function StorageSummary({ info }: { info: StorageInfo }) {
  return (
    <>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-dim">
        <span>结构版本 {info.version}</span>
        <span className={info.migrated ? '' : 'text-amber-300'}>{info.migrated ? '迁移检查已完成' : '迁移未完成'}</span>
      </div>
      <div className="break-all select-text text-slate-300">{info.path}</div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-dim">
        {([['存档槽（含快照）', info.slots], ['当前消息', info.messages], ['归档消息', info.archive], ['状态记录', info.states]] as const)
          .map(([label, count]) => (
            <div key={label} className="flex gap-1">
              <dt>{label}</dt>
              <dd className="tabular-nums text-slate-100">{count.toLocaleString('zh-CN')}</dd>
            </div>
          ))}
      </dl>
    </>
  );
}

/** 仅在桌面端展开备份区时查询元数据，不加载任何存档正文。 */
export default function StorageStatus() {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<StorageInfo | string | null>(null);
  useEffect(() => {
    let active = true;
    sqlite<StorageInfo>({ op: 'info' }).then(
      info => { if (active) setResult(info); },
      error => { if (active) setResult(String(error?.message ?? error)); },
    );
    return () => { active = false; };
  }, [attempt]);

  return <StorageStatusView result={result} refresh={() => { setResult(null); setAttempt(n => n + 1); }} />;
}

export function StorageStatusView({ result, refresh }: { result: StorageInfo | string | null; refresh: () => void }) {
  return (
    <section aria-label="SQLite 存档库" className="space-y-1.5 rounded-lg border border-edge bg-void/50 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-slate-200">SQLite 存档库</h3>
        {result === null ? <span role="status" className="text-dim">正在读取…</span>
          : typeof result !== 'string' && <span className="text-god">可读取</span>}
        <button type="button" disabled={result === null} onClick={refresh}
          className="ml-auto rounded border border-edge px-2 py-0.5 text-dim hover:text-god disabled:opacity-40">
          {typeof result === 'string' ? '重试' : '刷新状态'}
        </button>
      </div>
      {typeof result === 'string' ? (
        <div role="alert" className="break-all text-amber-300">
          无法读取数据库状态。请重试，并检查磁盘空间和目录权限。
          <div className="select-text text-dim">{result}</div>
        </div>
      ) : result && <StorageSummary info={result} />}
    </section>
  );
}
