'use strict';
// node scripts/verify-mvu-fill-fallback.cjs [batch-invalid|batch-truncated|single-invalid|single-truncated]
// 每个场景都从隔离的 local.test 创角开始。请求只交给 verify-domain-common 里的本地应答器。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');

const story = '医师叶青走进大厅。你亮出巡林人徽章，她向你演示了怎样用棉布加压止血。';
const prefix = '<UpdateVariable><Analysis>Offline fixture.</Analysis><JSONPatch>\n';
const block = ops => prefix + JSON.stringify(ops, null, 2) + '\n</JSONPatch></UpdateVariable>';
const opening = block([{ op: 'insert', path: '/NPC/叶青', value: { 身份: '医师' } }]);
const forbidden = block([
  { op: 'insert', path: '/在场NPC/C1/新增经历/-', value: { 描述: '不得写入的病历' } },
  { op: 'delta', path: '/主角/乐园币', value: 999 },
  { op: 'replace', path: '/在场NPC/C99/性格', value: '不在场的人物' },
]);
function truncated(single) {
  // 首条本可写入。后续条目断在字符串内，必须拒绝整块，不能截取前一条结算。
  const good = single ? { op: 'insert', path: '/在场NPC/C1/新增技能/-', value: {
    名称: '野外棉布加压止血', 类型: '主动', 等级: 'Lv.2',
    效果: '同伴受伤时，用干净的棉布覆盖伤口后持续加压，暂时控制浅表出血。缺少棉布时无法施展，也不能处理内伤。',
  } } : { op: 'replace', path: '/主角档案/职业', value: '巡林人' };
  return prefix + '[\n' + JSON.stringify(good) + ',\n{"op":"insert","path":"/在场NPC/C1/新增物品/-","value":{"名称":"未完';
}

function progress(stores) {
  const bag = read(stores, 'drpg-items');
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    hero: read(stores, 'drpg-player-evo').profile,
    coins: bag.currency, items: bag.items,
    people: read(stores, 'drpg-npc').npcs ?? {},
    characters: read(stores, 'drpg-characters').characters ?? {},
  };
}

function checkOpening({ live }) {
  assert.equal(live.turn, 1);
  assert.ok(Number.isFinite(live.coins?.乐园币));
  assert.ok(!live.hero.profession);
  assert.deepEqual(Object.keys(live.people), ['C1']);
  const npc = live.people.C1, actor = live.characters.C1;
  assert.equal(npc.name, '叶青');
  assert.equal(npc.onScene, true);
  const gear = npc.items.filter(entry => ['武器', '防具', '饰品', '法宝'].includes(entry.category));
  for (const [rows, size] of [[gear, 3], [actor.skills, 3], [actor.traits, 2]]) {
    assert.equal(rows.length, size);
    assert.equal(new Set(rows.map(row => row.name)).size, size);
  }
}

async function checkReceipt(page, raw, cut, single) {
  const original = page.locator('pre[aria-label="本次补全档案的 MVU 代码"]');
  await original.waitFor({ state: 'attached' });
  const receipt = original.locator('xpath=ancestor::*[p[@role="status"]][1]');
  const text = await receipt.innerText();
  assert.match(text, /自动/, '回执应说明已自动处理');
  assert.match(text, /未变|无新增|没有新增|未写入|未采纳|已达标|均达标|未采用|无需|保留原/);
  assert.doesNotMatch(text, /已补全\s*[1-9]|已写入本局/);
  if (cut) assert.match(text, /截断|不完整|未闭合|缺少.*结束|不完整的数组/);
  else {
    assert.match(text, /新增经历|乐园币|C99/, '未采纳的操作应可定位');
    assert.match(text, single ? /只能|仅允许|所选|选中|超出|不允许/ : /不在补档范围|不能扣除|没有该编号|不允许|只允许/);
  }
  const retired = /本地修复补全档案|仅本地补齐装备和能力|编辑补全副本|编辑副本|粘贴补全返回|预览副本修复|预览本地修复/;
  assert.equal(await page.getByRole('button', { name: retired, includeHidden: true }).count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), retired);
  if (!await original.isVisible()) await original.locator('xpath=ancestor::details[1]/summary').click();
  await original.waitFor();
  assert.equal(await original.textContent(), raw, '原始返回必须逐字保留');
}

async function scenario(browser, mode) {
  const single = mode.startsWith('single-'), cut = mode.endsWith('-truncated');
  const response = cut ? truncated(single) : forbidden;
  const calls = [], expected = ['opening', single ? 'single' : 'batch'];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-items', 'drpg-npc', 'drpg-characters'],
    progress, models: ['text'],
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: false, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const kind = prompt.includes('单人能力与装备补录') ? 'single'
        : prompt.includes('仅补全当前人物档案') ? 'batch' : 'opening';
      calls.push(kind);
      return kind === 'opening' ? story + '\n' + opening : response;
    },
  });
  const { page, button } = game;
  const dialog = page.getByRole('dialog', { name: single ? /补录 NPC/ : /补全.*档案/ });
  async function request(confirm) {
    if (single) {
      const toggle = button('补录 NPC 技能与装备');
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      await page.getByLabel('选择补录人物').selectOption('C1');
    }
    await button(single ? '补录所选人物' : '补全档案').click();
    await dialog.waitFor();
    assert.deepEqual(calls, confirm ? ['opening'] : expected);
    await dialog.getByRole('button', { name: confirm ? '确定' : '取消', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    checkOpening(await game.start('秋林'));
    // 先完成读档时的 HP/EP 上限重算，再记录参照。后续补档和二次重载必须与该状态完全一致。
    await page.evaluate(() => {
      if (location.origin !== 'https://local.test') throw Error('只能刷新临时测试进度');
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    });
    await page.reload();
    await game.composer.waitFor();
    let last = '', since = Date.now();
    const before = await game.until(s => {
      const state = JSON.stringify(s.live.people);
      if (state !== last) { last = state; since = Date.now(); }
      return Date.now() - since >= 1500;
    });
    checkOpening(before);
    assert.deepEqual(calls, ['opening']);
    if (single) await page.setViewportSize({ width: 390, height: 844 });
    await openSettlement(page);
    await request(true);
    await checkReceipt(page, response, cut, single);
    assert.deepEqual(calls, expected);
    // 必须能重新打开确认框并取消，不能因错误遗留操作锁。
    await request(false);
    const unchanged = current => {
      assert.deepEqual(current.live, before.live);
      assert.deepEqual(current.chat, before.chat);
      assert.deepEqual(current.auto, before.auto);
      assert.deepEqual(current.rolls, before.rolls);
      assert.deepEqual(calls, expected);
    };
    unchanged(await game.current());
    await page.evaluate(() => {
      if (location.origin !== 'https://local.test') throw Error('只能刷新临时测试进度');
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    });
    await page.reload();
    await game.composer.waitFor();
    await openSettlement(page);
    const code = page.getByRole('button', { name: /MVU 代码/ }).last();
    if (await code.getAttribute('aria-expanded') !== 'true') await code.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').textContent(), opening);
    unchanged(await game.current());
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'automatic check, original reply, unchanged 3/3/2, retry and reload', calls);
  } catch (error) {
    console.error(mode, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /补全|补录|截断|自动|未采纳|失败|忽略|跳过/.test(line)).slice(-15));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['batch-invalid', 'batch-truncated', 'single-invalid', 'single-truncated'])
  .catch(error => { console.error(error); process.exitCode = 1; });
