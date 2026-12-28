'use strict';
// node scripts/verify-mvu-npc-map.cjs [joint|split]
// 从创角页进入独立的 local.test 上下文，仅用固定回复验证按姓名建档、更新及补全。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');

const path = '/NPC/叶青';
const firstStory = '医师叶青推门走进大厅，走到你面前，打开了随身的药箱。';
const secondStory = '叶青接过你递来的敷料，向你道谢，眼里多了几分好感。她耐心听你讲完受伤的经过，确认药物过敏史后才开始包扎。';
const personality = '她看诊时耐心听人说完，再逐条追问伤处。动手包扎之前，还会向病人核对药物过敏史。';
const block = op => '<UpdateVariable><Analysis>Local fixture.</Analysis><JSONPatch>\n' +
  JSON.stringify([op], null, 2) + '\n</JSONPatch></UpdateVariable>';
const change = (field, value) => block({ op: 'replace', path: path + '/' + field, value });
const fill = change('性格', personality);

function progress(stores) {
  const people = read(stores, 'drpg-npc').npcs ?? {};
  const ids = Object.keys(people);
  const npc = people[ids[0]], ch = read(stores, 'drpg-characters').characters?.[ids[0]];
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    coins: read(stores, 'drpg-items').currency?.乐园币,
    ids, name: npc?.name, job: npc?.profession, present: npc?.onScene,
    favor: npc?.favor, personality: npc?.personality ?? '',
    items: npc?.items ?? [], skills: ch?.skills ?? [], talents: ch?.traits ?? [],
  };
}

function checkNewcomer(state) {
  assert.equal(state.turn, 1);
  assert.equal(state.ids.length, 1);
  assert.match(state.ids[0], /^C\d+$/);
  assert.equal(state.name, '叶青', '姓名须从路径提取');
  assert.equal(state.job, '医师');
  assert.equal(state.present, true);
  assert.equal(state.personality, '');
  const gear = state.items.filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category));
  for (const [list, size] of [[gear, 3], [state.skills, 3], [state.talents, 2]]) {
    assert.equal(list.length, size);
    assert.ok(list.every(row => row.name?.trim()));
    assert.equal(new Set(list.map(row => row.name)).size, size);
  }
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('只允许刷新本次测试进度');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split';
  const opening = block({ op: split ? 'add' : 'insert', path, value: { 身份: '医师' } });
  const calls = [], perTurn = split ? ['story', 'update'] : ['story'];
  let turn = 1, favor = 9;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-characters', 'drpg-items'], models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: split, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      if (prompt.includes('仅补全当前人物档案')) {
        calls.push('fill');
        return fill;
      }
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      const text = turn === 1 ? firstStory : secondStory;
      const code = turn === 1 ? opening : change('好感度', favor);
      return split ? (update ? code : text) : text + '\n' + code;
    },
  });
  const { page, button, composer } = game;
  async function checkCode(raw) {
    await openSettlement(page);
    const control = page.getByRole('button', { name: /MVU 代码/ }).last();
    assert.match(await control.innerText(), /已应用/);
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), raw);
    await control.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('秋林');
    assert.deepEqual(calls, perTurn);
    await checkCode(opening);
    checkNewcomer(first.live);
    assert.deepEqual(first.auto, first.live);
    assert.deepEqual(first.rolls.at(-1), first.live);
    // 刷新后仍需凭路径找到同一份档案，不能依赖上一回合驻留的映射。
    await reload(game);
    assert.deepEqual((await game.current()).live, first.live);
    assert.deepEqual(calls, perTurn);
    if (first.live.favor === favor) favor = 12;
    turn = 2;
    await composer.fill('我把准备好的敷料递给叶青。');
    await composer.press('Enter');
    const second = await game.settled(2);
    await checkCode(change('好感度', favor));
    assert.deepEqual(calls, [...perTurn, ...perTurn]);
    assert.deepEqual(second.chat.slice(0, 2), first.chat);
    assert.deepEqual(second.live, { ...first.live, turn: 2, favor });
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);

    if (split) await page.setViewportSize({ width: 390, height: 844 });
    await button('补全档案').click();
    const dialog = page.getByRole('dialog', { name: /补全.*档案/ });
    await dialog.waitFor();
    assert.deepEqual(calls, [...perTurn, ...perTurn]);
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const saved = await game.until(s => s.live.personality === personality);
    assert.deepEqual(saved.live, { ...second.live, personality });
    assert.deepEqual(saved.chat, second.chat);
    assert.equal(await page.locator('pre[aria-label="本次补全档案的 MVU 代码"]').last().textContent(), fill);
    assert.deepEqual(calls, [...perTurn, ...perTurn, 'fill']);
    await reload(game);
    await checkCode(change('好感度', favor));
    const restored = await game.current();
    assert.deepEqual(restored.live, saved.live);
    assert.deepEqual(restored.chat, second.chat);
    assert.deepEqual(calls, [...perTurn, ...perTurn, 'fill']);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, path, 'same NPC, 3/3/2, favor and personality, two reloads', calls);
  } catch (error) {
    console.error(mode, turn, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未应用|未完成|未更新|档案|失败|跳过|好感度/.test(line)).slice(-10));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
