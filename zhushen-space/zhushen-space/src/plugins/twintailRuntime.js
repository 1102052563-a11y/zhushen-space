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

  function attach(scope,source){
    // TavernHelper assigns a new ID when importing a script into its library.
    if(!scope.name.endsWith('--'+id)&&
      !(source.includes('__twintailPlugin__')&&source.includes('twintail-console-panel')&&source.includes('openPanel')))return;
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
        if(running===scope){
          port.postMessage({type:'twintail',active:typeof value?.openPanel==='function'});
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

  async function open(){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(typeof api()?.openPanel!=='function')throw Error('双马尾脚本已停用，请在酒馆助手中启用。');
    api().openPanel();
  }
  return {attach,open,close:()=>api()?.closePanel?.(),storyFetch:()=>api()?running.fetch.bind(running):undefined};
}
