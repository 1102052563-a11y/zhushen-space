'use strict';
// 使用隔离的本地构建。走真实开局、面板操作、正文、自动存档与回退，模型回复全部在本机拦截。
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');
const event = {
  name: '北境航路争夺', summary: '地精商会重启航标，守望乐园要求封存北线坐标。',
  factions: ['地精商会', '守望乐园'], worlds: ['风海大陆'], danger: '高', lead: 1,
  paths: [
    { title: '护送首航', goal: '护送地精商会的首航船队抵达北境港', outcome: '北线复航，商会重开通往北境的商路。', effect: '北境港恢复通航，商船开放搭乘。' },
    { title: '封存坐标', goal: '将北境航道坐标交给守望乐园的监察员', outcome: '守望乐园接管航标，商船暂时改道。', effect: '北境港封锁，商船只能绕行西岸。' },
  ],
};

async function scenario(browser, mode) {
  const split = mode === 'split', mvu = mode !== 'standard', intervene = mode === 'joint';
  const calls = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-cosmos', 'drpg-misc'], models: ['text', 'cosmos', 'mvu', 'world'],
    settings: { mvuSeparate: split, mvuUseSharedApi: false, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress(stores) {
      const c = read(stores, 'drpg-cosmos');
      const misc = read(stores, 'drpg-misc');
      return { turn: misc.turnCount, world: misc.worldName, events: c.events || [], news: c.news?.length };
    },
    respond({ model, prompt }) {
      calls.push({ model, prompt, turn });
      if (model === 'world') return JSON.stringify([{
        name: '风海大陆', tier: '一阶', type: '原生世界', desc: '海风吹过北境港的旧哨塔。', dangerLevel: 'LV.5',
        peakPower: '卫队长 LV.10', contractorDist: '天启乐园 3 人，轮回乐园 1 人', region: '港口灯塔',
        entryPoint: '入夜前，领航员正在旧港等候补给', identity: '巡灯见习生', mainMission: '潮汐淹没栈桥前点亮北塔',
        sideMission: '核准三张通行证', warning: '涨潮前离开栈桥', reward: '世界之源 2%',
      }]);
      if (model === 'cosmos') return JSON.stringify({
        entities: [], eras: [], digest: '',
        events: turn === 2 ? [event] : turn === 3 ? [{ name: event.name, lead: 1, node: '守望乐园的巡查船已封住北线入口。' }] : [],
      });
      const patch = '<UpdateVariable><Analysis>Offline.</Analysis><JSONPatch>' +
        JSON.stringify(turn === 1 ? openingHero() : []) + '</JSONPatch></UpdateVariable>';
      if (prompt.includes('【MVU 独立更新')) return patch;
      const story = turn === 1 ? '我抵达接引大厅。' : turn === 2 ? event.summary :
        turn === 3 ? '你尝试护送地精商会的首航船队抵达北境港，但还没有抵达北境港。' :
        turn === 7 && mvu ? '【虚空委托·护送首航】已完成，护送地精商会的首航船队抵达北境港。' : '你在码头打听巡查船的动向。';
      return story + (mvu && !split ? patch : '');
    },
  });
  const { page, button, composer } = game;
  const panel = page.locator('[data-sheet="Cosmos"]');
  const card = panel.getByRole('article', { name: event.name });
  const close = () => panel.locator('[data-sheet-close]').click();
  const shot = async name => {
    if (process.env.COSMOS_SHOTS) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(process.env.COSMOS_SHOTS, 'event-' + mode + '-' + name + '.png') });
    }
  };
  async function jump(keyword) {
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill(keyword);
    await search.press('Enter');
  }
  async function send(n, action) {
    turn = n;
    if (action) await composer.fill(action);
    await composer.press('Enter');
    const s = await game.settled(n);
    assert.deepEqual(s.live, s.auto);
    assert.equal(s.live.events.length, 1);
    assert.equal(s.live.events[0].progress, 20 * (n - 2));
    return s.live.events[0];
  }
  async function fromNews() {
    await button('查看宇宙快讯').click();
    await panel.getByTitle('查看虚空大事件').first().click();
    await card.waitFor();
  }
  try {
    if (mvu) await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    await game.start('鹭青');
    await jump('万族');
    await panel.getByRole('button', { name: '万族演化设置', exact: true }).click();
    const manager = page.locator('[data-manager="cosmos-manager"]');
    await manager.getByRole('switch', { name: '启用万族演化' }).click();
    if (mvu) await manager.getByRole('switch', { name: 'MVU 模式独立推演' }).click();
    if (intervene) {
      await manager.getByRole('button', { name: '手动', exact: true }).click();
      await manager.getByText(/尚未解锁/).locator('..').locator('button').click();
    }
    await manager.getByRole('spinbutton').first().fill('1');
    await button('← 返回主界面').click();
    const first = await send(2, '查看地精商会发布的航线告示。');
    assert.equal(first.lead, 1);
    await fromNews();
    assert.doesNotMatch(await card.innerText(), /商船开放搭乘|商船只能绕行/);
    await shot('routes');
    if (mvu) {
      await card.getByRole('button', { name: '接取「护送首航」' }).click();
      await card.getByText('进行中', { exact: true }).waitFor();
    }
    await close();
    if (mvu) {
      await jump('任务');
      const task = page.locator('section[aria-label="跨世界委托"]');
      await task.waitFor();
      await shot('task');
      if (split) {
        await task.getByText('放弃委托', { exact: true }).click();
        await task.getByText('确认放弃', { exact: true }).click();
        await task.locator('xpath=ancestor::*[@data-sheet][1]').locator('[data-sheet-close]').click();
      } else {
        await task.getByText('填入行动', { exact: true }).click();
        assert.match(await composer.inputValue(), /护送首航/);
      }
    }
    const active = await send(3, intervene ? '' : '打听北线消息。');
    const state = intervene ? '进行中' : split ? '已放弃' : '可接取';
    assert.equal(active.taskState, state);
    const story = calls.find(c => c.turn === 3 && c.model !== 'cosmos').prompt;
    assert.equal(story.includes('【跨世界虚空委托】'), intervene);
    assert.doesNotMatch(story, /商船开放搭乘|商船只能绕行/);
    await jump('频道');
    const brief = page.locator('section[aria-label="虚空简报"]');
    await brief.waitFor();
    assert.doesNotMatch(await brief.innerText(), /已接取|已放弃|护送首航|商船开放搭乘|商船只能绕行/);
    await shot('channel');
    await brief.getByRole('button', { name: '查看虚空事件「' + event.name + '」详情' }).click();
    await card.waitFor();
    assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuenow'), '20');
    await close();
    for (let i = 4; i < 7; i++) {
      const ongoing = await send(i, '继续打听北线情况。');
      assert.equal(ongoing.taskState, state);
    }
    await page.setViewportSize({ width: 360, height: 780 });
    await fromNews();
    await card.getByText(/再推进 1 次/).waitFor();
    assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await shot('critical');
    await close();
    const ended = await send(7, intervene ? '将船队护送到港。' : '查看局势。');
    assert.equal(ended.taskState, intervene ? '已完成' : split ? '已放弃' : '已过期');
    assert.equal(ended.consequence, event.paths[intervene ? 0 : 1].effect);
    await page.setViewportSize({ width: 1440, height: 960 });
    await fromNews();
    await card.getByText(ended.consequence, { exact: false }).waitFor();
    await shot('ending');
    await close();
    // 此处的卡片回复本身没有航路结果，必须由本地事件带到选卡、预览和入场。
    if (!split) {
      turn = 8;
      await page.getByTitle(/展开.*选择世界/).click();
      await button(/^🌍 选择世界$/).click();
      await page.getByPlaceholder(/^手动输入想生成的世界/).fill('风海大陆');
      await button(/单独生成/).click();
      const local = page.locator('section[aria-label="虚空局势"]');
      await local.waitFor();
      assert.ok(calls.find(c => c.model === 'world').prompt.includes(ended.consequence));
      assert.ok((await local.innerText()).includes(ended.consequence));
      assert.equal((await local.innerText()).includes('你曾完成'), intervene);
      await local.scrollIntoViewIfNeeded();
      await shot('world');
      await button('进入此世界').click();
      const entered = await game.settled(8);
      assert.equal(entered.live.world, '风海大陆');
      assert.deepEqual(entered.live.events, entered.auto.events);
      const entry = calls.find(c => c.turn === 8 && (c.model === 'text' || c.model === 'mvu')).prompt;
      assert.ok(entry.includes('【进入世界：风海大陆】') && entry.includes(ended.consequence));
      assert.ok(!entry.includes(event.paths[intervene ? 1 : 0].effect));
      const previous = await game.rollback(7);
      assert.equal(previous.live.events[0].consequence, ended.consequence);
    }
    const restored = await game.rollback(6);
    assert.equal(restored.live.events[0].taskState, state);
    assert.equal(restored.live.events[0].progress, 80);
    assert.equal(restored.live.events[0].outcome, undefined);
    assert.equal(calls.filter(c => c.model === 'cosmos').length, split ? 6 : 7);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, split ? '7 turns' : '8 turns + world card + entry', 'rollback 80%', ended.taskState, ended.consequence);
  } catch (error) {
    console.error('FAIL', mode, turn, calls.map(c => c.model), game.errors, JSON.stringify((await game.current()).live));
    await shot('error');
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split', 'standard']).catch(e => { console.error(e); process.exitCode = 1; });
