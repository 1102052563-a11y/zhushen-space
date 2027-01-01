// Real TavernHelper + supplied script, with isolated, synthetic Metheus responses.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const [scriptFile, rulesFile, twintailFile] = process.argv.slice(2);
if(!scriptFile||!rulesFile)throw Error('请指定本机脚本和配套正则两个 JSON 文件');
const orig=JSON.parse(readFileSync(scriptFile,'utf8').replace(/^\uFEFF/,''));
const rules=JSON.parse(readFileSync(rulesFile,'utf8').replace(/^\uFEFF/,''));
const server = await createServer({ configFile:false, publicDir:false, css:{postcss:{plugins:[]}},
  server:{ watch:null, host:'127.0.0.1', port:0, fs:{allow:[process.cwd()]} },logLevel:'error',
  optimizeDeps:{noDiscovery:true,include:['react','react-dom','zustand','zustand/middleware','fflate','lz-string','lodash','opencc-js','howler','js-yaml','handlebars','dompurify']} });
await server.listen();
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync),headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(15000);
  const errors=[], sent=[];
  let app='Metheus', block=false, jpeg='';
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.on('console',s=>{if(s.type()==='error')console.error(s.text().slice(0,320))});
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.hostname!=='127.0.0.1'){errors.push('unexpected request '+url.hostname);return route.abort()}
    if(url.port==='8081'){
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'};
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(url.pathname==='/status')return route.fulfill({headers,json:{status:'ok',activity:true,app,version:'test'}});
      assert.equal(url.pathname,'/generate');
      const payload=req.postDataJSON();
      assert.equal(req.headers().authorization,undefined);
      sent.push(payload);
      if(block)await new Promise(r=>setTimeout(r,450));
      const img=app==='Metheus-Qing'?{img:'jpeg',image:jpeg}:{format:app==='Metheus-D'?'rgb':'raw',image:Buffer.alloc(32*32*3,99).toString('base64')};
      const frame=(name,extra)=> (app==='Metheus-Qing'?'':'event: '+name+'\n')+'data: '+JSON.stringify({type:name,...extra})+'\n\n';
      const body=payload.prompt==='error'?frame('error',{message:'model offline'}):
        frame('progress',{step:1,total_steps:2})+frame('complete',{...img,width:32,height:32,seed:55,generation_time_ms:234});
      return route.fulfill({headers,contentType:'text/event-stream',body});
    }
    if(url.pathname==='/probe')return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
    if(/^\/plugins\/(JS-Slash-Runner|ST-Prompt-Template)\.zip$/.test(url.pathname))return route.fulfill({path:'public'+url.pathname});
    return route.continue();
  });
  await page.goto(server.resolvedUrls.local[0]+'probe');
  const frame=()=>page.mainFrame().childFrames()[0];
  jpeg=await page.evaluate(async({orig,rules})=>{
    window.host=await import('/src/plugins/host.ts');
    window.m=await import('/src/plugins/metheus.ts');
    window.snap={chatId:'demo',playerName:'轮回者',characterName:'向导',turn:2,messages:[{id:2,role:'assistant',content:'山谷'}],
      characters:[],worldBooks:[],variables:{}};
    host.syncPluginGame(snap);
    const file=x=>new File([JSON.stringify(x)],'local.json');
    if(m.metheusVersion()||m.metheusRuleCount())throw Error('初次运行不应有任何内置生图脚本或正则');
    try {await m.showMetheus();throw Error('不应自动安装')}catch(e){if(!e.message.includes('导入'))throw e}
    try {await m.updateMetheus([file(orig),file([{}])]);throw Error('不应安装不兼容正则')}catch(e){if(!e.message.includes('正则 JSON'))throw e}
    if(m.metheusVersion())throw Error('错误导入');
    await m.updateMetheus(file(rules));
    if(m.metheusVersion()||m.metheusRuleCount()!==rules.length)throw Error('单独导入正则失败');
    await m.updateMetheus(file(orig));
    await m.updateMetheus([file(rules),file(orig)]);
    await m.showMetheus();
    const c=document.createElement('canvas');c.width=32;c.height=32;
    return c.toDataURL('image/jpeg').split(',')[1];
  },{orig,rules});
  await frame().locator('#ld-ui-panel').waitFor({state:'visible'});
  if(process.env.METHEUS_OUT)await page.screenshot({path:process.env.METHEUS_OUT+'/插件面板.png'});
  assert.equal(await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'})[0].content),orig.content);
  assert.equal(await frame().evaluate(()=>SillyTavern.getContext().extensionSettings.regex.length),5);
  await frame().locator('#ld-preset-save').click();
  await frame().locator('.ld-question input').fill('测试参数');
  await frame().locator('.ld-question button').last().click();
  assert.equal(await frame().locator('#ld-preset-sel').inputValue(),'测试参数');
  await frame().locator('#ld-preset-del').click();
  await frame().locator('.ld-question button').last().click();
  assert.equal(await frame().locator('#ld-preset-sel').inputValue(),'');
  await page.getByText('返回游戏').click();
  console.log('panel and regex OK');
  for(app of ['Metheus','Metheus-D','Metheus-Qing']){
    const image=await page.evaluate(async app=>{
      await m.connectMetheus();
      const {useImageGen}=await import('/src/store/imageGenStore.ts');
      const s=useImageGen.getState();
      if([s.portraitService,s.equipService,s.storyService].some(v=>v!=='metheus'))throw Error('未切换全部三个服务');
      const url=await m.generateMetheusImage(app);
      const image=new Image();image.src=url;await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    },app);
    assert.deepEqual(image,[32,32]);
    assert.deepEqual(sent.at(-1),{prompt:app});
    console.log(app,'OK');
  }
  await assert.rejects(page.evaluate(()=>m.generateMetheusImage('error')),/model offline/);
  block=true;
  const count=sent.length;
  const pending=page.evaluate(()=>{window.c=new AbortController();return m.generateMetheusImage('abort',c.signal).catch(e=>e.name)});
  for(let n=0;n<80&&sent.length===count;n++)await new Promise(r=>setTimeout(r,20));
  await page.evaluate(()=>c.abort());
  assert.equal(await pending,'AbortError');
  block=false;
  await page.evaluate(async()=>{await host.reloadPlugin('JS-Slash-Runner');await m.showMetheus()});
  await frame().locator('[data-target="ld-tab-gallery"]').click();
  await frame().waitForFunction(()=>document.querySelectorAll('#ld-gallery-grid img').length===3);
  assert.equal(await frame().evaluate(()=>SillyTavern.getContext().extensionSettings.regex.length),5);
  await page.getByText('返回游戏').click();
  const before=sent.length;
  const routes=await page.evaluate(async()=>{
    const {useNpc}=await import('/src/store/npcStore.ts');
    const {useItems}=await import('/src/store/itemStore.ts');
    const {generatePortrait,generateEquipment}=await import('/src/systems/imagePhases.ts');
    const {captureBackground}=await import('/src/systems/backgroundTasks.ts');
    const {generateStoryImages}=await import('/src/systems/storyImagePrompts.ts');
    const {useImageGen,effectiveEquipService}=await import('/src/store/imageGenStore.ts');
    const s=useImageGen.getState();
    const fields={id:'Test1',name:'铜剑',category:'武器',effect:'锋利',gradeDesc:'白',tags:[],addedAt:1,quantity:1};
    useItems.setState({items:[fields]});
    useNpc.getState().upsertNpc('C2',{name:'向导',imageTags:'silver hair',onScene:true});
    let rows=[{id:5,role:'assistant',content:'春雨。山间。',raw:'春雨。<local_img>rain</local_img>山间。【local_img】hills【/local_img】'}];
    const target={id:5,current:captureBackground(),updateFloor:(_,fn)=>{rows=fn(rows)}};
    const [portrait,equipment,story]=await Promise.all([
      generatePortrait({kind:'npc',id:'C2',name:'向导',fields:{},descForTags:'银发',imageTags:'silver hair'},s.portraitService,'',captureBackground()),
      generateEquipment({id:fields.id,fields,name:fields.name,descForTags:'铜剑'},effectiveEquipService(s),'',captureBackground()),
      generateStoryImages(rows[0].content,3,target,rows[0]),
    ]);
    const images=[useNpc.getState().npcs.C2.avatar,useItems.getState().items[0].image,...(rows[0].images||[]).map(i=>i.url)];
    return [portrait,equipment,story.ok,images.filter(x=>x?.startsWith('data:image/')).length];
  });
  assert.deepEqual(routes,[true,true,2,4]);
  assert.equal(sent.length-before,4);
  console.log('OK: game portrait, equipment and two inline illustrations through original plugin');
  const update=await page.evaluate(async orig=>{
    const newer={...orig,name:orig.name.replace('7.9.1','7.9.2')};
    return m.updateMetheus(new File([JSON.stringify(newer)],'local-test.json'));
  },orig);
  assert.match(update,/7\.9\.2/);
  await assert.rejects(page.evaluate(orig=>m.updateMetheus(new File([JSON.stringify(orig)],'older.json')),orig),/比当前版本旧/);
  app='unrelated';
  await assert.rejects(page.evaluate(()=>m.connectMetheus()),/无法识别/);
  app='Metheus';
  await page.evaluate(()=>m.showMetheus());
  await frame().locator('#ld-ui-panel').waitFor({state:'visible'});
  await assert.rejects(page.evaluate(()=>host.showTwintail()),/导入并启用/);
  if(twintailFile){
    const script=JSON.parse(readFileSync(twintailFile,'utf8').replace(/^\uFEFF/,''));
    await frame().evaluate(script=>TavernHelper.updateScriptTreesWith(
      trees=>[...trees,{...script,enabled:true}],{type:'global'}),script);
    await page.waitForFunction(()=>!!host.pluginStoryPort());
    await page.evaluate(()=>host.showTwintail());
    await frame().locator('#twintail-console-panel').waitFor({state:'visible'});
  }
  await page.evaluate(()=>m.showMetheus());
  await frame().locator('#ld-ui-panel').waitFor({state:'visible'});
  assert.equal(await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'}).length),twintailFile?2:1);
  await page.evaluate(()=>host.setPluginEnabled('JS-Slash-Runner',false));
  await assert.rejects(page.evaluate(()=>m.generateMetheusImage('off')),/启用/);
  assert.deepEqual(errors,[]);
  console.log('OK: errors, cancellation, gallery persistence, reopen, disable',twintailFile?'and twin coexistence':'without twin');
}finally{await browser?.close(); await server.close()}
