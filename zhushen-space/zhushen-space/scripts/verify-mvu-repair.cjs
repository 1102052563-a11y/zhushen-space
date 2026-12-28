'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 仅在 verify-domain-common 创建的全新 local.test 上下文中模拟回复与旧失败楼。
// node scripts/verify-mvu-repair.cjs [joint|split|legacy]
const assert = require('node:assert/strict');
const { decompressFromUTF16 } = require('lz-string');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const replace = (path, value) => ({ op: 'replace', path, value });
const code = ops => '<UpdateVariable><Analysis>Local fixture.</Analysis><JSONPatch>\n' +
  JSON.stringify(ops, null, 2) + '\n</JSONPatch></UpdateVariable>';
const time = '第1天 09:30';
const deed = '救出受伤的哨兵并前往临时医馆登记';
const meeting = '你救出受伤的哨兵并前往临时医馆登记。女医师叶青迎面走来。巡逻员林川站在你面前，举起短枪检查路引。林川收起短枪，扶着墙，头也不回地往大厅东侧的长廊挪去。';
const ignored = replace('/杂项/_世界阶位', '八阶');
const invalid = { op: 'delta', path: '/主角/生命值', value: '负一点' };
const arrival = [
  ignored,
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '叶青', 身份: '医师', 在场: true, 类别: '契约者', 阶位: '一阶·Lv.2|药剂师' },
    新增技能: [{ 名称: '急救', 等级: 'Lv.2', 类型: '主动', 效果: '包扎' }],
    新增天赋: [{ 名称: '辨药', 品级: 'D', 效果: '分辨药材' }],
    新增物品: [{ 名称: '医师手套', 品级: '白色', 类型: '防具', 效果: '隔离污染', 槽位: 'armor:hands' }] },
  { op: 'insert', path: '/新增经历/-', value: { 描述: deed } },
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员', 在场: false, 类别: '契约者', 阶位: '一阶·Lv.2|枪手' },
    新增技能: [{ 名称: '拦截', 类型: '主动', 等级: 'Lv.2', 效果: '封锁去路' }],
    新增天赋: [{ 名称: '夜视', 品级: 'D', 效果: '看清暗处' }],
    新增物品: [
      { 名称: '岗哨短枪', 品级: '白色', 类型: '武器', 效果: '近身拦截', 槽位: 'weapon:main' },
      { 名称: '夜巡灯', 品级: '白色', 类型: '工具', 数量: 2, 效果: '照亮证件' },
    ] },
  replace('/杂项/契约者人数', '18'),
  replace('/杂项/轮回历', '轮回乐园·' + time),
  replace('/世界/时间', time),
  replace('/世界/名称', '轮回乐园'),
  replace('/主角档案/生物强度', 'T0'),
  { op: 'insert', path: '/新增限时状态/-', value: {
    名称: '通行倒计时', 时长: '2小时35分钟', 类型: '时限', 倾向: 'neutral', 属性加成: {},
  } },
];
const original = code(arrival);
const rejected = code([ignored, replace('/杂项/契约者人数', '39'), replace('/在场NPC/C1/状态', '离开医馆'), invalid]);
const oldFailure = code([...arrival, invalid]);

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const people = read(stores, 'drpg-npc').npcs ?? {};
  const characters = read(stores, 'drpg-characters').characters ?? {};
  const profile = read(stores, 'drpg-player-evo').profile;
  const deeds = profile?.deedLog ?? [];
  return {
    turn: misc.turnCount, count: misc.contractors?.count, world: misc.worldName, tier: misc.worldTier,
    timers: (profile?.statusEffects ?? []).filter(s => s.name === '通行倒计时').map(s => s.expireAtMin - s.startGameMin),
    time: misc.worldTime, date: misc.paradiseTime, deeds: deeds.filter(d => d.description === deed).length,
    people: Object.keys(people).sort().map(id => {
      const n = people[id], ch = characters[id];
      return {
        id, name: n.name, realm: n.realm, job: n.profession, present: n.onScene, status: n.status,
        skills: ch?.skills.map(x => x.name), talents: ch?.traits.map(x => x.name),
        items: n.items?.map(x => [x.name, x.quantity, x.equipped ? x.equipSlot : '']),
      };
    }),
  };
}

