import { useRef, useState, type KeyboardEvent } from 'react';
import { useTerritory } from '../store/territoryStore';
import { landArt, resolveBackdrop, stepBackdrop, type Backdrop } from '../systems/landBackdrop';
import './LandBackdrop.css';

interface PickerProps {
  value?: Backdrop;
  panorama?: string;
  change: (next: Backdrop) => void;
  disabled?: boolean;
}

export function BackdropGallery({value, panorama, change, disabled}: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, expand] = useState(false);
  const [failed, setFailed] = useState<string>();
  const selected = resolveBackdrop(value, panorama);
  const index = landArt.findIndex(item => item.key === selected.key);
  const step = (direction: 1 | -1) => change(stepBackdrop(selected.key, direction));
  function arrow(event: KeyboardEvent) {
    if (disabled || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    step(event.key === 'ArrowRight' ? 1 : -1);
  }
  const navigation = <div className="ld-art-nav">
    <button type="button" aria-label="上一张" disabled={disabled} onClick={() => step(-1)}>‹</button>
    <span aria-live="polite">
      {selected.label}
      {index >= 0 && <small>{String(index + 1).padStart(2,'0')} / {landArt.length}</small>}
    </span>
    <button type="button" aria-label="下一张" disabled={disabled} onClick={() => step(1)}>›</button>
  </div>;
  return <section className="ld-art" aria-label="领地底图" onKeyDown={arrow}>
    <div className="ld-art-view">
      <button type="button" aria-label="查看大图" className="ld-art-zoom" onClick={() => {
        expand(true);
        dialog.current?.showModal();
      }}>
        <img className="ld-preview" src={selected.src} alt={selected.label} onError={() => setFailed(selected.src)} />
        <span>查看大图</span>
      </button>
      {navigation}
    </div>
    {failed === selected.src && <p className="ld-error" role="alert">底图暂时无法载入，请选择其他图片或恢复默认。</p>}
    <div className="ld-art-wall">
      {landArt.map(item => {
        const [theme, scene] = item.label.split('·');
        return <button key={item.key} type="button" aria-label={item.label} aria-pressed={selected.key === item.key}
            disabled={disabled} onClick={() => change(item.key)}>
          <img src={resolveBackdrop(item.key).src} alt="" />
          <span><b>{theme}</b>{scene}</span>
        </button>;
      })}
    </div>
    <div className="ld-actions">
      <button type="button" className="land-btn" disabled={disabled} aria-pressed={selected.key === 'default'} onClick={() => change('default')}>恢复默认</button>
      {panorama && <button type="button" className="land-btn" disabled={disabled} aria-pressed={selected.key === 'custom'} onClick={() => change('custom')}>我的全景图</button>}
    </div>
    <dialog ref={dialog} className="ld-art-full" aria-label="全景大图" onClose={() => expand(false)}>
      <button type="button" className="ld-close" aria-label="关闭大图" onClick={() => dialog.current?.close()}>×</button>
      {expanded && <img src={selected.src} alt={selected.label} />}
      {navigation}
    </dialog>
  </section>;
}

export function BackdropPage({close}: {close: () => void}) {
  const panorama = useTerritory(s => s.panorama);
  const [selected, select] = useState(useTerritory.getState().backdrop);
  function apply() {
    useTerritory.setState({backdrop: resolveBackdrop(selected, panorama).key});
    close();
  }
  return <div className="ld-grid">
    <div className="ld-row">
      <h3>领地底图</h3>
      <div className="ld-actions">
        <button type="button" className="land-btn" onClick={close}>取消</button>
        <button type="button" className="land-btn primary" onClick={apply}>应用底图</button>
      </div>
    </div>
    <BackdropGallery value={selected} change={select} panorama={panorama}/>
    <p className="land-muted">换底图只改变画面。名称、形态、建筑和已上传的全景图都会保留。</p>
  </div>;
}
