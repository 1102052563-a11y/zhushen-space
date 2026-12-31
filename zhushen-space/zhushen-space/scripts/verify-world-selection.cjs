'use strict';
// node scripts/verify-world-selection.cjs · 使用本地构建和模拟模型，检查实际请求、点名、分批、补卡和取消。
const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const make = name => ({
  name, tier: '一阶', type: '衍生世界', desc: '潮汐漫上石阶，旧港信标即将熄灭。',
  entryPoint: '入夜前，领航员正在旧港等候补给', region: '港口及灯塔周边',
  identity: '巡灯见习生', mainMission: '在潮汐淹没栈桥前点亮北塔', sideMission: '核准三张通行证',
  warning: '涨潮前离开栈桥', contractorDist: '天启乐园 6 人，轮回乐园 2 人', peakPower: '港卫长 LV.15（二阶）',
  reward: '世界之源 2%', dangerLevel: 'LV.5',
});
const requested = ['雾港书屋', '雨巷维修所', '潮声快车', '晚星市集'];

async function scenario(browser, mode) {
  const calls = [];
  const deletions = [];
  const cloudTest = ['cloudCover', 'mobileCloudCover', 'compactCover'].includes(mode);
  const { page, button, current, start, until, deliver, errors, close } = await openGame(browser, {
    settings: cloudTest ? { uiTheme: 'paradise-reincarnation' } : {},
    keys: ['drpg-misc'], models: ['text', 'world'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    delayed: mode === 'cancel' ? '本次只补' : mode === 'delete' ? '仅输出 1 个对象' : undefined,
    onDialog(dialog) {
      if (dialog.type() !== 'confirm' || !dialog.message().includes('删除这批')) return;
      deletions.push(dialog.message());
      return deletions.length > 1;
    },
    async respond({ model, messages, prompt, gate }) {
      if (model === 'text') return '钟声响起，准备出发。';
      if (model !== 'world') return '[]';
      const input = messages.find(m => m.role === 'user').content;
      const names = JSON.parse(input.match(/【指定世界清单】\n([^\n]+)/)?.[1] || '[]');
      calls.push({ names, prompt, input });
      if (mode === 'offline' && process.env.ZS_WORLD_SHOTS) {
        const example = messages.map(m => '=== ' + m.role.toUpperCase() + ' ===\n' + m.content).join('\n\n');
        writeFileSync(join(process.env.ZS_WORLD_SHOTS, 'offline-prompt.txt'), example, 'utf8');
      }
      if (['repair', 'cancel', 'mobile', 'field', 'delete'].includes(mode)) {
        if (calls.length === 1) {
          const rows = [make(names[2]), make(names[0]), { ...make(names[1]), identity: '' },
            { name: names[0], desc: '残缺重复' }, make('错误替换')];
          return JSON.stringify(rows).slice(0, -1) + ',{"name":"晚星市集","desc":"未写完';
        }
        if (calls.length === 2) {
          if (mode === 'cancel') await gate;
          return JSON.stringify([make(names[mode === 'field' ? 1 : 0])]);
        }
        if (mode === 'delete' && calls.length === 3) await gate;
      }
      if (cloudTest) return JSON.stringify(names.map(name => name === 'Z高达' ? {
        ...make(name), dangerLevel: 'LV.6，提坦斯热兵器宪兵戒备森严，且奥古夺机引发的MS战斗余波随时波及街区，容错率较低。',
        region: '绿色诺亚1号内部街区及外围军港，禁止擅自进入殖民地管制区。',
        desc: '宇宙世纪0087年，奥古的潜入行动即将开始。', peakPower: '精锐机动战士驾驶员',
        contractorDist: '总人数24人，天启乐园8人、圣域乐园4人、死亡乐园4人、守望乐园3人、圣光乐园3人、轮回乐园2人。',
        identity: '伪装为殖民地港口维修工的契约者。', entryPoint: '军港交班前', mainMission: '护送维修班撤出交火区',
        sideMission: '回收维修记录', warning: '避开军港巡逻队',
      } : make(name)));
      const four = input.includes('【目标阶位】四阶');
      return JSON.stringify([...names].reverse().map(name => four
        ? { ...make(name), tier: '四阶', dangerLevel: 'LV.35' } : make(name)));
    },
  });
  const shot = async label => {
    if (process.env.ZS_WORLD_SHOTS) await page.screenshot({ path: join(process.env.ZS_WORLD_SHOTS, mode + '-' + label + '.png') });
  };
  try {
    const before = await start('世界选择验收');
    if (mode.startsWith('mobile')) await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTitle(/展开.*选择世界/).click();
    await button(/^🌍 选择世界$/).click();
    const rank = page.getByPlaceholder('X', { exact: true });
    const search = page.getByRole('searchbox', { name: '搜索世界名或编号' });
    const custom = page.getByPlaceholder(/^手动输入想生成的世界/);
    const generate = page.locator('.atlas-world-config').getByRole('button', { name: '生成', exact: true });
    const title = name => page.getByRole('heading', { name, exact: true });
    if (cloudTest) {
      const cloud = require('../src/data/cloudWorldCovers.json');
      const remote = require('../src/data/worldCovers.json');
      const single = mode === 'compactCover';
      const names = single ? ['Z高达'] : ['Z高达', '恋与深空', '我不是戏神', '白马啸西风'];
      const image = page.locator('.world-cover > button img');
      const full = name => 'https://zhushen-space.pages.dev/world-covers/' + cloud[name];
      const small = name => full(name) + '.sm.webp';
      const hits = [];
      const fallback = [];
      const fixtures = process.env.ZS_COVER_FIXTURES;
      const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
      await page.route('https://zhushen-space.pages.dev/world-covers/*', async route => {
        const url = route.request().url();
        hits.push(url);
        if (url === small('我不是戏神') || url === small('白马啸西风')) return route.abort();
        if (url === full('恋与深空') && hits.filter(hit => hit === url).length === 1) return route.abort();
        const file = url.split('/').pop();
        const headers = { 'Access-Control-Allow-Origin': '*' };
        if (fixtures) return route.fulfill({ path: join(fixtures, file), headers });
        return route.fulfill({ body: pixel, contentType: 'image/png', headers });
      });
      await page.route(url => Object.values(remote).includes(url.href), route => {
        fallback.push(route.request().url());
        return route.fulfill({ contentType: 'image/png', body: pixel });
      });
      await custom.fill(names.join('，'));
      await button(/单独生成/).click();
      await title(names[0]).waitFor();
      await image.evaluate(img => img.decode());
      assert.deepEqual(hits, [small(names[0])], '首屏只请求当前预览图');
      assert.deepEqual(fallback, []);
      const sizes = single ? [[1340,820],[1024,680],[1024,600],[1024,900],[966,818],[1200,750],[1280,760]]
        : [mode.startsWith('mobile') ? [390,844] : [1440,960]];
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const dims = await page.locator('.world-card-panel').evaluate(async el => {
          await document.fonts.ready;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const rect = sel => el.querySelector(sel).getBoundingClientRect();
          const head = rect('.atlas-world-title');
          const body = rect('.atlas-reader');
          const btns = rect('.world-card-actions');
          const poster = rect('.world-cover > button img');
          return { w: el.clientWidth, h: el.clientHeight, head: head.height, body: body.height, buttons: btns.height,
            overflow: el.scrollWidth - el.clientWidth, bottom: btns.bottom, top: head.top,
            clear: body.top >= head.bottom - 1 && body.bottom <= btns.top + 1 && poster.bottom <= head.bottom + 1 };
        });
        await shot(width + 'x' + height);
        for (const target of ['.world-card-counter > button', '.world-card-actions > button', '.world-card-pages button']) {
          const covered = await page.locator(target).evaluateAll(buttons => buttons.filter(btn => {
            const r = btn.getBoundingClientRect();
            return r.width && r.height && !btn.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }).map(btn => btn.innerText || btn.ariaLabel));
          assert.deepEqual(covered, [], width + '×' + height + ' 被遮挡的按钮 ' + covered);
        }
        assert.ok(dims.clear && dims.overflow <= 1 && dims.top >= 0 && dims.bottom <= height + 1 &&
          dims.body >= Math.min(220, dims.h * .44), JSON.stringify({ width, height, ...dims }));
        assert.equal(await page.locator('.world-card-level').innerText().then(s => s.includes('LV.6')), true);
        const details = await page.locator('.world-card-details').filter({ hasText: '难度说明' }).innerText();
        assert.match(details, /容错率较低/);
        assert.match(details, /禁止擅自进入殖民地/);
      }
      assert.deepEqual(hits, [small(names[0])]);
      await image.click();
      await button('下载原图').waitFor();
      const zoom = page.locator('.world-cover-viewer[open] img');
      await zoom.evaluate(img => img.decode());
      assert.deepEqual(hits, [small(names[0]), full(names[0])]);
      if (fixtures) assert.equal(await zoom.evaluate(img => img.naturalHeight), 1000);
      await shot('zoom');
      if (!process.env.ZS_TEST_BUNDLE?.includes('mobile')) {
        const [download] = await Promise.all([page.waitForEvent('download'), button('下载原图').click()]);
        assert.equal(download.suggestedFilename(), 'Z高达-封面.jpg');
        assert.equal(await download.failure(), null);
        assert.equal(hits.length, 2);
      }
      await button('关闭封面').click();
      if (!single) {
        await button(/查看第 2 个世界 恋与深空/).click();
        await image.evaluate(img => img.decode());
        assert.equal(hits.at(-1), small(names[1]));
        await image.click();
        await button('重试').click();
        await button('下载原图').waitFor();
        await button('关闭封面').click();
        await button(/查看第 3 个世界 我不是戏神/).click();
        await page.waitForFunction(url => document.querySelector('.world-cover > button img')?.currentSrc === url, remote[names[2]]);
        await button(/查看第 4 个世界 白马啸西风/).click();
        await button('重试封面').waitFor();
        assert.deepEqual(fallback, [remote[names[2]]]);
      }
      assert.deepEqual(calls.map(c => c.names), [names]);
    } else if (mode === 'cover' || mode === 'mobileCover') {
      const covers = require('../src/data/worldCovers.json');
      const names = ['火影忍者', '海贼王', '雾港书屋', '鬼灭之刃'];
      const image = page.locator('.world-cover > button img');
      const checkCover = async name => {
        await title(name).waitFor();
        await image.waitFor();
        const url = await image.evaluate(async el => { await el.decode(); return el.currentSrc; });
        assert.equal(url, covers[name]);
        assert.ok(await page.locator('.atlas-world-title').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      };
      // 使用本地模拟图片，断网时同样覆盖换卡、改名和坏链。
      await page.route(url => Object.values(covers).includes(url.href), route => {
        assert.equal(route.request().headers().referer, undefined);
        if (route.request().url() === covers['鬼灭之刃']) return route.abort();
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="navy"/></svg>' });
      });
      await custom.fill(names.join('，'));
      await button(/单独生成/).click();
      await checkCover(names[0]);
      await shot('first');
      await button('查看《火影忍者》封面').click();
      await page.getByRole('dialog', { name: '火影忍者封面' }).waitFor();
      await button('关闭封面').click();
      await button(/查看第 2 个世界 海贼王/).click();
      await checkCover(names[1]);
      await button('✎ 编辑').click();
      await page.getByPlaceholder('世界名称', { exact: true }).fill('我欲封天');
      await button('✓ 完成编辑').click();
      await checkCover('我欲封天');
      await shot('edited');
      await button(/查看第 3 个世界 雾港书屋/).click();
      await title(names[2]).waitFor();
      assert.equal(await image.count(), 0);
      await button(/查看第 4 个世界 鬼灭之刃/).click();
      await title(names[3]).waitFor();
      await image.waitFor({ state: 'detached' });
      await button(/查看第 1 个世界 火影忍者/).click();
      await checkCover(names[0]);
      assert.deepEqual(calls.map(c => c.names), [names]);
    } else if (['catalog', 'mobileCatalog', 'leisure', 'offline'].includes(mode)) {
      await rank.fill('1');
      await search.waitFor();
      if (mode === 'catalog' || mode === 'mobileCatalog') {
        const browse = page.getByTitle('浏览当前世界目录');
        await browse.click();
        const pageNumber = page.getByLabel('世界目录页码', { exact: true });
        const pageCount = await pageNumber.locator('option').count();
        assert.ok(pageCount > 1);
        await button(/^\+ 1 · 我欲封天$/).waitFor();
        await shot('browse');
        await button('世界目录下一页').click();
        assert.equal(await pageNumber.inputValue(), '1');
        await button('世界目录上一页').click();
        assert.equal(await pageNumber.inputValue(), '0');
        await pageNumber.selectOption(String(pageCount - 1));
        assert.equal(await button('世界目录下一页').isDisabled(), true);
        assert.ok(await page.locator('.atlas-world-config button[aria-pressed]').count() > 0);
        await browse.click();
        assert.equal(await pageNumber.count(), 0);
        assert.equal(calls.length, 0);
      }
      await search.fill('我的英雄学院');
      await button(/· 我的英雄学院$/).click();
      await page.getByLabel('第 1 个世界编号', { exact: true }).waitFor();
      if (mode === 'offline') {
        // 只安装便携客户端、没有世界详情可选资源包时，目录与点名仍应有效。
        await page.route('**/worlddetail/**', route => route.fulfill({ status: 404, body: '{}' }));
        await search.fill('抗日战争');
        await button(/· 抗日战争$/).click();
        await generate.click();
        await title('我的英雄学院').waitFor();
        assert.deepEqual(calls.map(c => c.names), [['我的英雄学院', '抗日战争']]);
        // 无详情分片也能用随客户端发布的固定现场。其余世界仍须明确档案缺失。
        const fixed = require('../src/data/fixedWorldEntries.json')['抗日战争']['一'];
        assert.match(calls[0].input, /【同名档案】覆盖 1\/2 个世界/);
        assert.ok(calls[0].input.includes('◆ 抗日战争\n【固定现场】\n切入参考\n' + fixed));
        assert.ok(calls[0].input.includes('【未提供专用切入参考】["我的英雄学院"]'));
        assert.doesNotMatch(calls[0].input, /◆ 我的英雄学院/);
        await button(/查看第 2 个世界 抗日战争/).click();
        await title('抗日战争').waitFor();
        assert.ok((await page.locator('.atlas-reader').innerText()).includes(fixed));
      } else if (mode === 'leisure') {
        await button(/^🌴 休闲世界/).click();
        assert.equal(await page.getByLabel('第 1 个世界编号', { exact: true }).count(), 0);
        await search.fill('天色*アイルノーツ');
        await button(/· 天色\*アイルノーツ$/).click();
        await generate.click();
        await title('天色*アイルノーツ').waitFor();
        assert.deepEqual(calls.map(c => c.names), [['天色*アイルノーツ']]);
        assert.match(calls[0].input, /仅主角一名/);
        assert.doesNotMatch(calls[0].input, /天启乐园人数最多|轮回乐园 0 人/);
        await page.getByText(/仅主角 1 人（/).first().waitFor();
      } else {
        await rank.fill('4');
        assert.equal(await page.getByLabel('第 1 个世界编号', { exact: true }).count(), 0);
        await search.fill('原生世界 - 深渊侵蚀');
        await button(/· 原生世界 - 深渊侵蚀/).click();
        await search.fill('1');
        await button(/^\+ 1 · 我欲封天$/).click();
        assert.ok((await search.boundingBox()).width >= 160, '点名后仍应留出足够空间搜索');
        await shot('search');
        await search.clear();
        await button(/随机点名 10 个/).click();
        const ids = page.getByRole('spinbutton', { name: /^第 \d+ 个世界编号$/ });
        assert.equal(await ids.count(), 10);
        await ids.first().fill('999999');
        await generate.click();
        await page.getByRole('alert').filter({ hasText: '没有对应世界' }).waitFor();
        assert.equal(calls.length, 0);
        await ids.first().fill(await ids.nth(1).inputValue());
        await generate.click();
        await page.getByRole('alert').filter({ hasText: '相同的世界' }).waitFor();
        assert.equal(calls.length, 0);
        await button(/随机点名 10 个/).click();
        const rolled = await page.locator('.atlas-world-config .grid span[title]').allTextContents();
        assert.equal(new Set(rolled).size, 10);
        await custom.fill('海岛码头，山中书院，海岛码头');
        await shot('picks');
        await generate.click();
        await title(rolled[0]).waitFor({ timeout: 25000 });
        assert.deepEqual(calls.map(c => c.names.length), [5, 5, 2]);
        assert.deepEqual(calls.flatMap(c => c.names), [...rolled, '海岛码头', '山中书院']);
        await page.getByText(/已生成 12 张世界卡/).waitFor();
      }
    } else {
      await custom.fill(requested.join('，'));
      await button(/单独生成/).click();
      if (mode === 'cancel') {
        await until(() => calls.length === 2);
        await button('取消').click();
        await deliver();
        assert.equal(await title(requested[0]).count(), 0);
        assert.equal(calls.length, 2);
      } else {
        await title(requested[0]).waitFor();
        assert.deepEqual(calls.map(c => c.names), [requested, [requested[1], requested[3]]]);
        await page.getByText('在潮汐淹没栈桥前点亮北塔').first().waitFor();
        const field = mode === 'field';
        await page.getByText(field ? /字段不全 1 个.*雨巷维修所/ : /未返回 1 个.*晚星市集/).first().waitFor({ state: 'attached' });
        await page.getByText('1 项待补', { exact: true }).first().waitFor();
        if (field) {
          await button(/查看第 2 个世界 雨巷维修所/).click();
          await title(requested[1]).waitFor();
          assert.equal(await page.getByText('巡灯见习生', { exact: true }).count(), 0);
        }
        await shot('missing');
        await button('✎ 编辑').click();
        await page.getByPlaceholder('世界名称', { exact: true }).fill('编辑后的书屋');
        await button('✓ 完成编辑').click();
        await button('✕ 关闭').click();
        const checkDelete = mode === 'delete' || mode === 'mobile';
        const remove = button('删除世界卡');
        if (checkDelete) {
          await shot('review');
          await remove.click();
          assert.match(deletions[0], /3 张世界卡/);
          await button(/重看世界卡/).click();
          await title('编辑后的书屋').waitFor();
          await button('✕ 关闭').click();
        }
        await button('仅补缺项').click();
        if (mode === 'delete') {
          await until(() => calls.length === 3); // 补卡尚未返回时删除
        } else {
          if (field) await button(/查看第 2 个世界 编辑后的书屋/).click();
          await title('编辑后的书屋').waitFor();
          await page.getByText('巡灯见习生', { exact: true }).first().waitFor();
          assert.deepEqual(calls[2].names, [requested[field ? 1 : 3]]);
          assert.equal(await button('仅补缺项').count(), 0);
          await button(/查看第 4 个世界 晚星市集/).click();
          await title(requested[3]).waitFor();
          await shot('complete');
          if (checkDelete) await button('✕ 关闭').click();
        }
        if (checkDelete) {
          await remove.click();
          assert.match(deletions[1], mode === 'delete' ? /3 张世界卡/ : /4 张世界卡/);
          if (mode === 'delete') await deliver();
          await button(/^🌍 选择世界$/).waitFor();
          assert.equal(await page.locator('.world-card-panel').count(), 0);
          assert.equal(await button(/重看世界卡|打开世界卡|删除世界卡|仅补缺项/).count(), 0);
          assert.equal(await page.getByText(/已生成 \d+ 张世界卡/).count(), 0);
          await shot('deleted');
          await button(/^🌍 选择世界$/).click();
          await custom.fill('远海新城');
          await button(/单独生成/).click();
          await title('远海新城').waitFor();
          await page.getByText(/已生成 1 张世界卡/).waitFor();
        }
      }
    }
    for (const { prompt, input, names } of calls) {
      assert.ok(names.length > 0);
      assert.ok(input.includes('仅输出 ' + names.length + ' 个对象'));
      assert.doesNotMatch(prompt, /world_count:|<mission>|googlesearch|<thinking>|【世界编号表】/);
      assert.ok(prompt.length < 26000, '资料不应夹带大目录');
    }
    assert.deepEqual(await current(), before);
    assert.deepEqual(errors, []);
    console.log('WORLD LIST', mode, 'OK', calls.map(c => c.names.length).join('+'), '最大提示字数', Math.max(...calls.map(c => c.prompt.length)));
  } catch (error) {
    console.error(mode, calls.map(c => c.names), errors, (await page.locator('body').innerText()).split('📋')[0].slice(-580));
    await shot('failure');
    throw error;
  } finally { await close(); }
}

run(scenario, ['catalog', 'mobileCatalog', 'leisure', 'offline', 'repair', 'field', 'mobile', 'cancel', 'delete', 'cover', 'mobileCover', 'cloudCover', 'mobileCloudCover', 'compactCover'])
  .catch(error => { console.error(error); process.exitCode = 1; });
