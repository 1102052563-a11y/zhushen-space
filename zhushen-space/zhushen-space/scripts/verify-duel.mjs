import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p && existsSync(p));
const browser=await chromium.launch({headless:true,executablePath:chrome});
const offline=new URL('../dist-duel/training.html',import.meta.url).href;
const errors=[];
async function open(viewport, url=offline){
  const p=await browser.newPage({viewport,serviceWorkers:'block'});
  p.setDefaultTimeout(10000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{
    if(url===offline && !/^(file|blob|data):/.test(r.url())) errors.push('演练发出网络请求 '+r.url().slice(0,80));
  });
  if(url===offline) p.on('requestfailed',r=>errors.push(r.url().slice(0,70)));
  await p.route(/^https?:/,r=>new URL(r.request().url()).hostname==='127.0.0.1' ? r.continue() : r.abort());
  await p.goto(url);
  return p;
}
try {
  if(process.argv.includes('--game')){
    const main=await open({width:1380,height:830},'http://127.0.0.1:14637/');
    await main.waitForFunction(()=>document.getElementById('root')?.children.length>0);
    await main.waitForTimeout(1000);
    const summary=(await main.locator('body').innerText()).trim().slice(0,100);
    console.log('独立整卡入口',summary.replaceAll('\n',' '));
    await main.close();
    const web=await open({width:1380,height:830},'http://127.0.0.1:14637/training.html');
    await web.getByRole('button',{name:/开始演练/}).waitFor();
    await web.close();
  }
  const scenarios=['巡桥刀客','守灯人','钩镰手','执刑官'];
  for(const [i,scene] of scenarios.entries()){
    const p=await open(i%2 ? {width:390,height:844} : {width:1366,height:768});
    const key = name=>p.getByRole('button',{name,exact:typeof name==='string'}).first();
    const pick = async name=>key(name).click();
    const start=async()=>{await pick(/开始演练/);await pick('4x')};
    const close=async()=>{
      await key('关闭').waitFor({timeout:30000});
      const end=(await p.getByRole('dialog').innerText()).split('\n').find(x=>/战斗胜利|战斗失败|已撤离/.test(x));
      assert(end,scene+' 没有结算');
      await pick('关闭');
      const report=await p.locator('main article').innerText();
      assert.match(report,/试炼战报/);
      await p.getByText('逐手回看',{exact:true}).click();
      console.log(scene, end, '记录数',await p.locator('main article details p').count(), report.slice(0,96).replaceAll('\n',' '));
      return end;
    };
    await pick(new RegExp(scene));
    await p.locator('select').nth(0).selectOption(['1','3','4','8'][i]);
    await p.locator('select').nth(1).selectOption(['蓝色','无武器','紫色','史诗级'][i]);
    await p.locator('select').nth(2).selectOption(['晴朗','暴雨','迷雾','大雪'][i]);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(i===2) await p.getByLabel('手动控制闻笛').check();
    await start();
    if(i===0){
      await pick(/流光三叠/);
      assert.match(await p.getByRole('dialog').innerText(),/预计 HP −320/);
      await pick('出手');await pick('数值明细');
      const details=await p.getByRole('dialog').innerText();
      assert.match(details,/连击 3 段/);
      assert.match(details,/物攻 320 × 150% · 物防 210（减伤 33.3%）/);
      await pick('战斗叙事');
    }
    if(i===2){
      await pick('保护');await pick('出手');
    }
    if(i===3){
      await pick(/截脉/);
      await pick('出手');
    }
    await pick(/自动/);
    await close();
    if(i===0){
      await start();
      await pick('撤退');await pick('出手');
      assert.match(await close(),/撤离/);
      await p.reload();
      await key(/开始演练/).waitFor();
      assert.equal(await p.locator('main article').count(),0);
    }
    await p.close();
  }
  assert.deepEqual(errors,[]);
  console.log('浏览器验证通过');
} catch (e) {
  for (const p of browser.contexts().flatMap(c=>c.pages())) {
    console.error((await p.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(-800));
    await p.screenshot({path:fileURLToPath(new URL('../../验证异常.png',import.meta.url))}).catch(()=>{});
  }
  console.error(errors);
  throw e;
} finally { await browser.close(); }
