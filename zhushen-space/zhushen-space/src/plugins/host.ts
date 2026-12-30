import { bundled, manage, readPackage, requireId, versions } from './packages';
import { flushPluginStorage, loadPluginState, pluginPrefix as prefix, savePluginState } from './pluginStorage';
import type { PluginGameSnapshot } from '../platform/pluginGame';
import { createMetheusBridge } from './metheusBridge';
import { setMetheusActive } from './metheusRegex';

export interface PluginInfo {
  id:string; name:string; version:string; builtin:boolean; enabled:boolean;
  state:'inactive'|'active'|'loading'|'error'; error?:string;
}
const blank:PluginGameSnapshot = { chatId:'',playerName:'玩家',characterName:'轮回乐园',turn:0,messages:[],variables:{},characters:[],worldBooks:[] };
let game=blank;
function read(key:string) {
  try { return JSON.parse(localStorage.getItem(prefix+key)||'{}'); } catch {return {}}
}
function write(key:string,value:unknown) { localStorage.setItem(prefix+key,JSON.stringify(value)); }
const enabled=new Set(bundled.filter(p=>read('enabled')?.[p.id]===true).map(p=>p.id));
const status=new Map<string,Pick<PluginInfo,'state'|'error'>>();
let storageWarning:string|undefined;
const storageFailure='插件设置未保存，请检查本地存储空间后重试。';
function storageStatus(warning?:string) {
  if(storageWarning===warning)return;
  storageWarning=warning;
  if(warning)current?.port.postMessage({action:'notice',data:warning});
  changed();
}
const watchers=new Set<()=>void>();
function changed(){for(const fn of watchers)fn()}
export function onPluginChange(fn:()=>void){watchers.add(fn);return ()=>{watchers.delete(fn)}}
export function hasEnabledPlugins(){return enabled.size>0}
export async function listPlugins():Promise<PluginInfo[]> {
  const info=await versions();
  return bundled.map(p=>({...p,builtin:true,enabled:enabled.has(p.id),
    version:info.find(v=>v.id===p.id)?.version||p.version,state:'inactive',error:storageWarning,...status.get(p.id)}));
}
const explain=(e:unknown)=>e instanceof Error?e.message:String(e);
interface FrameSession {
  metheus: ReturnType<typeof createMetheusBridge>;
  twintail?: boolean;
  frame:HTMLIFrameElement;
  dialog:HTMLDialogElement;
  port:MessagePort;
  pending:Map<number,{resolve:(v:unknown)=>void;reject:(e:Error)=>void}>;
  chatId:string;
}
let current:FrameSession|undefined;
let retiring:FrameSession|undefined;
let lastSave=Promise.resolve();
let job:Promise<void>|undefined;
let serial=0;
let generation=0;

