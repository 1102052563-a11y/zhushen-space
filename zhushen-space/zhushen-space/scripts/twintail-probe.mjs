// Run with a local TavernHelper script JSON. No external traffic or real user storage.
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {existsSync,readFileSync} from 'node:fs';
import {randomBytes,createHash,createHmac,createCipheriv,pbkdf2Sync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import assert from 'node:assert/strict';

const scriptFile=process.argv[2];
if(!scriptFile)throw Error('请指定外部双马尾脚本 JSON 的路径。');
const original=JSON.parse(readFileSync(scriptFile,'utf8').replace(/^\uFEFF/,''));
const version=original.name.match(/v(\d+\.\d+\.\d+)$/)?.[1];
if(!version)throw Error('没有找到脚本版本。');
// Simulate a newer local release without changing the supplied script.
const password=randomBytes(16).toString('hex');
const fixtureVersion=version.replace(/\d+$/,n=>String(Number(n)+1));
function testPackage(){
  const script={...original,name:original.name.replace(version,fixtureVersion),
    content:original.content.replace(version,fixtureVersion).replace(version,fixtureVersion)};
  const header=Buffer.concat([Buffer.from('TTU1'),Buffer.alloc(5),randomBytes(32)]);
  header[4]=1;
  header.writeUInt32BE(100000,5);
  const key=pbkdf2Sync(password,header.subarray(9,25),100000,64,'sha256');
  const cipher=createCipheriv('aes-256-ctr',key.subarray(0,32),header.subarray(25));
  const data=Buffer.concat([header,cipher.update(gzipSync(JSON.stringify(script))),cipher.final()]);
  return Buffer.concat([data,createHmac('sha256',key.subarray(32)).update(data).digest()]);
}
const bytes=testPackage();
const manifest={latest:fixtureVersion,notes:['本地测试公告'],package:{
  path:'releases/test.enc',format:'TTU1',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),
}};
const server=await createServer({configFile:false,publicDir:false,css:{postcss:{plugins:[]}},
  server:{watch:null,host:'127.0.0.1',port:0,fs:{allow:[process.cwd()]}},logLevel:'error',optimizeDeps:{noDiscovery:true}});
