'use strict';
// 使用本机构建与临时浏览器上下文。角色和回复均为本地测试数据。
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { mkdirSync } = require('node:fs');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const dir = resolve(process.env.ZS_CAPTURE || resolve(__dirname, '../.qa/dm'));
const group = '雾港巡夜队';
const draft = '等我看完海图。';
const question = '北港那艘渡船，今晚还会来吗？';
const answer = '我在灯塔下等你，记得把信号灯带上。';
const groupQuestion = '今晚先沿着码头排查。大家都在哪里？';
const groupFirst = '我已经到灯塔下了，只有一艘小船。';
const groupAnswer = '我去东侧接应，半刻钟后见。';
const aside = '天要亮了，港口的雾薄了些。';
// 通讯场景只生成基础联系人，避开额外的首建档案要求。
const contacts = [
  ['黎舟', '男', '契约者'], ['白芷', '男', '随从'], ['林渔', '男', '契约者'], ['灰羽', '男', '宠物'], ['铁匠', '男', '土著'],
];

async function scenario(browser, mode) {
  const empty = mode === 'empty';
  const requests = [];
  const socialCalls = [];
  const { page, start, errors, close, until, button, composer, settled } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-dm'],
    models: empty ? ['text'] : ['text', 'npc', 'channel', 'groupChat'],
    settings: { navGrouped: true, inlineComm: { on: false, everyN: 3 } },
    progress(stores) {
      return { turn: read(stores, 'drpg-misc').turnCount, threads: read(stores, 'drpg-dm').threads };
    },
    respond({ model, prompt }) {
      if (model === 'groupChat' || model === 'channel') socialCalls.push(model);
      if (model === 'text') {
        requests.push(prompt);
        if (requests.length > 1) return '黎舟和白芷在码头等着，沿岸的风吹动缆绳。';
        return empty ? '一艘渡轮停在空荡的码头。' : '黎舟和白芷走下渡轮，林渔带着灰羽在码头与铁匠说话。';
      }
      if (model === 'npc' && requests.length > 1) return '[]';
      if (model === 'npc') return prompt.includes('NPC 初始物资') ? JSON.stringify({
        kits: contacts.map((_, i) => ({ npcId: 'C' + (i + 1), storage: [{ name: '渡船票' }] })),
      }) :
        '<upstore>\n' + contacts.map(([name, gender, npcTag], i) =>
          'add("C' + (i + 1) + '",' + JSON.stringify({ 1: name + '|' + gender, 2: '一阶', npcTag }) + ')').join('\n') + '\n</upstore>';
      if (model === 'groupChat') return prompt.includes('主角没有发言，只是在看群')
        ? '黎舟|' + aside : '黎舟|' + groupFirst + '\n白芷|' + groupAnswer;
      if (model === 'channel') return '状态：平静｜北港｜等候渡船\n说：船还没来，潮水已经退了。\n说：' + answer;
      return '[]';
    },
  });
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  const panel = page.locator('[data-sheet="Dm"]');
  const tab = label => panel.locator('.dm-tabs [aria-pressed]').filter({ hasText: label });
  const pick = name => panel.locator('.dm-contacts button').filter({ hasText: name });
  const action = name => panel.getByRole('button', { name, exact: true });
  const text = panel.getByLabel('输入消息');
  const log = panel.getByRole('log');
  const storySwitch = panel.getByRole('switch', { name: '影响正文', exact: true });
  async function toggleStory(on) {
    assert.equal(await storySwitch.getAttribute('aria-checked'), String(!on));
    await storySwitch.click();
    assert.equal(await storySwitch.getAttribute('aria-checked'), String(on));
  }
  async function checkStory(input, dmOn, groupOn) {
    const turn = requests.length + 1;
    await composer.fill(input);
    await composer.press('Enter');
    const { auto } = await settled(turn);
    assert.equal(requests.length, turn);
    assert.equal(auto.threads['c:C1'].storyLinked, dmOn);
    assert.equal(auto.threads['g:' + group].storyLinked, groupOn);
    const prompt = requests.at(-1);
    const memory = prompt.match(/<通讯记忆>([\s\S]*?)<\/通讯记忆>/)?.[1] || '';
    assert.equal(prompt.includes('<通讯记忆>'), dmOn || groupOn);
    for (const [enabled, lines] of [[dmOn, [question, answer]], [groupOn, [groupQuestion, groupFirst, groupAnswer]]]) {
      for (const line of lines) assert.equal((enabled ? memory : prompt).includes(line), enabled, line);
    }
    if (groupOn) {
      // 群成员均有署名，不能把两人的发言都归给群主或群名。
      for (const [name, line] of [['黎舟', groupFirst], ['白芷', groupAnswer]]) {
        const before = memory.slice(0, memory.indexOf(line));
        assert.ok(before.lastIndexOf(name) > before.lastIndexOf(name === '黎舟' ? '白芷' : '黎舟'), name + ' 发言归属');
      }
    }
    for (const line of [draft, aside]) assert.ok(!prompt.includes(line), '草稿或潜水消息进入正文 ' + line);
  }
  async function open(label) {
    if (!await menu.isVisible()) await button('功能菜单').click();
    await menu.getByText(label, { exact: true }).click();
    await panel.waitFor();
    assert.equal(await tab(label).getAttribute('aria-pressed'), 'true');
  }
  async function closePanel() {
    await panel.locator('[data-sheet-close]').click();
    await panel.waitFor({ state: 'hidden' });
  }
  async function layout(name) {
    await page.evaluate(() => document.fonts.ready);
    const issues = await panel.evaluate(el => [el, ...el.querySelectorAll('button, input, .dm-workspace, .dm-contacts, .dm-send')]
      .filter(node => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -1 || rect.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 2 ||
          (node.matches('.dm-send,[data-sheet]') && (rect.bottom > innerHeight + 1 || rect.top < -1)));
      }).map(node => node.className));
    assert.deepEqual(issues, [], '视口溢出 ' + (name || page.viewportSize().width));
    if (name) {
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: resolve(dir, name + '.png'), animations: 'disabled' });
    }
  }
  try {
    await start('林远');
    await open('私信');
    assert.equal(await action('API 设置').count(), 0);
    if (empty) {
      await panel.getByText('还没有可私信的联系人').waitFor();
      await layout();
      await tab('群聊').click();
      await panel.getByText('建群还需要更多成员').waitFor();
      await action('前往公共频道').click();
      await panel.waitFor({ state: 'hidden' });
      await page.locator('[data-sheet="Channel"]').waitFor();
      assert.deepEqual(errors, []);
      console.log('DM ENTRY empty OK');
      return;
    }
    await pick('黎舟').waitFor();
    assert.equal(await pick('铁匠').count(), 0);
    await panel.getByRole('searchbox').fill('黎');
    assert.equal(await panel.locator('.dm-contacts button').count(), 1);
    await pick('黎舟').click();
    await toggleStory(true);
    await text.fill(question);
    await text.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
    assert.notEqual(await text.inputValue(), '');
    await text.press('Enter');
    await log.getByText(answer).waitFor();
    await text.fill(draft);
    await action('发起私信').click();
    await pick('白芷').click();
    assert.equal(await storySwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await text.inputValue(), '');
    await panel.locator('.dm-inbox button').filter({ hasText: '黎舟' }).click();
    assert.equal(await text.inputValue(), draft);
    await layout('私信-桌面');
    await closePanel();
    await open('群聊');
    assert.ok(await action('API 设置').isVisible());
    await panel.getByLabel('群名', { exact: true }).fill(group);
    await pick('黎舟').click();
    assert.ok(await action('创建群聊').isDisabled());
    await panel.getByRole('searchbox').fill('白芷');
    await pick('白芷').click();
    await panel.getByRole('searchbox').fill('');
    await layout('新建群聊-桌面');
    await action('创建群聊').click();
    assert.deepEqual(socialCalls, ['channel']);
    await toggleStory(true);
    await text.fill(groupQuestion);
    await action('发送').click();
    await log.getByText(groupAnswer).waitFor();
    assert.equal(await action('转账').count(), 0);
    await action('潜水').click();
    await log.getByText(aside).waitFor();
    await layout('群聊-桌面');
    await closePanel();
    await page.setViewportSize({ width: 390, height: 844 });
    await open('群聊');
    await panel.locator('.dm-inbox button').filter({ hasText: group }).click();
    await log.getByText(aside).waitFor();
    assert.equal(await storySwitch.getAttribute('aria-checked'), 'true');
    await layout('群聊-手机');
    await tab('私信').click();
    await panel.locator('.dm-inbox button').filter({ hasText: '黎舟' }).click();
    assert.equal(await storySwitch.getAttribute('aria-checked'), 'true');
    await layout('私信-手机');
    await page.setViewportSize({ width: 320, height: 640 });
    await action('购买').click();
    await layout();
    await action('返回会话列表').click();
    await layout();
    await tab('群聊').click();
    await panel.locator('.dm-inbox button').first().click();
    await layout();
    await action('新建群聊').click();
    await layout();
    const state = (await until(s => s.live.threads?.['g:' + group]?.messages.some(m => m.from === 'player'))).live;
    assert.equal(state.threads['g:' + group].members.length, 2);
    assert.equal(state.threads['g:' + group].messages.filter(m => m.from === 'player').length, 1);
    assert.equal(state.threads['c:C1'].messages.at(-1).text, answer);
    await closePanel();
    await page.setViewportSize({ width: 1440, height: 960 });
    await checkStory('和黎舟、白芷在码头碰面。', true, true);
    await open('私信');
    await panel.locator('.dm-inbox button').filter({ hasText: '黎舟' }).click();
    await toggleStory(false);
    await closePanel();
    await checkStory('向黎舟和白芷问起接下来的计划。', false, true);
    await open('群聊');
    await panel.locator('.dm-inbox button').filter({ hasText: group }).click();
    await toggleStory(false);
    await closePanel();
    await checkStory('和黎舟、白芷继续巡逻。', false, false);
    assert.deepEqual(socialCalls, ['channel', 'groupChat', 'groupChat']);
    assert.deepEqual(errors, []);
    console.log('DM ENTRY chat OK');
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(-700), errors);
    throw error;
  } finally { await close(); }
}

run(scenario, ['empty', 'chat']).catch(error => { console.error(error); process.exitCode = 1; });
