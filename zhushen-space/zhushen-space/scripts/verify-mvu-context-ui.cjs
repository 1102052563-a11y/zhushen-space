'use strict';
// node scripts/verify-mvu-context-ui.cjs [desktop|mobile|small]
// 本地打包产物。真实创角和一次行动使用隔离应答，预览、编辑和刷新均不得追加请求。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero, physician } = require('./verify-mvu-opening.cjs');
const output = resolve(process.env.ZS_MVU_SHOTS || '../预览/MVU上下文');
const sizes = {
  desktop: [1366, 900, 'default'],
  mobile: [390, 844, 'paradise-light'],
  small: [320, 720, 'paradise-reincarnation'],
};
const block = ops => '<UpdateVariable><Analysis>Offline fixture.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const arrival = '你在乐园觉醒了初始天赋「回声」。医师叶青走进大厅，摊开登记册，向你点了点头。' +
  block([...openingHero(), { op: 'insert', path: '/NPC/叶青', value: physician }]);
const follow = '叶青留在桌旁，耐心地等你看完登记册。' + block([]);

async function scenario(browser, mode) {
  const [width, height, uiTheme] = sizes[mode];
  let requests = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-npc', 'drpg-characters', 'drpg-items', 'drpg-settings'],
    models: ['text'],
    settings: { uiTheme, mvuSeparate: false, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond() { return ++requests === 1 ? arrival : follow; },
    progress: state => ({
      turn: read(state, 'drpg-misc').turnCount,
      profile: read(state, 'drpg-player-evo').profile, npc: read(state, 'drpg-npc').npcs,
      characters: read(state, 'drpg-characters').characters, items: read(state, 'drpg-items').items,
      config: read(state, 'drpg-settings').mvuContext,
    }),
  });
  const { page, composer } = game;
  const panel = page.getByRole('group', { name: 'MVU 上下文管理', exact: true });
  const input = label => panel.getByLabel(label, { exact: true });
  const button = name => panel.getByRole('button', { name, exact: typeof name === 'string' });
  const check = label => panel.getByRole('switch', { name: label, exact: true });
  const modes = panel.getByRole('group', { name: '压缩模式' });
  const modeButton = name => modes.getByRole('button', { name: new RegExp('^' + name) });
  const opening = input('开局完整发送变量');
  const dynamic = check('按需发送更新规则');
  const scene = check('按场景调整规则详略');
  const last = panel.getByRole('region', { name: '最近一次请求用量' });
  const preview = panel.getByRole('region', { name: '预览用量' });
  const trigger = panel.locator('.mvc-preview > summary');
  const code = panel.locator('pre[aria-label="MVU 变量和规则"]');
  async function generatePreview() {
    await panel.locator('.mvc-preview-form').getByRole('button', { name: '生成预览', exact: true }).click();
    await preview.waitFor();
    const prompt = await code.textContent();
    const table = prompt.match(/<status_current_variable>\n([\s\S]*?)\n<\/status_current_variable>/)?.[1];
    assert.ok(table && table.includes('叶青') && table.includes('秋林'), '预览包含主角和在场人物');
    return { prompt, table, usage: await preview.innerText() };
  }
  async function assertDefaults() {
    assert.equal(await opening.inputValue(), '5');
    assert.equal(await input('自定义软上限').inputValue(), '0');
    assert.equal(await modeButton('均衡').getAttribute('aria-pressed'), 'true');
    assert.match(await panel.innerText(), /从第 6 回合起压缩变量/);
    for (const label of ['智能压缩', '按需发送更新规则', '按场景调整规则详略', '精简 MVU 更新协议',
      '精简主角档案与物品字段', 'NPC 分级建档', '非战斗精简 NPC 装备与技能', '精简 NPC 空字段与重复内容']) {
      assert.equal(await check(label).getAttribute('aria-checked'), 'true', label);
    }
  }
  async function openPanel() {
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill('设置');
    await search.press('Enter');
    await page.locator('.pref-links').getByText('演化调度', { exact: true }).click();
    const mvu = page.getByRole('button', { name: 'MVU 同步更新', exact: true });
    assert.equal(await mvu.getAttribute('aria-pressed'), 'true');
    assert.equal(await panel.count(), 0);
    await mvu.click();
    await panel.waitFor();
  }
  async function shot(name, focus = panel) {
    await focus.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    const problems = await panel.evaluate(el => {
      const left = Math.max(0, el.getBoundingClientRect().left);
      const right = Math.min(innerWidth, el.getBoundingClientRect().right);
      return [...el.querySelectorAll('button,input,summary,h3,h4,section,pre,dl')].filter(node => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && (box.left < left - 2 || box.right > right + 2);
      }).map(node => node.outerHTML.slice(0, 110));
    });
    assert.deepEqual(problems, [], name + ' 越界 ' + JSON.stringify(problems));
    await page.screenshot({ path: resolve(output, mode + '-' + name + '.png'), animations: 'disabled' });
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('秋林');
    assert.equal(first.live.npc.C1.name, '叶青');
    await composer.fill('我让叶青等一等，翻看登记册。');
    await composer.press('Enter');
    const before = await game.settled(2);
    assert.equal(requests, 2);
    await page.setViewportSize({ width, height });
    await openPanel();
    if (uiTheme.startsWith('paradise-'))
      assert.equal(await page.locator('html').getAttribute('data-paradise'), uiTheme.slice(9));
    await assertDefaults();
    assert.match(await last.innerText(), /第 2 回合.*完整/);
    await last.locator('summary').click();
    assert.ok(await last.locator('dl > div').count() >= 1);
    await shot('settings');
    await shot('usage', last);
    const latest = await last.innerText();
    await modeButton('经济').click();
    await opening.fill('0');
    assert.match(await panel.innerText(), /从第 2 回合起压缩变量/);
    await input('自定义软上限').fill('3000');
    const limits = panel.locator('.mvc-advanced summary');
    await limits.click();
    assert.equal(await input('NPC 详情').inputValue(), '3');
    for (const [label, n] of [['NPC 详情', 1], ['NPC 索引', 5], ['NPC 休眠间隔', 12],
      ['物品与装备详情', 9], ['技能详情', 8], ['重要经历与近期记忆', 3], ['支线任务', 2]]) {
      await input(label).fill(String(n));
    }
    await check('按行动唤醒 NPC').click();
    await shot('limits', limits);
    await limits.click();
    await trigger.click();
    await input('预览行动').fill('原地休息。');
    const quiet = await generatePreview();
    assert.match(quiet.usage, /日常回合，已缩短部分规则说明/);
    assert.match(quiet.usage, /软上限 3,000/);
    await scene.click();
    assert.equal(await scene.getAttribute('aria-checked'), 'false');
    assert.equal(await code.count(), 0, '切换场景规则后不能保留过期预览');
    const prior = await generatePreview();
    assert.doesNotMatch(prior.usage, /日常回合，已缩短部分规则说明/);
    assert.match(prior.usage, /软上限 3,000/);
    assert.equal(quiet.table, prior.table, '开关仅改变说明，不改变变量和详情名额');
    assert.ok(quiet.prompt.length < prior.prompt.length, '日常场景应实际缩短说明');
    await dynamic.click();
    assert.equal(await scene.count(), 0, '关闭按需规则后隐藏场景子项');
    await input('预览行动').fill('请叶青查看我的随身物品。');
    const inspected = await generatePreview();
    assert.match(inspected.usage, /第 3 回合.*智能压缩/);
    assert.match(inspected.usage, /软上限 3,000/);
    assert.equal(await last.innerText(), latest, '本地预览不得覆盖实际发送记录');
    await preview.locator('summary').click();
    await shot('preview', trigger);
    const after = await game.until(s => s.live.config?.maxChars === 3000 &&
      s.live.config.dynamicRules === false && s.live.config.sceneRules === false);
    const { config, ...live } = after.live;
    assert.deepEqual(config, { enabled: true, fullTurns: 0, mode: 'economy', maxChars: 3000,
      npcDetail: 1, npcIndex: 5, sleepTurns: 12, itemDetail: 9, skillDetail: 8, recentDeeds: 3,
      sideQuests: 2, autoWake: false, dynamicRules: false, sceneRules: false,
      tieredNpcs: true, compactNpcLoadout: true, compactNpcFields: true, compactHeroFields: true, compactProtocol: true });
    assert.deepEqual({ ...live, config: before.live.config }, before.live);
    assert.deepEqual(after.chat, before.chat);
    assert.equal(requests, 2);
    await page.evaluate(() => {
      if (location.origin !== 'https://local.test') throw Error('限本地测试进度');
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    });
    await page.reload();
    await composer.waitFor();
    await openPanel();
    assert.equal(await input('自定义软上限').inputValue(), '3000');
    assert.equal(await opening.inputValue(), '0');
    assert.equal(await modeButton('经济').getAttribute('aria-pressed'), 'true');
    assert.deepEqual((await game.current()).live.config, config);
    assert.equal(await last.count(), 0, '统计不随档案写入');
    assert.equal(await scene.count(), 0);
    await dynamic.click();
    assert.equal(await scene.getAttribute('aria-checked'), 'false', '刷新后保留已关闭的场景子项');
    await scene.click();
    assert.equal(await scene.getAttribute('aria-checked'), 'true');
    await dynamic.click();
    assert.equal(await scene.count(), 0);
    await dynamic.click();
    assert.equal(await scene.getAttribute('aria-checked'), 'true', '重新打开按需规则后保留场景偏好');
    await trigger.click();
    assert.equal(await input('预览行动').inputValue(), '');
    await modeButton('完整').click();
    const full = await generatePreview();
    assert.match(full.usage, /第 3 回合.*完整/);
    assert.match(full.usage, /不限/);
    await modeButton('精细').click();
    assert.equal(await code.count(), 0, '配置变动后不显示过期预览');
    await check('智能压缩').click();
    assert.equal(await opening.count(), 0);
    await scene.click();
    assert.equal(await scene.getAttribute('aria-checked'), 'false', '关闭预算仍可调整场景规则');
    await button('恢复默认值').click();
    await assertDefaults();
    await limits.click();
    assert.equal(await input('NPC 详情').inputValue(), '3');
    assert.deepEqual(game.errors, []);
    assert.equal(requests, 2);
    console.log('PASS', mode, width, '2 local turns, settings, usage, preview, reload, no extra requests', output);
  } catch (error) {
    console.error(mode, requests, (await page.locator('body').innerText()).split('\n')
      .filter(line => /MVU|压缩|预览|回合|上下文|用量|请求|失败/.test(line)).slice(-15));
    throw error;
  } finally { await game.close(); }
}
mkdirSync(output, { recursive: true });
run(scenario, Object.keys(sizes)).catch(error => { console.error(error); process.exitCode = 1; });
