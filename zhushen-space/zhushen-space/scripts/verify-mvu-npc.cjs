'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 两份人物与受控模型回复都只在本地临时进度中使用。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const text = '女医师叶青迎面走来。巡逻员林川站在你面前，举起短枪检查路引。';
const code = ops => '<UpdateVariable><Analysis>Local facts.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const add = (group, value) => ({ op: 'insert', path: '/在场NPC/C1/' + group + '/-', value });
const arrival = [
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '叶青', 身份: '医师' } },
  { op: 'add', path: '/人物档案库/char_009', value: {
    UID: 'char_009', 名称: '林川', 身份: '巡逻员', 人物类型: 'NPC', 位阶: '一阶', 等级: 2,
    技能: { 拦截: { 类型: '主动', 等级: 2, 效果: { 控制: '挡路' } }, 识伪: '辨别印记' },
    装备: { 主武器: { 名称: '短枪', 品质: '绿色', 攻击力: 5, 特效: '刺击' }, 头部: '铜盔' },
    天赋: { 夜视: { 品级: 'D', 描述: '看清暗处' } }, 物品栏: { 夜巡灯: { 数量: 2, 类型: '工具', 描述: '照亮证件' } },
  } },
];
const fill = [
  add('新增技能', { 名称: '林地加压包扎', 等级: 'Lv.2', 类型: '主动',
    效果: '同伴受伤时，检查伤口并用干净的敷料加压包扎，暂时控制浅表出血。缺少敷料时无法施展，也不能治疗内伤。' }),
  add('新增物品', { 名称: '雾林医用手套', 品级: '白色', 类型: '防具',
    效果: '处理伤口时，手套能隔开皮肤和沾血的敷料。指尖磨破或手套被刺穿后，破口处失去保护。' }),
  add('新增天赋', { 名称: '山野辨药', 品级: 'D',
    效果: '辨认常见药草时，可根据叶脉、气味和根茎区分相似品种。药材已被磨粉混合时难以辨别。' }),
];

async function scenario(browser, mode) {
  const separate = mode === 'split';
  const requests = [];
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
        effects: [ch[id]?.skills, people[id]?.items, ch[id]?.traits].map((rows, i) =>
          rows?.find(row => row.name === fill[i].value.名称)?.effect),
      });
      return { turn: read(s, 'drpg-misc').turnCount, hero: read(s, 'drpg-items').items ?? [],
        first: person('C1'), second: person('C2'), player: person('B1') };
    },
    respond: ({ prompt }) => {
      if (prompt.includes('单人能力与装备补录')) {
        requests.push('fill');
        assert.match(prompt, /\/NPC\/C1\/技能\/-/);
        assert.doesNotMatch(prompt, /\/NPC\/C2\/技能\/-/);
        return code(fill);
      }
      const update = prompt.includes('【MVU 独立更新');
      requests.push(update ? 'update' : 'story');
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
    const before = await game.start('霜序');
    assert.deepEqual(requests, separate ? ['story', 'update'] : ['story']);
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
    await button('补录 NPC 技能与装备').click();
    const select = page.getByLabel('选择补录人物');
    await select.selectOption('C1');
    await button('补录所选人物').click();
    assert.equal(requests.includes('fill'), false);
    await button('确定').click();
    await page.getByText(/已补全.*项|补全档案失败/).first().waitFor();
    const after = await game.until(s => s.live.first.skills.includes(fill[0].value.名称));
    assert.deepEqual(after.chat, before.chat);
    assert.equal(after.live.turn, 1);
    assert.deepEqual(after.live.second, before.live.second);
    assert.deepEqual(after.live.player, before.live.player);
    assert.deepEqual(after.live.hero, before.live.hero);
    assert.deepEqual(after.live.first.skills, [...before.live.first.skills, fill[0].value.名称]);
    assert.deepEqual(after.live.first.talents, [...before.live.first.talents, fill[2].value.名称]);
    assert.deepEqual(after.live.first.bag, [...before.live.first.bag, [fill[1].value.名称, 1, '']]);
    assert.deepEqual(after.live.first.effects, fill.map(row => row.value.效果));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.evaluate(() => localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() })));
    await page.reload();
    await game.composer.waitFor();
    await openSettlement(page);
    await button('补录 NPC 技能与装备').click();
    await select.selectOption('C1');
    assert.deepEqual((await game.current()).live.first, after.live.first);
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
      await button('补录 NPC 技能与装备').waitFor({ state: label === '常规演化' ? 'detached' : 'attached' });
      const switched = await game.current();
      assert.deepEqual(switched.live, after.live);
      assert.deepEqual(switched.chat, after.chat);
    }
    assert.equal(requests.length, separate ? 3 : 2);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, '2 NPCs, slots, receipt, selected-only fill, 320px, reload, standard mode and back', requests);
  } catch (error) {
    console.log('requests', requests, (await page.locator('body').innerText()).split('\n').filter(l => /未应用|档案|失败|补录|物品|装备|技能|无效/.test(l)).slice(-12));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(e => { console.error(e.stack.slice(0, 720)); process.exitCode = 1; });
