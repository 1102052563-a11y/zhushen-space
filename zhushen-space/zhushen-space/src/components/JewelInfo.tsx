import { useState } from 'react'
import type { InventoryItem } from '../store/itemStore'
import { quoteJewelWork, commitJewelWork } from '../systems/jewelWork'
import type { JewelMark } from '../systems/jewelWorkTypes'
import { faceNames } from '../systems/jewelWorkMount'

function Mark({z}:{z:JewelMark}){
 const kind={rough:'原石',stone:'宝石',lens:'透镜',slice:'薄片',rubbing:'拓片'}[z.kind]
 return <div className="text-[12px] leading-relaxed break-all">
  <strong className="text-cyan-200">{kind} · {z.design||z.line||z.uid.slice(-8)}{z.version?' · 第'+z.version+'版':''} · {z.anonymous?'无名':z.author}</strong>
  <div>{[z.color,z.affinity,z.margin!==undefined&&'余磨量 '+z.margin,z.facet&&faceNames[z.face??'normal']+'面'+(z.fixed?'（固定）':''),z.normal&&'原值 '+z.normal,z.uses!==undefined&&'余 '+z.uses+' 次',z.echo?.length&&'回声 '+z.echo.join('、'),z.sealed&&'已定型',z.apprentice&&'复作 '+z.apprentice].filter(Boolean).join(' · ')}</div>
  <details><summary>核对工艺号</summary>{z.uid}{z.source?.length?<p>来源 · {z.source.join('、')}</p>:null}</details>
 </div>
}
export function JewelInfo({item}:{item:InventoryItem}){
 if(!item.jewel&&!item.gems?.some(g=>g.jewel||g.jewelTray||g.jewelArray))return item.category==='宝石'?
 <p className="text-xs text-slate-400">普通或旧件 · 未录工艺，沿用原有词条</p>:null
 return <div className="p-2 rounded-lg bg-cyan-950/20 border border-cyan-800/60 text-slate-300">
   {item.jewel&&<Mark z={item.jewel}/>}
   {item.gems?.map((g,i)=>g.jewel||g.jewelTray||g.jewelArray?<section key={i}>
    <p className="text-xs">第 {i+1} 孔 · {g.name} · {g.statText} {g.jewelTray==='guard'?'护托':g.jewelTray==='quick'?'快拆托':''}
    {g.jewelArray&&(' · 挡潮 '+(g.jewelArray.active?g.jewelArray.ally:'失效'))}</p>
    {g.jewel&&<Mark z={g.jewel}/>}
   </section>:null)}
 </div>
}
export function JewelSwitch({equip,index,done}:{equip:InventoryItem;index:number;done:(s:string)=>void}){
 const [q,setQ]=useState<ReturnType<typeof quoteJewelWork>>()
 const z=equip.gems?.[index]?.jewel
 if(!z?.facet)return null
 const face=z.face==='normal'||!z.face?z.facet:'normal'
 const extra=z.effect==='c5'&&!z.restricted&&equip.gems?.[index]?.attr==='生命'
 const click=(next:'guard'|'pierce'|'lamp'|'normal')=>{
  try{
   if(!q)return setQ(quoteJewelWork({action:'switch',body:equip.id,slot:index,face:next}))
   setQ(undefined);done(commitJewelWork(q))
  }catch(e){setQ(undefined);done(e instanceof Error?e.message:'请重新选择装备')}
 }
 return <div className="text-[11px] text-cyan-200 break-all">
   {faceNames[z.face??'normal']}面 {z.fixed?'· 已定型':<>
    {q&&<p>{q.detail} {q.loss} · {q.cost} 币</p>}
    <button className="underline py-1" onClick={()=>click(face)}>{q?'确认切换':'切至'+faceNames[face]+'面'}</button>
    {!q&&extra&&<button className="underline py-1 ml-2" onClick={()=>click(z.facet==='lamp'?'guard':'lamp')}>{z.facet==='lamp'?'切至护身面':'切至隐灯面'}</button>}
    {q&&<button className="ml-2" onClick={()=>setQ(undefined)}>取消</button>}
   </>}
 </div>
}
