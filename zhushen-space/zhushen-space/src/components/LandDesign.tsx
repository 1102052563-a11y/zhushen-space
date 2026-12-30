import { useState, type ReactNode } from 'react';
import { useTerritory, type Building } from '../store/territoryStore';
import { useItems } from '../store/itemStore';
import type { Blueprint, FacilityKind, TerritoryProposal } from '../store/territoryTypes';
import { commitPlan, finishProposal, type PlanSource } from '../systems/territoryDesign';
import { requestLandPlan } from '../systems/landEvolution';
import { runStateTransaction } from '../systems/stateTransaction';
import { captureBackground } from '../systems/backgroundTasks';
import { useImageGen } from '../store/imageGenStore';
import { generateImage, shrinkDataUrl } from '../systems/imageGen';
import { saveTerritoryPanorama } from '../systems/imageSync';
import { resolveBackdrop } from '../systems/landBackdrop';
import { BackdropGallery } from './LandBackdrop';

export type Draft = { plan:Blueprint; original?:Building; source?:PlanSource };
export function Field({title, children}:{ title:string; children:ReactNode }) {
  return <label className="ld-field"><span>{title}</span>{children}</label>;
}
export const costLine = (b:Blueprint) => [b.cost ? b.cost.toLocaleString()+' 乐园币' : '无费用', b.material && b.material+' ×'+(b.amount??1),b.hours ? b.hours+' 乐园小时':'立即完成'].filter(Boolean).join(' · ');

export function BlueEditor({draft, cancel, done}:{draft:Draft; cancel:()=>void; done:(plan:Blueprint,editing:boolean)=>void}) {
  const [bp,edit]=useState(draft.plan);
  const [err,fail]=useState('');
  const money=useItems(s=>s.currency.乐园币);
  const stock=useTerritory(s=>s.storageItems);
  const materials=[...new Set(stock.filter(x=>!x.item?.locked).map(x=>x.name))];
  const active=['生产','生态','研究'].includes(bp.kind);
  const upgrading=!!bp.upgradeId;
  const set=(patch:Partial<Blueprint>)=>{edit({...bp,...patch});fail('');};
  function number(key:'cost'|'hours'|'amount'|'cycle', min=0) {
    return <input className="land-field" type="number" min={min} step={1} value={Number.isNaN(bp[key])?'':bp[key]??min} onChange={e=>set({[key]:e.target.valueAsNumber})}/>;
  }
  const [directions,branches]=useState(bp.branches?.join('、') || '');
  return <form className="ld-grid" onSubmit={e=>{
    e.preventDefault();
    const plan={...bp,branches:directions.split(/[、,，\n]/)};
    try{
      const issue=commitPlan(plan,draft.original,draft.source);
      if(issue) return fail(issue);
      done(plan,!!draft.original);
    }catch(error){fail(error instanceof Error?error.message:'操作失败，未提交蓝图。');}
  }}>
    <div className="ld-row"><h3>{draft.original?'编辑建筑档案':upgrading?'升级建筑':'自由建设'}</h3><button type="button" className="land-btn" onClick={cancel}>取消</button></div>
    {bp.reason && <p className="land-muted">{bp.reason}</p>}
    <div className="ld-pair">
      <Field title="建筑名称"><input className="land-field" required maxLength={80} placeholder="自行命名" value={bp.name} onChange={e=>set({name:e.target.value})}/></Field>
      <Field title="功能"><select className="land-field" value={bp.kind} onChange={e=>set({kind:e.target.value as FacilityKind,cycle:bp.cycle||4})}>
        <option>剧情</option><option>生产</option><option>研究</option><option>训练</option><option>生态</option>
      </select></Field>
    </div>
    <Field title="用途与特殊规则"><textarea className="land-field" rows={2} value={bp.effect} placeholder="描述它能做什么、由谁使用、受什么限制" onChange={e=>set({effect:e.target.value})}/></Field>
    <Field title="外观"><input className="land-field" value={bp.appearance} placeholder="形态、陈设与周围环境" onChange={e=>set({appearance:e.target.value})}/></Field>
    <p className="land-muted">{bp.kind==='训练'?'每级降低合成工坊手工费 2%，全领地上限 10%。':bp.kind==='研究'?'每项研究成果可缩短后续工时 3%，全领地上限 15%。':active?'每批消耗指定原料一份，完工后产出一件材料。':'特殊用途将提供给正文推演。'} 文字描述中的额外数值不会自动入账。</p>
    <datalist id="ld-materials">{materials.map(n=><option key={n} value={n}/>)}</datalist>
    {active && <div className="ld-triple">
      <Field title="每批消耗"><input className="land-field" list="ld-materials" value={bp.input||''} placeholder="留空无需原料" onChange={e=>set({input:e.target.value})}/></Field>
      <Field title={bp.kind==='研究'?'研究课题':'产物名称'}><input className="land-field" value={bp.output||''} required onChange={e=>set({output:e.target.value})}/></Field>
      <Field title="每批工时（小时）">{number('cycle',1)}</Field>
    </div>}
    {!draft.original && <div className="ld-pair">
      <Field title={'造价 · 持有 '+money.toLocaleString()+' 乐园币'}>{number('cost')}</Field>
      <Field title="施工时间（乐园小时）">{number('hours')}</Field>
      <Field title="建造材料 · 领地仓库"><input className="land-field" list="ld-materials" placeholder="留空不扣材料" value={bp.material||''} onChange={e=>set({material:e.target.value,amount:bp.amount||1})}/></Field>
      {!!bp.material?.trim() && <Field title="材料数量">{number('amount',1)}</Field>}
    </div>}
    <Field title="进化分支 · 用顿号分隔"><input className="land-field" value={directions} placeholder="可自定多个后续方向" onChange={e=>branches(e.target.value)}/></Field>
    <Field title="附加说明"><input className="land-field" value={bp.description||''} onChange={e=>set({description:e.target.value})}/></Field>
    {err && <div role="alert" className="ld-error">{err}</div>}
    <div className="ld-row ld-foot"><span>{draft.original?'只更新档案，不改变等级或建设进度。':costLine(bp)}</span>
      <button className="land-btn primary" type="submit">{draft.original?'保存修改':upgrading?'确认升级':'确认建造'}</button></div>
  </form>;
}