await server.listen();
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync),headless:true});
  const page=await browser.newPage({viewport:{width:1080,height:820}});
  page.setDefaultTimeout(15000);
  const errors=[],requests=[];
  page.on('pageerror',e=>{errors.push(String(e));console.error(e.message)});
  page.on('console',s=>{
    if(s.type()==='error')errors.push(s.text().slice(0,360));
    if(['error','warning'].includes(s.type())||s.text().includes('已加载'))console.log(s.type(),s.text().slice(0,260));
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(['raw.githubusercontent.com','api.github.com'].includes(url.hostname)&&url.pathname.endsWith('/update.json')){
      requests.push(url.pathname);
      return route.fulfill({json:manifest});
    }
    if(url.hostname==='raw.githubusercontent.com'&&url.pathname==='/xxs-ddc/st-4a-guard/main/releases/test.enc'){
      requests.push(url.pathname);
      return route.fulfill({body:bytes,contentType:'application/octet-stream'});
    }
    if(url.hostname!=='127.0.0.1'){errors.push('unexpected request '+url.hostname);return route.abort()}
    if(url.pathname==='/probe')return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
    if(/^\/plugins\/(JS-Slash-Runner|ST-Prompt-Template)\.zip$/.test(url.pathname))return route.fulfill({path:'public'+url.pathname});
    return route.continue();
  });
  const frame=()=>page.mainFrame().childFrames()[0];
  await page.goto(server.resolvedUrls.local[0]+'probe');
  await page.evaluate(async()=>{
    const host=window.host=await import('/src/plugins/host.ts');
    const snap=window.snap={chatId:'demo',playerName:'轮回者',characterName:'向导',turn:2,
      messages:[{id:1,role:'user',content:'你好'},{id:2,role:'assistant',content:'主神空间'}],
      model:'gemini-4a',characters:[],worldBooks:[],variables:{level:7}};
    host.syncPluginGame(snap);
  });
  const inactive=async()=>{
    await assert.rejects(page.evaluate(()=>host.showTwintail()),/导入并启用/);
    assert.equal(await page.evaluate(()=>!!host.pluginStoryPort()),false);
    assert.equal(await page.evaluate(async()=>(await host.listPlugins()).some(p=>p.twintailActive)),false);
  };
  await inactive();
  assert.equal(await page.evaluate(()=>host.hasEnabledPlugins()),false);
  await page.evaluate(async()=>{
    await host.setPluginEnabled('JS-Slash-Runner',true);
    await host.showPlugin('JS-Slash-Runner');
  });
  await inactive();
  assert.equal(await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'}).length),0);
  assert.deepEqual(requests,[]);
  await frame().getByText('脚本',{exact:true}).first().click();
  await frame().getByText('导入',{exact:true}).click();
  await frame().getByText('全局脚本库',{exact:true}).click();
  const chooser=page.waitForEvent('filechooser');
  await frame().getByText('确认',{exact:true}).click();
  await (await chooser).setFiles(scriptFile);
  const toggle=frame().locator('.fa-toggle-off').first();
  await toggle.waitFor();
  const imported=await frame().evaluate(()=>{
    const [s]=TavernHelper.getScriptTrees({type:'global'});
    return {id:s.id,enabled:s.enabled};
  });
  assert.notEqual(imported.id,original.id);
  assert.equal(imported.enabled,false);
  await inactive();
  await toggle.click();
  const open=async()=>{
    await page.waitForFunction(()=>!!host.pluginStoryPort());
    assert.equal(await page.evaluate(async()=>(await host.listPlugins()).some(p=>p.twintailActive)),true);
    await page.evaluate(()=>host.showTwintail());
  };
  const check=async(expected=version)=> {
    await frame().locator('#twintail-console-panel').waitFor({state:'visible'});
    const names=await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'}).map(t=>t.name));
    console.log('Global scripts',names);
    assert.deepEqual(names,['双马尾插件 v'+expected]);
  };
  await open();
  await check();
  if(process.env.TT_OUT)await page.screenshot({path:process.env.TT_OUT+'/panel.png'});
  await page.waitForFunction(()=>window.host.pluginStoryPort());
  for(const stream of [true,false]){
    const result=await page.evaluate(async stream=>{
      const {sendPluginStory}=await import('/src/plugins/storyTransport.ts');
      const messages=[{role:'system',content:'你是游戏向导。'},{role:'user',content:'走进大厅。'}];
      let sent=0,modified;
      const response=await sendPluginStory(host.pluginStoryPort,{model:'gemini-4a',messages,stream,max_tokens:4096},
        AbortSignal.timeout(10000),async body=>{
          sent++;
          modified=body.messages.length!==2||body.messages.some((m,i)=>m.content!==messages[i]?.content);
          const answer={role:'assistant',content:'你推开了大门。'};
          const packet=choices=>'data: '+JSON.stringify({choices})+'\n\n';
          return stream?new Response(packet([{index:0,delta:answer}])+packet([{index:0,delta:{},finish_reason:'stop'}])+'data: [DONE]\n\n',
            {headers:{'content-type':'text/event-stream'}}):Response.json({choices:[{index:0,message:answer,finish_reason:'stop'}]});
        });
      return {sent,modified,received:(await response.text()).includes('你推开了大门。')};
    },stream);
    console.log('Story',stream,result);
    assert.equal(result.sent,1);
    assert.ok(result.received);
    assert.ok(result.modified);
  }
  await page.evaluate(()=>host.showTwintail());
  await check();
  await page.evaluate(()=>host.showPlugin('JS-Slash-Runner'));
  await frame().locator('.fa-toggle-on').first().click();
  await page.waitForFunction(()=>!host.pluginStoryPort());
  await inactive();
  await page.evaluate(()=>host.reloadPlugin('JS-Slash-Runner'));
  await inactive();
  assert.equal(await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'})[0].enabled),false);
  console.log('Passed: disabled script stays disabled.');
  await page.evaluate(()=>host.showPlugin('JS-Slash-Runner'));
  await frame().getByText('脚本',{exact:true}).first().click();
  await frame().locator('.fa-toggle-off').first().click();
  await open();
  await check();
  await page.evaluate(()=>host.reloadPlugin('JS-Slash-Runner'));
  await open();
  await check();
  await frame().locator('[data-tab="entry"]').click();
  await page.waitForTimeout(400);
  const input=frame().locator('[data-role="updatePassInput"]');
  const apply=frame().locator('[data-action="applyEncryptedUpdate"]');
  await input.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  if(process.env.TT_OUT)await page.screenshot({path:process.env.TT_OUT+'/update.png'});
  await page.setViewportSize({width:390,height:844});
  await input.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  if(process.env.TT_OUT)await page.screenshot({path:process.env.TT_OUT+'/mobile.png'});
  await apply.click({trial:true});
  await page.setViewportSize({width:1080,height:820});
  await input.fill('invalid');
  await apply.click();
  await frame().waitForFunction(()=>document.querySelector('[data-role="updatePassStatus"]')?.textContent.includes('口令错误'));
  await check();
  await frame().evaluate(()=>TavernHelper.updateScriptTreesWith(trees=>{
    trees[0].data.keep='preserved';
    return trees;
  },{type:'global'}));
  await input.fill(password);
  await apply.click();
  await frame().waitForFunction(v=>TavernHelper.getScriptTrees({type:'global'})[0]?.name.endsWith(v),fixtureVersion);
  await page.evaluate(()=>host.flushPluginSettings());
  const savedSnap=await page.evaluate(()=>snap);
  await page.reload();
  await page.evaluate(async snap=>{
    window.host=await import('/src/plugins/host.ts');
    host.syncPluginGame(snap);
    await host.showPlugin('JS-Slash-Runner');
  },savedSnap);
  await open();
  await check(fixtureVersion);
  assert.equal(await frame().evaluate(()=>TavernHelper.getScriptTrees({type:'global'})[0].data.keep),'preserved');
  assert.ok(requests.filter(r=>r.endsWith('.enc')).length===2);
  console.log('Passed: wrong password rejected, test update installed in place, data preserved after reload.');
  assert.deepEqual(errors,[]);
} finally {await browser?.close();await server.close()}
