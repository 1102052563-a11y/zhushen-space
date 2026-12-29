'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 两份人物与受控模型回复都只在本地临时进度中使用。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const text = '女医师叶青迎面走来。巡逻员林川站在你面前，举起短枪检查路引。';
const code = ops => '<UpdateVariable><Analysis>Local facts.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const { openingHero } = require('./verify-mvu-opening.cjs');
const arrival = [
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '叶青', 身份: '医师' } },
  { op: 'add', path: '/人物档案库/char_009', value: {
    UID: 'char_009', 名称: '林川', 身份: '巡逻员', 人物类型: 'NPC', 位阶: '一阶', 等级: 2,
    技能: { 拦截: { 类型: '主动', 等级: 2, 效果: { 控制: '挡路' } }, 识伪: '辨别印记' },
    装备: { 主武器: { 名称: '短枪', 品质: '绿色', 攻击力: 5, 特效: '刺击' }, 头部: '铜盔' },
    天赋: { 夜视: { 品级: 'D', 描述: '看清暗处' } }, 物品栏: { 夜巡灯: { 数量: 2, 类型: '工具', 描述: '照亮证件' } },
  } },
];
async function scenario(browser, mode) {
  const separate = mode === 'split';
  const requests = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-characters', 'drpg-items'], models: ['text'],
    // 全面建档模式独立验证。分级建档由 npcTier 和上下文界面用例覆盖。
    settings: { mvuContext: { tieredNpcs: false, compactProtocol: false, dynamicRules: false, sceneRules: false }, mvuSeparate: separate, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress: s => {
      const people = read(s, 'drpg-npc').npcs ?? {};
      const ch = read(s, 'drpg-characters').characters ?? {};
      const person = id => ({
        skills: ch[id]?.skills?.map(t => t.name) ?? [], talents: ch[id]?.traits?.map(t => t.name) ?? [],
        bag: people[id]?.items?.map(i => [i.name, i.quantity, i.equipped ? i.equipSlot : '']) ?? [],
      });
      return { turn: read(s, 'drpg-misc').turnCount, hero: read(s, 'drpg-items').items ?? [],
        first: person('C1'), second: person('C2'), player: person('B1') };
    },
    respond: ({ prompt }) => {
      const update = prompt.includes('【MVU 独立更新');
      requests.push(update ? 'update' : 'story');
      if (turn === 1) return (update ? '' : '你在乐园大厅觉醒了初始天赋「回声」。') + (separate && !update ? '' : code(openingHero()));
      if (separate && !update) return text;
      assert.match(prompt, /首次建档都要初始化完整面板/);
      return (separate ? '' : text) + code(arrival);
    },
  });
  const { page, button } = game;
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test')
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('霜序');
    const perTurn = separate ? ['story', 'update'] : ['story'];
    assert.deepEqual(requests, perTurn);
    assert.deepEqual(first.live.player.talents, ['回声']);
    // 旧格式的部分人物资料只用于开局完成后的增量更新。
    turn = 2;
    await game.composer.fill('我往前走，看看门边的人。');
    await game.composer.press('Enter');
    const before = await game.settled(turn);
    assert.deepEqual(requests, [...perTurn, ...perTurn]);
    assert.deepEqual(before.live.player, first.live.player);
    for (const person of [before.live.first, before.live.second]) {
      assert.equal(person.skills.length, 3);
      assert.equal(person.talents.length, 2);
    }
    assert.equal(before.live.first.bag.length, 3);
    assert.equal(before.live.second.bag.length, 4);
    assert.deepEqual(before.live.second.skills.slice(0, 2), ['拦截', '识伪']);
    assert.equal(before.live.second.talents[0], '夜视');
    assert.deepEqual(before.live.second.bag.slice(0, 3), [['短枪', 1, 'weapon:main'], ['铜盔', 1, 'armor:head'], ['夜巡灯', 2, '']]);
    await openSettlement(page);
    const report = await page.locator('[data-mvu-receipt]').last().textContent();
    assert.match(report, /林川 · 技能 3 · 天赋 2 · 装备 3/);
    assert.match(report, /叶青 · 技能 3 · 天赋 2 · 装备 3/);
    await page.setViewportSize({ width: 320, height: 740 });
    assert.equal(await button('补录 NPC 技能与装备').count(), 0);
    assert.equal(await button('补全档案').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.evaluate(() => localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() })));
    await page.reload();
    await game.composer.waitFor();
    await openSettlement(page);
    assert.equal(await button('补录 NPC 技能与装备').count(), 0);
    assert.deepEqual((await game.current()).live.first, before.live.first);
    // 同一存档在两种调度间切换。共用的角色状态必须保留，旧模式不可触发 MVU 补录。
    await page.setViewportSize({ width: 1280, height: 820 });
    for (const label of ['常规演化', 'MVU 同步更新']) {
      await page.keyboard.press('Control+k');
      const search = page.getByPlaceholder(/^跳转到面板/);
      await search.fill('设置');
      await search.press('Enter');
      await page.locator('.pref-links').getByText('演化调度').click();
      const modes = page.getByRole('group', { name: '变量模式' });
      const option = modes.getByRole('button', { name: label, exact: true });
      await option.click();
      assert.equal(await option.getAttribute('aria-pressed'), 'true');
      await page.locator('.pref-exit').click();
      await modes.waitFor({ state: 'detached' });
      await game.composer.waitFor();
      if (label === 'MVU 同步更新') await openSettlement(page);
      assert.equal(await button('补录 NPC 技能与装备').count(), 0);
      const switched = await game.current();
      assert.deepEqual(switched.live, before.live);
      assert.deepEqual(switched.chat, before.chat);
    }
    assert.deepEqual(requests, [...perTurn, ...perTurn]);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, '2 NPCs, slots, receipt, no manual profile requests, 320px, reload, standard mode and back', requests);
  } catch (error) {
    console.log('requests', requests, (await page.locator('body').innerText()).split('\n').filter(l => /未应用|档案|失败|补录|物品|装备|技能|无效/.test(l)).slice(-12));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(e => { console.error(e.stack.slice(0, 720)); process.exitCode = 1; });