function createDialog(frame:HTMLIFrameElement) {
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label','插件工作区');
  dialog.style.cssText='width:min(94vw,920px);height:min(90dvh,850px);max-height:94dvh;margin:auto;padding:0;color:#e2eeee;background:#101720;border:1px solid #37505c;border-radius:14px;box-shadow:0 0 0 100vmax #020713ac;overflow:hidden;';
  const bar=document.createElement('div');
  bar.style.cssText='display:flex;justify-content:space-between;align-items:center;padding:0 16px;height:52px;border-bottom:1px solid #304050';
  const title=document.createElement('strong');
  title.textContent='插件工作区';
  const close=document.createElement('button');
  close.type='button';close.textContent='返回游戏';
  close.style.cssText='padding:6px 14px;color:#6ee7d8;background:#152928;border:1px solid #326763;border-radius:8px;cursor:pointer';
  close.onclick=()=>dialog.close();
  bar.append(title,close);
  frame.style.height='calc(100% - 52px)';
  dialog.append(bar,frame);
  return dialog;
}
function stop(saveBeforeSwitch=false){
  generation++;
  job=undefined;
  status.clear();
  const old=current;
  current=undefined;
  if(!old)return;
  old.metheus.setActive(false);
  const ready=!old.pending.has(0);
  for(const item of old.pending.values())item.reject(Error('插件已停止或存档已切换。'));
  old.pending.clear();
  old.dialog.close();
  const dispose=()=>{old.port.close();old.dialog.remove()};
  // The helper debounces edits. Request a final snapshot before the previous
  // chat's frame is discarded, even if a switch occurs immediately after import.
  if(saveBeforeSwitch&&ready){
    retiring=old;
    lastSave=call(old,'save',null,3000).then(()=>{},()=>{
      storageStatus('切换存档时插件没有响应，最近修改可能尚未保存。');
    }).finally(()=>{retiring=undefined;dispose()});
  }else dispose();
}
function call(session:FrameSession,action:string,data:unknown,ms=15000,signal?:AbortSignal) {
  const seq=action==='init'?0:++serial;
  return new Promise<unknown>((resolve,reject)=>{
    const cleanup=()=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      session.pending.delete(seq);
    };
    const cancel=()=>{if(action==='metheusDraw')session.port.postMessage({action:'metheusCancel',data:seq})};
    const abort=()=>{cancel();cleanup();reject(signal?.reason||new DOMException('已取消','AbortError'))};
    const timer=setTimeout(()=>{cancel();cleanup();reject(Error('插件响应超时，请在设置中重新加载或停用插件。'))},ms);
    if(signal?.aborted){abort();return}
    signal?.addEventListener('abort',abort,{once:true});
    session.pending.set(seq,{resolve:v=>{cleanup();resolve(v)},reject:e=>{cleanup();reject(e)}});
    if(action!=='init') session.port.postMessage({action,seq,data});
  });
}
async function launch(n:number) {
  const ids=[...enabled];
  for(const id of ids)status.set(id,{state:'loading'});
  changed();
  const [{prepareModules,createFrame},packs,{createUpdateReader}]=await Promise.all([
    import('./frame'), Promise.all(ids.map(readPackage)), import('./twintailUpdate'),
  ]);
  const [code,stored]=await Promise.all([prepareModules(packs),lastSave.then(()=>loadPluginState(game.chatId))]);
  if(n!==generation)return;
  const frame=createFrame();
  const dialog=createDialog(frame);
  const {port1:port,port2}=new MessageChannel();
  const s:FrameSession={frame,dialog,port,pending:new Map(),chatId:game.chatId,
    metheus:createMetheusBridge(game.chatId,()=>dialog.open)};
  const readUpdate=createUpdateReader();
  current=s;
  port.onmessage=async({data,ports})=>{
    if(!data)return;
    if(s!==current&&!(s===retiring&&(data.type==='save'||(!data.type&&s.pending.has(data.seq)))))return;
    if(data.type==='save'){
      try{
        const {local,saved,chatId}=JSON.parse(data.data);
        if(chatId!==s.chatId)return;
        await savePluginState(chatId,local,saved);
        storageStatus();
      }catch {
        storageStatus(storageFailure);
      }
    }else if(data.type==='metheusState'&&enabled.has('JS-Slash-Runner')){
      s.metheus.setActive(data.active===true);
      setMetheusActive(s.metheus.active);
    }else if(data.type==='metheusRequest'&&ports[0]&&enabled.has('JS-Slash-Runner')){
      void s.metheus.serve(data.op,data.value,ports[0]);
    }else if(data.type==='twintail'&&enabled.has('JS-Slash-Runner')){
      s.twintail=data.active===true;
    }else if(data.type==='updateFile'&&ports[0]&&s.twintail){
      const reply=ports[0];
      try {
        const bytes=await readUpdate(data.url);
        reply.postMessage({bytes},[bytes]);
      }catch{reply.postMessage({error:true})}
      finally{reply.close()}
    }else if(data.type==='draft'){
      if(!s.chatId||s.chatId!==data.chatId||typeof data.text!=='string'||data.text.length>16000)return;
      const {fillPluginInput}=await import('../platform/pluginGame');
      if(s===current&&fillPluginInput(data.text))dialog.close();
      else port.postMessage({action:'notice',data:'无法填入，请检查当前游戏是否忙碌或已有草稿。'});
    }else if(data.type==='failure'&&enabled.has(data.id)){
      status.set(data.id,{state:'error',error:String(data.error)});
      changed();
    }else if(data.type==='ready'){
      for(const id of ids){
        if(data.active.includes(id))status.set(id,{state:'active'});
        else if(status.get(id)?.state!=='error')status.set(id,{state:'error',error:'未完成初始化。'});
      }
      s.pending.get(0)?.resolve(null);s.pending.delete(0);
      changed();
    }else if(data.type==='fatal') s.pending.get(0)?.reject(Error(data.error));
    else if(data.seq){
      const pending=s.pending.get(data.seq);
      if(data.error)pending?.reject(Error(data.error));else pending?.resolve(data.value);
    }
  };
  const ready=call(s,'init',null,25000);
  frame.onload=()=>{
    frame.onload=null;
    if(current!==s)return;
    frame.contentWindow?.postMessage({...code,game,...stored},'*',[port2]);
  };
  dialog.addEventListener('close',()=>port.postMessage({action:'save'}));
  document.body.append(dialog);
  await ready;
}
function ensure(){
  if(!enabled.size)return Promise.resolve();
  if(!job){
    const n=generation;
    job=Promise.resolve().then(()=>n===generation?launch(n):undefined).catch(error=>{
      if(n!==generation)return;
      stop();
      for(const id of enabled)status.set(id,{state:'error',error:explain(error)});
      changed();
      throw error;
    });
  }
  return job;
}
// An import/update must not report success until the snapshot is durable.
export async function flushPluginSettings(timeout=15000) {
  if(current)await call(current,'save',null,timeout);
  else await lastSave;
  try{
    await flushPluginStorage();
    storageStatus();
  }catch{
    storageStatus(storageFailure);
    throw Error(storageFailure);
  }
}
async function refresh(){
  // Disabling the last plugin has no following launch to wait for the writes.
  // Still allow recovery from an unresponsive frame or a full disk.
  if(current)await flushPluginSettings(3000).catch(()=>storageStatus(storageFailure));
  stop();
  changed();
  await ensure();
}
export async function setPluginEnabled(id:string,value:boolean) {
  requireId(id);
  const prefs=Object.fromEntries(bundled.map(p=>[p.id,p.id===id?value:enabled.has(p.id)]));
  write('enabled',prefs);
  if(value)enabled.add(id);else enabled.delete(id);
  if(id==='JS-Slash-Runner'&&!value)setMetheusActive(false);
  await refresh();
}
export async function reloadPlugin(id:string){requireId(id);await refresh()}
export async function checkPlugin(id:string):Promise<{current:boolean;version?:string}> {
  const data=await manage('check',id);
  if(typeof data.current!=='boolean')throw Error('没有读到插件的更新状态。');
  return {current:data.current};
}
export async function updatePlugin(id:string) {
  await manage('update',id);
  if(enabled.has(id))await refresh();
  changed();
}
export async function showPlugin(id?:string) {
  if(id)requireId(id);
  if(!enabled.size)return;
  await ensure();
  if(!current)return;
  if(id && status.get(id)?.state==='error')throw Error(status.get(id)?.error);
  if(!current.dialog.open)current.dialog.showModal();
  current.port.postMessage({action:'show',data:id||enabled.values().next().value});
}
export function pluginStoryPort(){
  if(current?.twintail && current.chatId && current.chatId===game.chatId && enabled.has('JS-Slash-Runner'))return current.port;
}