function assertRepaired(s) {
  assert.equal(s.world, '轮回乐园');
  assert.equal(s.tier, '一阶');
  assert.equal(s.time, time);
  assert.equal(s.date, time);
  assert.equal(s.count, 18);
  assert.equal(s.deeds, 1);
  assert.deepEqual(s.timers, [155]);
  // 入场的叶青自动补足，林川在本轮离场，仅保留模型给出的原始条目。
  const doctor = s.people[0];
  assert.equal(doctor.skills.length, 3);
  assert.equal(doctor.talents.length, 2);
  assert.equal(doctor.items.length, 3);
  assert.deepEqual(s.people.map(({ status, ...p }) => p.id === 'C1' ? {
    ...p, skills: p.skills.filter(n => n === '急救'), talents: p.talents.filter(n => n === '辨药'),
    items: p.items.filter(([name]) => name === '医师手套'),
  } : p), [
    { id: 'C1', name: '叶青', realm: '一阶·Lv.2|医师', job: '医师', present: true,
      skills: ['急救'], talents: ['辨药'], items: [['医师手套', 1, 'armor:hands']] },
    { id: 'C2', name: '林川', realm: '一阶·Lv.2|巡逻员', job: '巡逻员', present: false,
      skills: ['拦截'], talents: ['夜视'], items: [['岗哨短枪', 1, 'weapon:main'], ['夜巡灯', 2, '']] },
  ]);
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('仅支持临时测试域名');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

// 只改本次测试刚写出的失败代码。没有对应的夹具、楼层或隔离域名时直接中止。
async function legacyFixture(page) {
  await page.evaluate(async ({ oldFailure, original, meeting }) => {
    if (location.origin !== 'https://local.test' || !(await indexedDB.databases()).some(db => db.name === 'drpg-chat'))
      throw Error('测试数据库缺失');
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('drpg-chat');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('messages', 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error || Error('最新楼不匹配测试夹具')); };
        const find = tx.objectStore('messages').openCursor(null, 'prev');
        find.onsuccess = () => {
          const cursor = find.result, row = cursor?.value;
          if (row?.role !== 'assistant' || !row.content.includes(meeting) || row.mvu?.code !== oldFailure ||
              !row.mvu.pending || row.mvu.receipt) return tx.abort();
          cursor.update({ ...row, mvu: { ...row.mvu, code: original, pending: 'MVU 变量更新失败：JSONPatch 必须是合法的操作数组' } });
        };
      };
    });
  }, { oldFailure, original, meeting });
}

