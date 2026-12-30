// Bootstrap is the only window message. Thereafter talk exclusively to this
// frame's MessagePort. No arbitrary URLs or native commands cross the boundary.
window.addEventListener('message', async function start(event) {
  if (event.source!==parent || !event.ports[0]) return;
  window.removeEventListener('message',start);
  const port=event.ports[0], state=event.data;
  const {entries,files,modules,base}=state;
  const send=data=>port.postMessage(data);
  const explain=e=>String(e?.message||e||'插件加载失败').slice(0,500);
  const fail=(id,e)=>{console.error('[插件]',id,e);send({type:'failure',id,error:explain(e)})};
  let loading='';
  try {
    state.storage=state.local.storage||{};
    for (const key of ['localStorage','sessionStorage']) {
      const items=key==='localStorage'?state.storage:{};
      const store={getItem:k=>Object.hasOwn(items,k)?items[k]:null,
        setItem:(k,v)=>{items[k]=String(v)},removeItem:k=>delete items[k],
        clear:()=>Object.keys(items).forEach(k=>delete items[k]),key:i=>Object.keys(items)[i],get length(){return Object.keys(items).length}};
      Object.defineProperty(window,key,{value:store,configurable:true});
    }
    for(const code of state.libs){
      const s=document.createElement('script');s.text=code;document.head.appendChild(s);
    }
    const {core,notice,sync,save,saveSoon}=createContext(state,port);
    const story=createStoryTransport();
    const twintail=createTwintail(port,story,saveSoon);
    const metheus=createMetheus(port,core,saveSoon,notice);
    installLocalScripts(notice,twintail,metheus);
    const iconStyle=document.createElement('style');
    iconStyle.textContent=state.fonts.map((url,i)=>'@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:'+(i===0?900:400)+';font-display:swap;src:url('+url+') format("woff2")}').join('')+
      '.fa,.fas,.fa-solid{font-family:"Font Awesome 6 Free";font-weight:900}.far,.fa-regular{font-family:"Font Awesome 6 Free";font-weight:400}';
    document.head.appendChild(iconStyle);
    const {eventSource,event_types}=core;
    Object.assign(core,{yaml:window.jsyaml,getGroupMembers:()=>[],copyText:()=>false,addCopyToCodeBlocks:()=>{},appendMediaToMessage:()=>{},updateMessageBlock:()=>{}});
    // Resolve internal ST URLs from the bundled extension assets only.
    const json=value=>Response.json(value);
    window.fetch=async(input)=>{
      const url=new URL(input?.url||String(input),base);
      const path=decodeURIComponent(url.pathname);
      if (url.hostname==='gitlab.com' && path.includes('JS-Slash-Runner') && path.includes('manifest.json')) {
        return json({version:entries.find(p=>p.id==='JS-Slash-Runner')?.version});
      }
      if(url.origin!==base)return new Response('插件不能从这里访问外部服务',{status:403});
      if(Object.hasOwn(files,path))return new Response(files[path]);
      if(path==='/version')return json({pkgVersion:'1.14.0',agent:'LunHui'});
      if(path==='/api/extensions/discover')return json(entries.map(p=>({name:'third-party/'+p.id,type:'local'})));
      if(path==='/api/worldinfo/list'||path==='/api/worldinfo/get')return json([]);
      return new Response('未支持的插件请求',{status:404});
    };
    const exports=Object.keys(core).filter(k=>/^[\w$]+$/.test(k)).map(k=>'export const '+k+'=window.SillyTavern.libs.'+k+';').join('');
    const blob=source=>URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    const st=blob(exports);
    const imports=Object.fromEntries(state.core.map(key=>[key,st]));
    for (const [path,source] of Object.entries(modules)) imports[base+path]=blob(source);
    const map=document.createElement('script');
    map.type='importmap';map.textContent=JSON.stringify({imports});document.head.appendChild(map);
    const failed=new Set();
    const report=e=>{
      const reason=e.error||e.reason||e.message;
      console.error('插件脚本',reason);
      if(loading){failed.add(loading);fail(loading,reason)}else notice(explain(reason));
    };
    window.addEventListener('error',report);
    window.addEventListener('unhandledrejection',report);
    for (const item of entries) {
      loading=item.id;
      try{
        if(item.css){const style=document.createElement('style');style.textContent=item.css;document.head.appendChild(style)}
        await import(base+item.entry);
        const check=item.id==='JS-Slash-Runner' ? ()=>window.TavernHelper?.getChatMessages : ()=>window.EjsTemplate?.evalTemplate;
        for(let i=0;!check()&&!failed.has(item.id)&&i<160;i++)await new Promise(r=>setTimeout(r,25));
        await new Promise(r=>setTimeout(r,60));
        if(!check())throw Error('插件入口未初始化');
      }catch(e){failed.add(item.id);fail(item.id,e)}
      loading='';
    }
    const translations=JSON.parse(files['/scripts/extensions/third-party/ST-Prompt-Template/locales/zh-cn.json']||'{}');
    for(const el of document.querySelectorAll('#prompt_template_settings [data-i18n]')){
      const key=el.dataset.i18n;
      if(key.startsWith('[title]'))el.title=translations[key.slice(7)]||el.title;
      else if(translations[key]&&!el.childElementCount)el.textContent=translations[key];
    }
    for(const name of ['SETTINGS_LOADED','APP_READY','CHAT_CHANGED']){
      await eventSource.emit(event_types[name],name==='CHAT_CHANGED'?core.getCurrentChatId():undefined);
    }
    save();
    let serial=Promise.resolve();
    async function dispatch({action,seq,data}){
      let result=null;
      if(action==='sync'){
        const name=sync(data);
        if(name){
          const id=Math.max(0,core.chat.length-1);
          await eventSource.emit(event_types[name],id);
          if(name==='MESSAGE_SENT'||name==='MESSAGE_RECEIVED'){
            await eventSource.emit(event_types[name==='MESSAGE_SENT'?'USER_MESSAGE_RENDERED':'CHARACTER_MESSAGE_RENDERED'],id);
          }
        }
        saveSoon();
      }else if(action==='prompts'){
        const prompt={chat:data, dryRun:false};
        await eventSource.emit(event_types.CHAT_COMPLETION_PROMPT_READY,prompt);
        const body={type:'normal',messages:prompt.chat};
        await eventSource.emit(event_types.CHAT_COMPLETION_SETTINGS_READY,body);
        result=body.messages.map(({role,content})=>({role,content}));
        save();
      }else if(action==='save'){
        save();
      }else if(action==='notice'){
        notice(data);
      }else if(action==='twintail'){
        metheus.hide();
        result=await twintail.open(data);
        save();
      }else if(action==='metheus'){
        if(data.show)twintail.close();
        result=await metheus.open(data);
        save();
      }else if(action==='show'){
        metheus.hide();
        twintail.close();
        const target=data==='JS-Slash-Runner'?$('#tavern_helper'):$('#prompt_template_settings');
        const other=data==='JS-Slash-Runner'?$('#prompt_template_settings'):$('#tavern_helper');
        other.find('.inline-drawer-content').first().hide();
        target.find('.inline-drawer-content').first().show();
        window.scrollTo(0,0);
        requestAnimationFrame(()=>window.scrollTo(0,0));
      }
      if(seq)send({seq,value:result});
    }
    port.onmessage=e=>{
      if(metheus.dispatch(e.data))return;
      if(story.dispatch(e,twintail.storyFetch()))return;
      serial=serial.then(()=>dispatch(e.data)).catch(error=>{
        console.error('插件运行错误',error);
        if(e.data.seq)send({seq:e.data.seq,error:explain(error)});
        else notice(explain(error));
      });
    };
    send({type:'ready',active:entries.filter(e=>!failed.has(e.id)).map(e=>e.id)});
  } catch(e){ fail(loading,e);send({type:'fatal',error:explain(e)})}
});
