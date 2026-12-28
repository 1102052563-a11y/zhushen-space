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
  const { page, button, current, start, until, deliver, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text', 'world'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    delayed: mode === 'cancel' ? '本次只补' : undefined,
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
      if (mode === 'repair' || mode === 'cancel' || mode === 'mobile' || mode === 'field') {
        if (calls.length === 1) {
          const rows = [make(names[2]), make(names[0]), { ...make(names[1]), identity: '' },
            { name: names[0], desc: '残缺重复' }, make('错误替换')];
          return JSON.stringify(rows).slice(0, -1) + ',{"name":"晚星市集","desc":"未写完';
        }
        if (calls.length === 2) {
          if (mode === 'cancel') await gate;
          return JSON.stringify([make(names[mode === 'field' ? 1 : 0])]);
        }
      }
      return JSON.stringify([...names].reverse().map(make));
    },
  });
  const shot = async label => {
    if (process.env.ZS_WORLD_SHOTS) await page.screenshot({ path: join(process.env.ZS_WORLD_SHOTS, mode + '-' + label + '.png') });
  };
  try {
    const before = await start('世界选择验收');
    if (mode === 'mobile' || mode === 'mobileCatalog') await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTitle(/展开.*选择世界/).click();
    await button(/^🌍 选择世界$/).click();
    const rank = page.getByPlaceholder('X', { exact: true });
    const search = page.getByRole('searchbox', { name: '搜索世界名或编号' });
    const custom = page.getByPlaceholder(/^手动输入想生成的世界/);
    const generate = page.locator('.atlas-world-config').getByRole('button', { name: '生成', exact: true });
    const title = name => page.getByRole('heading', { name, exact: true });
    if (['catalog', 'mobileCatalog', 'leisure', 'offline'].includes(mode)) {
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
        assert.doesNotMatch(calls[0].input, /【同名档案】/);
        await button(/查看第 2 个世界 抗日战争/).click();
        await title('抗日战争').waitFor();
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
        await button('仅补缺项').click();
        if (field) await button(/查看第 2 个世界 编辑后的书屋/).click();
        await title('编辑后的书屋').waitFor();
        await page.getByText('巡灯见习生', { exact: true }).first().waitFor();
        assert.deepEqual(calls[2].names, [requested[field ? 1 : 3]]);
        assert.equal(await button('仅补缺项').count(), 0);
        await button(/查看第 4 个世界 晚星市集/).click();
        await title(requested[3]).waitFor();
        await shot('complete');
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

run(scenario, ['catalog', 'mobileCatalog', 'leisure', 'offline', 'repair', 'field', 'mobile', 'cancel'])
  .catch(error => { console.error(error); process.exitCode = 1; });
