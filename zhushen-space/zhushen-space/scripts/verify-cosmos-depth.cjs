'use strict';
// 固定回包，仅运行隔离的本地构建。真实接口验证由单独的手动脚本触发。
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const deeds = ['星族夺取北境资源点', '星族守住北境星港', '星族打通东侧星路'];
const event = {
  name: '北境星港争夺', summary: '星族重建北境航线，地精商会试图控制航标。',
  factions: ['星族', '地精商会'], worlds: ['风海大陆'], danger: '高', lead: 1,
  paths: [
    { title:'护送航图', goal:'将星图安全交给北岸守军', outcome:'星族确立了北岸导航权。', effect:'北岸开放新的航路。' },
    { title:'拆除航标', goal:'将星港的备用航标交给商会', outcome:'商会获得航标管理权。', effect:'过港船只需要登记。' },
  ],
};
async function scenario(browser, mode) {
  const shots = process.env.COSMOS_SHOTS;
  const calls = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys:['drpg-cosmos','drpg-misc'], models:['text','cosmos'],
    progress(stores) {
      const b=read(stores,'drpg-cosmos'), star=b.entities?.find(e=>e.name==='星族');
      return {turn:read(stores,'drpg-misc').turnCount, trait:star?.trait, wing:b.entities?.find(e=>e.name==='羽族')?.trait,
        contact:star?.contact, tracked:b.tracked,
        events:b.events?.map(e=>[e.id,e.progress]), news:b.news?.length};
    },
    respond({model,prompt}) {
      calls.push({turn,model,prompt});
      if (model==='cosmos') return JSON.stringify({
        entities:[{name:'星族',deeds:[{desc:deeds[turn-2]}]},
          ...(turn===3?[{name:'羽族',deeds:[{desc:'商船航线被封锁'}]}]:[])], events:turn===2?[event]:[], eras:[], digest:deeds[turn-2],
      });
      return turn===1?'你进入接引大厅。':turn===2?'你会见了星族的使者。守军正在北境夺取资源点。':
        turn===3?'北境港传来战报。羽族巡逻队夺回北岸制空权，星族修复了跨界星图，在西礁架起新航标。守望乐园的监察队仍在追查泄露源头。':'你在大厅核对商会发布的航标记录。';
    },
  });
  const { page, composer, button } = game;
  const panel = page.locator('[data-sheet="Cosmos"]');
  const tab = name => panel.locator('.cs-pages').getByRole('button',{name,exact:true}).click();
  const hit = name => panel.getByRole('button',{name,exact:true}).first().click();
  const close = () => panel.locator('[data-sheet-close]').click();
  const open = () => button('查看宇宙快讯').click();
  const intel = panel.locator('.cs-intel');
  const history = panel.locator('.ch-history');
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await panel.evaluate(el => [...el.querySelectorAll('.cs-pages, .cs-body:not([hidden]),.cs-intel,.ch-history,.ch-graph,.cs-trait')]
      .filter(n => n.scrollWidth > n.clientWidth+2).map(n=>n.className));
    assert.deepEqual(overflow,[]);
    if (shots) await page.screenshot({ path:join(shots,'third-'+name+'.png') });
  };
  async function send(n, text) {
    turn = n;
    if (text) await composer.fill(text);
    await composer.press('Enter');
    const s = await game.settled(n);
    assert.deepEqual(s.live,s.auto);
    assert.equal(s.live.trait.progress,n-1);
    assert.equal(s.live.contact.turn,2);
    return s.live;
  }
  try {
    await game.start('鹭青');
    await page.keyboard.press('Control+k');
    const search=page.getByPlaceholder(/^跳转到面板/);
    await search.fill('万族');
    await search.press('Enter');
    await hit('万族演化设置');
    const manager=page.locator('[data-manager="cosmos-manager"]');
    await manager.getByRole('switch',{name:'启用万族演化'}).click();
    await manager.getByRole('spinbutton').first().fill('1');
    await button('← 返回主界面').click();
    await send(2,'拜访星族的使者。');
    await open();
    await tab('情报追踪');
    await intel.getByLabel('选择关注势力').selectOption('星族');
    await hit('关注');
    await intel.getByRole('button',{name:'取消关注「星族」'}).waitFor();
    await intel.locator('article[data-level="已确认"]').first().waitFor();
    await shot('intel');
    await hit('查看事件「北境星港争夺」');
    await hit('返回情报追踪');
    await hit('亲历');
    assert.equal(await intel.locator('article').count(),1);
    await hit('填入调查');
    assert.match(await composer.inputValue(),/调查.*星族/);
    // 回退点在提交行动前保存，包含两次行动之间的手动关注。
    const beforeInvestigation = (await game.current()).live;
    assert.deepEqual(beforeInvestigation.tracked,['星族']);
    const third = await send(3);
    assert.equal(third.wing.progress,2);
    assert.equal(third.wing.reason,'羽族巡逻队夺回北岸制空权');
    assert.deepEqual(third.tracked,['星族']);
    assert.ok(calls.find(c=>c.turn===3 && c.model==='text').prompt.includes('【关注情报】'));
    const fourth = await send(4,'核对北境星港的航路变化。');
    assert.equal(fourth.trait.awakened,true);
    await open();
    await tab('历史图谱');
    await history.getByLabel('选择图谱节点').selectOption('event:'+fourth.events[0][0]);
    assert.doesNotMatch(await history.innerText(),/确立了北岸导航权|获得航标管理权/);
    await shot('graph');
    await history.locator('.ch-center').click();
    await hit('返回历史图谱');
    assert.equal(await history.getByLabel('选择图谱节点').inputValue(),'event:'+fourth.events[0][0]);
    await history.getByRole('button',{name:'聚焦势力「星族」'}).click();
    await history.locator('.ch-center').click();
    const trait = panel.locator('.cs-trait');
    await trait.waitFor();
    assert.match(await trait.innerText(),/星路掌控/);
    await shot('trait');
    await hit('返回历史图谱');
    await page.setViewportSize({width:360,height:780});
    await history.getByText('上个节点',{exact:true}).click();
    await shot('graph-mobile');
    await tab('情报追踪');
    await hit('已关注');
    await shot('intel-mobile');
    await close();
    await page.setViewportSize({width:1440,height:960});
    const prior = await game.rollback(3);
    assert.deepEqual(prior.live,third);
    const start = await game.rollback(2);
    assert.equal(start.live.trait.progress,1);
    assert.deepEqual(start.live,beforeInvestigation);
    const first = await game.rollback(1);
    assert.deepEqual(first.live.tracked,[]);
    assert.equal(first.live.contact,undefined);
    assert.equal(first.live.trait,undefined);
    assert.equal(calls.filter(c=>c.model==='cosmos').length,3);
    assert.deepEqual(game.errors,[]);
    console.log('PASS',mode,'3 trait changes, contact, tracking, investigation, graph, mobile, 3 rollbacks');
  } catch (error) {
    if (shots) await page.screenshot({path:join(shots,'third-error.png')});
    console.error('FAIL',mode,turn,JSON.stringify((await game.current()).live),game.errors);
    throw error;
  } finally { await game.close(); }
}
run(scenario,['depth']).catch(e=>{console.error(e);process.exitCode=1;});
