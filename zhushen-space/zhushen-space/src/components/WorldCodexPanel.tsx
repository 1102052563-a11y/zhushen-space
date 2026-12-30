import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SheetHeading } from './PanelChrome';
import { AtlasEmpty } from './AtlasViews';
import GameGlyph from './GameGlyph';
import WorldCover from './WorldCover';
import WorldCodexShelf from './WorldCodexShelf';
import WorldCodexEntry from './WorldCodexEntry';
import { ArticleEditor, ResearchPanel, labels, running, tabs, useResearch } from './WorldCodexResearch';
import { useWorldCodex, blankJournal, type Journal } from '../store/worldCodexStore';
import { useCodexLibrary, DEFAULT_EDITION, editionKey, modes, versioned, type Article, type ReadingMode } from '../store/codexLibraryStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useMisc } from '../store/miscStore';
import { useCodexContext, visibleCodexEntries, type CodexEntry } from '../systems/worldCodexContext';
import { readCodexSection, searchCodex } from '../systems/codexReader';
import { focusCodexTarget } from '../systems/codexFocus';
import { openSettingsPage } from '../systems/navBus';
import type { PanelId } from '../systems/panelNavigation';
import { CODEX_MODULES } from '../worldCodexModules';
import './AtlasViews.css';
import './WorldCodexPanel.css';

const Graph = lazy(()=>import('./RelationGraph'));
type Props = { onClose:()=>void; navigate:(panel:PanelId,id?:string)=>void };
const empty = blankJournal();
const push = (list:string[],value:string,limit=24) => [value,...list.filter(v=>v!==value)].slice(0,limit);
const tags = (e:CodexEntry) => [e.category,e.faction,e.stage,e.change,...e.tags||[]].filter((t):t is string=>!!t);
const sources = (entries:CodexEntry[]) => entries.filter(e=>e.id.startsWith('lib/')||e.id.startsWith('ai:'));
const runSections:Record<string,string>={'人物':'canon_characters_bio','人物结局':'canon_characters_bio','势力':'factions','物品':'unique_assets','世界事件':'key_plot_points','关键事件':'key_plot_points','已探索地点':'world_summary'};

export default function WorldCodexPanel(props:Props) {
  const enabled=useWorldCodex(s=>s.enabled);
  const active=useWorldRecord(s=>s.activeId);
  const world=useMisc(s=>s.worldName);
  const settings=()=>{props.onClose();openSettingsPage('codex-manager');};
  return <div data-sheet-veil="" className="wc-veil" onClick={e=>{if(e.currentTarget===e.target)props.onClose();}}>
    <div data-sheet="WorldCodex" className="atlas-view atlas-worldCodex wc-shell" role="dialog" aria-modal="true" aria-label="世界百科">
      <SheetHeading id="worldCodex" name="世界百科" subtitle="仅供阅读 · 不写入正文" onClose={props.onClose}>
        <button aria-label="世界百科设置" onClick={settings}><GameGlyph name="tools" /></button>
      </SheetHeading>
      {enabled?<BookBrowser key={JSON.stringify([active,world])} {...props} active={active || world}/>
        :<AtlasEmpty id="worldCodex" title="世界百科已关闭" action={<button onClick={settings}>设置世界百科</button>}>已保存的资料仍可在开启后查阅。</AtlasEmpty>}
    </div>
  </div>;
}

function BookBrowser({active,...props}:Props & {active:string}) {
  const [visitId,visit]=useState<string>();
  const [direct,setDirect]=useState<{name:string;edition:string}>();
  const [shelf,showShelf]=useState(false);
  const liveName=useMisc(s=>s.worldName);
  const bindingKey=JSON.stringify(visitId ? [visitId] : [active,liveName]);
  const saved=useWorldCodex(s=>s.bindings[bindingKey]);
  const bind=useWorldCodex(s=>s.bind);
  const picked=direct||saved;
  const ctx=useCodexContext(visitId,picked?.name);
  const edition=picked?.edition || DEFAULT_EDITION;
  const book=editionKey(ctx.workName,edition);
  const scope=JSON.stringify([ctx.recordId||ctx.worldName,book]);
  const atHome=ctx.home&&!ctx.workName;
  const choose=(name:string,version:string,remember:boolean)=>{
    if(remember)bind(bindingKey,name,version);
    setDirect({name,edition:version});showShelf(false);
  };
  const goVisit=(id?:string)=>{
    visit(id);setDirect(undefined);showShelf(false);
    if(!id&&saved)bind(bindingKey,'',DEFAULT_EDITION);
  };
  if(atHome||shelf) return <div className="wc-scroll">
    {!atHome && <button className="wc-return" onClick={()=>showShelf(false)}><GameGlyph name="back"/>返回《{ctx.workName}》</button>}
    <WorldCodexShelf ctx={ctx} edition={edition} visit={goVisit} choose={choose} />
  </div>;
  return <ReadingRoom key={scope} {...props} ctx={ctx} edition={edition} scope={scope}
    shelf={()=>showShelf(true)} back={(!ctx.related||!ctx.current||picked?.name)?()=>goVisit():undefined} explicit={!!picked?.name} />;
}

