import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { buildingCap, BUILDING_MAX_LEVEL, useTerritory, type Building } from '../store/territoryStore';
import type { TerritoryProposal } from '../store/territoryTypes';
import { useNpc, hasRealNpcName } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { requestLandPlan } from '../systems/landEvolution';
import { archiveLandEvent, blankPlan, revisePlan } from '../systems/territoryDesign';
import { buildingBusy, tickTerritory, workTime } from '../systems/territoryIndustry';
import { territoryWorkers } from '../systems/territoryStaff';
import { runStateTransaction } from '../systems/stateTransaction';
import { BlueEditor, LandEditor, costLine, type Draft } from './LandDesign';
import TerritoryIndustry from './TerritoryIndustry';
import TerritoryWarehouse from './TerritoryWarehouse';
import { BackdropPage } from './LandBackdrop';
import { originalArt, resolveBackdrop } from '../systems/landBackdrop';
import './TerritoryPanel.css';

const TerritoryManager = lazy(()=>import('./TerritoryManager'));
const ImageGenManager = lazy(()=>import('./ImageGenManager'));
const NpcDetail = lazy(()=>import('./NpcDetail'));
const Settings = lazy(()=>import('./SettingsPanel'));

const tabs=['概况','建筑','成员','生产研究','仓库','纪事'] as const;
type Page=typeof tabs[number] | '领地设定' | '领地底图' | '蓝图' | '提案' | '演化设置' | '生图设置';
const menuIcons = [
  'M3 11 12 3l9 8v10h-6v-7H9v7H3z',
  'M4 20V7l4 3 4-6 4 6 4-3v13zM9 20v-5h6v5',
  'M16 20v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M17 4q6 3 0 7M18 14q4 1 3 6',
  'M8 3h8m-6 0v7L4 20q0 1 1 1h14q1 0 1-1l-6-10V3M7 15h10',
  'M2 8 12 3l10 5v12H2zM6 20V11h12v9M6 15h12',
  'M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2zM5 17h14M9 7h6M9 11h4',
];
function Mark({index}:{index:number}) {
  return <svg aria-hidden width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={menuIcons[index]}/></svg>;
}

function Members() {
  const t=useTerritory();
  const npcs=useNpc(s=>s.npcs);
  const candidates=Object.values(npcs).filter(n=>hasRealNpcName(n)&&!n.isDead&&!n.archived&&!n.frozenAt&&!t.members.some(m=>m.id===n.id));
  const [chosen,select]=useState('');
  const [role,input]=useState('');
  const [view,show]=useState('');
  const workers=territoryWorkers();
  return <div className="ld-grid">
    <div className="ld-row"><h3>领地成员 · {t.members.length}</h3><span className="land-muted">驻守中 {workers.size}</span></div>
    {t.members.map(m=>{
      const npc=npcs[m.id];
      const job=t.industry?.jobs.find(j=>j.workerId===m.id);
      return <div key={m.id} className="land-box ld-row">
        <div><button className="ld-link" disabled={!npc} onClick={()=>show(m.id)}>{npc?.name || m.id}</button>
          <p className="land-muted">{[m.role||npc?.profession,npc?.realm,job?'驻守 · '+job.name:npc?.isDead?'已故':npc?.onScene?'在场':'未分配工作'].filter(Boolean).join(' · ')}</p>
          {m.note&&<p>{m.note}</p>}</div>
        <div className="ld-actions"><button className="land-btn" onClick={()=>{
          const next=prompt('职务',m.role||'');if(next!=null) t.addMember(m.id,{role:next.trim()});
        }}>改职务</button>
        <button className="land-btn" disabled={workers.has(m.id)} onClick={()=>{
          if(confirm('从领地移除「'+(npc?.name||m.id)+'」？人物档案会保留。')) {t.removeMember(m.id);t.recordLog((npc?.name||m.id)+' 离开领地');}
        }}>移除</button></div>
      </div>;
    })}
    <p className="land-muted">在「生产研究」安排驻守。工作中的成员需先召回才能移除。</p>
    {candidates.length?<form className="land-box ld-grid" onSubmit={e=>{
      e.preventDefault();
      const npc=candidates.find(n=>n.id===chosen);
      if(!npc)return;
      t.addMember(npc.id,{role:role.trim()||npc.profession});t.recordLog(npc.name+' 加入领地');select('');input('');
    }}><div className="ld-pair">
      <select aria-label="选择成员" required className="land-field" value={chosen} onChange={e=>select(e.target.value)}>
        <option value="">选择已建档人物</option>{candidates.map(n=><option key={n.id} value={n.id}>{n.name} · {n.profession||n.id}</option>)}
      </select>
      <input className="land-field" value={role} placeholder="职务（可选）" onChange={e=>input(e.target.value)}/>
    </div><div><button className="land-btn primary" disabled={!chosen}>添加成员</button></div></form>:<p className="land-muted">没有其他可添加的人物。</p>}
    {npcs[view] && <NpcDetail npc={npcs[view]} list={Object.values(npcs)} onSelect={show} onClose={()=>show('')}/>}
  </div>;
}

