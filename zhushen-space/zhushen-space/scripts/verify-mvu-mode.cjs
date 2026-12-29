'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 隔离浏览器内构造第 1 回合结算中断，不触碰玩家的本机存档。全部模型请求由本地应答。
const assert=require('node:assert/strict');
const {openGame,read,run}=require('./verify-domain-common.cjs');
const marker='drpg-unfinished-turn-v1';
const {openingHero,physician}=require('./verify-mvu-opening.cjs');
async function scenario(browser,mode){
  let calls=0;
  const game=await openGame(browser,{
    keys:['drpg-misc','drpg-player-evo','drpg-npc'],models:['text'],
    progress:s=>({turn:read(s,'drpg-misc').turnCount, job:read(s,'drpg-player-evo').profile?.profession,
      npc:Object.values(read(s,'drpg-npc').npcs??{}).find(n=>n.name==='叶青')}),
    respond:()=>{
      calls++;
      const patch=[...openingHero({职业:'侦察兵'}),{op:'insert',path:'/NPC/叶青',value:physician}];
      const code='<UpdateVariable><Analysis>Current profile.</Analysis><JSONPatch>'+JSON.stringify(patch)+'</JSONPatch></UpdateVariable>';
      return '我刚觉醒了天赋「回声」。蓝衣医师叶青清瘦挺拔，站在诊室门边推了推圆框眼镜。我自我介绍说自己是侦察兵。'+code;
    }
  });
  const {page,button,composer}=game;
  const modes=page.getByRole('group',{name:'变量模式'});
  const chip=name=>modes.getByRole('button',{name,exact:true});
  async function openSchedule(cover){
    if(cover)await button('系统设置').click();
    else{
      await page.keyboard.press('Control+k');
      const search=page.getByPlaceholder(/^跳转到面板/);
      // “设置”也能匹配排在前面的伏笔设置、记忆设置。
      await search.fill('shezhi');
      await search.press('Enter');
    }
    await page.locator('.pref-links').getByText('演化调度').click();
    await modes.waitFor();
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('.pref-mvu-api, .evo-mvu, [data-mvu-guard]').count(),0);
    assert.equal(await page.getByText('MVU 更新范围',{exact:true}).count(),0);
    assert.equal(await page.getByRole('heading',{name:'变量生成与纠错'}).count(),1);
  }
  async function verifyExpanded(){
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-expanded'),'true');
    const help=await page.locator('.pref-mvu-api').innerText();
    assert.match(help,/首轮.*主角.*天赋详情/);
    assert.doesNotMatch(help,/补全档案|补录 NPC/);
  }
  try {
    await page.addInitScript(()=>{
      if(location.origin==='https://local.test'&&!localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode',JSON.stringify({version:0,state:{mode:'mvu'}}));
    });
    await game.start('秋林');
    await openSettlement(page);
    await button('重 Roll MVU').waitFor();
    await page.evaluate(k=>{
      localStorage.setItem(k,JSON.stringify({turn:1,inputId:1,phase:'settlement'}));
      localStorage.setItem('drpg-pending-started',JSON.stringify({__rf:1,v:'1',t:Date.now()}));
    },marker);
    await page.reload();
    await composer.waitFor();
    await button('保留现状并继续').waitFor();
    await openSchedule(false);
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-pressed'),'true');
    await chip('MVU 同步更新').click();
    await verifyExpanded();
    await chip('MVU 同步更新').click();
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.evo-mvu').count(),0);
    console.log('in game',await chip('常规演化').isEnabled(),(await page.locator('.pref-variable-mode').first().innerText()).slice(-180));
    assert.ok(await chip('常规演化').isEnabled());
    await chip('常规演化').click();
    assert.equal(await chip('常规演化').getAttribute('aria-pressed'),'true');
    await chip('MVU 同步更新').click();
    await verifyExpanded();
    await button('正文后单独更新').click();
    assert.equal(await button('正文后单独更新').getAttribute('aria-pressed'),'true');
    assert.ok(await page.evaluate(k=>localStorage.getItem(k),marker));
    assert.equal(calls,1);
    await page.reload();
    await openSchedule(true);
    assert.equal(await chip('常规演化').getAttribute('aria-pressed'),'true');
    await chip('MVU 同步更新').click();
    await verifyExpanded();
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-pressed'),'true');
    await chip('常规演化').click();
    assert.equal(await chip('常规演化').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.evo-mvu').count(),0);
    await page.evaluate(()=>localStorage.setItem('drpg-pending-started',JSON.stringify({__rf:1,v:'1',t:Date.now()})));
    await page.reload();
    await composer.waitFor();
    await openSchedule(false);
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-pressed'),'true');
    await button('返回对话核对').click();
    await button('保留现状并继续').click();
    await openSettlement(page);
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),marker),null);
    assert.ok(await button('重 Roll MVU').isDisabled());
    assert.equal(calls,1);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await button('补全档案').count(),0);
    assert.equal(await button('补录 NPC 技能与装备').count(),0);
    const after=await game.current();
    assert.equal(after.live.job,'侦察兵');
    assert.equal(after.live.npc.appearance5,physician.外观);
    assert.equal(after.live.npc.personality,physician.性格);
    assert.equal(after.live.npc.motiveNow,physician.当前动机);
    assert.equal(after.live.turn,1);
    assert.equal(calls,1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(game.errors,[]);
    console.log('PASS: interrupted → switch, recovery retained, independent next game, full profiles on first turn, no additional turn');
  }catch(e){
    console.log((await page.locator('body').innerText()).split('\n').filter(l=>/中断|补全|MVU|设置|失败|调度/.test(l)).slice(-12).join(' ').slice(0,430));
    throw e;
  }finally{await game.close()}
}
run(scenario,['recovery']).catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1});
