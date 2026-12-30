import { useEffect, useState } from 'react';
import { saveWorldForOffline } from '../systems/worldDetail';
import { downloadedWorld, setWorldDownload } from '../systems/worldDownloads';

export default function WorldOfflineButton({ name }: { name: string }) {
  return <Download key={name} name={name} />;
}

function Download({ name }: { name: string }) {
  const [saved, setSaved] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void downloadedWorld(name).then(record => setSaved(!!record));
  }, [name]);
  async function change() {
    if (busy || saved == null) return;
    if (saved && !window.confirm('移除《' + name + '》的离线副本？本地修订与存档会保留。')) return;
    setBusy(true); setError('');
    try {
      if (saved) await setWorldDownload(name, null);
      else await saveWorldForOffline(name);
      setSaved(!saved);
    } catch { setError(saved ? '移除失败，请重试' : '下载失败，请检查网络和存储空间后重试'); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" disabled={saved == null || busy} onClick={() => void change()}
      title="只保存当前世界的内置剧情与切入点，离线也可查阅"
      className="text-[12px] px-2 py-1 rounded border border-god/40 text-god disabled:opacity-60">
      {busy ? '处理中…' : saved ? '已下载 · 移除副本' : '下载本世界资料'}
    </button>
    {error && <span role="alert" className="text-xs text-amber-300">{error}</span>}
  </>;
}
