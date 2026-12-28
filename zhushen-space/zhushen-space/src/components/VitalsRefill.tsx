import { useEffect, useRef, useState } from 'react';
import { refillAllVitals, refillPreview } from '../systems/playerVitals';

export default function VitalsRefill({ blocked, close }: { blocked: boolean; close: (done?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState(refillPreview);
  const [warning, setWarning] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function confirm() {
    if (blocked) return;
    const result = refillAllVitals(plan);
    if (result.changed) {
      setPlan(refillPreview());
      setWarning('队员或数值有变化，已刷新预览。请核对后再次确认。');
      return;
    }
    close('已手动回满 · 主角' + (result.team ? ' + ' + result.team + ' 名队友' : ''));
  }
  return (
    <dialog ref={dialog} aria-labelledby="refill-title" style={{ position: 'fixed', inset: 0, margin: 'auto' }}
      onCancel={e => { e.preventDefault(); close(); }}
      className="m-auto w-[min(92vw,425px)] max-h-[88dvh] overflow-y-auto rounded-xl p-5 bg-panel border border-edge text-slate-200 backdrop:bg-black/70 text-sm">
      <h2 id="refill-title" className="text-base font-bold">手动回满生命和能量</h2>
      <p className="text-amber-200 my-3 leading-relaxed">这是直接修改数值的辅助功能，不扣乐园币、不推进时间。伤势和其他状态仍会保留。</p>
      <ul className="max-h-[38dvh] overflow-y-auto divide-y divide-slate-800">
        {[plan.hero, ...plan.team].map(row => <li key={row.id} className="py-2">
          <b>{row.name}</b>
          <div className="flex flex-wrap gap-x-5 mt-1 tabular-nums">
            {row.maxHp > 0 && <span className="text-emerald-300">生命 {row.hp ?? '—'} → {row.maxHp}</span>}
            {row.maxMp > 0 && <span className="text-sky-300">能量 {row.mp ?? '—'} → {row.maxMp}</span>}
          </div>
        </li>)}
      </ul>
      {(blocked || warning) && <p role="alert" className="text-amber-300">{blocked ? '请先完成当前操作。' : warning}</p>}
      <div className="mt-4 flex gap-3 justify-end">
        <button type="button" className="rounded-lg px-4 py-2 border border-edge" onClick={() => close()}>取消</button>
        <button type="button" className="rounded-lg px-4 py-2 border border-god/50 text-god bg-god/10 disabled:opacity-40"
          disabled={blocked} onClick={confirm}>确认手动回满</button>
      </div>
    </dialog>
  );
}
