'use strict';
const {openGame, read, run} = require('./verify-domain-common.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const dest=process.env.ZS_POWER_SHOTS;
if(dest) require('node:fs').mkdirSync(dest,{recursive:true});
const shot=(p,n)=>dest?p.screenshot({path:path.join(dest,n+'.png')}):Promise.resolve();
async function scenario(browser,mode){
 const calls=[];
 const game=await openGame(browser,{models:['text'],keys:['zhushen-save-v1','drpg-misc','drpg-resource','drpg-player-evo'],progress:s=>({player:read(s,'zhushen-save-v1').player,turn:read(s,'drpg-misc').turnCount,resources:read(s,'drpg-resource').resources,form:read(s,'drpg-resource').power}),
   respond:({prompt})=>{calls.push(prompt);return '穿过石阶，检查周围。<UpdateVariable><Analysis>Await next turn.</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>'}});
 const {page,button,composer}=game;
 const panel=page.getByRole('dialog',{name:'力量体系'});
 const tab=name=>panel.getByRole('button',{name,exact:true}).click();
 const open=()=>page.locator('.dossier-vital-tools').getByText('力量体系',{exact:true}).click();
 const field=name=>panel.getByLabel(name,{exact:true});
 const set=async(name,val)=>field(name).fill(String(val));
 const safe=async()=>{const bad=await panel.evaluate(el=>Array.from(el.querySelectorAll('main,aside,section,button,.pow-grid,.pow-preview,.pow-entry,.pow-shell,.pow-body,.pow-content')).filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className));assert.deepEqual(bad,[])};
 try{
   if(mode==='web')await page.addInitScript(()=>{if(location.origin==='https://local.test')localStorage.setItem('lunhui-next-game-variable-mode',JSON.stringify({version:0,state:{mode:'mvu'}}))});
   await game.start('试验角色');
   await open();await panel.waitFor();await safe();
   await tab('自定义');
   assert.equal(await field('体系名称（选填）').inputValue(),'');
   await set('体系名称（选填）','我的体系');await set('血条名称','生命测试');await set('蓝条名称','法力测试');
   await panel.getByText(/添加能量条/).first().click();await tab('保存设置');
   assert.match(await panel.getByRole('status').first().innerText(),/填写/);
   assert.equal(await field('能量名称').inputValue(),'');await set('能量名称','自定义储量');await set('当前值',80);
   await tab('形态');await panel.getByText(/添加形态/).click();assert.equal(await field('形态名称').inputValue(),'');await set('形态名称','自选外观');
   await set('开启门槛',60);await set('启动消耗',20);await set('每次维持消耗',10);
   await set('持续次数',3);await set('攻击加成 (%)',10);
   await shot(page,mode+'-form');await tab('样式');
   assert.equal(await panel.locator('.pwm-choice').count(),10);
   for(const b of await panel.locator('.pwm-choice').all())await b.click();
   await safe();await shot(page,mode+'-looks');
   for(const width of [320,390]){
    await page.setViewportSize({width,height:780});await safe();await shot(page,mode+'-'+width);
    await tab('形态');await panel.locator('.pow-entry summary').first().click();await safe();await tab('样式');
   }
   await page.setViewportSize({width:1360,height:840});await tab('保存设置');
   await panel.waitFor({state:'detached'});await page.locator('.pow-strip button').click();
   await game.until(s=>s.live.form?.activeId&&s.live.resources[0].cur===60);await shot(page,mode+'-hero');
   assert.equal(calls.length,1);await composer.fill('往前走。');await composer.press('Enter');
   const second=await game.settled(2);
   assert.equal(second.live.resources[0].cur,50);assert.equal(second.live.form.elapsed,1);
   assert.equal(second.auto.resources[0].cur,50);assert.equal(second.live.form.styleId,9);
   assert.ok(calls[1].includes('自选外观'));assert.equal(calls.length,2);
   await page.evaluate(()=>{if(location.origin==='https://local.test')localStorage.setItem('drpg-pending-started',JSON.stringify({__rf:1,v:'1',t:Date.now()}))});
   await page.reload();await composer.waitFor();await page.setViewportSize({width:390,height:844});
   await button('角色面板').click();await page.locator('.pow-strip button').getByText('解除',{exact:true}).or(page.locator('.pow-strip button')).first().click();
   await open();await tab('默认');await tab('保存设置');await panel.waitFor({state:'detached'});
   await game.until(s=>s.live.form?.enabled===false&&s.live.resources.length===0);
   await open();await tab('自定义');await tab('保存设置');await panel.waitFor({state:'detached'});
   await game.until(s=>s.live.form?.enabled&&s.live.resources[0]?.cur===50&&!s.live.form.activeId);
   assert.match(await page.locator('.pow-strip').innerText(),/还差 10/);
   await open();assert.equal(await field('体系名称（选填）').inputValue(),'我的体系');
   await tab('形态');await panel.getByText(/添加形态/).click();
   const last=panel.locator('.pow-entry').last();
   await last.getByLabel('形态名称').fill('临时形态');await last.getByLabel('使用能量').selectOption('@hp');
   await last.getByLabel('启动消耗').fill('3');await safe();await tab('保存设置');
   await panel.waitFor({state:'detached'});
   const base=await game.until(s=>s.live.form?.forms?.length===2);
   const select=page.locator('.pow-strip select');
   await select.selectOption({label:'临时形态'});
   await page.locator('.pow-strip button').click();
   await game.until(s=>s.live.form?.activeId&&s.live.player.hp===base.live.player.hp-3&&s.live.resources.length===1);
   await page.locator('.pow-strip button').click();
   await open();await tab('形态');await last.locator('summary').click();
   await last.getByLabel('使用能量').selectOption('@ep');await tab('保存设置');
   await panel.waitFor({state:'detached'});await select.selectOption({label:'临时形态'});
   await page.locator('.pow-strip button').click();
   await game.until(s=>s.live.form?.activeId&&s.live.player.mp===base.live.player.mp-3&&s.live.resources.length===1);
   assert.equal(calls.length,2);assert.deepEqual(game.errors,[]);
   console.log('PASS',mode,'custom, 10 styles, entry, upkeep, save, restore, mobile, mode, no extra AI');
 }catch(e){console.error(game.errors, (await page.locator('body').innerText()).slice(-380));await shot(page,mode+'-failure');throw e}
 finally{await game.close()}
}
run(scenario,['web','desktop'],['web']).catch(e=>{console.error(e);process.exitCode=1});
