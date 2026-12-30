// Only the user's image script gets this adapter. The original JSON and the
// script stored by TavernHelper are unmodified. Its closure owns the UI,
// request parameters, SSE parser and image encoding.
function createMetheus(port,core,saveSoon,notice) {
  const id='61c3a6ac-76f7-42ba-bfad-acd3ee20885d';
  let owner, instance, currentDraw;
  const jobs=new Map();

  // Opaque frames cannot use native prompt/confirm. Only replay the originating
  // button after a user confirms the script's preset or gallery operation.
  function panelDialogs(scope){
    let answer, dialog;
    function ask(message,initial){
      const button=window.event?.target?.closest?.('button');
      if(answer?.button===button&&answer?.message===message)return answer.value;
      if(!button||dialog)return null;
      const box=dialog=document.createElement('dialog');
      box.className='ld-question';
      const label=document.createElement('label');
      label.textContent=message;
      const input=document.createElement('input');
      if(initial!==undefined){input.value=initial;label.append(input)}
      const cancel=document.createElement('button'),ok=document.createElement('button');
      cancel.textContent='取消';ok.textContent='确定';
      cancel.onclick=()=>box.close();
      ok.onclick=()=>{
        box.close();
        if(!button.isConnected||owner!==scope)return;
        answer={button,message,value:initial===undefined?true:input.value};
        try{button.click()}finally{answer=undefined}
      };
      box.onclose=()=>{box.remove();dialog=undefined};
      box.append(label,cancel,ok);
      document.body.append(box);
      box.showModal();
      return null;
    }
    scope.prompt=(text,initial='')=>ask(text,initial);
    scope.confirm=text=>!!ask(text);
    return ()=>dialog?.close();
  }

  function request(op,value,signal) {
    return new Promise((resolve,reject)=>{
      signal?.throwIfAborted();
      const {port1,port2}=new MessageChannel();
      const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);port1.close()};
      let stream;
      const cancel=()=>{
        port1.postMessage('cancel');
        cleanup();
        const reason=signal?.reason||Error('手机本地生图请求超时。');
        if(stream)stream.error(reason);else reject(reason);
      };
      const timer=setTimeout(cancel,op==='generate'?610000:15000);
      signal?.addEventListener('abort',cancel,{once:true});
      port1.onmessage=({data})=>{
        if(data.stream){
          resolve(new ReadableStream({start(controller){stream=controller},cancel}));
          return;
        }
        if(data.bytes){stream.enqueue(new Uint8Array(data.bytes));return}
        cleanup();
        if(stream){if(data.error)stream.error(Error(data.error));else stream.close()}
        else if(data.error)reject(Error(data.error));
        else resolve(data.result);
      };
      port.postMessage({type:'metheusRequest',op,value},[port2]);
    });
  }

  function attach(scope){
    if(!scope.name.endsWith('--'+id))return;
    owner=scope;
    const closeQuestion=panelDialogs(scope);
    const observers=new Set();
    class Observer extends MutationObserver {
      constructor(fn){super(fn);observers.add(this)}
    }
    const localFetch=async (input,init={})=>{
      if(owner!==scope)throw Error('手机本地生图脚本已停止。');
      const url=String(input?.url||input);
      if(url==='http://127.0.0.1:8081/' && (!init.method || init.method==='GET')){
        const info=await request('status',null,init.signal);
        return Response.json(info);
      }
      if(url!=='http://127.0.0.1:8081/generate'||init.method!=='POST')throw Error('仅支持 Metheus 本地图片 API。');
      const draw=currentDraw;
      const stream=await request('generate',init.body,draw?.signal||init.signal);
      return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
    };
    if(!localStorage.getItem('LD_Config')){
      // Respect the selected model's defaults, including Anima on D devices.
      localStorage.setItem('LD_Config',JSON.stringify({hex_minimal:true}));
    }
    const set=(key,value)=>{localStorage.setItem(key,value);saveSoon()};
    const storage={...localStorage,setItem:set,removeItem:key=>{localStorage.removeItem(key);saveSoon()}};
    Object.assign(scope,{
      parent:scope,top:scope,localStorage:storage,sessionStorage,fetch:localFetch,URL,
      indexedDB:createMetheusGallery((op,value)=>request(op,value)),
      navigator,location,MutationObserver:Observer,requestAnimationFrame,cancelAnimationFrame,
      getComputedStyle:window.getComputedStyle.bind(window),alert:msg=>notice(msg),
      bindLocalImageScript(api){
        if(owner!==scope)return;
        instance=api;
        port.postMessage({type:'metheusState',active:true});
        saveSoon();
      },
    });
    for(const key of ['innerWidth','innerHeight','scrollX','scrollY'])Object.defineProperty(scope,key,{get:()=>window[key]});
    return {
      bind(source){
        const marker='function createUI()';
        if(!source.includes(marker)||!source.includes('async function executeGeneration('))
          throw Error('当前脚本没有兼容的手机生图入口。');
        return source.replace(marker,'bindLocalImageScript({createUI,executeGeneration,saveImageToDB,hashPrompt});\n'+marker)
          .replace("if (task.msgId !== 'Manual') { insertOrAssignVariables", "if (task.msgId === 'Manual') alert(e.message); else { insertOrAssignVariables");
      },
      detach(){
        closeQuestion();
        observers.forEach(o=>o.disconnect());
        if(owner!==scope)return;
        for(const task of jobs.values())task.abort();
        owner=instance=undefined;
        port.postMessage({type:'metheusState',active:false});
        document.querySelectorAll('#ld-fab,#ld-fan-menu,#ld-retry-panel,#ld-phantom-layer,#ld-operation-panel,#ld-ui-panel,[id^="promptgen-"]').forEach(el=>el.remove());
      }
    };
  }

  function hide(){
    document.getElementById('ld-ui-close')?.click();
  }
  async function waitReady(){
    for(let i=0;!instance&&i<120;i++)await new Promise(r=>setTimeout(r,40));
    if(!instance)throw Error('手机本地生图未启动，请检查酒馆助手的全局脚本开关与内嵌模式。');
  }
  async function open({script,rules,show,update,rulesOnly}){
    function importRules(){
      const regex=core.extension_settings.regex??=[];
      for(const rule of rules){
        const i=regex.findIndex(item=>item.id===rule.id);
        if(i<0)regex.push(rule);else regex[i]=rule;
      }
    }
    if(rulesOnly){importRules();return true}
    const helper=window.TavernHelper;
    const type='global';
    const trees=helper.getScriptTrees({type});
    const folder=trees.find(t=>t.type==='folder'&&t.scripts?.some(s=>s.id===id));
    const list=folder?.scripts||trees;
    const index=list.findIndex(t=>t.type==='script'&&t.id===id);
    if(folder&&!folder.enabled)throw Error('请先启用手机本地生图所在的脚本文件夹。');
    if(index<0&&!script)return false;
    if(script&&(script.id!==id||script.type!=='script'))throw Error('手机本地生图脚本包无效。');
    if(index<0||update||!list[index].enabled){
      const previous=list[index];
      // A metadata-only update does not rebuild the helper's script element.
      // Unmount first so even a same-version reinstall has a fresh binding.
      if(update&&previous?.enabled){
        list[index]={...previous,enabled:false};
        helper.replaceScriptTrees(trees,{type});
        for(let i=0;instance&&i<60;i++)await new Promise(r=>setTimeout(r,25));
        if(instance){
          list[index]=previous;
          helper.replaceScriptTrees(trees,{type});
          throw Error('旧脚本仍在运行，请重新加载酒馆助手后再试。');
        }
      }
      if(index<0)list.push({...script,enabled:true});
      else list[index]=update?{...script,enabled:true,data:previous.data}:{...previous,enabled:true};
      try{
        helper.replaceScriptTrees(trees,{type});
        await waitReady();
      }catch(e){
        if(index<0)list.pop();else list[index]=previous;
        helper.replaceScriptTrees(trees,{type});
        if(previous?.enabled&&!instance)await waitReady().catch(()=>{});
        throw e;
      }
    }else await waitReady();
    importRules();
    if(show)instance.createUI();
    return true;
  }
  // Draw outside the helper's sync/save queue so a long inference cannot
  // block gameplay, a save, or the stop button.
  async function draw({prompt},job){
    const api=instance;
    if(!api)throw Error('请先在插件页启用手机本地生图。');
    job.signal.throwIfAborted();
    let promise;
    currentDraw=job;
    try { promise=api.executeGeneration(prompt); }
    finally { currentDraw=undefined; }
    const result=await promise;
    job.signal.throwIfAborted();
    if(!result.blob?.size)throw Error('插件未返回图片。');
    const hash=api.hashPrompt(prompt+'_'+crypto.randomUUID());
    await api.saveImageToDB(hash,result.blob,prompt,result.config,'Manual',result.actualSeedUsed,result.genTimeMs)
      .catch(e=>notice(e.message,'插件画廊未保存'));
    job.signal.throwIfAborted();
    return result.blob;
  }

  function dispatch({action,seq,data}){
    if(action==='metheusCancel'){jobs.get(data)?.abort();return true}
    if(action!=='metheusDraw')return false;
    const job=new AbortController();
    jobs.set(seq,job);
    draw(data,job).then(value=>port.postMessage({seq,value}),e=>port.postMessage({seq,error:String(e.message||e).slice(0,400)}))
      .finally(()=>jobs.delete(seq));
    return true;
  }
  return {attach,open,hide,dispatch};
}
