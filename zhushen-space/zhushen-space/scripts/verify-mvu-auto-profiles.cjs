'use strict';
// node scripts/verify-mvu-auto-profiles.cjs [joint|split|retry]
// 公共创角流程在隔离的 local.test 上开局。所有模型请求均由本文件的固定回复处理。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero, physician } = require('./verify-mvu-opening.cjs');
const story = '你觉醒了天赋「回声」。医师叶青走进大厅，手握银针，向你演示针刺的手法。你亮出巡林人徽记，向他介绍自己。';
const block = operations => '<UpdateVariable><Analysis>Local fixture.</Analysis><JSONPatch>\n' +
  JSON.stringify(operations, null, 2) + '\n</JSONPatch></UpdateVariable>';
const operations = [...openingHero({ 职业: '巡林人' }), { op: 'insert', path: '/NPC/叶青', value: physician }];
const opening = block(operations);

function progress(stores) {
  const cast = read(stores, 'drpg-npc').npcs ?? {};
  const npc = cast.C1, character = read(stores, 'drpg-characters').characters?.C1;
  const items = read(stores, 'drpg-items');
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    heroTalents: read(stores, 'drpg-characters').characters?.B1?.traits ?? [],
    job: read(stores, 'drpg-player-evo').profile?.profession ?? '',
    hp: read(stores, 'zhushen-save-v1').player?.hp,
    coins: items.currency?.乐园币, bag: items.items ?? [],
    ids: Object.keys(cast), name: npc?.name, onScene: npc?.onScene, deeds: npc?.deedLog ?? [],
    gear: (npc?.items ?? []).filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category)),
    skills: character?.skills ?? [], talents: character?.traits ?? [],
  };
}

function checkLoadout(state) {
  assert.equal(state.heroTalents.length, 1);
  const { name, rarity, category, level, source, effect, attrBonus, desc, note } = state.heroTalents[0];
  assert.deepEqual([name, rarity, category, level, source, effect, attrBonus, desc, note],
    ['回声', 'C', '特殊异能类', '觉醒·Lv.1', '入园觉醒', '静止时能听清10米内的脚步声。', '无', '分辨周围脚步声', '喧闹时失效']);
  assert.deepEqual(state.ids, ['C1']);
  assert.equal(state.name, '叶青');
  assert.equal(state.onScene, true);
  assert.ok(Number.isFinite(state.hp) && state.hp > 1);
  assert.ok(Number.isFinite(state.coins));
  for (const [group, n] of [['gear', 3], ['skills', 3], ['talents', 2]]) {
    const names = state[group].map(entry => entry.name?.trim());
    assert.equal(names.length, n, group + ' 数量');
    assert.ok(names.every(Boolean));
    assert.equal(new Set(names).size, n, group + ' 不能有重名条目');
  }
  for (const item of state.gear) {
    for (const field of ['combatStat', 'durability', 'score'])
      assert.match(String(item[field]), /\d/, item.name + ' 缺少 ' + field);
    assert.ok(Number.isFinite(item.numeric?.grade), item.name + ' 缺少数值品级');
  }
  for (const row of state.skills) {
    assert.ok(row.target?.trim(), row.name + ' 缺少技能目标');
    assert.match(String(row.cost), /\d/, row.name + ' 缺少消耗');
    assert.match(String(row.cooldown), /\d/, row.name + ' 缺少冷却');
    assert.ok(Number.isFinite(row.numeric?.grade), row.name + ' 缺少数值品级');
  }
  for (const row of state.talents) {
    assert.ok(row.level && row.category, row.name + ' 缺少天赋等级或类型');
    assert.match(String(row.attrBonus), /\d/, row.name + ' 缺少常驻加成');
    assert.ok(row.numeric?.rarity && row.numeric.profile && row.numeric.intensity, row.name + ' 缺少天赋数值');
  }
  const authored = state.skills.find(row => row.name === physician.技能[0].名称);
  assert.equal(authored?.effect, physician.技能[0].效果);
  assert.match(String(authored.damage), /\d/, '主动攻击技能需要明确威力');
  assert.equal(state.talents.find(row => row.name === physician.天赋[0].名称)?.effect, physician.天赋[0].效果);
}

