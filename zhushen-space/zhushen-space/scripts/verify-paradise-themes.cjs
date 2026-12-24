'use strict';
// node scripts/verify-paradise-themes.cjs [320|390|1280 ...]
// 每种宽度使用独立临时浏览器档，所有模型请求由 openGame 在本地应答。
const {resolve}=require('node:path');
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const themes = [
  ['轮回乐园', 'reincarnation'], ['死亡乐园', 'death'], ['圣域乐园', 'sanctuary'],
  ['天启乐园', 'apocalypse'], ['圣光乐园', 'light'], ['曙光乐园', 'dawn'], ['守望乐园', 'watch'],
];
const heights = { 320: 568, 390: 844, 1280: 850 };

async function fit(root, stage) {
  const issues = await root.evaluate(el => {
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('页面溢出');
    for (const node of [el, ...el.querySelectorAll('h1,h2,h3,button[aria-pressed],footer button')]) {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      if (box.left < -1 || box.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 2)
        problems.push(node.tagName + ' ' + node.innerText.slice(0, 20));
    }
    return problems;
  });
  assert.deepEqual(issues, [], stage + ' 横向溢出');
}

async function scenario(browser, mode) {
  let requests = 0;
  const game = await openGame(browser, {
    models: ['text'], keys: ['drpg-misc', 'drpg-player-evo', 'drpg-settings'],
    settings: { uiTheme: 'paradise' },
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      home: read(stores, 'drpg-player-evo').profile?.homeParadise,
      theme: read(stores, 'drpg-settings').uiTheme,
    }),
    respond: () => { requests++; return '钟声穿过长街，新的契约已生效。'; },
  });
  const { page, close, button, composer, errors, settled, until } = game;
  const dialog = page.getByRole('dialog');
  const name = dialog.getByPlaceholder('主角姓名');
  const strength = dialog.getByLabel('力量点数');
  const creationButton = title => dialog.getByRole('button', { name: title, exact: true });
  const origin = dialog.getByRole('region', { name: '所属乐园' });
  const option = label => origin.getByRole('button', { name: label, exact: true });
  const shape = svg => svg.evaluate(el => [...el.querySelectorAll('path')].map(p => p.getAttribute('d')).join('|'));
  const appearance = page.locator('.aps[data-section=theme]');
  const skin = root => root.evaluate(async el => {
    const style = getComputedStyle(el);
    const colors = ['--c-void', '--c-panel', '--c-god'].map(key => style.getPropertyValue(key).trim()).join('/');
    const art = style.getPropertyValue('--realm-art').trim();
    const url = /^url\(["']?(.+?)["']?\)$/.exec(art)?.[1];
    if (!url) throw Error('缺少乐园场景图 ' + el.dataset.paradise);
    const image = new Image();
    image.src = url;
    await image.decode();
    return { colors, art: image.src };
  });
  const active = id => page.locator('html[data-paradise="' + id + '"]').waitFor({ state: 'attached' });

  async function select(label, id) {
    await option(label).click();
    assert.equal(await option(label).getAttribute('aria-pressed'), 'true', label + ' 选中状态');
    assert.equal(await origin.locator('button[aria-pressed=true]').count(), 1);
    assert.equal(await origin.locator('.realm-banner').getAttribute('data-kind'), id);
    assert.equal(await dialog.getAttribute('data-paradise'), id, label + ' 创角主题');
    assert.equal(await strength.inputValue(), '9', label + ' 切换后配点');
    await fit(dialog, mode + ' ' + label);
  }
  try {
    await page.setViewportSize({ width: Number(mode), height: heights[mode] });
    await page.goto('https://local.test/', { waitUntil: 'domcontentloaded' });
    await button('开始游戏').click();
    try { await name.waitFor({ timeout: 2400 }); } catch { await button('开始游戏').click(); }
    await name.fill('守夜人');
    await strength.fill('10');
    await dialog.getByTitle('减少力量').click();
    await page.evaluate(() => document.fonts.ready);
    const skins = new Map(), seals = new Set();
    for (const [label, id] of themes) {
      await select(label, id);
      assert.equal(await origin.locator('h2').innerText(), label);
      const seal = await shape(origin.locator('.realm-insignia'));
      assert.ok(seal && await shape(option(label).locator('svg')) === seal, label + ' 标题与选项的烙印应一致');
      seals.add(seal);
      skins.set(id, await skin(dialog));
    }
    assert.equal(seals.size, themes.length, '七个乐园的烙印应有不同形状');
    for (const key of ['colors', 'art'])
      assert.equal(new Set([...skins.values()].map(s => s[key])).size, themes.length, '七个乐园应各有独立的 ' + key);

    // 保存守望模板，暂时切换为自定义。返回修改和导入都不应让主题与表单分离。
    await button(/角色模板/).click();
    await creationButton('存为模板').click();
    await dialog.getByLabel('模板名称').fill('钟塔');
    await creationButton('保存').click();
    await button(/角色模板/).click();
    await select('自定义', 'custom');
    await dialog.getByLabel('自定义乐园名称').fill('白桦林');
    await button(/下一步.*确认设定/).click();
    await button(/确认.*进入白桦林/).waitFor();
    assert.equal(await dialog.getAttribute('data-paradise'), 'custom');
    await button(/返回修改/).click();
    await button(/角色模板/).click();
    await button(/导入模板/).click();
    await creationButton('使用').click();
    assert.equal(await option('守望乐园').getAttribute('aria-pressed'), 'true');
    assert.equal(await strength.inputValue(), '9');
    assert.equal(await name.inputValue(), '守夜人');
    for (const attr of ['力量', '敏捷', '体质', '智力']) await dialog.getByLabel(attr + '点数').fill('10');
    await button(/下一步.*确认设定/).click();
    const confirm = button(/确认.*进入守望乐园/);
    await confirm.waitFor();
    assert.equal(await dialog.getAttribute('data-paradise'), 'watch');
    assert.deepEqual(await skin(dialog), skins.get('watch'));
    await fit(dialog, mode + ' 确认页');
    assert.equal(requests, 0);
    await confirm.click();
    const first = await settled(1);
    assert.equal(first.live.home, '守望乐园');
    await active('watch');
    const root = page.locator('html');
    assert.deepEqual(await skin(root), skins.get('watch'));

    const snap=async kind=>{
      await page.mouse.move(0,0);
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:resolve('../预览/乐园-'+kind+'-'+mode+'.png'),animations:'disabled'});
    };
    const popup=page.locator('.realm-picker');
    const toggle=page.locator('.game-clock');
    async function change(selector){
      await toggle.click();
      await popup.locator(selector).click();
      await popup.getByLabel('关闭主题选择').click();
      await popup.waitFor({state:'hidden'});
    }
    await toggle.click();
    await popup.waitFor();
    await fit(popup,mode+' 主题快捷面板');
    await snap('选择');
    await popup.getByRole('button',{name:/默认/}).click();
    await popup.getByLabel('关闭主题选择').click();
    assert.equal(await root.getAttribute('data-paradise'),null);
    assert.equal(await root.evaluate(el=>el.style.getPropertyValue('--realm-insignia')),'');
    await snap('default');
    const stamps=new Set();
    for(const [,id] of themes){
      await change('[data-skin="'+id+'"]');
      await active(id);
      const mark=await root.evaluate(el=>getComputedStyle(el).getPropertyValue('--realm-insignia'));
      assert.ok(mark.includes('svg'));
      stamps.add(mark);
      assert.ok(await page.locator('.game-pages').evaluate(el=>getComputedStyle(el,'::after').backgroundImage.includes('svg')));
      assert.ok(await root.evaluate(el=>el.scrollWidth<=innerWidth+1));
      if(Number(mode)===1280||['light','reincarnation','watch'].includes(id))await snap(id);
    }
    assert.equal(stamps.size,7);
    await change('.realm-modes button:nth-child(2)');
    await active('watch');
    await until(s=>s.live.theme==='paradise'&&s.live.home==='守望乐园');
    if (Number(mode) < 1024) await button('功能菜单').click();

    await page.getByRole('navigation', { name: '游戏功能' }).getByText('设置', { exact: true }).click();
    await page.getByRole('navigation', { name: '设置栏目' }).getByText('界面外观美化', { exact: true }).click();
    await button('主题').click();
    await fit(appearance, mode + ' 外观');
    const follow = appearance.getByRole('button', { name: /跟随所属乐园/ });
    assert.equal(await follow.getAttribute('aria-pressed'), 'true');
    for (const [label, id] of themes) {
      const preset = appearance.getByRole('button', { name: label, exact: true });
      await preset.click();
      await active(id);
      assert.equal(await root.getAttribute('data-ui-theme'), 'paradise-' + id);
      assert.equal(await root.getAttribute('data-ui-light'), id === 'light' ? '1' : '0');
      assert.deepEqual(await skin(root), skins.get(id));
      assert.equal(await preset.getAttribute('aria-pressed'), 'true');
      assert.equal(await follow.getAttribute('aria-pressed'), 'false');
      await fit(appearance, mode + ' 固定 ' + label);
      if(id==='light'||id==='apocalypse')await snap('设置-'+id);
    }
    await appearance.getByRole('button', { name: /默认·青光/ }).click();
    await page.locator('html[data-paradise]').waitFor({ state: 'detached' });
    assert.equal(await root.evaluate(el => el.style.getPropertyValue('--realm-art')), '');
    await until(s => s.live.theme === 'default' && s.live.home === '守望乐园');
    await follow.click();
    await active('watch');
    assert.deepEqual(await skin(root), skins.get('watch'));
    await until(s => s.live.theme === 'paradise' && s.live.home === '守望乐园');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button(/返回当前对话/).click();
    await composer.waitFor();
    await active('watch');
    assert.equal(requests, 1, '创角、模板与外观切换不应产生额外请求');
    assert.deepEqual(errors, []);
    console.log('PARADISE', mode, 'OK · 7 themes, custom, template, confirmation, settings, reload');
  } finally { await close(); }
}

run(scenario, Object.keys(heights)).catch(error => { console.error(error); process.exitCode = 1; });