export function LandEditor({proposal, close, imageSettings}:{proposal?:TerritoryProposal; close:(saved?:boolean)=>void; imageSettings:()=>void}) {
  const t=useTerritory();
  const [name,setName]=useState(proposal?.name || t.name);
  const [form,setForm]=useState(proposal?.form || t.form);
  const [appearance,setAppearance]=useState(proposal?.appearance || t.appearance);
  const [ecology,setEcology]=useState(t.ecology);
  const [panorama,setImage]=useState(t.panorama);
  const [backdrop,setBackdrop]=useState(t.backdrop);
  const [busy,working]=useState(false);
  const [warning,warn]=useState('');
  const [naming,waiting]=useState(false);
  const [candidate,suggest]=useState<TerritoryProposal>();
  const [nameError,report]=useState('');
  async function nameIdea() {
    if(naming) return;
    waiting(true);report('');
    try {
      const p=await requestLandPlan(['请为我的领地命名。只要名称和理由，保留已有形态和外观。',form,appearance,ecology].filter(Boolean).join('\n'),undefined,true);
      suggest(p);
    } catch(e){report(e instanceof Error?e.message:'生成失败');}
    finally{waiting(false);}
  }
  async function image(file?:File) {
    if(busy) return;
    const current=captureBackground();
    working(true);warn('');
    try {
      let result:string;
      if(file) {
        if(file.size>12*1024*1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error('请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。');
        result=await new Promise<string>((res,rej)=>{const reader=new FileReader();reader.onload=()=>res(String(reader.result));reader.onerror=()=>rej(Error('无法读取图片'));reader.readAsDataURL(file);});
      } else {
        result=await generateImage(useImageGen.getState().storyService, {label:'领地全景',signal:current.signal,
          prompt:['横幅环境概念画，远景全貌，无文字，无角色，柔和的环境光，丰富的地貌和建筑细节',name,form,appearance,ecology,...t.buildings.map(b=>b.name+' '+b.appearance)].filter(Boolean).join('，')});
      }
      const url=await shrinkDataUrl(result,1600,0.87);
      if(!url.startsWith('data:image/')) throw Error('未获取到可保存的全景图。');
      if(current()) { setImage(url); setBackdrop('custom'); }
    } catch(e) { if(current()) warn(e instanceof Error ? e.message : '无法载入图片。'); }
    finally{working(false);}
  }
  async function save(){
    if (busy || naming) return;
    const current=captureBackground();
    const changed=panorama!==t.panorama;
    if(!current()) {report('正在切换进度，请稍后重试。');return;}
    working(true);
    try {
      if(changed) await saveTerritoryPanorama(panorama);
      if(!current()) return;
      runStateTransaction('领地设定',()=>{
      useTerritory.setState({unlocked:true,name:name.trim(),form:form.trim(),appearance:appearance.trim(),ecology:ecology.trim(),
        panorama,backdrop:resolveBackdrop(backdrop,panorama).key});
      t.recordLog((t.unlocked?'更新':'开辟')+'「'+(name.trim()||'领地')+'」'+(form.trim()?' · '+form.trim():''));
      if(candidate?.name && candidate.name===name.trim()) finishProposal(candidate.id);
      if(proposal) useTerritory.setState(s=>({proposals:s.proposals.flatMap(p=>p.id===proposal.id?
        p.event||p.blueprints.length?[{...p,name:undefined,form:undefined,appearance:undefined}]:[]:[p])}));
      });
      close(true);
    } catch(e) {
      if(!current())return;
      if(changed) await saveTerritoryPanorama(t.panorama).catch(()=>report('全景图库不可用。'));
      report('保存失败，请检查本机存储空间。'+(e instanceof Error?e.message:''));
    } finally {working(false);}
  }
  return <div className="ld-grid">
    <div className="ld-row"><h3>{t.unlocked?'领地设定':'开辟领地'}</h3><button className="land-btn" onClick={()=>close()}>返回</button></div>
    <p className="land-muted">所有设定均可留空。没有命名时显示「领地」，以后可以随时更改。</p>
    <div className="ld-pair">
      <Field title="名称"><input className="land-field" maxLength={90} value={name} placeholder="领地" onChange={e=>setName(e.target.value)}/></Field>
      <Field title="形态"><input className="land-field" value={form} placeholder="自由描述，不限类型" onChange={e=>setForm(e.target.value)}/></Field>
    </div>
    {candidate?.name && <div className="land-box ld-row">
      <div><b>{candidate.name}</b><p className="land-muted">{candidate.summary}</p></div>
      <button className="land-btn" onClick={()=>setName(candidate.name!)}>{candidate.name===name?'已填入':'填入名称'}</button>
    </div>}
    {nameError && <p className="ld-error" role="alert">{nameError}</p>}
    <Field title="外观与空间规则"><textarea rows={3} className="land-field" value={appearance} placeholder="这里看起来是什么样子？建筑如何存在？" onChange={e=>setAppearance(e.target.value)}/></Field>
    <Field title="生态与环境"><textarea rows={2} className="land-field" value={ecology} placeholder="气候、生物、特殊资源或运转方式" onChange={e=>setEcology(e.target.value)}/></Field>
    <details><summary>领地全景图 · {resolveBackdrop(backdrop,panorama).label}</summary>
      <BackdropGallery value={backdrop} change={setBackdrop} panorama={panorama} disabled={busy}/>
      <div className="ld-actions">
        <label className="land-btn">上传图片<input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f) void image(f);}}/></label>
        <button className="land-btn" disabled={busy} onClick={()=>void image()}>{busy?'处理中…':'生成全景图'}</button>
        {panorama && <button className="land-btn" disabled={busy} onClick={()=>{
          if (!confirm('保存设定后将移除我的全景图。只想更换底图时，请直接点选缩略图。确定移除？')) return;
          if (resolveBackdrop(backdrop,panorama).key === 'custom') setBackdrop('default');
          setImage(undefined);
        }}>移除图片</button>}
        <button className="land-btn" onClick={imageSettings}>生图设置</button>
      </div>
      <p className="land-muted">选用底图会保留我的全景图。上传或生成新图会在保存后覆盖原图。生成图片会调用剧情插图接口。</p>
      {warning && <p className="ld-error" role="alert">{warning}</p>}
    </details>
    <div className="ld-row ld-foot">
      <button className="land-btn" disabled={naming} onClick={()=>void nameIdea()}>{naming?'正在命名…':'让 AI 命名'}</button>
      <button className="land-btn primary" disabled={busy||naming} onClick={()=>void save()}>{t.unlocked?'保存设定':'确认开辟'}</button>
    </div>
  </div>;
}
