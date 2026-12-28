import TablePanel from './TablePanel';
import { finishTable } from '../systems/autoDice';
import { useEffect, useRef } from 'react';
import DiceCard from './DiceCard';
import type { AutoDiceOut } from '../systems/autoDice';

export default function DiceReviewModal({initial,onConfirm,onCancel,trial=false}:{
  initial:AutoDiceOut;
  trial?:boolean;
  onReroll:()=>Promise<AutoDiceOut|null>;
  onConfirm:(result:AutoDiceOut)=>void;
  onCancel:()=>void;
}){
  const locked=useRef(false);
  const plans=initial.plans;
  useEffect(()=>{
    const handle=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();if(!locked.current)onCancel();}};
    window.addEventListener('keydown',handle,true);
    return ()=>window.removeEventListener('keydown',handle,true);
  },[onCancel]);
  if(plans?.length)return <div data-sheet-veil="" className="fixed inset-0 z-[1100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
    <section data-sheet="DiceReview" role="dialog" aria-label="本回合检定" className="w-full max-w-lg bg-void border border-god/30 rounded-2xl p-3 max-h-[92vh] overflow-y-auto">
      <h3 data-sheet-head="" className="text-base font-bold text-slate-100 mb-2">{trial?'角色演练 · 不写入存档':'本回合检定'}</h3>
      <TablePanel confirmLabel={trial?'完成演练':'确认并续写'} plans={plans} onStart={()=>{locked.current=true;}} onCancel={onCancel} onConfirm={results=>onConfirm(finishTable(plans,results))}/>
    </section>
  </div>;
  return <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
    <section data-sheet="DiceReview" role="dialog" aria-label="检查本回合判定" className="w-full max-w-lg bg-void border border-god/30 rounded-2xl p-4 space-y-3 max-h-[90vh] overflow-y-auto">
      <h3 data-sheet-head="" className="text-base font-bold text-slate-100">本回合判定</h3>
      {initial.cards.map((data,i)=><DiceCard key={i} data={data}/>)}
      <p className="text-xs text-slate-300">确认后按此结果续写。取消会撤回整次行动。</p>
      <div className="flex gap-2 justify-end">
        <button className="rounded-lg border border-edge px-3 py-2 text-slate-200" onClick={onCancel}>取消行动</button>
        <button className="rounded-lg border border-god/40 bg-god/10 px-4 py-2 text-god" onClick={()=>onConfirm(initial)}>确认并续写</button>
      </div>
    </section>
  </div>;
}
