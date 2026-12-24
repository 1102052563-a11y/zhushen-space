'use strict';
// 复用离线测试服和隔离档案。图片由本脚本的 SVG 提供，不访问图床或生图服务。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const preview = resolve(__dirname, '../../预览');
const fields = ['astral','dragon','crystal','eclipse'];
const { items } = require('./item-showcase-fixture.cjs');

async function scenario(browser, width) {
  const size = Number(width);
  const { page, start, close, button, composer, errors } = await openGame(browser, {
    models:['text'], keys:['drpg-misc','drpg-items'],
    settings:{ uiTheme:size===390?'paradise-light':'paradise-watch',allowAutoEquip:false,holoCardFx:true },
    progress:s=>({turn:read(s,'drpg-misc').turnCount}),
    respond:()=> '星火映亮石拱门，钟楼的影子在你脚下慢慢缩短。',
  });
  const panel = page.getByRole('dialog',{name:'装备栏'});
  const body = panel.locator('.eq-stage');
  const detail = page.locator('[data-sheet="ItemDetail"]');
  const stage = detail.locator('.relic-stage');
  const scene = stage.locator('.relic-field');
  const inspector = page.locator('[data-holo-inspector="15"]');
  const show = async item => {
    await panel.locator('button[data-slot="'+item.equipSlot+'"]').click();
    await stage.waitFor();
    assert.ok((await detail.innerText()).includes(item.name));
    assert.equal(await detail.getAttribute('data-item-grade'),await stage.getAttribute('data-grade'),'详情外框与物品展示区品级不一致');
    assert.equal(await detail.getAttribute('data-item-fx'),'true');
    assert.equal(await stage.locator('[data-item-field]').count(),4);
    assert.equal(await stage.getAttribute('data-media'),String(!!item.image));
  };
  const checkBody = async () => {
    assert.equal(await body.getAttribute('data-peak'),'15');
    assert.equal(await body.getAttribute('data-field'),'astral','切换物品特效不应更改人物特效');
  };
  const checkLayout = async () => {
    const overflow = await detail.evaluate(p=>{
      const nodes=[p,...p.querySelectorAll('[data-sheet-head],.item-meta,.item-body,.item-stats,.item-block,.item-record,.item-record summary,.item-tools,.relic-actions,.relic-stage,.relic-canvas,.relic-band,.relic-photo,.relic-choices,[data-item-field]')];
      return nodes.filter(el=>{
        if(!el.getClientRects().length && el.closest('details:not([open])')) return false;
        const r=el.getBoundingClientRect();
        return r.left < -1 || r.right > innerWidth+1 || !r.width || el.scrollWidth>el.clientWidth+2;
      }).map(el=>[el.className,el.clientWidth,el.scrollWidth]);
    });
    assert.deepEqual(overflow,[],width+' 物品详情横向溢出');
  };
  const checkStyle = async (field,grade,color) => {
    await stage.locator('[data-item-field="'+field+'"]').click();
    assert.equal(await stage.getAttribute('data-field'),field);
    assert.equal(await scene.getAttribute('data-field'),field);
    assert.equal(await stage.locator('[aria-pressed=true][data-item-field]').getAttribute('data-item-field'),field);
    assert.equal(await stage.getAttribute('data-grade'),String(grade));
    assert.equal(await detail.getAttribute('data-item-grade'),String(grade),'切换物品光效时外框品级应保持不变');
    assert.equal(await detail.evaluate(el=>getComputedStyle(el).getPropertyValue('--is-tone').trim()),color,'外框应使用当前物品的品级色');
    assert.equal(await stage.evaluate(el=>getComputedStyle(el).getPropertyValue('--relic-color').trim()),color);
    const geometry=await scene.evaluate(svg=>{
      const ids=[...svg.querySelectorAll('[id]')].map(n=>n.id);
      const refs=[...svg.querySelectorAll('use')].map(n=>n.getAttribute('href'));
      return { ids:ids.length===new Set(ids).size, missing:refs.filter(ref=>!ref||!ids.includes(ref.slice(1))),
        paths:[...svg.querySelectorAll('path')].map(path=>path.getAttribute('d')).join('|') };
    });
    assert.ok(geometry.ids);
    assert.deepEqual(geometry.missing,[]);
    assert.ok(geometry.paths.length>100);
    await checkBody();
    await checkLayout();
    return geometry.paths;
  };
  async function capture(name) {
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:resolve(preview,'item-'+name+'-'+width+'.png'),animations:'disabled'});
  }
  async function checkCrownInfo() {
    const info = detail.locator('.item-body');
    const summary = info.locator('.item-record summary');
    const isOpen = () => summary.evaluate(el=>el.closest('details').open);
    const text = async () => (await info.innerText()).replace(/\s+/g,'');
    const facts = await text();
    assert.match(facts,/防御力?/);
    assert.match(facts,/\+48/);
    assert.ok(facts.includes(items[1].effect.replace(/\s+/g,'')), '护盾触发条件、持续时间应完整展示');
    assert.equal(await isOpen(),false,'物品档案默认收起');
    assert.ok(!facts.includes(items[1].id),'物品 ID 未收起');
    await summary.click();
    assert.equal(await isOpen(),true);
    const expanded = await text();
    assert.ok(expanded.includes(items[1].id),'展开档案后缺少物品 ID');
    assert.match(expanded,/头部/);
    assert.match(expanded,/(?:×1|数量1|1件)/);
    await checkLayout();
    await summary.click();
    await info.locator('.relic-actions').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
    await capture('photo-stats');
    const duration = info.locator('.item-effect-line strong').filter({hasText:/6\s*秒/});
    assert.equal(await duration.count(),1);
    assert.ok(await duration.evaluate(el=>el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight))+1),'时长和单位不应分行');
    const mode = info.getByRole('group',{name:'六维加成生效方式'});
    for (const name of ['需发动','常驻']) {
      const choice=mode.getByRole('button',{name,exact:true});
      await choice.click();
      assert.equal(await choice.getAttribute('aria-pressed'),'true');
    }

    // 在隔离档里保存长段落和连续编号，验证窄屏换行、滚动及底栏可操作性。
    const tools = detail.locator('.item-tools');
    const note = '暮光凝成护盾，沿冠冕边缘逐渐消散。'.repeat(26) + 'CROWN_'.repeat(30) + '记录结束';
    const notes = info.locator('.item-block').filter({hasText:'备注'});
    await tools.getByRole('button',{name:'编辑物品',exact:true}).click();
    const editor = notes.locator('textarea');
    if(!await editor.isVisible() && await summary.isVisible() && !await isOpen()) await summary.click();
    await editor.fill(note);
    await checkLayout();
    await tools.getByRole('button',{name:'保存',exact:true}).click();
    await tools.getByRole('button',{name:'编辑物品',exact:true}).waitFor();
    await detail.locator('[data-sheet-close]').click();
    await detail.waitFor({state:'hidden'});
    await show(items[1]);
    if(!await notes.isVisible()) await summary.click();
    assert.ok((await notes.innerText()).replace(/\s+/g,'').includes(note),'保存后重开，长备注不完整');
    await checkLayout();
    const scrolled = await info.evaluate(el=>{
      el.scrollTo({top:el.scrollHeight,behavior:'instant'});
      const box=el.getBoundingClientRect();
      const footer=el.parentElement.querySelector('.item-tools').getBoundingClientRect();
      return el.scrollTop>0 && el.scrollHeight-el.scrollTop-el.clientHeight<2
        && box.bottom<=footer.top+1 && footer.bottom<=innerHeight+1;
    });
    assert.ok(scrolled,'长信息应可滚动到底，且不受操作栏遮挡');
  }
  const motion = () => scene.evaluate(svg=>svg.getAnimations({subtree:true}).filter(a=>
    a.playState==='running' && a.effect.getTiming().iterations===Infinity).length);
  try {
    mkdirSync(preview,{recursive:true});
    await start('星火');
    await page.evaluate(data=>localStorage.setItem('drpg-items',JSON.stringify({version:0,state:{items:data}})),[...items,
      {id:'I_B1_3',name:'流火战甲',category:'防具',gradeDesc:'史诗级',quantity:1,equipped:false},
      {id:'I_B1_4',name:'流火之靴',category:'防具',gradeDesc:'史诗级',quantity:1,equipped:false},
    ]);
    await page.setViewportSize({width:size,height:size===320?670:size===390?844:960});
    await page.reload({waitUntil:'domcontentloaded'});
    await button('返回当前对话').click();
    await composer.waitFor();
    if (size<1024) await button('功能菜单').click();
    await page.getByRole('navigation',{name:'游戏功能'}).getByText('装备',{exact:true}).click();
    await body.waitFor();
    await checkBody();

    await show(items[0]);
    await stage.locator('.relic-icon svg').first().waitFor();
    assert.equal(await stage.locator('.relic-photo').count(),0);
    assert.match(await stage.locator('.relic-band').innerText(),/史诗/);
    const shapes = new Set();
    const first = size===390?'astral':'dragon';
    for(const field of [...fields.filter(f=>f!==first),first]) shapes.add(await checkStyle(field,10,'#fb7185'));
    assert.equal(shapes.size,4,'四套物品光效应具有不同的图形');
    assert.equal(await motion(),0);
    await capture('detail');
    await detail.locator('.item-block[data-feature=true]').first().evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await capture('stats');
    await detail.locator('[data-sheet-close]').click();
    await detail.waitFor({ state:'hidden' });

    await show(items[1]);
    assert.equal(await stage.getAttribute('data-field'),first,'切换物品后记住已选特效');
    assert.equal(await stage.locator('.relic-icon').count(),0);
    assert.match(await stage.locator('.relic-band').innerText(),/创世/);
    const photo=stage.locator('.relic-photo');
    await photo.locator('img').first().evaluate(img=>img.decode());
    const second = size===390?'crystal':'eclipse';
    await checkStyle(second,15,'#fda4af');
    await capture('photo');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(()=>document.querySelector('.relic-field').getAnimations({subtree:true}).some(a=>a.playState==='running'));
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>!document.querySelector('.relic-field').getAnimations({subtree:true}).length);
    await photo.click();
    await inspector.waitFor();
    await inspector.locator('img').first().evaluate(img=>img.decode());
    const viewport=await inspector.evaluate(el=>{
      const box=el.getBoundingClientRect();
      const img=el.querySelector('img').getBoundingClientRect();
      return {full:Math.abs(box.x)<2&&Math.abs(box.y)<2&&Math.abs(box.width-innerWidth)<2&&Math.abs(box.height-innerHeight)<2,
        fit:img.left>=-1&&img.top>=-1&&img.right<=innerWidth+1&&img.bottom<=innerHeight+1};
    });
    await capture('inspect');
    assert.deepEqual(viewport,{full:true,fit:true},'物品检视没有覆盖完整视口，或图片溢出');
    await inspector.getByRole('button',{name:'关闭检视'}).click();
    await inspector.waitFor({state:'hidden'});
    assert.equal(await stage.getAttribute('data-field'),second);
    await checkCrownInfo();
    await detail.locator('[data-sheet-close]').click();
    await detail.waitFor({state:'hidden'});
    await checkBody();
    for(const [key,name,amount] of [['armor:upper','流火战甲',2],['armor:feet','流火之靴',3]]) {
      await panel.locator('button[data-slot="'+key+'"]').click();
      const picker=page.getByRole('dialog',{name:'选择装备',exact:true});
      await picker.getByText(name,{exact:true}).click();
      await picker.waitFor({state:'hidden'});
      assert.equal(await body.getAttribute('data-peak'),'10');
      assert.equal(await body.getAttribute('data-count'),String(amount));
      assert.equal(await body.locator('.eq-set-orbit').count(),amount===3?2:1);
    }
    await page.mouse.move(0,0);
    await panel.locator('.eq-look').screenshot({path:resolve(preview,'mixed-grade-'+width+'.png'),animations:'disabled'});
    await show(items[1]);
    assert.equal(await stage.getAttribute('data-grade'),'15');
    assert.equal(await detail.getAttribute('data-item-grade'),'15','整套装备品级变化不能改变单件物品的详情镶边');
    assert.equal(await body.getAttribute('data-peak'),'10');
    await detail.locator('[data-sheet-close]').click();
    for(const [key,n] of [['armor:upper',2],['armor:feet',1]]) {
      await panel.locator('button[data-slot="'+key+'"]').click();
      await detail.getByRole('button',{name:'卸下',exact:true}).click();
      await detail.locator('[data-sheet-close]').click();
      assert.equal(await body.getAttribute('data-peak'),n===2?'10':'15');
      assert.equal(await body.getAttribute('data-count'),String(n));
    }
    assert.deepEqual(errors,[]);
    console.log('ITEM SHOWCASE',width,'OK 无图、带图、四系徽饰、独立品级、减少动态、放大检视、档案展开、长备注编辑与滚动');
  } catch (error) {
    console.error(width, errors, (await page.locator('body').innerText()).slice(-460));
    throw error;
  } finally { await close(); }
}

run(scenario,['1280','390','320']).catch(error=>{ console.error(error);process.exitCode=1; });