async function helperSession(show:boolean){
  const id='JS-Slash-Runner';
  if(!enabled.has(id))await setPluginEnabled(id,true);
  else if(status.get(id)?.state==='error')await reloadPlugin(id);
  else await ensure();
  const s=current;
  if(!s||status.get(id)?.state!=='active')throw Error(status.get(id)?.error||'酒馆助手未就绪。');
  if(show){
    if(!s.dialog.open)s.dialog.showModal();
    s.frame.focus();
    s.frame.contentWindow?.focus();
  }
  return s;
}
export async function showTwintail(){
  const s=await helperSession(true);
  try{
    await openTwintail(s);
  }catch(error){
    s.dialog.close();
    throw error;
  }
}
export async function startMetheus(show:boolean, script?:unknown, rules:unknown[]=[]){
  const s=await helperSession(show);
  const rulesOnly=rules.length>0&&!script;
  try{
    if(!await call(s,'metheus',{show,script,rules,update:!!script,rulesOnly})){
      throw Error('请先从作者频道取得手机本地生图脚本 JSON，在插件页导入。');
    }
    if(s!==current||(!rulesOnly&&!s.metheus.active))throw Error('手机本地生图插件未就绪。');
    await flushPluginSettings();
  }catch(error){
    if(show)s.dialog.close();
    throw error;
  }
}
export async function drawMetheus(prompt:string, signal?:AbortSignal){
  const n=generation;
  if(!enabled.has('JS-Slash-Runner'))throw Error('请先在插件页启用手机本地生图。');
  await ensure();
  const s=current;
  if(!s||n!==generation||!s.metheus.active)throw Error('请在插件页重新连接手机本地生图。');
  const blob=await call(s,'metheusDraw',{prompt},620000,signal);
  if(s!==current||!(blob instanceof Blob)||!blob.size||blob.size>32*1024*1024||!/^image\/(jpeg|png|webp)$/.test(blob.type))
    throw Error('手机本地生图返回的图片不可用。');
  return blob;
}
async function openTwintail(s:FrameSession){
  if(!await call(s,'twintail',null)){
    const {default:url}=await import('./twintail-v5.6.53.json?url');
    const response=await window.fetch(url,{signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('读取内置双马尾脚本失败。');
    const script=await response.json();
    if(s!==current)throw Error('已切换存档，请重新打开插件。');
    await call(s,'twintail',script);
  }
  await flushPluginSettings();
}
export function syncPluginGame(next:PluginGameSnapshot){
  const reset=game.chatId!==next.chatId;
  game=next;
  if(reset)stop(true);
  if(!enabled.size)return;
  if(current)current.port.postMessage({action:'sync',data:next});
  else if(game.chatId&&![...status.values()].some(s=>s.state==='error'))void ensure().catch(()=>{});
}
export async function processPluginPrompts<T extends {role:string;content:unknown}>(messages:T[],signal:AbortSignal):Promise<T[]> {
  if(!enabled.size||messages.some(m=>typeof m.content!=='string'))return messages;
  signal.throwIfAborted();
  const n=generation;
  await ensure();
  if(n!==generation||!current||!current.chatId)throw Error('插件未连接当前存档，请重试。');
  const error=[...status.values()].find(p=>p.state==='error');
  if(error)throw Error('插件未就绪，请在插件页重新加载或停用。'+error.error);
  const output=await call(current,'prompts',messages.map(({role,content})=>({role,content})),30000,signal);
  if(n!==generation||!Array.isArray(output)||!output.length||output.length>messages.length+100
    ||output.some(row=>!row||!['system','user','assistant'].includes(row.role)||typeof row.content!=='string')){
    throw Error('插件返回的提示词不符合游戏格式，已停止发送。');
  }
  return output.map(({role,content},i)=>({...messages[i],role,content})) as T[];
}
