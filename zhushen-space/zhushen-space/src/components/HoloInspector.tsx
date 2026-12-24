import { useEffect, useState } from 'react';
import HoloCard from './HoloCard';
import { type HoloFoil, foilForGrade, holoMaterial } from '../systems/holoFoils';
import { useImageGen } from '../store/imageGenStore';
import { getDepthMap, getCachedDepth, depthKeyOf } from '../systems/depthMap';
import { useSettings } from '../store/settingsStore';

interface Props {
  open: boolean;
  onClose: () => void;
  img?: string;
  name?: string;
  badge?: string;
  grade?: string;
  tier?: string;
  foil?: HoloFoil;
  power?: { label?: string; value: string };
  rows?: { label: string; value: string }[];
}

/** 点击放大检视：全屏暗底弹层 + 大号全息卡（拖动旋转）。可手动「2.5D 化」（本地/网关生成深度图后按深度视差）。 */
export default function HoloInspector({ open, onClose, img, name, badge, grade, tier, foil, power, rows }: Props) {
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 375));
  const [vh, setVh] = useState(() => typeof window !== 'undefined' ? window.innerHeight : 720);
  const holoParallax = useImageGen((s) => s.holoParallax);
  const fxOn = useSettings((s) => s.holoCardFx);
  const [depthSrc, setDepthSrc] = useState<string | undefined>(undefined);
  const [flat, setFlat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');

  // 打开时只查缓存（生成过一次就直接 2.5D），不自动生成——生成由玩家手动点按钮。
  // ⚠ flat 初值必须读「这张图上次是不是被切回平面了」：深度图一进 IndexedDB 就永久缓存，
  //   若每次打开都无脑 setFlat(false)，玩家点的「切回平面」只在本次弹层有效，重开又自动凸起 = 2.5D 关不掉。
  useEffect(() => {
    setDepthSrc(undefined); setBusy(false); setProg('');
    setFlat(!!img && (useImageGen.getState().holoFlatImgs ?? []).includes(depthKeyOf(img)));   // getState 现读：别把 holoFlatImgs 塞进依赖，否则一点按钮就重跑本 effect、depthSrc 被清掉闪一下
    if (!open || !holoParallax || !img) return;
    let alive = true;
    getCachedDepth(img).then((d) => { if (alive && d) setDepthSrc(d); });
    return () => { alive = false; };
  }, [open, holoParallax, img]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onResize = () => { setVw(window.innerWidth); setVh(window.innerHeight); };
    onResize();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); };
  }, [open, onClose]);

  if (!open) return null;
  // 特效总开关关闭：普通大图灯箱（无全息卡/旋转/2.5D）
  if (!fxOn) {
    return (
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.9)', padding: 20 }}>
        {img
          ? <img src={img} alt={name ?? ''} onClick={(e) => e.stopPropagation()} style={{ maxWidth: '92vw', maxHeight: '88vh', objectFit: 'contain', borderRadius: 8 }} />
          : <div style={{ color: '#888', fontSize: 14 }}>无图</div>}
        <button onClick={onClose} aria-label="关闭" style={{ position: 'fixed', top: 16, right: 16, width: 38, height: 38, borderRadius: 9, fontSize: 18, color: '#ddd', background: 'rgba(20,20,20,.8)', border: '0.5px solid #555', cursor: 'pointer' }}>✕</button>
      </div>
    );
  }
  const item = foil ?? (grade ? foilForGrade(grade) : undefined);
  const material = holoMaterial(item);
  const cardW = material ? Math.max(136, Math.min(352, vw - 48, Math.floor((vh-(holoParallax ? 195 : 151))/1.4)))
    : Math.min(330, vw - 48);
  const itemStyles = material ? {
    '--hi-tone': material.tone, '--hi-edge': material.edge,
    background: 'radial-gradient(ellipse at 50% 43%, '+material.tone+'45, transparent 56%), #050813f2',
    justifyContent:'safe center',
  } as React.CSSProperties : undefined;
  const use2p5d = !!depthSrc && !flat;

  async function make2p5d() {
    if (!img || busy) return;
    setBusy(true); setProg('准备…');
    let errMsg = '';
    const d = await getDepthMap(img, (info) => {
      if (info.stage && info.stage.indexOf('错误') === 0) errMsg = info.stage;
      setProg(info.pct != null ? `${info.stage} ${info.pct}%` : info.stage);
    });
    setBusy(false);
    if (d) { setDepthSrc(d); setFlat(false); if (img) useImageGen.getState().setHoloFlatImg(depthKeyOf(img), false); setProg(''); }   // 手动点了 2.5D 化＝撤销这张图之前的「切回平面」记忆
    else setProg(errMsg || '生成失败（模型下载失败？国内在 设置→生图 填 hf-mirror，或改用网关端点）');
  }

  const btnBase: React.CSSProperties = { fontSize: 13, fontWeight: 500, padding: '6px 14px', borderRadius: 9, cursor: 'pointer' };
  return (
    <div onClick={onClose} data-holo-inspector={item?.itemGrade}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 14,
        background: 'radial-gradient(120% 90% at 50% 28%, rgba(20,6,14,.92) 0%, rgba(10,4,12,.95) 55%, rgba(2,1,4,.97) 100%)',
        backdropFilter: 'blur(3px)', ...itemStyles,
      }}>
      {material && <div className="hi-caption">{material.title}</div>}
      <div onClick={(e) => e.stopPropagation()}>
        <HoloCard img={img} name={name} badge={badge} grade={grade} tier={tier} foil={foil} power={power} rows={rows} depthSrc={use2p5d ? depthSrc : undefined} width={cardW} mode="drag" />
      </div>

      {holoParallax && img && (
        <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 30, flexWrap: 'wrap', justifyContent: 'center', padding: '0 16px' }}>
          {!depthSrc ? (
            <button onClick={make2p5d} disabled={busy}
              style={{ ...btnBase, color: '#f4d78a', background: 'rgba(26,5,8,.85)', border: '1px solid #7a4a12', opacity: busy ? 0.7 : 1 }}>
              {busy ? (prog || '生成中…') : '✨ 2.5D 化'}
            </button>
          ) : (
            <button onClick={() => { const f = !flat; setFlat(f); if (img) useImageGen.getState().setHoloFlatImg(depthKeyOf(img), f); }}
              title={flat ? '这张图当前记为平面，重开检视也保持平面' : '切回平面后会被记住：以后打开这张图不再自动 2.5D'}
              style={{ ...btnBase, color: '#e7d9ff', background: 'rgba(26,5,20,.8)', border: '0.5px solid #6a3a52' }}>
              {flat ? '切到 2.5D 立体' : '切回平面'}
            </button>
          )}
          {!busy && prog && <span style={{ fontSize: 12, color: '#c99a8f' }}>{prog}</span>}
        </div>
      )}

      <p style={{ margin: 0, fontSize: 13, color: material ? '#d8dfec' : '#c99a8f', textAlign: 'center', padding: '0 16px' }}>
        {use2p5d ? '2.5D · 按住拖动旋转，立绘随深度凸起' : '按住拖动旋转检视 · 松手回正'} · 点空白 / ✕ 关闭
      </p>
      <button onClick={onClose} aria-label="关闭检视"
        style={{ position: 'fixed', top: 16, right: 16, width: 38, height: 38, borderRadius: 9, fontSize: 18, color: material?.edge ?? '#f4d78a', background: material ? '#0e1325' : 'rgba(26,5,8,.8)', border: '0.5px solid ' + (material?.tone ?? '#6a3a12'), cursor: 'pointer' }}>✕</button>
    </div>
  );
}
