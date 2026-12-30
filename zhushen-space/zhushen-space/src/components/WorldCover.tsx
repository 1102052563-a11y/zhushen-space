import { useEffect, useRef, useState } from 'react';
import { cloudWorldCover, loadWorldCover, remoteWorldCover, worldCover } from '../systems/worldCovers';
import { downloadFile } from '../platform/downloadFile';
import './WorldCover.css';

export default function WorldCover({ name }: { name: string }) {
  const preview = worldCover(name);
  const full = cloudWorldCover(name);
  const [src, setSrc] = useState(preview);
  const [open, setOpen] = useState(false);
  if (!preview) return null;
  const fallback = remoteWorldCover(name);

  return (
    <div className="world-cover">
      {src ? <button type="button" aria-label={'查看《' + name + '》封面'} title={full ? '点击加载高清封面' : '点击放大'}
        onClick={() => setOpen(true)}>
        <img src={src} alt={name + '封面'} decoding="async" referrerPolicy="no-referrer"
          onError={() => setSrc(fallback === src ? undefined : fallback)} />
        {full && <span>查看高清</span>}
      </button> : <button type="button" className="world-cover-retry" onClick={() => setSrc(preview)}>重试封面</button>}
      {open && <CoverViewer name={name} preview={src ?? preview} full={full} onClose={() => setOpen(false)} />}
    </div>
  );
}

function CoverViewer({ name, preview, full, onClose }: {
  name: string; preview: string; full?: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [image, setImage] = useState<{ url: string; file: Blob }>();
  const [failed, setFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!full) return;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 25000);
    let active = true;
    let url: string | undefined;
    loadWorldCover(name, abort.signal).then(file => {
      if (!active) return;
      url = URL.createObjectURL(file);
      setImage({ file, url });
    }).catch(() => { if (active) setFailed(true); }).finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      abort.abort();
      clearTimeout(timeout);
      if (url) URL.revokeObjectURL(url);
    };
  }, [name, full, attempt]);

  async function save() {
    if (!image || !full || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const title = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 70);
      await downloadFile(image.file, title + '-封面.' + full.split('.').pop());
    } catch {
      setSaveFailed(true);
    } finally { setSaving(false); }
  }

  return (
    <dialog className="world-cover-viewer" ref={dialog} aria-label={name + '封面'} onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <button className="world-cover-close" type="button" aria-label="关闭封面" onClick={() => dialog.current?.close()}>✕</button>
      <img src={image?.url ?? preview} alt={name + '封面大图'} referrerPolicy="no-referrer"
        onClick={() => dialog.current?.close()} onError={() => { if (image) { setImage(undefined); setFailed(true); } }} />
      {full && <div className="world-cover-tools" aria-live="polite">
        {image ? <>
          {saveFailed && <span>保存未完成</span>}
          <button type="button" disabled={saving} onClick={save}>{saving ? '正在保存…' : '下载原图'}</button>
        </> : failed ? <>
          <span>高清图加载失败</span>
          <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>重试</button>
        </> : '正在加载高清图…'}
      </div>}
    </dialog>
  );
}
