import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';

import assert from 'node:assert/strict';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
const browser=await chromium.launch({headless:true,executablePath:chrome});
const page=await browser.newPage({viewport:{width:390,height:844}});
const offline=new URL('../dist-duel/training.html',import.meta.url).href;
const errors=[];
page.setDefaultTimeout(12000);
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
async function enter(mode,scene){
  await page.goto(offline);
  await page.reload();
  if(scene)await click(scene);
  await click(mode);
}
async function play(){
  await click(/开始演练/);
  await click('4x');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
try{
  const visibleConfirm=async()=>{
    const rect=await btn('出手').boundingBox();
    assert(rect && rect.y>=0 && rect.y+rect.height<=page.viewportSize().height+1,'出手按钮需直接可见 '+JSON.stringify(rect));
    assert(await page.locator('.cb-sheet').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  };
  await enter('状态演练',/^03/);await play();await click(/雾缚/);
  await visibleConfirm();
  assert.match(await log(),/预计虚弱 73\.6%/);
  assert.match(await log(),/预计虚弱 80%/);
  await click('出手');await next(2);await click('数值明细');
  assert.match(await log(),/行者「雾缚」 → 伏弩手/);
  assert.match(await log(),/行者「雾缚」 → 钩镰手/);
  await click(/枯潮/);await visibleConfirm();await click('出手');await next(3);
  const text=await log();
  assert.match(text,/使伏弩手获得【禁疗】/);
  assert.match(text,/使钩镰手获得【禁疗】/);
  assert.match(text,/禁疗生效/);
  console.log('手机群体减益：抗性、群体禁疗、双目标判定和出手布局通过');
  await enter('腐败之触');await play();
  assert.match(await log(),/预计腐败 60%/);
  await enter('腐败之触');await click('100% 复测');await play();
  for(let i=1;i<=5;i++){
    assert((await log()).includes('预计腐败 100% · '+(i-1)+' → '+i+' 层'));
    await visibleConfirm();await click('出手');await next(i+1);
    if(i===3)assert.match(await log(),/持续回复 24 点生命/);
  }
  await click('数值明细');
  const ledger=await log();
  assert.match(ledger,/达到 5 层，引爆并清空，造成 576 点真实伤害/);
  assert.match(ledger,/少回复 24 HP/);
  assert.match(ledger,/预计腐败 100% · 0 → 1 层/);
  await click('撤销上一手');await next(5);
  assert.match(await log(),/预计腐败 100% · 4 → 5 层/);
  console.log('手机腐败：默认概率、叠层、减疗、引爆、清空、撤销通过');
  await page.setViewportSize({width:1366,height:768});
  await enter('自定义');
  for(const name of ['降攻','降防','群体禁疗','群体虚弱','命中腐败','命中施毒']){
    await click(name);
    assert.equal(await page.locator('.spar-pending').count(),0);
    assert.match(await page.locator('.spar-diagnosis').innerText(),name.startsWith('命中')?/被动/:/主动/);
  }
  await play();await visibleConfirm();
  assert.match(await log(),/预计中毒 100% · 0 → 3 层/);
  await click('出手');await next(2);await click('数值明细');
  assert.match(await log(),/中毒 2 层/);
  assert.match(await log(),/中毒 3 层/);
  await enter('状态演练');await play();await click(/挫刃/);await visibleConfirm();
  assert.match(await log(),/攻击降低 30%/);
  await click('出手');await next(2);
  assert.match(await log(),/剩 1 次行动/);
  console.log('桌面自定义：六个示例、命中施毒衰减、降攻持续时间通过');
  assert.deepEqual(errors,[]);
  console.log('离线演练无网络请求、无页面错误');
}finally{
  await browser.close();
}

