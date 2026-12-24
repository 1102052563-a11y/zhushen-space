// Run with: node scripts/plugin-probe.mjs (Chrome or CHROME_PATH). Uses only disposable browser state.
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';

const server=await createServer({configFile:false,publicDir:false,css:{postcss:{plugins:[]}},
  server:{watch:null,host:'127.0.0.1',port:0,fs:{allow:[process.cwd()]}},logLevel:'error',optimizeDeps:{noDiscovery:true}});
await server.listen();
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync),headless:true});
  const page=await browser.newPage({viewport:{width:1080,height:820}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',s=>{if(s.type()==='error')errors.push(s.text().slice(0,360))});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='127.0.0.1'){errors.push('unexpected request '+url.hostname);return route.abort()}
    if(url.pathname==='/probe')return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
    if(/^\/plugins\/(JS-Slash-Runner|ST-Prompt-Template)\.zip$/.test(url.pathname))return route.fulfill({path:'public'+url.pathname});
    return route.continue();
  });
  await page.goto(server.resolvedUrls.local[0]+'probe');
  const states=await page.evaluate(async()=>{
    const host=window.host=await import('/src/plugins/host.ts');
    const snap=window.snap={chatId:'demo',playerName:'轮回者',characterName:'向导',turn:2,
      messages:[{id:1,role:'user',content:'你好'},{id:2,role:'assistant',content:'主神空间'}],
      characters:[],worldBooks:[],variables:{level:7}};
    host.syncPluginGame(snap);
    const initial=await host.listPlugins();
    if(initial.some(p=>p.enabled)||document.querySelector('iframe'))throw Error('plugins started by default');
    for(const p of initial)await host.setPluginEnabled(p.id,true);
    await host.showPlugin('JS-Slash-Runner');
    return host.listPlugins();
  });
  console.log('Loaded',states);
  assert.ok(states.every(p=>p.state==='active')&&states.length===2);
  const frame=()=>page.mainFrame().childFrames()[0];
  await frame().locator('#tavern_helper .inline-drawer-content').first().waitFor({state:'visible'});
  assert.deepEqual(await frame().evaluate(()=>TavernHelper.getChatMessages('0-1').map(m=>m.message)),['你好','主神空间']);
  assert.equal(await frame().evaluate(()=>EjsTemplate.evalTemplate('<%= 6*7 %>')),'42');
  await frame().evaluate(()=>TavernHelper.replaceScriptTrees([{type:'script',enabled:true,name:'QA',content:'insertOrAssignVariables({proof:getChatMessages(0)[0].message})'}],{type:'global'}));
  await frame().waitForFunction(()=>TavernHelper.getVariables().proof==='你好');
  const prompt=()=>page.evaluate(async()=>{
    const out=await host.processPluginPrompts([{role:'system',content:'<%= 6 * 7 %> / <%= variables.game.level %> / <%= TavernHelper.getChatMessages(0)[0].message %>'},{role:'user',content:'行动'}],new AbortController().signal);
    return out[0].content;
  });
  assert.equal(await prompt(),'42 / 7 / 你好');
  await frame().evaluate(()=>{TavernHelper.replaceScriptTrees([],{type:'global'});TavernHelper.insertOrAssignVariables({persistent:'this-chat'})});
  await page.evaluate(()=>host.showPlugin('ST-Prompt-Template'));
  await frame().locator('#prompt_template_settings .inline-drawer-content').first().waitFor({state:'visible'});
  await page.evaluate(()=>host.reloadPlugin('JS-Slash-Runner'));
  assert.equal(await frame().evaluate(()=>TavernHelper.getVariables().persistent),'this-chat');
  await page.evaluate(()=>host.syncPluginGame({...snap,chatId:'next-chat',variables:{level:8}}));
  assert.equal(await prompt(),'42 / 8 / 你好');
  assert.equal(await frame().evaluate(()=>TavernHelper.getVariables().persistent),undefined);
  await page.evaluate(()=>host.setPluginEnabled('JS-Slash-Runner',false));
  assert.equal(await frame().evaluate(()=>EjsTemplate.evalTemplate('<%= 6*7 %>')),'42');
  await page.evaluate(()=>host.setPluginEnabled('ST-Prompt-Template',false));
  assert.equal(await page.locator('iframe').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed: real helper scripts, game messages, variables, EJS, UI, reload, chat switch, disabled startup, no outbound requests.');
}finally{await browser?.close();await server.close()}
