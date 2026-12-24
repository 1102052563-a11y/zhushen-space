'use strict';
// 在同一临时档里通过主题菜单切换，固定装备、品级与光效系列，仅对比乐园底纹。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { items } = require('./item-showcase-fixture.cjs');
const preview = resolve(__dirname, '../../预览');
const realms = ['reincarnation','death','sanctuary','apocalypse','light','dawn','watch'];

async function scenario(browser, width) {
  const size = Number(width);
  const { page, start, close, button, composer, errors } = await openGame(browser, {
    models:['text'], keys:['drpg-misc','drpg-items'],
    settings:{uiTheme:'default',allowAutoEquip:false,holoCardFx:true},
    progress:s=>({turn:read(s,'drpg-misc').turnCount}),
    respond:()=> '钟声越过长街，余晖落在神冠上。',
  });
  const panel = page.getByRole('dialog',{name:'装备栏',exact:true});
  const detail = page.locator('[data-sheet="ItemDetail"]');
  const body = detail.locator('.item-body');
  const themes = size===390 ? realms : ['light','reincarnation'];
  const textures = new Set();
  const reliefs = new Set();
  let plain;

  async function change(id) {
    await page.locator('.game-clock').click();
    const popup = page.locator('.realm-picker');
    await popup.locator(id==='default' ? '.realm-modes button:first-child' : '[data-skin="'+id+'"]').click();
    await popup.getByLabel('关闭主题选择').click();
    await popup.waitFor({state:'hidden'});
    await page.waitForFunction(expected=>(document.documentElement.dataset.paradise || 'default')===expected,id);
  }

  async function inspect(id) {
    if (size<1024) await button('功能菜单').click();
    await page.getByRole('navigation',{name:'游戏功能'}).getByText('装备',{exact:true}).click();
    await panel.locator('button[data-slot="armor:head"]').click();
    await detail.locator('.relic-photo img').first().evaluate(img=>img.decode());
    const choice = detail.locator('[data-item-field="crystal"]');
    if ((await choice.getAttribute('aria-pressed'))!=='true') await choice.click();
    await body.evaluate(async el=>{
      await document.fonts.ready;
      el.scrollTo({top:0,behavior:'instant'});
      await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
    });
    assert.equal(await detail.getAttribute('data-item-grade'),'15');
    assert.equal(await detail.locator('.relic-stage').getAttribute('data-field'),'crystal');
    assert.match(await detail.innerText(),/暮光神冠/);
    const bad = await detail.evaluate(el=>[el,...el.querySelectorAll(
      '.item-body,.item-tools,.item-stats,.item-bonus,.item-block,.item-record,.relic-stage,.relic-actions'
    )].filter(n=>{
      const r = n.getBoundingClientRect();
      return !r.width || r.left < -1 || r.right>innerWidth+1 || n.scrollWidth>n.clientWidth+2;
    }).map(n=>n.className));
    assert.deepEqual(bad,[],width+' '+id+' 信息区溢出');
    const background = await body.evaluate(el=>getComputedStyle(el).backgroundImage);
    if (id==='default') {
      assert.doesNotMatch(background,/image\/svg\+xml|\.svg\b/i,'默认青光应清除底纹');
      if (plain!==undefined) assert.equal(background,plain,'切回默认主题后出现残留');
      plain = background;
    } else {
      // 比较实际纹样文件，避免仅调渐变色导致假阳性。解码检查同时覆盖损坏的 SVG 地址。
      const svgs = [...background.matchAll(/url\("([^"]+)"\)/gi)]
        .map(m=>m[1]).filter(s=>/^data:image\/svg\+xml|\.svg(?:$|[?#])/i.test(s));
      assert.ok(svgs.length,id+' 缺少 SVG 底纹');
      const icon = await body.locator('.item-block[data-feature=true]').first().evaluate(el=>
        getComputedStyle(el,'::before').backgroundImage.match(/url\("([^"]+)"\)/)?.[1]);
      assert.ok(icon && !svgs.includes(icon),id+' 浮雕缺失或与底纹重复');
      reliefs.add(icon);
      await page.evaluate(urls=>Promise.all(urls.map(async src=>{
        const icon=new Image();
        icon.src=src;
        await icon.decode();
      })),[...svgs,icon]);
      textures.add(svgs.join('\n'));
    }
  }

  try {
    mkdirSync(preview,{recursive:true});
    await start('星火');
    await page.evaluate(data=>localStorage.setItem('drpg-items',JSON.stringify({version:0,state:{items:data}})),items);
    await page.setViewportSize({width:size,height:size===320?670:size===390?844:960});
    await page.reload({waitUntil:'domcontentloaded'});
    await button('返回当前对话').click();
    await composer.waitFor();
    for (const id of ['default',...themes,'default']) {
      const restoring = id==='default' && plain!==undefined;
      if (plain!==undefined) await change(id);
      await inspect(id);
      if (size===390 && !restoring) {
        await page.mouse.move(0,0);
        const snap = suffix=>page.screenshot({path:resolve(preview,'底纹-'+id+suffix+'.png'),animations:'disabled'});
        await snap('');
        await body.locator('.relic-actions').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        await snap('-信息');
      }
      await detail.locator('[data-sheet-close]').click();
      await detail.waitFor({state:'hidden'});
      await button('关闭装备栏').click();
      await panel.waitFor({state:'hidden'});
    }
    assert.equal(reliefs.size,themes.length,'各乐园效果卡应有独立的浮雕');
    assert.equal(textures.size,themes.length,'不同乐园不应共用同一份底纹');
    assert.deepEqual(errors,[]);
    console.log('TEXTURES',width,'OK',textures.size,'个乐园、默认主题恢复、SVG 解码与版面');
  } finally { await close(); }
}
run(scenario,['390','320','1280']).catch(e=>{console.error(e);process.exitCode=1});