async function scenario(browser, mode) {
  const separate = mode === 'split', legacy = mode === 'legacy';
  const requests = [];
  let step = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-characters', 'drpg-player-evo'], models: ['text'], progress,
    settings: { mvuGuardMode: 'manual', mvuContext: { tieredNpcs: false }, mvuSeparate: separate, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      requests.push([step, update ? 'update' : 'story']);
      const story = step === 1 ? '你在大厅整理资料。' : step === 2 ? meeting : '你停下来检查登记册。';
      const reply = step === 1 ? code([]) : step === 2 ? (legacy ? oldFailure : original) : rejected;
      return separate ? (update ? reply : story) : story + reply;
    },
  });
  const { page, composer, button } = game;
  const latest = () => page.getByRole('button', { name: /MVU 代码/ }).last();
  // 手动拦截会在恢复结束后自动展开。先读 aria-expanded 再点击可能刚好把新打开的详情收起。
  async function checkAutoEditor(messageId) {
    const row = page.locator('[data-msg-id="' + messageId + '"]');
    await row.getByRole('textbox', { name: '可编辑的 MVU 代码', exact: true }).waitFor();
    const toggle = row.getByRole('button', { name: '收起 MVU 结算', exact: true });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await row.getByRole('button', { name: /MVU 代码/ }).waitFor();
  }
  async function checkCode(expected) {
    const control = latest();
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), expected);
    await control.click();
  }
  async function checkReceipt() {
    await openSettlement(page);
    assert.match(await latest().innerText(), /已应用/);
    const text = await page.locator('[data-mvu-receipt]').last().textContent();
    assert.match(text, /本地已修复/);
    assert.match(text, /第1条.*世界阶位/);
    assert.match(text, /第2条[^第]*将技能移入新人物 value/);
    assert.match(text, /第4条[^第]*将物品移入新人物 value/);
    // 回执将出场状态直接附在人物名下。实际在场标记另在 assertRepaired 中核对。
    assert.match(text, /新建档案 · 叶青/);
    assert.match(text, /新建档案 · 林川.*本轮已离场/);
    assert.match(text, /第5条.*契约者人数/);
    assert.match(text, /第6条.*轮回历/);
    assert.match(text, /第8条.*世界名称/);
    assert.match(text, /第9条.*生物强度/);
    assert.ok(text.includes('叶青 · 技能 3 · 天赋 2 · 装备 3'));
    assert.ok(text.includes('林川 · 技能 1 · 天赋 1 · 装备 1'));
    await checkCode(original);
  }
  const send = async (turn, text) => {
    step = turn;
    await composer.fill(text);
    await composer.press('Enter');
    return game.settled(turn);
  };
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    await game.start('秋林');
    // 第一楼为空补丁，随后仅在这份临时存档中设置乐园场景和双时钟。
    const raw = await page.evaluate(() => localStorage.getItem('drpg-misc'));
    const misc = JSON.parse(raw.startsWith('LZ') ? decompressFromUTF16(raw.slice(2)) : raw);
    assert.equal(misc.state.turnCount, 1);
    Object.assign(misc.state, { worldName: '轮回乐园', worldTier: '一阶', worldTime: '第1天 09:00', paradiseTime: '第1天 09:00' });
    await page.evaluate(value => {
      if (location.origin !== 'https://local.test') throw Error('测试域名不匹配');
      localStorage.setItem('drpg-misc', value);
    }, JSON.stringify(misc));
    await reload(game);
    const before = (await game.current()).live;
    assert.equal(before.world, '轮回乐园');
    const second = await send(2, '去临时医馆登记。');
    if (legacy) await checkAutoEditor(4);
    else await openSettlement(page);
    assert.ok(second.chat.at(-1)[1].includes(meeting));
    assert.ok(!second.chat.at(-1)[1].includes('JSONPatch'));
    if (legacy) {
      assert.match(await latest().innerText(), /未应用/);
      assert.deepEqual(second.live, { ...before, turn: 2 });
      await legacyFixture(page);
      await reload(game);
      await checkAutoEditor(4);
      await checkCode(original);
      const repair = button('修复并重新应用 MVU');
      const preview = page.getByRole('dialog').filter({ hasText: '确认应用' });
      await repair.click();
      await preview.waitFor();
      assert.match(await preview.textContent(), /本地修复/);
      assert.match(await preview.textContent(), /叶青/);
      await preview.getByRole('button', { name: '取消' }).click();
      assert.deepEqual((await game.current()).live, second.live);
      await repair.click();
      await preview.getByRole('button', { name: '确认应用' }).click();
      await repair.waitFor({ state: 'detached' });
      const fixed = await game.until(s => s.live.people.length === 2 && s.live.deeds === 1);
      assert.equal(fixed.live.turn, 2);
      assert.deepEqual(fixed.chat, second.chat);
      assertRepaired(fixed.live);
    } else {
      for (const state of [second.live, second.auto, second.rolls.at(-1)]) assertRepaired(state);
      assert.deepEqual(second.undo, before);
    }
    await checkReceipt();
    await reload(game);
    await checkReceipt();
    const saved = await game.current();
    assert.deepEqual(saved.chat, second.chat);
    assertRepaired(saved.live);
    assert.equal(await button('修复并重新应用 MVU').count(), 0);
    if (!legacy) {
      const failed = await send(3, '检查登记册。');
      await checkAutoEditor(6);
      assert.match(await latest().innerText(), /未应用/);
      assert.match(await page.locator('body').innerText(), /JSONPatch 第4条.*生命值.*value/);
      await checkCode(rejected);
      assert.deepEqual(failed.live, { ...saved.live, turn: 3 });
      assert.deepEqual(failed.auto, failed.live);
    }
    const expected = Array.from({ length: step }, (_, i) => separate ? [[i + 1, 'story'], [i + 1, 'update']] : [[i + 1, 'story']]).flat();
    assert.deepEqual(requests, expected);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, '2 NPCs, receipt and original preserved, reload,', legacy ? 'preview and confirm' : 'save and error index', requests.length);
  } catch (error) {
    console.error(mode, step, requests, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未应用|未更新|失败|未完成|JSONPatch 第/.test(line)).slice(-6));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split', 'legacy']).catch(error => { console.error(error); process.exitCode = 1; });
