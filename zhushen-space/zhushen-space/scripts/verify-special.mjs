import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
const browser=await chromium.launch({headless:true,executablePath:chrome});
const page=await browser.newPage({viewport:{width:390,height:844}});
const offline=new URL('../dist-duel/training.html',import.meta.url).href;
const errors=[];
page.setDefaultTimeout(8000);
page.on('pageerror',e=>errors.push(e.message));
page.on('request',r=>{if(!/^(file|data|blob):/.test(r.url()))errors.push('网络请求 '+r.url().slice(0,70));});
const btn=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
const click=name=>btn(name).click();
const log=()=>page.getByRole('dialog').innerText();
const check=async text=>{await page.getByText(text).first().waitFor();};
const next=async round=>{
  await check(new RegExp('演练 · 第 '+round+' 回合'));
  await btn('出手').waitFor();
};
async function enter(mode){
  await page.goto(offline);
  await page.reload();
  await click(mode);
}
async function play(){
  await click(/开始演练/);
  await click('4x');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
try{
  await enter('生命转换');
  await play(); await click(/血契回流/);
  assert.match(await log(),/发动后 HP 960 · EP 288/);
  await click('出手');await next(2);await click('数值明细');
  const ledger=await log();
  assert.match(ledger,/支付 120 HP，恢复 180 EP/);
  assert.match(ledger,/回澜.+实际损失/);
  await click('撤销上一手');await next(1);
  assert.match(await log(),/1080.?\/.?1200/);
  assert.match(await log(),/108.?\/.?900/);
  console.log('生命转换、受伤回蓝和撤销通过');
  await enter('免死与复活');
  await play();await click('出手');await next(2);
  await click('数值明细');assert.match(await log(),/余命.+免死，保留 1 HP/);
  await click('出手');await next(3);
  assert.match(await log(),/还魂.+复活，恢复至 360 HP/);
  console.log('免死、次数消耗、后续复活通过');
  await page.setViewportSize({width:1366,height:768});
  await enter('规则对抗'); await play();
  await click(/破命印/);await click('出手');await next(2);
  await click(/封魂印/);await click('出手');await next(3);
  await click(/折锋重斩/);await click('出手');await btn('关闭').waitFor();
  await click('数值明细');
  const result=await log();
  assert.match(result,/突破了巡桥刀客的免死保护/);
  assert.match(result,/阻止了巡桥刀客复活/);
  assert.match(result,/战斗胜利/);
  console.log('破免死和禁复活通过');
  await enter('自定义');
  const spec=page.getByLabel('能力描述',{exact:true});
  await spec.fill('扣血回蓝'); await check('待适配');
  assert(await btn(/开始演练/).isDisabled());
  await spec.fill('消耗15%最大生命，恢复35%最大法力');
  await page.getByLabel('初始生命百分比').press('Home');
  await play();
  assert(await btn(/自拟能力/).isDisabled());
  console.log('自定义描述、信息不足与生命不足拦截通过');
  assert.deepEqual(errors,[]);
  console.log('特殊能力浏览器验证通过');
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(-1250),errors);
  await page.screenshot({path:fileURLToPath(new URL('../../特殊能力检查.png',import.meta.url))});
  throw error;
}finally{await browser.close()}