async function reload({ page, composer }) {
  await page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('只允许刷新临时测试页面');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await page.reload();
  await composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split', retry = mode === 'retry';
  const calls = [], perTurn = split ? ['story', 'update'] : ['story'];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-npc', 'drpg-characters', 'drpg-items', 'zhushen-save-v1'],
    models: ['text'], progress,
    settings: { mvuContext: { fullTurns: 0, tieredNpcs: true }, mvuSeparate: split, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      if (retry && !update) return story + '\n' + block(operations.filter(op => op.path !== '/天赋/-'));
      const text = turn === 1 ? story : '叶青站在原处，等你看完手里的登记册。';
      const code = turn === 1 ? opening : block([]);
      return update ? code : split ? text : text + '\n' + code;
    },
  });
  const { page, button, composer } = game;
  const toggle = page.getByRole('button', { name: /^(展开|收起) MVU 结算$/ }).last();
  const code = page.getByRole('button', { name: /MVU 代码/ }).last();
  const reroll = button('重 Roll MVU');
  async function checkPanel(raw) {
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.getAttribute('aria-label'), '展开 MVU 结算');
    assert.equal(await code.isVisible(), false);
    assert.equal(await reroll.isVisible(), false);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.getAttribute('aria-label'), '收起 MVU 结算');
    await reroll.waitFor();
    assert.equal(await button('补全档案').count(), 0);
    assert.equal(await button('补录 NPC 技能与装备').count(), 0);
    assert.equal(await button('仅本地补齐装备和能力').count(), 0);
    assert.match(await code.innerText(), /已应用/);
    if (await code.getAttribute('aria-expanded') !== 'true') await code.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), raw);
    await code.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('秋林');
    assert.deepEqual(calls, perTurn, '主角和人物必须在首轮一次生成');
    if (retry) {
      assert.deepEqual(first.live.heroTalents, []);
      assert.deepEqual(first.live.ids, [], '缺天赋时不得写入部分 NPC 档案');
      assert.equal(first.live.job, '');
      assert.ok(first.chat[1][1].includes(story));
      await toggle.click();
      await reroll.waitFor();
      assert.match(await code.innerText(), /未应用/);
      assert.match(await page.locator('body').innerText(), /缺初始天赋/);
      assert.equal(await button('补全档案').count(), 0);
      const draft = '我翻看登记册，准备离开大厅。';
      await composer.fill(draft);
      await composer.press('Enter');
      await page.getByText(/首轮 MVU 建档尚未完成/).first().waitFor();
      assert.equal(await composer.inputValue(), draft, '拦截第二轮时保留草稿');
      assert.deepEqual(calls, perTurn, '首轮档案有缺项时不得发送第二轮');
      assert.deepEqual((await game.current()).chat, first.chat);
      await reroll.click();
      const confirm = page.getByRole('dialog', { name: '重 Roll MVU' }).getByRole('button', { name: '确定', exact: true });
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), confirm.click()]);
      await composer.waitFor();
      const fixed = await game.until(s => s.live.job === '巡林人' && s.auto?.heroTalents.length === 1);
      assert.deepEqual(fixed.chat, first.chat);
      assert.equal(fixed.live.turn, 1);
      checkLoadout(fixed.live);
      assert.deepEqual(calls, ['story', 'update']);
      assert.deepEqual(game.errors, []);
      console.log('PASS', mode, 'missing talent holds the entire opening, reroll restores it without rewriting the story', calls);
      return;
    }
    assert.equal(first.live.job, '巡林人');
    checkLoadout(first.live);
    assert.deepEqual(first.auto, first.live);
    assert.deepEqual(first.rolls.at(-1), first.live);
    if (split) await page.setViewportSize({ width: 390, height: 844 });
    await checkPanel(opening);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await reload(game);
    const restored = await game.current();
    assert.deepEqual(restored.live, first.live);
    assert.deepEqual(restored.auto, first.auto);
    assert.deepEqual(restored.chat, first.chat);
    assert.deepEqual(calls, perTurn);
    await checkPanel(opening);
    await toggle.click();

    turn = 2;
    await composer.fill('我留在原地翻看登记册。');
    await composer.press('Enter');
    const second = await game.settled(2);
    assert.deepEqual(second.live, { ...first.live, turn: 2 }, '后续回合应保留原条目和编号');
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);
    assert.deepEqual(second.chat.slice(0, 2), first.chat);
    await checkPanel(block([]));
    await reload(game);
    const final = await game.current();
    assert.deepEqual(final.live, second.live);
    assert.deepEqual(final.auto, second.auto);
    assert.deepEqual(final.chat, second.chat);
    assert.deepEqual(calls, [...perTurn, ...perTurn]);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'full hero talent and NPC on turn 1, 2 turns and reloads', calls);
  } catch (error) {
    console.error(mode, turn, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /结算|档案|失败|未应用|跳过|补全/.test(line)).slice(-10));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split', 'retry']).catch(error => { console.error(error); process.exitCode = 1; });
