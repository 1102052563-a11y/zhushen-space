import { bundled, manage, readPackage, requireId, versions } from './packages';
import type { PluginGameSnapshot } from '../platform/pluginGame';

export interface PluginInfo {
  id:string; name:string; version:string; builtin:boolean; enabled:boolean;
  state:'inactive'|'active'|'loading'|'error'; error?:string;
}
const blank:PluginGameSnapshot = { chatId:'',playerName:'玩家',characterName:'轮回乐园',turn:0,messages:[],variables:{},characters:[],worldBooks:[] };
let game=blank;
const prefix='lunhui.plugins.v1.';
function read(key:string) {
  try { return JSON.parse(localStorage.getItem(prefix+key)||'{}'); } catch {return {}}
}
function write(key:string,value:unknown) { localStorage.setItem(prefix+key,JSON.stringify(value)); }
const enabled=new Set(bundled.filter(p=>read('enabled')?.[p.id]===true).map(p=>p.id));
const status=new Map<string,Pick<PluginInfo,'state'|'error'>>();
const watchers=new Set<()=>void>();
function changed(){for(const fn of watchers)fn()}
export function onPluginChange(fn:()=>void){watchers.add(fn);return ()=>{watchers.delete(fn)}}
export function hasEnabledPlugins(){return enabled.size>0}
export async function listPlugins():Promise<PluginInfo[]> {
  const info=await versions();
  return bundled.map(p=>({...p,builtin:true,enabled:enabled.has(p.id),
    version:info.find(v=>v.id===p.id)?.version||p.version,state:'inactive',...status.get(p.id)}));
}
const explain=(e:unknown)=>e instanceof Error?e.message:String(e);
interface FrameSession {
  frame:HTMLIFrameElement;
  dialog:HTMLDialogElement;
  port:MessagePort;
  pending:Map<number,{resolve:(v:unknown)=>void;reject:(e:Error)=>void}>;
  chatId:string;
}
let current:FrameSession|undefined;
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
function stop(){
  generation++;
  job=undefined;
  status.clear();
  const old=current;
  current=undefined;
  if(!old)return;
  for(const item of old.pending.values())item.reject(Error('插件已停止或存档已切换。'));
  old.pending.clear();
  old.port.close();
  old.dialog.close();
  old.dialog.remove();
}
function call(session:FrameSession,action:string,data:unknown,ms=15000,signal?:AbortSignal) {
  const seq=action==='init'?0:++serial;
  return new Promise<unknown>((resolve,reject)=>{
    const cleanup=()=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      session.pending.delete(seq);
    };
    const abort=()=>{cleanup();reject(signal?.reason||new DOMException('已取消','AbortError'))};
    const timer=setTimeout(()=>{cleanup();reject(Error('插件响应超时，请在设置中重新加载或停用插件。'))},ms);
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
  const [{prepareModules,createFrame},packs]=await Promise.all([
    import('./frame'), Promise.all(ids.map(readPackage)),
  ]);
  const code=await prepareModules(packs);
  if(n!==generation)return;
  const frame=createFrame();
  const dialog=createDialog(frame);
  const {port1:port,port2}=new MessageChannel();
  const s:FrameSession={frame,dialog,port,pending:new Map(),chatId:game.chatId};
  current=s;
  port.onmessage=async({data})=>{
    if(s!==current||!data)return;
    if(data.type==='save'){
      try{
        const {local,saved,chatId}=JSON.parse(data.data);
        if(chatId!==s.chatId)return;
        write('global',local);
        if(chatId)write('chat.'+chatId,saved);
      }catch {
        port.postMessage({action:'notice',data:'插件设置未保存，请检查本地存储空间。'});
      }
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
    frame.contentWindow?.postMessage({...code,game,local:read('global'),saved:s.chatId?read('chat.'+s.chatId):{}},'*',[port2]);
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
async function refresh(){
  if(current)await call(current,'save',null,1200).catch(()=>{});
  stop();
  changed();
  await ensure();
}
export async function setPluginEnabled(id:string,value:boolean) {
  requireId(id);
  const prefs=Object.fromEntries(bundled.map(p=>[p.id,p.id===id?value:enabled.has(p.id)]));
  write('enabled',prefs);
  if(value)enabled.add(id);else enabled.delete(id);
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
export function syncPluginGame(next:PluginGameSnapshot){
  const reset=game.chatId!==next.chatId;
  game=next;
  if(reset)stop();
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
