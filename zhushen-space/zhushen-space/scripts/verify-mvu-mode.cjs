'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 隔离浏览器内构造第 1 回合结算中断，不触碰玩家的本机存档。全部模型请求由本地应答。
const assert=require('node:assert/strict');
const {openGame,read,run}=require('./verify-domain-common.cjs');
const marker='drpg-unfinished-turn-v1';
const look='抬手推了推滑下鼻梁的眼镜|蓝布医袍外系着浅色束带|诊室门边|身材清瘦，站得笔直|圆框眼镜下眉眼清秀';
const personality='看诊时耐心听人把话说完，再逐条追问不清楚的地方。碰到旁人催促，她会先安抚病人。';
const motive='她想先弄清眼前侦察兵的伤处，再决定该取哪种敷料。';
async function scenario(browser,mode){
  let calls=0;
  const game=await openGame(browser,{
    keys:['drpg-misc','drpg-player-evo','drpg-npc'],models:['text'],
    progress:s=>({turn:read(s,'drpg-misc').turnCount, job:read(s,'drpg-player-evo').profile?.profession,
      npc:Object.values(read(s,'drpg-npc').npcs??{}).find(n=>n.name==='叶青')}),
    respond:({prompt})=>{
      calls++;
      const first=calls===1;
      const patch= first ? [{op:'insert',path:'/新增NPC/-',value:{姓名:'叶青',身份:'医师'}}]
        :[{op:'replace',path:'/主角档案/职业',value:'侦察兵'},
          {op:'replace',path:'/在场NPC/C1/外观',value:look},
          {op:'replace',path:'/在场NPC/C1/性格',value:personality},
          {op:'replace',path:'/在场NPC/C1/当前动机',value:motive}];
      const code='<UpdateVariable><Analysis>Current profile.</Analysis><JSONPatch>'+JSON.stringify(patch)+'</JSONPatch></UpdateVariable>';
      return first?'蓝衣医师叶青清瘦挺拔，站在诊室门边推了推圆框眼镜。我自我介绍说自己是侦察兵。旁人催她快些，她先安抚我，等我说完才逐一追问伤处，以便选用合适的敷料。'+code:code;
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
    console.log('in game',await chip('常规演化').isEnabled(),(await page.locator('.pref-variable-mode').first().innerText()).slice(-180));
    assert.ok(await chip('常规演化').isEnabled());
    await chip('常规演化').click();
    assert.equal(await chip('常规演化').getAttribute('aria-pressed'),'true');
    await chip('MVU 同步更新').click();
    await button('正文后单独更新').click();
    assert.equal(await button('正文后单独更新').getAttribute('aria-pressed'),'true');
    assert.ok(await page.evaluate(k=>localStorage.getItem(k),marker));
    assert.equal(calls,1);
    await page.reload();
    await openSchedule(true);
    await chip('MVU 同步更新').click();
    assert.equal(await chip('MVU 同步更新').getAttribute('aria-pressed'),'true');
    await chip('常规演化').click();
    assert.equal(await chip('常规演化').getAttribute('aria-pressed'),'true');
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
    const before=await game.current();
    assert.equal(before.live.npc.appearance5,'');
    assert.equal(before.live.job,'');
    await page.setViewportSize({width:390,height:844});
    await button('补全档案').click();
    await button('确定').click();
    await page.getByText(/已补全.*项/).first().waitFor();
    const after=await game.until(s=>s.live.npc?.appearance5 && s.live.job);
    assert.deepEqual(after.chat,before.chat);
    assert.equal(after.live.job,'侦察兵');
    assert.equal(after.live.npc.appearance5,look);
    assert.equal(after.live.npc.personality,personality);
    assert.equal(after.live.npc.motiveNow,motive);
    assert.equal(after.live.turn,1);
    assert.equal(calls,2);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(game.errors,[]);
    console.log('PASS: interrupted → switch, recovery retained, independent next game, single profile update, no additional turn');
  }catch(e){
    console.log((await page.locator('body').innerText()).split('\n').filter(l=>/中断|补全|MVU|设置|失败|调度/.test(l)).slice(-12).join(' ').slice(0,430));
    throw e;
  }finally{await game.close()}
}
run(scenario,['recovery']).catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1});
