// The helper normally creates another same-origin iframe for every library script.
// Sandboxed srcdoc children cannot share a DOM. Run enabled local scripts within
// the plugin realm, binding the helper's per-script methods to the owning element.
function installLocalScripts(notice,twintail,metheus) {
  class LocalScript extends HTMLElement {
    static observedAttributes=['srcdoc','src'];
    connectedCallback(){this.rebuild()}
    disconnectedCallback(){this.cleanup?.();this.cleanup=null}
    attributeChangedCallback(){if(this.isConnected)this.rebuild()}
    rebuild(){
      this.disconnectedCallback();
      const html=this.getAttribute('srcdoc');
      if(!html){notice('脚本需要本地内嵌模式，请关闭 Blob URL 选项。');return}
      const body=new DOMParser().parseFromString(html,'text/html');
      const source=body.querySelector('body script[type="module"]')?.textContent;
      if(!source)return;
      const helper=window.TavernHelper;
      const session=new EventTarget();
      const timers=new Set();
      const scope=Object.assign(session,{frameElement:this,name:this.id,document, parent:window,
        _,jQuery:$,$,TavernHelper:helper,toastr,showdown,YAML:window.YAML,z:window.z,
        SillyTavern:{...SillyTavern.getContext(),getContext:SillyTavern.getContext},...helper});
      for(const [key,value] of Object.entries(helper._bind||{})){
        if(typeof value==='function')scope[key.replace(/^_/,'')]=value.bind(scope);
      }
      scope.window=scope;
      scope.self=scope;
      scope.setInterval=(...args)=>{const id=setInterval(...args);timers.add(id);return id};
      scope.setTimeout=(...args)=>{const id=setTimeout(...args);timers.add(id);return id};
      Object.defineProperty(scope,'EjsTemplate',{enumerable:true,get:()=>window.EjsTemplate});
      const image=metheus.attach(scope);
      const detach=image?.detach ?? twintail.attach(scope,source);
      this.cleanup=()=>{
        scope.dispatchEvent(new Event('pagehide'));
        detach?.();
        scope.eventClearAll?.();
        for(const id of timers)clearTimeout(id);
      };
      const active=this.cleanup;
      queueMicrotask(async()=>{
        if(!this.isConnected||this.cleanup!==active)return;
        try{
          const names=Object.keys(scope).filter(k=>/^[a-zA-Z_$][\w$]*$/.test(k));
          const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
          const execute=new AsyncFunction(...names,'"use strict";\n'+(image?image.bind(source):source));
          await execute(...names.map(key=>scope[key]));
        }catch(e){notice(e.message,'本地脚本未能运行');console.error('本地脚本',e)}
      });
    }
  }
  customElements.define('lh-local-script',LocalScript);
}
