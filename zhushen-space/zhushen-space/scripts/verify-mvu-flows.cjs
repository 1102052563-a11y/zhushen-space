'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 在隔离的临时档案中按真实回合发送。模型只在本地返回受控夹具，不用玩家的配置或进度。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const add = (path, value) => ({ op: 'insert', path: '/' + path + '/-', value });
const replace = (path, value) => ({ op: 'replace', path, value });
const sale = (id, amount) => add('交易事件', {
  类型:'出售', 交出:[{编号:id,数量:1}], 货币:'乐园币', 金额:amount,
});
const gear = (name) => ({ 名称:name, 类型:'武器', 品级:'白色', 效果:'锋利', 耐久:'5/5' });
const doctor = { 姓名:'叶青', 身份:'医师' };
const potion = { 名称:'止血药', 类型:'消耗品', 数量:2, 品级:'白色', 效果:'止血' };

async function scenario(browser, mode) {
  const separate = mode === 'split' || mode === 'relaxed-split';
  const relaxed = mode.startsWith('relaxed-');
  let step = 0, calls = 0, first, second, med;
  const moves = () => [
    ['出发', '蓝衣医师叶青亲手把蚀刻短刀和雪纹长剑交给你，两把武器均收入背包。',
      [add('新增NPC',doctor), add('新增装备',gear('蚀刻短刀')), add('新增装备',gear('雪纹长剑'))]],
    ['我在原地练习格挡', '叶青向你道别，离开了酒馆。蚀刻短刀在一次格挡中磨损到零耐久。',
      [replace('/在场NPC/C1/在场',false),replace('/装备/'+first+'/耐久','0/5')]],
    ['我坐下喝水', '医师叶青推门进来，在你旁边坐下。', [add('新增NPC',doctor)]],
    ['我请叶青检查伤口', '叶青再次来到你身边，检查伤口。',[replace('/在场NPC/C1/在场',true)]],
    ['卖掉蚀刻短刀，收100乐园币','商人收走蚀刻短刀，已经支付了100乐园币，交易完成。',
      [replace('/装备/'+first+'/数量',0)]],
    ['卖掉雪纹长剑，收150乐园币','商人收走雪纹长剑，已经支付了150乐园币，交易完成。',
      [replace('/装备/'+second+'/数量',0),{op:'delta',path:'/主角/乐园币',value:150}]],
    ['卖掉蚀刻短刀','你卖掉蚀刻短刀，货款100乐园币到账。',[sale(first,100)]],
    ['买药','你买下止血药，支付了50乐园币，交易完成。',[add('新增物品',potion),add('交易事件',{
      类型:'购买',收到:[{编号:'/新增物品/0',数量:2}],金额:50,货币:'乐园币',
    })]],
    ['使用一瓶止血药','你喝下一瓶止血药。叶青走出房间。',[{op:'delta',path:'/背包/'+med+'/数量',value:-1},replace('/在场NPC/C1/在场',false)]],
    ['继续查看药瓶','你想起叶青走进房间的那一幕。商人报价100乐园币收购止血药，尚未成交。',[]],
    ['打开窗户','叶青推门进来。',[add('返场NPC','C1')]],
    ['我喝下药剂','你喝下止血药。叶青向你道别，离开了酒馆。',[]],
  ];
  const game = await openGame(browser, {
    keys:['drpg-misc','drpg-items','drpg-npc'],models:['text'],
    settings:{storyConfig:{mode:'local',autoSummary:false},mvuGuardMode:relaxed?'relaxed':'manual',mvuSeparate:separate,mvuBreak:{strategy:'off',randomHeader:false}},
    progress:s=>{
      const items=read(s,'drpg-items');
      return {turn:read(s,'drpg-misc').turnCount,coins:items.currency?.乐园币,
        bag:(items.items??[]).map(it=>({id:it.id,name:it.name,qty:it.quantity,durability:it.durability})),
        people:Object.values(read(s,'drpg-npc').npcs??{}).map(n=>[n.id,n.name,n.onScene])};
    },
    respond:({prompt})=>{
      calls++;
      const [,story,patch]=moves()[step];
      const update = prompt.includes('【MVU 独立更新');
      if (separate && !update) return story;
      if (step===2 || step===10) assert.match(prompt,/_离场NPC:\s+C1: 叶青/);
      const code='<UpdateVariable><Analysis>Recorded facts</Analysis><JSONPatch>'+JSON.stringify(patch)+'</JSONPatch></UpdateVariable>';
      return (separate?'':story)+code;
    },
  });
  const {page,composer,settled} = game;
  const latest = () => page.getByRole('button',{name:/MVU 代码/}).last();
  const report = () => page.locator('[data-mvu-receipt]').last();
  try {
    await page.addInitScript(()=>{
      if (location.origin==='https://local.test'&&!localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode',JSON.stringify({version:0,state:{mode:'mvu'}}));
    });
    await game.start('秋林');
    for (step=0; step<moves().length; step++) {
      if (step>0) {
        await composer.fill(moves()[step][0]);
        await composer.press('Enter');
      }
      const {live:s}=await settled(step+1);
      await openSettlement(page);
      const status=await latest().innerText();
      const item=name=>s.bag.find(it=>it.name===name);
      if (step===0) {
        first=item('蚀刻短刀')?.id;
        second=item('雪纹长剑')?.id;
        assert.ok(first&&second);
      }
      console.log(mode,step+1,status.includes('未应用')?'rejected':'settled',s.coins,s.people,s.bag.map(it=>it.name+'×'+it.qty));
      if (step===4 && relaxed) {
        assert.match(status,/已应用/);
        assert.equal(s.coins,0);
        assert.equal(item('蚀刻短刀'),undefined);
        assert.ok(item('雪纹长剑'));
        const summary=report().locator('summary');
        assert.match(await summary.innerText(),/蚀刻短刀.*减少 1 件.*货款 100 乐园币.*余额未变/);
        await page.setViewportSize({width:320,height:740});
        assert.ok(await summary.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await summary.click();
        assert.equal(await report().getByText(/请核对收支/).filter({ visible: true }).count(),1);
        assert.equal(calls,5*(separate?2:1));
        assert.deepEqual(game.errors,[]);
        console.log('PASS',mode,calls,'requests, sale amount visible, no invented payment');
        return;
      }
      if (step===4) {
        assert.match(status,/未应用/);
        assert.match(await page.locator('body').innerText(),/缺少到账|货款|未到账/);
      } else assert.match(status,/已应用/);
      assert.deepEqual(s.people,[['C1','叶青',![1,8,9].includes(step)]]);
      assert.equal(s.coins,step<5?0:step===5?150:step===6?250:200);
      assert.equal(!!item('蚀刻短刀'),step<6);
      assert.equal(!!item('雪纹长剑'),step<5);
      if (step===1) assert.equal(item('蚀刻短刀').durability,'0/5');
      if (step===2) assert.match(await report().textContent(),/返场/);
      if (step===5 || step===6) assert.match(await report().textContent(),/出售/);
      if (step>=7) {
        med=item('止血药')?.id;
        assert.equal(item('止血药')?.qty,step===7?2:1);
      }
    }
    assert.equal(calls,moves().length*(separate?2:1));
    await page.setViewportSize({width:320,height:740});
    await report().locator('summary').click();
    const text=await report().innerText();
    assert.match(text,/未变/);
    assert.match(text,/仍为在场/);
    assert.ok(await report().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.evaluate(()=>localStorage.setItem('drpg-pending-started',JSON.stringify({__rf:1,v:'1',t:Date.now()})));
    await page.reload(); await composer.waitFor();
    await openSettlement(page);
    assert.match(await report().textContent(),/仍为在场/);
    assert.deepEqual(game.errors,[]);
    console.log('PASS',mode,calls,'requests, 12 turns, report restored');
  } catch(e) {
    console.log('step',step+1,(await page.locator('body').innerText()).split('\n').filter(l=>/未更新|未结算|失败|未应用|待核对/.test(l)).slice(-5));
    throw e;
  } finally { await game.close(); }
}
run(scenario,['joint','split','relaxed-joint','relaxed-split']).catch(e=>{console.error(e.stack.slice(0,600));process.exitCode=1;});