type Props={onClose:()=>void};
export default function TerritoryPanel({onClose}:Props) {
  const t=useTerritory();
  const profile=usePlayer(s=>s.profile);
  const skills=useCharacters(s=>s.characters.B1);
  const clock=useMisc(s=>s.paradiseTime);
  const money=useItems(s=>s.currency.乐园币);
  const [page,route]=useState<Page>('概况');
  const [draft,edit]=useState<Draft>({plan:blankPlan()});
  const [choice,choose]=useState<TerritoryProposal>();
  const [wish,input]=useState('');
  const [upgrade,target]=useState<Building>();
  const [busy,setBusy]=useState(false);
  const [message,status]=useState('');
  const [error,fail]=useState('');
  const [config,configure]=useState(false);
  const scroll=useRef<HTMLDivElement>(null);
  const jobs=t.industry?.jobs??[];
  const reserved=jobs.filter(j=>j.kind==='施工').length;
  const count=t.buildings.length+reserved;
  const cap=buildingCap(t.level);
  const unbuilt=!t.unlocked;
  const name=t.name || '领地';
  const planner=page==='提案';
  const go=(next:Page)=>{
    route(next);fail('');status('');
    if(next!=='提案') target(undefined);
    if(next!=='领地设定') choose(undefined);
    if(scroll.current) scroll.current.scrollTop=0;
  };
  useEffect(()=>{try{tickTerritory();}catch(e){fail(String(e));}},[]);
  function design(p?:TerritoryProposal){choose(p);go('领地设定');}
  function draw(d:Draft){edit(d);go('蓝图');}
  function plan(text='',b?:Building){input(text);target(b);go('提案');}
  async function generate(){
    if(busy)return;
    setBusy(true);fail('');status('');
    try{
      await requestLandPlan(wish,upgrade?.id);
      status('新提案已放在列表首位，请核对后再采用。');
    } catch(e){if(!(e instanceof Error&&e.name==='AbortError')) fail(e instanceof Error?e.message:'未生成提案。');}
    finally{setBusy(false);}
  }
  function demolish(b:Building){
    if(buildingBusy(b.id)||!confirm('拆除「'+b.name+'」并移除对应效果？不会返还建设消耗。')) return;
    runStateTransaction('领地拆除',()=>{t.removeBuilding(b.name);t.recordLog('拆除「'+b.name+'」');});
  }
  const header=<header className="ld-top">
    <div className="ld-title"><svg width="26" height="28" viewBox="0 0 30 32" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <path d="M15 1 28 8v15l-13 8-13-8V8zM15 5v19m-7-7 7-10 7 10M5 21l10-6 10 6M10 24l5 3 5-3"/></svg>
      <h2>领地</h2>{!unbuilt&&<small>Lv. {t.level}</small>}</div>
    <div className="ld-actions">
      <button className="ld-switch" onClick={()=>go(page==='演化设置'?'概况':'演化设置')}><i className={t.settings.enabled?'on':''}/>{page==='演化设置'?'返回领地':'演化设置'}</button>
      <button className="ld-close" aria-label="关闭领地" onClick={onClose}>×</button>
    </div>
  </header>;
  const art=resolveBackdrop(t.backdrop,t.panorama);
  const banner=<section className="ld-banner">
    <img key={art.key} src={art.src} alt="" onError={e=>{
      if (e.currentTarget.getAttribute('src') !== originalArt.src) e.currentTarget.src=originalArt.src;
    }}/>
    <button type="button" className="ld-change-art" onClick={()=>go('领地底图')}>
      <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 6"/>
      </svg>更换底图
    </button>
    <div><p>{unbuilt?'个人空间 · 可自由开辟':t.form || '个人空间 · 跨世界保留'}</p>
      <h1>{name}</h1>
      {!unbuilt&&<div className="ld-progress"><span>建设进度</span><b>{t.buildProgress} / 100</b><i><em style={{width:Math.max(0,Math.min(100,t.buildProgress))+'%'}}/></i></div>}
      <div className="ld-actions">
        <button className="land-btn primary" onClick={()=>design()}>{unbuilt?'开辟领地':t.name?'编辑领地':'命名与设定'}</button>
        {unbuilt || !t.name ? <button className="land-btn" onClick={()=>plan('请为我的领地命名，给出与我的职业及经历有关的名字和理由。暂不规划建筑。')}>AI 命名</button> :
          <button className="land-btn" onClick={()=>plan()}>AI 规划</button>}
      </div>
    </div>
  </section>;
  const overview=<div className="ld-grid">
    {banner}
    {unbuilt?<p className="land-muted">开辟后可自由建设、安排成员和管理物资。名称和形态可以以后再定。</p>:<>
      <div className="ld-stats">{([
        ['建筑',count+' / '+cap],['成员',t.members.length+' 人'],['生产研究',jobs.length+' 项'],['仓库',t.storageItems.length+' 组']
      ] as const).map(([key,value])=><button key={key} onClick={()=>go(key)}><span>{key}</span><b>{value}</b></button>)}</div>
      <div className="ld-row"><h3>领地事务</h3><span className="land-muted">{clock||'乐园时间待同步'} · {money.toLocaleString()} 乐园币</span></div>
      {t.industry?.lastReport && <p className="ld-note">{t.industry.lastReport}</p>}
      {jobs.slice(0,3).map(j=><button className="ld-job" key={j.id} onClick={()=>go('生产研究')}><span>{j.kind} · {j.name}</span><span>剩余 {workTime(j.remaining)} ›</span></button>)}
      <div className="ld-actions">
        <button className="land-btn primary" onClick={()=>draw({plan:blankPlan()})}>＋ 自由建设</button>
        <button className="land-btn" onClick={()=>plan()}>规划建筑</button>
        <button className="land-btn" onClick={()=>go('生产研究')}>安排工作</button>
      </div>
    </>}
    {!!t.proposals.length && <button className="ld-job" onClick={()=>plan()}><span>待确认提案 · {t.proposals[0].summary}</span><b>{t.proposals.length} ›</b></button>}
    {!!t.logs.length && <button className="ld-job" onClick={()=>go('纪事')}><span>最近动态 · {t.logs[0].text}</span><span>纪事 ›</span></button>}
    {!unbuilt && (t.appearance||t.ecology||t.passiveOutput)&&<div className="land-box ld-grid">
      {t.appearance&&<p>{t.appearance}</p>}{t.ecology&&<p>生态 · {t.ecology}</p>}{t.passiveOutput&&<p>产出记录 · {t.passiveOutput}</p>}
    </div>}
    {!unbuilt&&!!t.effects.length&&<details><summary>领地效果 · {t.effects.length}</summary>
      {t.effects.map(e=><div key={e.name} className="ld-row"><div><b>{e.name}</b> {e.source}<p className="land-muted">{e.desc}</p></div>
        <button className="land-btn" onClick={()=>{if(confirm('删除「'+e.name+'」？')) t.removeEffect(e.name);}}>删除</button></div>)}
      <button className="land-btn" onClick={()=>{if(confirm('清空所有领地效果记录？'))t.clearEffects();}}>清空效果记录</button>
    </details>}
  </div>;
  const buildings=<div className="ld-grid">
    <div className="ld-row"><h3>建筑 · {count} / {cap}</h3>
      <div className="ld-actions"><button className="land-btn" onClick={()=>plan()}>AI 规划</button>
      <button className="land-btn primary" onClick={()=>draw({plan:blankPlan()})}>＋ 自由建设</button></div></div>
    {reserved>0&&<button className="ld-job" onClick={()=>go('生产研究')}><span>正在施工</span>{reserved} 项 ›</button>}
    {!t.buildings.length&&<p className="land-muted">每座建筑都可以自行设计。建造或升级完成后，建设进度增加 25，领地升级后可多建一座。</p>}
    <div className="ld-cards">
      {t.buildings.map(b=>{
        const busy=buildingBusy(b.id);
        const canRaise=b.level<BUILDING_MAX_LEVEL&&!busy;
        return <article key={b.id} className="land-box ld-grid">
          <div className="ld-row"><h3>{b.name}</h3><small>{b.plan?.kind||'自定义'} · Lv.{b.level}</small></div>
          {b.effect&&<p>{b.effect}</p>}
          {b.plan?.output&&<p className="land-muted">{b.plan.input?b.plan.input+' → ':''}{b.plan.output} · {b.plan.cycle} 小时</p>}
          {(b.appearance||b.description)&&<details><summary>建筑详情</summary><p>{[b.appearance,b.description].filter(Boolean).join(' · ')}</p></details>}
          {canRaise && !!b.plan?.branches?.length&&<details><summary>选择进化分支</summary><div className="ld-actions">{b.plan.branches.map(branch=>
            <button className="land-btn" key={branch} onClick={()=>draw({plan:revisePlan(b,true,branch)})}>{branch}</button>)}</div></details>}
          <div className="ld-actions">
            {busy&&<button className="land-btn" onClick={()=>go('生产研究')}>查看进度</button>}
            {canRaise&&<><button className="land-btn" onClick={()=>draw({plan:revisePlan(b,true)})}>升级</button>
              <button className="land-btn" onClick={()=>plan('请结合我的现有技能与材料，设计「'+b.name+'」的不同升级路线。',b)}>AI 进化</button></>}
            <button className="land-btn" disabled={busy} onClick={()=>draw({original:b,plan:revisePlan(b,false)})}>编辑</button>
            <button className="land-btn ld-danger" disabled={busy} onClick={()=>demolish(b)}>拆除</button>
          </div>
        </article>;
      })}
    </div>
  </div>;
  const inbox=<div className="ld-grid">
    <div className="ld-row"><h3>{upgrade?'进化 · '+upgrade.name:'领地规划'}</h3><button className="land-btn" onClick={()=>go('概况')}>返回概况</button></div>
    <p className="land-muted">{[profile.profession,...(skills?.skills||[]).slice(0,3).map(s=>s.name),...(skills?.subProfessions||[]).map(s=>s.name)].filter(Boolean).join(' · ')||'可参考现有专长、成员与库存。'}</p>
    <textarea className="land-field" rows={3} value={wish} onChange={e=>input(e.target.value)} placeholder="描述你想要的建筑、用途或命名偏好。留空可由 AI 根据角色经历推荐。"/>
    <div className="ld-row"><p className="land-muted">消耗已配置的模型额度。采纳前不会扣除物资。</p>
      <button className="land-btn primary" disabled={busy} onClick={()=>void generate()}>{busy?'规划中…':'生成提案'}</button></div>
    <h3>待确认 · {t.proposals.length}</h3>
    {t.proposals.map(p=><section className="land-box ld-grid" key={p.id}>
      <div className="ld-row"><b>{p.summary}</b><small>第 {p.turn} 回合</small></div>
      {p.event&&<p>{p.event}</p>}
      {(p.name||p.form||p.appearance)&&<div><p>{[p.name,p.form,p.appearance].filter(Boolean).join(' · ')}</p>
        <button className="land-btn" onClick={()=>design(p)}>预览领地设定</button></div>}
      {p.blueprints.map((bp,index)=><div className="ld-offer" key={index}>
        <div className="ld-row"><strong>{bp.name} · {bp.kind}</strong><span>{costLine(bp)}</span></div>
        <p>{bp.effect}</p>{bp.reason&&<p className="land-muted">{bp.reason}</p>}
        <div className="ld-actions"><button className="land-btn" onClick={()=>unbuilt?design(p):draw({plan:bp,source:{id:p.id,index,original:bp}})}>{unbuilt?'先开辟领地':'查看与调整蓝图'}</button></div>
      </div>)}
      <div className="ld-actions">{(p.event||!p.blueprints.length)&&<button className="land-btn" onClick={()=>archiveLandEvent(p,true)}>记入纪事</button>}
        {p.event&&<button className="land-btn" onClick={()=>plan('根据这件领地事务设计处理方案。'+p.event)}>继续规划</button>}
        <button className="land-btn ld-danger" onClick={()=>{if(confirm('忽略这份提案及其剩余蓝图？')) archiveLandEvent(p,false);}}>忽略提案</button></div>
    </section>)}
  </div>;
  const content=page==='概况'?overview:page==='建筑'?buildings:page==='成员'?<Members/>:
    page==='生产研究'?<TerritoryIndustry/>:page==='仓库'?<TerritoryWarehouse design={material=>draw({plan:{...blankPlan(),material,amount:1}})}
      plan={material=>plan('请根据领地仓库的「'+material+'」和我的实际能力，提出以该物品作为建材或图纸的建筑方案。仅规划，待我确认。')}/>:
    page==='演化设置'?<div className="ld-grid"><div className="ld-row"><button className="land-btn" onClick={()=>configure(true)}>综合 API 设置</button>
      <button className="land-btn" onClick={()=>go('生图设置')}>生图设置</button></div><TerritoryManager/></div>:
    page==='领地底图'?<BackdropPage close={()=>go('概况')}/>:
    page==='提案'?inbox:page==='领地设定'?<LandEditor proposal={choice} close={saved=>go(saved&&choice?.blueprints.length?'提案':'概况')} imageSettings={()=>go('生图设置')}/>:
    page==='生图设置'?<div><button className="land-btn" onClick={()=>design()}>返回领地设定</button><ImageGenManager/></div>:
    page==='蓝图'?<BlueEditor draft={draft} cancel={()=>go(draft.source?'提案':'建筑')} done={(bp,editing)=>{
      go(!editing&&bp.hours?'生产研究':'建筑');status('「'+bp.name+'」'+(editing?'已保存':bp.hours?'已开工':bp.upgradeId?'已升级':'已建成'));
    }}/>:<div className="ld-grid">
      <div className="ld-row"><h3>领地纪事</h3><button className="land-btn" onClick={()=>plan()}>待确认提案 · {t.proposals.length}</button></div>
      {!t.logs.length&&<p className="land-muted">建造、生产、回归报告和采纳的事务会记录在这里。</p>}
      {t.logs.map((log,i)=><div className="ld-entry" key={i}><time>{log.time}</time><p>{log.text}</p></div>)}
    </div>;
  return <div className="ld-veil" onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section className="ld-window" role="dialog" aria-modal="true" aria-label="领地">
      {header}
      <nav className="ld-nav">{tabs.map((label,i)=><button disabled={unbuilt&&i>0&&i<5} className={page===label||label==='建筑'&&page==='蓝图'?'active':''} key={label} onClick={()=>go(label)}>
        <Mark index={i}/>{label}
      </button>)}
      <button className={planner?'active':''} onClick={()=>plan()}><span>✧</span>提案{t.proposals.length?' '+t.proposals.length:''}</button></nav>
      <div className="ld-body" ref={scroll}>
        {error&&<p role="alert" className="ld-error">{error} <button className="ld-link" onClick={()=>go('演化设置')}>查看设置</button></p>}
        {message&&<p role="status" className="ld-note">{message}</p>}
        <Suspense fallback={<p className="land-muted">正在打开…</p>}>{content}</Suspense>
      </div>
    </section>
    {config&&<div className="ld-config"><Suspense fallback={null}><Settings variableMode={{busy:false,forNewGame:false}} onClose={()=>configure(false)} initialPage="general" onOpenSaveLoad={()=>configure(false)}/></Suspense></div>}
  </div>;
}