type RoomProps=Props & {ctx:ReturnType<typeof useCodexContext>;edition:string;scope:string;shelf:()=>void;back?():void;explicit:boolean};
function ReadingRoom({ctx,edition,scope,navigate,onClose,shelf,back,explicit}:RoomProps) {
  const journal=useWorldCodex(s=>s.journals[scope]||empty);
  const edit=useWorldCodex(s=>s.edit);
  const patch=(p:Partial<Journal>)=>edit(scope,()=>p);
  const {mode,prefs,save}=useCodexLibrary();
  const {workName,anchor,entries,loading}=ctx;
  const research=useResearch(workName,edition,scope,anchor);
  const original=ctx.kind!=='canon'&&!explicit;
  const book=original?undefined:research.book;
  const [drawer,show]=useState<'research'|'edit'|'read'>('read');
  const [seed,prepare]=useState<{query:string;chapter?:boolean}>();
  const [revision,revise]=useState<{key:string;title:string;article?:Article;local:boolean}>();
  const [graph,setGraph]=useState(false);
  const [tab,setTab]=useState(journal.page);
  const [query,setQuery]=useState(mode==='full'?journal.query||'':'');
  const [filter,setFilter]=useState(mode==='full'?journal.filter||'':'');
  const [selected,select]=useState(journal.last);
  const [pinned,pin]=useState<string>();
  const [reveal,setReveal]=useState<string[]>([]);
  const [anchorDraft,setAnchor]=useState('');
  const [showHistory,history]=useState(false);
  const pane=useRef<HTMLDivElement>(null);
  const savedScroll=useRef(journal.scroll);
  const backScroll=useRef(0);
  const restore=useRef(true);
  const canAI=!original && !!workName && !loading;
  const isFull=mode==='full';
  const module=CODEX_MODULES.find(m=>m.key===tab);
  const section=book?.sections[tab];
  const hasRun=ctx.related;
  const inProgress=research.localJobs.filter(running);
  const activeJob=research.localJobs.find(j=>j.task.key===tab);
  const location=ctx.related?ctx.region:'';
  const notes=useMemo(()=>Object.entries(journal.notes).sort(([,a],[,b])=>b.updatedAt-a.updatedAt).map(([id,n]):CodexEntry=>({
    id,key:'notes',title:n.title||'补充词条',body:n.content,source:n.author==='player'?'玩家补充':n.sources?.length?'AI 整理 · 附检索来源':'AI 整理 · 未联网核实',
    sensitive:true,category:n.author==='player'?'笔记':'考据',
  })),[journal.notes]);
  const index=useMemo(()=>{
    const local=edition===DEFAULT_EDITION?entries:entries.filter(e=>!e.id.startsWith('lib/'));
    const articles=Object.entries(book?.sections||{}).flatMap(([key,s])=>readCodexSection(key,s,local));
    const all=[...articles,...local,...notes];
    const mark=all.find(e=>e.id===journal.through);
    const visible=new Set(visibleCodexEntries(all,mode,mark?.id).map(e=>e.id));
    const allowed=all.filter(e=>visible.has(e.id) || (mode==='manual'&&reveal.includes(e.id)));
    return {all,visible:allowed,hidden:all.filter(e=>!visible.has(e.id)&&!reveal.includes(e.id))};
  },[entries,edition,book,notes,mode,reveal,journal.through]);
  const allowed=index.visible;
  const selectedEntry=allowed.find(e=>e.id===selected);
  const inTab=useCallback((e:CodexEntry,key:string)=>e.key===key || (e.key==='run'&&(
    (original || !isFull) && runSections[e.category||'']===key
  )) || (key==='run'&&!!(journal.marks?.[e.id]||e.comparison&&e.key==='key_plot_points')),[isFull,original,journal.marks]);
  const list=useMemo(()=>{
    if(query.trim())return searchCodex(allowed,query);
    if(tab==='recent'||tab==='stars')return journal[tab].map(id=>allowed.find(e=>e.id===id)).filter((e):e is CodexEntry=>!!e);
    const matching=allowed.filter(e=>inTab(e,tab));
    if(pinned&&tab==='notes')matching.sort((a,b)=>Number(b.id===pinned)-Number(a.id===pinned));
    return matching;
  },[allowed,journal,tab,query,pinned,inTab]);
  const filtering=[...new Set(list.flatMap(tags))].filter(t=>t.length<38);
  const activeFilter=filtering.includes(filter)?filter:'';
  const results=activeFilter?list.filter(e=>tags(e).includes(activeFilter)):list;
  const hidden=mode==='manual'&&!query?index.hidden.filter(e=>e.key===tab):[];
  const entriesByTab=(key:string)=>allowed.filter(e=>inTab(e,key)).length;
  useLayoutEffect(()=>{
    if(loading||!pane.current||!restore.current)return;
    pane.current.scrollTop=savedScroll.current;
    restore.current=false;
  },[loading,selectedEntry,tab,drawer,query]);
  useLayoutEffect(()=>()=>{
    edit(scope,()=>({scroll:savedScroll.current}));
  },[scope,edit]);
  function top(scroll=0){
    savedScroll.current=scroll;
    if(pane.current)pane.current.scrollTop=scroll;
    restore.current=true;
  }
  function go(key:string, focus?:string){
    pin(focus);
    top();select(undefined);setTab(key);show('read');setQuery('');setFilter('');history(false);
    patch({page:key,last:undefined,query:'',filter:'',scroll:0});
  }
  function open(p:PanelId|'story',id=''){
    focusCodexTarget(p,id);
    if(p==='story')onClose();else navigate(p,id);
  }
  function remember(text:string){
    if(text.trim())edit(scope,j=>({searches:push(j.searches,text.trim(),10)}));
  }
  function search(text:string){
    select(undefined);setQuery(text);setFilter('');show('read');top();
    if(text.trim())history(false);
  }
  function showEntry(id:string){
    if(!selectedEntry)backScroll.current=pane.current?.scrollTop||0;
    top();select(id);history(false);remember(query);
    edit(scope,j=>({recent:push(j.recent,id),last:id,query,filter,page:tab,scroll:0}));
  }
  function ask(q='',chapter=false){
    if(!canAI){shelf();return;}
    prepare({query:q,chapter});show('research');top();
  }
  function write(key:string,title:string,article?:Article,local=false){
    revise({key,title,article,local});show('edit');top();
  }
  function commit(article:Article){
    if(!revision)return;
    const {key,local}=revision;
    for(const job of inProgress) if(local?job.task.id===key:job.task.key===key)research.cancel(job.task.id);
    if(local){
      edit(scope,j=>({notes:{...j.notes,[key]:versioned({...article,title:article.title||revision.title},j.notes[key])}}));
      go('notes');
    } else {
      save({ipName:workName,edition,sections:{[key]:article}});
      go(key);
    }
  }
  const sourceArticle=selectedEntry?.key==='notes'?journal.notes[selectedEntry.id]:selectedEntry?.id.startsWith('ai:')?book?.sections[selectedEntry.key]:undefined;
  const goBack=()=>{top(backScroll.current);select(undefined);patch({last:undefined});};
  const label=ctx.kind==='chaos'?'混沌世界':ctx.kind==='original'?'本局世界':ctx.current?'当前世界':'作品档案';
  const readMode=(v:ReadingMode)=>{
    prefs({mode:v});setReveal([]);go(tab);
  };
  const side=<nav aria-label="百科目录">{tabs.map((k,i)=>
    <button key={k} aria-pressed={tab===k&&drawer==='read'&&!query} onClick={()=>go(k)}>
      <span>{labels[k]}</span><small>{i<8?entriesByTab(k):k==='notes'?entriesByTab(k):''}</small>
    </button>)}</nav>;
  return <>
    <div className="wc-toolbar">
      <div className="wc-find"><GameGlyph name="compass" />
        <input type="search" aria-label="搜索全部资料" value={query} placeholder="搜索本世界的人物、别名、物品…" maxLength={120}
          onFocus={()=>history(!query&&isFull)} onKeyDown={e=>{if(e.key==='Enter'){remember(query);history(false);}}}
          onChange={e=>search(e.target.value)}/>
      </div>
      <select aria-label="剧透范围" value={mode} onChange={e=>readMode(e.target.value as ReadingMode)}>
        {Object.entries(modes).map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select>
      <button onClick={shelf}><GameGlyph name="book" />书架</button>
    </div>
    {showHistory&&journal.searches.length>0&&isFull&&<div className="wc-history wc-row">{journal.searches.map(s=>
      <button key={s} onClick={()=>search(s)}>{s}</button>)}<button onClick={()=>{history(false);patch({searches:[]});}}>清空历史</button>
      <button onClick={()=>history(false)}>收起</button></div>}
    <div className="wc-flex">
      {side}
      <div className="wc-scroll" ref={pane} onScroll={e=>{if(drawer==='read'&&!restore.current)savedScroll.current=e.currentTarget.scrollTop;}}>
        {drawer==='edit'&&revision?<ArticleEditor title={revision.title} article={revision.article} close={()=>show('read')} commit={commit}/>:
        drawer==='research'?<>
          <button className="wc-return" onClick={()=>show('read')}>‹ 返回阅读</button>
          <ResearchPanel research={research} anchor={anchor} go={go} seed={seed} references={sources(results)} />
          {!isFull&&<p className="wc-hint">为防剧透，生成结果仅在「完整先知」或「自由展开」中可读。</p>}
        </>:selectedEntry?<WorldCodexEntry key={selectedEntry.id} entry={selectedEntry} all={allowed} work={workName}
          article={sourceArticle} journal={journal} hasRun={ctx.current&&hasRun} open={open} ask={ask} follow={showEntry} goBack={goBack}
          toggleStar={()=>edit(scope,j=>({stars:j.stars.includes(selectedEntry.id)?j.stars.filter(k=>k!==selectedEntry.id):[selectedEntry.id,...j.stars]}))}
          update={patch}
          editNote={sourceArticle&&isFull?()=>write(selectedEntry.key==='notes'?selectedEntry.id:selectedEntry.key,
            selectedEntry.key==='notes'?selectedEntry.title:labels[selectedEntry.key]+' · 整栏修订',sourceArticle,selectedEntry.key==='notes'):undefined}
          remove={selectedEntry.key==='notes'?()=>{if(confirm('删除这条随档笔记和历史版本？')){
            edit(scope,j=>{const next={...j.notes};delete next[selectedEntry.id];return {notes:next,stars:j.stars.filter(id=>id!==selectedEntry.id),recent:j.recent.filter(id=>id!==selectedEntry.id)};});goBack();
          }}:undefined} />
        :<>
          {!query&&tab!=='world_summary'&&<div className="wc-line wc-compact">
            <strong>{workName}　<small>{edition}</small></strong>
            {back&&<button onClick={back}>返回当前</button>}
            {canAI&&<button className="wc-main" onClick={()=>ask()}>{inProgress.length?'进度 · '+inProgress.length:'深入考据'}</button>}
          </div>}
          {!query&&tab==='world_summary'&&<div className="wc-hero">
            {!original&&<WorldCover key={workName} name={ctx.detailName||workName}/>}
            <div>
              <small>{label}　/　{original?'探索记录':edition}{ctx.phase?'　·　路线阶段 '+ctx.phase:''}</small>
              <h2>{workName}</h2>
              {location&&<p>{location}</p>}
              {anchor&&<details className="wc-anchor"><summary>切入点　{anchor.slice(0,34)}{anchor.length>34?'…':''}</summary>{anchor}</details>}
              <div className="wc-row">
                {back&&<button onClick={back}>返回当前</button>}
                <button onClick={shelf}>切换作品与版本</button>
                {canAI&&<button className="wc-main" onClick={()=>ask()}>{inProgress.length?'进度 · '+inProgress.length:'深入考据'}</button>}
              </div>
            </div>
          </div>}
          {!!ctx.notice&&!query&&(tab==='world_summary'||tab==='key_plot_points')&&<p className="wc-hint">{ctx.notice}</p>}
          {edition!==DEFAULT_EDITION&&!query&&<p className="wc-hint">已锁定作品版本，未混入其它版本的资料库正文。</p>}
          {original&&!loading&&<div className="wc-row"><button onClick={()=>go('run')}>本局已知记录 · {entriesByTab('run')}</button>
            <button onClick={shelf}>指定原著</button></div>}
          {!query&&tab==='world_summary'&&<>
            <details className="wc-shortcuts">
              <summary>本地速查 · {allowed.length} 条可读　{Object.keys(book?.sections||{}).length}/7 栏　更多入口</summary>
              <div className="wc-row">
                <button onClick={()=>go('stars')}>收藏</button><button onClick={()=>go('recent')}>最近阅读</button>
                {hasRun&&<><button onClick={()=>go('run')}>本局对照</button>
                  {ctx.current&&<button onClick={()=>setGraph(true)}>关系图谱</button>}
                  <button onClick={()=>open('worldRecord',ctx.recordId)}>世界记录</button></>}
                <button onClick={()=>open('wiki')}>原著 WIKI</button>
              </div>
            </details>
          </>}
          {query&&<div className="wc-line"><h3>全栏搜索 · {list.length}</h3>
            <div className="wc-row">{canAI&&<button onClick={()=>{remember(query);ask(query);}}>用 AI 追问</button>}
            <button onClick={()=>search('')}>清除搜索</button></div></div>}
          {!query&&<div className="wc-line">
            <h3>{labels[tab]} <small>{list.length}</small></h3>
            {module&&canAI&&<div className="wc-row">
              {section&&isFull&&<button onClick={()=>write(tab,labels[tab]+' · 整栏修订',section)}>修订与历史</button>}
              <button disabled={running(activeJob)} onClick={()=>{
                if(section&&!confirm('重新考据本栏？生成成功后会保留上一版。'))return;
                research.request([tab]);ask();
              }}>{running(activeJob)?'生成中…':section?'重新考据本栏':'仅生成本栏'}</button></div>}
            {tab==='notes'&&<button onClick={()=>{const title=prompt('补充词条标题')?.trim();if(title)write('memo:'+Date.now(),title,undefined,true);}}>新建笔记</button>}
          </div>}
          {!query&&tab==='key_plot_points'&&canAI&&<div className="wc-row">
            <input aria-label="篇章名" placeholder="输入想展开的篇章名" value={anchorDraft} onChange={e=>setAnchor(e.target.value)} />
            <button onClick={()=>ask(anchorDraft,true)}>分篇查询</button></div>}
          {filtering.length>1 && (tab!=='world_summary'||query||list.length>6) && <div className="wc-row wc-filters"><select aria-label="筛选分类" value={activeFilter}
            onChange={e=>{setFilter(e.target.value);patch({filter:e.target.value});}}>
            <option value="">全部分类 · {list.length}</option>{filtering.map(f=><option value={f} key={f}>{f}</option>)}
          </select>{activeFilter&&<small>{results.length} 条</small>}</div>}
          {loading&&<p role="status" className="wc-hint">正在读取本地资料…</p>}
          {!loading&&!results.length&&!hidden.length&&<div className="wc-empty">
            <h4>{query?'没有匹配的可见词条':tab==='stars'?'尚未收藏词条':tab==='recent'?'暂无阅读记录':!isFull?'当前剧透范围内暂无可读资料':'这一栏暂无资料'}</h4>
            <p>{!isFull?'可切换到自由展开，逐条查看未确认时点的内容。':original?'可以查阅本局记录或手动指定作品。':'打开词条可收藏、查看来源或继续查询。'}</p>
          </div>}
          <div className={tab==='key_plot_points'&&!query?'wc-timeline':'wc-list'}>
            {results.map(e=><button key={e.id} className="wc-card" data-current={e.stage==='当前阶段'} onClick={()=>showEntry(e.id)}>
              <small>{e.stage&&e.stage!==e.title?e.stage+'　·　':''}{e.source}{query?'　/　'+labels[e.key]:''}</small>
              <strong>{journal.stars.includes(e.id)?'★ ':''}{e.title}</strong>
              <span>{e.body.replace(/[#*]/g,'').slice(0,130)}</span>
              {(journal.marks?.[e.id]||e.comparison||e.change)&&<em>{journal.marks?.[e.id]?.state||e.change||'有本局对照'}</em>}
            </button>)}
            {hidden.map((e,i)=><button className="wc-card" key={e.id} onClick={()=>{setReveal(prev=>[...prev,e.id]);showEntry(e.id);}}>查看隐藏词条 {i+1}　·　含剧透</button>)}
          </div>
        </>}
      </div>
    </div>
    {graph&&<Suspense fallback={null}><Graph onClose={()=>setGraph(false)} onSelect={id=>open('npc',id)} /></Suspense>}
  </>;
}
