'use strict';
// 独立本地进度。观测浏览器真实请求，覆盖懒加载入口、窄屏断网与恢复连接。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: () => '你已抵达港口。',
  });
  const { page, start, button, composer, current, close, errors } = game;
  const chunks = new Set();
  page.on('request', req => {
    const name = new URL(req.url()).pathname.match(/^\/assets\/([A-Za-z]+)-[^/]+\.js$/)?.[1];
    if (name) chunks.add(name);
  });
  const exact = text => page.getByText(text, { exact: true });
  const online = value => page.evaluate(v => Object.defineProperty(navigator, 'onLine', { configurable: true, value: v }), value);
  async function open(label) {
    await button('功能菜单').click();
    await page.getByRole('navigation', { name: '游戏功能' }).getByText(label, { exact: true }).click();
  }
  async function loaded(title, chunk) {
    await page.locator('header').getByText(title, { exact: true }).waitFor();
    await exact('正在加载设置…').waitFor({ state: 'hidden' });
    assert.equal(await button('重新加载设置页').count(), 0, title);
    assert.ok(chunks.has(chunk), chunk + ' 应在打开时加载');
  }

  try {
    await start('远航者');
    await page.setViewportSize({ width: 390, height: 760 });
    await composer.fill('切换前的草稿');
    assert.ok(chunks.has('GameRuntime'));
    assert.ok(!chunks.has('NpcDetail') && !chunks.has('BackpackModal'), '侧栏不应加载完整详情或背包');
    await open('储存空间');
    const search = page.getByPlaceholder('搜索名称、效果、品阶…');
    await search.waitFor();
    assert.ok(chunks.has('BackpackModal'));
    await page.locator('header').filter({ has: search }).getByRole('button', { name: '✕' }).click();
    await search.waitFor({ state: 'hidden' });
    await open('设置');
    await exact('变量管理').click();
    await exact('物品管理').waitFor();
    assert.ok(![...chunks].some(name => name.endsWith('Manager')), '尚未打开设置子页');
    await online(false);
    await exact('物品管理').click();
    const retry = button('重新加载设置页');
    await retry.waitFor();
    assert.ok(!chunks.has('ItemManager'));
    await online(true);
    await retry.click();
    await loaded('物品管理', 'ItemManager');
    assert.ok(!chunks.has('NpcManager') && !chunks.has('ImageGenManager'));
    await button('← 变量管理').click();
    await online(false);
    await exact('物品管理').click();
    await loaded('物品管理', 'ItemManager');
    await button('← 变量管理').click();
    await online(true);

    if (mode === 'all') {
      await page.setViewportSize({ width: 1280, height: 850 });
      const pages = [
        ['主角演化', 'PlayerManager'],
        ['NPC 演化', 'NpcManager'],
        ['宠物/召唤物演化', 'PetManager'],
        ['势力演化', 'FactionManager'],
        ['领地演化', 'TerritoryManager'],
        ['冒险团演化', 'AdventureTeamManager'],
        ['万族演化', 'CosmosManager'],
        ['世界百科', 'WorldCodexManager'],
        ['生平压缩', 'MemoryManager'],
        ['杂项演化 · 含任务', 'MiscManager'],
        ['剧情检定 · ROLL 点', 'DiceManager'],
        ['战斗系统', 'CombatManager'],
        ['竞技场', 'ArenaManager'],
        ['装备强化', 'EnhanceManager'],
        ['合成工坊', 'CraftManager'],
        ['技能树', 'SkillTreeManager'],
        ['副职业设置', 'SubProfTreeManager'],
        ['欢愉宫', 'JoyManager'],
        ['公共频道', 'ChannelManager'],
        ['向量资料库', 'NovelVecManager'],
      ];
      for (const [title, chunk] of pages) {
        await exact(title).click();
        await loaded(title, chunk);
        if (chunk === 'MiscManager') await exact('任务规则').waitFor();
        if (chunk === 'DiceManager') {
          await exact('剧情检定 · 双卡 D20').waitFor();
          await button('打开演练场').waitFor();
        }
        await button('← 变量管理').click();
      }
    }
    await button('← 系统设置').click();
    await exact('生图设置').click();
    await loaded('生图设置', 'ImageGenManager');
    await button('← 系统设置').click();
    await button('← 返回主界面').click();

    await composer.waitFor();
    assert.equal(await composer.inputValue(), '切换前的草稿');
    assert.equal((await current()).live.turn, 1);
    assert.deepEqual(errors, []);
    console.log('PANEL LOADING', mode, 'OK');
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(0, 250));
    throw error;
  } finally { await close(); }
}

run(scenario, ['quick', 'all'], ['all']).catch(error => { console.error(error); process.exitCode = 1; });
