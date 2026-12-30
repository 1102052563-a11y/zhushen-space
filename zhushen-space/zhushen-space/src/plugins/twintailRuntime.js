// Only the supplied script gets a virtual top-level window. Keep its fetch
// patches scoped to that window, separate from other scripts and the game.
function createTwintail(port,story,saveSoon) {
  const id='5ded9f42-51af-4026-bfe6-05712d91db24';
  let running;
  const api=()=>running?.__twintailPlugin__;

  function updateFile(url,signal){
    return new Promise((resolve,reject)=>{
      signal?.throwIfAborted();
      const {port1,port2}=new MessageChannel();
      const finish=()=>{
        clearTimeout(timeout);
        signal?.removeEventListener('abort',abort);
        port1.close();
      };
      const abort=()=>{finish();reject(new DOMException('已取消','AbortError'))};
      const timeout=setTimeout(abort,31000);
      signal?.addEventListener('abort',abort,{once:true});
      port1.onmessage=({data})=>{
        finish();
        resolve(data.error?new Response(null,{status:403}):new Response(data.bytes));
      };
      port.postMessage({type:'updateFile',url},[port2]);
    });
  }

  function attach(scope){
    if(!scope.name.endsWith('--'+id))return;
    const localFetch=(input,init)=>{
      const url=input?.url||String(input);
      if(url.startsWith('https://')&&(init?.method||input?.method||'GET')==='GET'){
        return updateFile(url,init?.signal||input?.signal);
      }
      return story.fetch(input,init);
    };
    Object.assign(scope,{parent:scope,top:scope,fetch:localFetch,crypto,localStorage,sessionStorage,
      navigator,location,URL,Event,CustomEvent,MutationObserver,AbortController,Response,Request,Headers,
      getComputedStyle:window.getComputedStyle.bind(window),requestAnimationFrame,cancelAnimationFrame});
    running=scope;
    let instance;
    Object.defineProperty(scope,'__twintailPlugin__',{
      configurable:true,get:()=>instance,
      set(value){
        instance=value;
        if(running===scope&&value){
          port.postMessage({type:'twintail',active:true});
          saveSoon();
        }
      },
    });
    return ()=>{
      if(running===scope){
        running=undefined;
        port.postMessage({type:'twintail',active:false});
      }
    };
  }

  async function open(bundled){
    const helper=window.TavernHelper;
    let found=false;
    for(const type of ['global','preset','character']){
      const trees=helper.getScriptTrees({type});
      const folder=trees.find(t=>t.type==='folder'&&t.scripts.some(s=>s.id===id));
      const script=(folder?.scripts||trees).find(s=>s.type==='script'&&s.id===id);
      if(!script)continue;
      if(folder&&!folder.enabled)throw Error('请先在酒馆助手中启用双马尾插件所在的脚本文件夹。');
      if(!script.enabled){
        script.enabled=true;
        helper.replaceScriptTrees(trees,{type});
      }
      found=true;
      break;
    }
    if(!found){
      if(!bundled)return false;
      if(bundled.type!=='script'||bundled.id!==id||!bundled.content)throw Error('双马尾脚本包无效。');
      helper.updateScriptTreesWith(trees=>[...trees,bundled],{type:'global'});
    }
    for(let n=0;!api()&&n<100;n++)await new Promise(resolve=>setTimeout(resolve,40));
    if(!api())throw Error('双马尾插件未启动，请检查酒馆助手的全局脚本开关和内嵌模式。');
    await new Promise(resolve=>requestAnimationFrame(resolve));
    api().openPanel();
    return true;
  }
  return {attach,open,close:()=>api()?.closePanel?.(),storyFetch:()=>api()?running.fetch.bind(running):undefined};
}
