// This script lives only inside an opaque-origin iframe. It has a copy of the
// current game view, never a reference to the parent window's application state.
function createContext(state, port) {
  const {files, entries, local, game, saved}=state;
  const {_, $}=window;
  const identity=value=>value;
  const noop=()=>{};
  const unsupported=()=>{ throw Error('此接口需要酒馆后端，当前插件工作区不支持。'); };
  const escape=s=>_.escape(String(s??''));
  function notice(message,title='') {
    const box=document.createElement('div');
    box.textContent=[title,message].filter(Boolean).join(' · ').slice(0,350);
    document.getElementById('notices').append(box);
    setTimeout(()=>box.remove(),5000);
    return $(box);
  }
  window.toastr={error:notice,info:notice,success:notice,warning:notice,clear:()=>$('#notices').empty(),options:{}};
  const event_types = new Proxy({}, {get:(t,k)=>t[k]??(t[k]=String(k).toLowerCase())});
  const listeners=new Map();
  const eventSource={
    on(k,f){ if(!listeners.has(k)) listeners.set(k,[]); listeners.get(k).push(f); },
    once(k,f){ const one=(...args)=>{ eventSource.removeListener(k,one);return f(...args) }; eventSource.on(k,one) },
    removeListener(k,f){ listeners.set(k,(listeners.get(k)||[]).filter(g=>g!==f)) },
    off(k,f){eventSource.removeListener(k,f)},
    makeFirst(k,f){eventSource.removeListener(k,f);eventSource.on(k,f);listeners.get(k).unshift(listeners.get(k).pop())},
    makeLast(k,f){eventSource.removeListener(k,f);eventSource.on(k,f)},
    async emit(k,...args){for(const f of [...(listeners.get(k)||[])]) await f(...args)},
    emitAndWait(k,...args){return eventSource.emit(k,...args)},
  };
  const chat=[],characters=[],world_names=[],selected_world_info=[];
  const extension_settings=local.settings??{variables:{global:{}},regex:[],disabledExtensions:[]};
  const chat_metadata=saved.metadata??{variables:{}};
  const oai_settings=local.preset??{preset_settings_openai:'轮回乐园',prompts:[],prompt_order:[],extensions:{}};
  const power_user={personas:{},persona_description:'',context:{},instruct:{},...local.user};
  const extension_prompts={};
  let activeGame=game;
  let lastSave='';
  function save() {
    const values=Object.fromEntries(chat.filter(m=>m.variables||m.data).map(m=>[m.uid,{variables:m.variables,data:m.data}]));
    const result=JSON.stringify({local:{settings:extension_settings,preset:oai_settings,user:power_user,storage:state.storage},
      saved:{metadata:chat_metadata,values,character:characters[0]?.data?.extensions},chatId:activeGame.chatId});
    if(lastSave!==result){lastSave=result;port.postMessage({type:'save',data:result})}
  }
  const saveSoon=_.debounce(save,100);
  function sync(next) {
    const old=chat.at(-1);
    const extra=new Map(chat.map(m=>[m.uid,{variables:m.variables,data:m.data,extra:m.extra}]));
    activeGame=next;
    oai_settings.chat_completion_source='custom';
    oai_settings.custom_model=next.model||'';
    const names=next.characters.length ? next.characters : [{name:next.characterName,description:''}];
    const extensions=characters[0]?.data?.extensions??saved.character??{};
    characters.splice(0,characters.length,...names.map((x,i)=>({
      name:x.name,avatar:(x.id??i)+'.png',chat:next.chatId,description:x.description,scenario:'',personality:'',mes_example:'',first_mes:'',creatorcomment:'',
      data:{name:x.name,description:x.description,creator_notes:'',character_version:'',extensions:i===0?extensions:{}}
    })));
    chat.splice(0,chat.length,...next.messages.map(m=>({
      uid:m.id,name:m.role==='user'?next.playerName:next.characterName,is_user:m.role==='user',is_system:m.role==='system',
      mes:m.content,send_date:'',swipe_id:0,swipes:[m.content],swipe_info:[],extra:{},...(extra.get(m.id)??saved.values?.[m.id]),
    })));
    // Keep the game namespace separate from a plugin's own variable keys.
    chat_metadata.variables??={};
    chat_metadata.variables.game=next.variables;
    world_names.splice(0,world_names.length,...next.worldBooks.map(w=>w.name));
    selected_world_info.splice(0,selected_world_info.length,...next.worldBooks.filter(w=>w.enabled).map(w=>w.name));
    const box=document.getElementById('chat');
    box.replaceChildren();
    for(let index=Math.max(0,chat.length-25);index<chat.length;index++){
      const msg=chat[index];
      const row=$('<div class="mes"><div class="mes_block"><div class="mes_text"></div></div></div>');
      row.attr({mesid:index,is_user:String(msg.is_user),is_system:String(msg.is_system),ch_name:msg.name});
      row.find('.mes_text').text(msg.mes);
      box.append(row[0]);
    }
    const last=chat.at(-1);
    return !last?null:old?.uid===last.uid ? (old.mes!==last.mes ? 'MESSAGE_UPDATED' : null)
      : chat.some(m=>m.uid===old?.uid) || !old ? (last.is_user?'MESSAGE_SENT':'MESSAGE_RECEIVED') : 'MESSAGE_DELETED';
  }
  sync(game);
  const getCurrentChatId=()=>activeGame.chatId;
  const getPresetManager=()=>({
    getPresetList:()=>({presets:[oai_settings],preset_names:{'轮回乐园':0}}),
    getSelectedPreset:()=>0,getSelectedPresetName:()=>'轮回乐园',getPreset:()=>oai_settings,
    getPresetByName:()=>oai_settings,getPresetNames:()=>['轮回乐园'],savePreset:async()=>save(),
  });
  const loadWorldInfo=async name=>{
    const book=activeGame.worldBooks.find(w=>w.name===name);
    if(!book) return null;
    return {entries:Object.fromEntries(book.entries.map(e=>[e.uid,{...e,disable:!e.enabled}]))};
  };
  const macros=new Map();
  const substituteParams=text=> typeof text!=='string'?text:text.replace(/\{\{([^{}\n]+)\}\}/g,(all,key)=>{
    const [name,param]=key.trim().split('::');
    const lookup={char:activeGame.characterName,user:activeGame.playerName,lastMessage:chat.at(-1)?.mes,lastMessageId:chat.length-1};
    if(name==='getvar')return _.get(chat_metadata.variables,param,'');
    if(name==='getglobalvar')return _.get(extension_settings.variables?.global,param,'');
    if(macros.has(name))return macros.get(name)(param)??'';
    return Object.hasOwn(lookup,name)?lookup[name]??'':all;
  });
  const t=(parts,...args)=>typeof parts==='string'?parts:parts.reduce((s,v,i)=>s+v+(args[i]??''),'');
  const extensionTypes=Object.fromEntries(entries.map(p=>['third-party/'+p.id,'local']));
  const renderExtensionTemplate=(id,name,params={})=>{
    const template=files['/scripts/extensions/'+id+'/'+name+'.html'];
    if(!template)throw Error('扩展模板不存在 '+id+'/'+name);
    return Handlebars.compile(template)(params);
  };
  const commands=new Map();
  class Argument {
    constructor(...args){this.args=args}
    static fromProps(opts){return Object.assign(new this(),opts)}
  }
  const SlashCommandParser={addCommandObject(cmd){commands.set(cmd.name,cmd); for(const alias of cmd.aliases||[])commands.set(alias,cmd)}};
  async function executeSlashCommandsWithOptions(text){
    const [name,...rest]=text.trim().replace(/^\//,'').split(/\s+/);
    const arg=rest.join(' ');
    if(name==='setvar'||name==='setglobalvar'){
      const key=rest.shift()?.replace(/^key=/,'');
      if(!key)return {pipe:''};
      const target=name==='setvar'?chat_metadata.variables:(extension_settings.variables??={global:{}}).global;
      _.set(target,key,rest.join(' '));saveSoon();return {pipe:rest.join(' ')};
    }
    if(name==='getvar'||name==='getglobalvar')return {pipe:substituteParams('{{'+name+'::'+arg+'}}')};
    if(name==='echo'){notice(arg);return {pipe:arg}}
    if(name==='input'){ $('#send_textarea').val(arg);return {pipe:arg} }
    const command=commands.get(name);
    if(!command)throw Error('尚未支持命令 /'+name);
    return {pipe:await command.callback({},arg)};
  }
  function setExtensionPrompt(name,value,position=0,depth=0,scan=false,role=0) {
    if(!value) delete extension_prompts[name];
    else extension_prompts[name]={value,position,depth,scan,role};
  }
  const getContext=()=>({...core,chatId:getCurrentChatId(),characterId:0,name1:activeGame.playerName,name2:activeGame.characterName,
    chatMetadata:chat_metadata,extensionSettings:extension_settings,extensionPrompts:extension_prompts,
    mainApi:'openai',eventTypes:event_types,userAvatar:'user.png',characterName:activeGame.characterName,generate:unsupported,
    chatCompletionSettings:oai_settings,powerUserSettings:power_user,saveChat:save,saveMetadata:save,saveSettingsDebounced:saveSoon,
    getCharacterCardFields:()=>({...characters[0]?.data}),substituteParams,substituteParamsExtended:substituteParams});
  const core={
    getContext,chat,chat_metadata,characters,groups:[],groupId:undefined,selected_group:null,world_names,selected_world_info,world_info:{},
    name1:game.playerName,name2:game.characterName,this_chid:0,main_api:'openai',is_send_press:false,is_group_generating:false,
    online_status:'no_connection',user_avatar:'user.png',system_avatar:'',default_avatar:'',default_user_avatar:'user.png',
    oai_settings,power_user,extension_settings,extensionTypes,extension_prompts,eventSource,event_types,eventTypes:event_types,
    extension_prompt_roles:{SYSTEM:0,USER:1,ASSISTANT:2},extension_prompt_types:{IN_PROMPT:0,IN_CHAT:1,BEFORE_PROMPT:2,NONE:-1},
    system_message_types:{},MAX_INJECTION_DEPTH:10000,DEFAULT_DEPTH:4,DEFAULT_WEIGHT:100,METADATA_KEY:'world_info',
    world_info_logic:{AND_ANY:0,NOT_ALL:1,NOT_ANY:2,AND_ALL:3},world_info_position:{before:0,after:1,atDepth:4},
    world_info_include_names:false,wi_anchor_position:{},persona_description_positions:{},metadata_keys:{},NOTE_MODULE_NAME:'2_floating_prompt',
    getPresetManager,loadWorldInfo,getWorldInfoSettings:()=>({world_info:{globalSelect:selected_world_info}}),
    getWorldInfoPrompt:async()=>({worldInfoString:'',worldInfoBefore:'',worldInfoAfter:'',worldInfoDepth:[],anBefore:[],anAfter:[]}),
    saveWorldInfo:unsupported,deleteWorldInfo:unsupported,createNewWorldInfo:unsupported,convertCharacterBook:identity,
    newWorldInfoEntryTemplate:{},setWorldInfoButtonClass:noop,shouldWIAddPrompt:()=>false,
    getRegexedString:identity,regex_placement:{USER_INPUT:1,AI_OUTPUT:2,SLASH_COMMAND:3,WORLD_INFO:5,REASONING:6},
    getCurrentChatId,getLastMessageId:()=>chat.length-1,getCharacterCardFields:()=>({...characters[0]?.data}),getCharacters:()=>characters,
    getOneCharacter:async id=>characters[id],getCharaFilename:()=>characters[0]?.name,getPastCharacterChats:async()=>[],
    getRequestHeaders:()=>({'Content-Type':'application/json'}),getThumbnailUrl:()=>'',getUserAvatar:()=>'',getUserAvatars:()=>[],
    getMaxContextSize:()=>128000,getTokenCountAsync:async s=>Math.ceil(String(s).length/2),getChatCompletionModel:()=>activeGame.model||'',
    messageFormatting:s=>escape(s).replaceAll('\n','<br>'),substituteParams,substituteParamsExtended:substituteParams,baseChatReplace:substituteParams,
    cleanUpMessage:identity,parseMesExamples:()=>[],getBiasStrings:()=>({}),extractReasoningFromData:()=>'',countOccurrences:(s,x)=>s.split(x).length-1,
    setExtensionPrompt,getExtensionPromptRoleByName:n=>({user:1,assistant:2})[n]??0,renderExtensionTemplate,renderExtensionTemplateAsync:async(...a)=>renderExtensionTemplate(...a),
    saveChatConditional:save,saveCharacterDebounced:saveSoon,saveSettings:save,saveSettingsDebounced:saveSoon,saveMetadata:save,saveMetadataDebounced:saveSoon,
    generateQuietPrompt:unsupported,Generate:unsupported,sendOpenAIRequest:unsupported,getStreamingReply:unsupported,stopGeneration:noop,
    promptManager:{},proxies:[],getEventSourceStream:unsupported,prepareOpenAIMessages:unsupported,setupChatCompletionPromptManager:unsupported,
    isImageInliningSupported:()=>false,tryParseStreamingError:noop,Prompt:Argument,PromptCollection:Argument,Message:Argument,MessageCollection:Argument,ChatCompletion:Argument,
    getCurrentLocale:()=>'zh-cn',t,translate:identity,isMobile:()=>innerWidth<700,isAdmin:()=>false,isOdd:n=>n%2!==0,
    MacrosParser:{registerMacro:(key,fn)=>macros.set(key,fn),unregisterMacro:key=>macros.delete(key)},
    SlashCommand:Argument,SlashCommandArgument:Argument,SlashCommandNamedArgument:Argument,SlashCommandEnumValue:Argument,SlashCommandParser,
    enumIcons:{},enumTypes:{},commonEnumProviders:{boolean:()=>()=>['true','false'].map(value=>new Argument(value))},ARGUMENT_TYPE:new Proxy({},{get:(_,k)=>k}),
    executeSlashCommandsWithOptions,POPUP_TYPE:{TEXT:1,CONFIRM:2,INPUT:3},callGenericPopup:async(text)=>{notice($(text).text()||String(text));return false},
    uuidv4:()=>crypto.randomUUID(),delay:ms=>new Promise(r=>setTimeout(r,ms)),isDataURL:s=>s?.startsWith('data:'),
    getStringHash:s=>[...String(s)].reduce((n,c)=>Math.imul(n,31)+c.charCodeAt(0)|0,0),
    parseRegexFromString:s=>{try{return new RegExp(s)}catch{return null}},
    getSanitizedFilename:s=>String(s).replace(/[\\/:*?"<>|]/g,'_'),ensureImageFormatSupported:identity,
    download:(data,name,type)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)},
    Stopwatch:class{async tick(cb){await cb()}},getBase64Async:file=>new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(file)}),
    lodash:_,_,jQuery:$,$,moment,Handlebars,
  };
  for(const key of ['setOpenAIMessages','setOpenAIMessageExamples','activateSendButtons','deactivateSendButtons','printCharacters','printMessages','showSwipeButtons','reloadMarkdownProcessor','favsToHotswap','setGenerationProgress','scrollChatToBottom','flushEphemeralStoppingStrings','unshallowCharacter','reloadCurrentChat'])core[key]=noop;
  for(const key of ['addOneMessage','clearChat','deleteCharacter','selectCharacterById','setUserName','setUserAvatar','showFontAwesomePicker','getImageSizeFromDataURL'])core[key]=unsupported;
  window.SillyTavern={getContext,libs:core};
  $('#send_but').on('click',()=>port.postMessage({type:'draft',chatId:getCurrentChatId(),text:$('#send_textarea').val()}));
  $(document).on('click','.inline-drawer-toggle',function(){$(this).closest('.inline-drawer').children('.inline-drawer-content').toggle()});
  return {core,notice,sync,save,saveSoon};
}
