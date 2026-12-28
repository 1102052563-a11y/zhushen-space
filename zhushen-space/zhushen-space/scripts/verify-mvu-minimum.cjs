'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-minimum.cjs [joint|split]
// 仅在 verify-domain-common 新建的 local.test 临时浏览器中运行，正文与两轮补全均使用夹具。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const story = '巡逻员林川走进大厅，手握巡夜短枪，身披灰色皮甲，腰挂两盏信号灯。蓝衣医师叶青迎面走来，戴着圆框眼镜。';
const block = ops => '<UpdateVariable><Analysis>Profile fixture.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const npc = value => ({ op: 'insert', path: '/新增NPC/-', value });
const arrival = block([
  npc({
    姓名: '林川', 身份: '巡逻员', 类别: '契约者', 阶位: '一阶·Lv.2|巡逻员',
    新增技能: [{ 名称: '拦路刺', 等级: 'Lv.2', 类型: '主动', 效果: '长枪拦住去路' }],
    新增物品: [
      { 名称: '巡夜短枪', 类型: '武器', 品级: '绿色', 攻防: '攻击力+5', 效果: '刺击', 槽位: 'weapon:main' },
      { 名称: '信号灯', 类型: '工具', 品级: '白色', 效果: '夜间联络', 数量: 2 },
    ],
  }),
  npc({ 姓名: '叶青', 身份: '医师', 类别: '契约者', 阶位: '一阶·Lv.2|医师' }),
]);
const append = (group, value) => ({ op: 'insert', path: '/在场NPC/C1/' + group + '/-', value });
const look = '抬手扶住圆框眼镜，迎面走来|蓝布医袍的袖口挽到肘下|大厅入口的石阶旁|身形纤长，步伐轻快|镜片后双眼微眯';
const spearDetail = '在狭窄的门洞内横持枪杆，挡住迎面闯关的行人。目标已绕到身侧时，枪尖难以转向。';
const stabDetail = '有人从正面闯过岗哨时，向其前方突刺，迫使对方停步或绕行。目标越过枪身后无法拦阻，侧面也不在枪尖的覆盖范围内。';
const partial = block([
  { op: 'replace', path: '/在场NPC/C2/外观', value: look },
  { op: 'replace', path: '/在场NPC/C1/补充说明/E1', value: spearDetail },
  { op: 'replace', path: '/在场NPC/C1/补充说明/E2', value: stabDetail },
  append('新增技能', { 名称: '快速回防', 类型: '主动', 等级: 'Lv.1', 品级: '普通',
    效果: '同伴侧翼暴露时，收回短枪退到同伴身侧，用枪杆挡住正面来袭的兵刃。退路被堵或同伴距离太远时无法回防。' }),
  append('新增天赋', { 名称: '夜巡视野', 品级: 'D',
    效果: '巡夜时借助灯火余光辨认暗处行人的动作和轮廓。周围漆黑无光时无法辨认。' }),
  append('新增物品', { 名称: '灰色皮甲', 类型: '防具', 品级: '白色',
    效果: '前胸和后背的叠层皮革能缓冲迎面碰撞的冲力。腋下留有空隙，无法抵挡刺入缝隙的刀尖。', 槽位: 'armor:upper' }),
]);
const empty = block([]);
const gear = i => ['武器', '防具', '饰品', '法宝'].includes(i.category);

function progress(stores) {
  const cast = read(stores, 'drpg-npc').npcs ?? {};
  const chars = read(stores, 'drpg-characters').characters ?? {};
  const items = read(stores, 'drpg-items');
  const person = id => ({
    name: cast[id]?.name, onScene: cast[id]?.onScene, look: cast[id]?.appearance5 ?? '',
    bag: cast[id]?.items ?? [], skills: chars[id]?.skills ?? [], talents: chars[id]?.traits ?? [],
  });
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    hero: { wallet: items.currency, bag: items.items ?? [], skills: chars.B1?.skills ?? [], talents: chars.B1?.traits ?? [] },
    ids: Object.keys(cast).sort(), first: person('C1'), second: person('C2'),
  };
}

function assertComplete(after, before) {
  assert.equal(after.live.turn, 1);
  assert.deepEqual(after.chat, before.chat);
  assert.deepEqual(after.live.hero, before.live.hero);
  assert.deepEqual(after.live.ids, ['C1', 'C2']);
  const { first, second } = after.live;
  for (const [person, name] of [[first, '林川'], [second, '叶青']]) {
    assert.equal(person.name, name);
    assert.equal(person.onScene, true);
    assert.equal(person.bag.filter(gear).length, 3, name + '装备应恰有三件，工具不计在内');
    assert.equal(person.skills.length, 3);
    assert.equal(person.talents.length, 2);
    for (const list of [person.bag, person.skills, person.talents]) {
      assert.ok(list.every(row => row.name && row.name.trim()));
      assert.equal(new Set(list.map(row => row.name)).size, list.length, name + '存在重复条目');
    }
    const worn = person.bag.filter(i => i.equipped).map(i => i.equipSlot);
    assert.equal(new Set(worn).size, worn.length, name + '重复穿戴同一栏位');
  }
  const supplements = new Map([['巡夜短枪', spearDetail], ['拦路刺', stabDetail]]);
  for (const group of ['bag', 'skills', 'talents']) {
    for (const old of before.live.first[group]) {
      const detail = supplements.get(old.name);
      const expected = detail ? { ...old, effectDetail: detail } : old;
      assert.deepEqual(first[group].find(row => row.name === old.name), expected, old.name + '只允许追加指定说明');
    }
  }
  assert.equal(second.look, look);
  // 开局已达标时，批量请求返回的多余追加必须忽略。原有技能和装备只补说明。
  for (const group of ['bag', 'skills', 'talents']) {
    assert.deepEqual(first[group].map(row => row.name), before.live.first[group].map(row => row.name));
    assert.deepEqual(second[group], before.live.second[group]);
  }
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('只允许刷新测试进度');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split', calls = [];
  let phase = 'opening';
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-characters', 'drpg-items'], models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: split, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      if (phase !== 'opening') {
        calls.push(phase);
        return phase === 'partial' ? partial : empty;
      }
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      return split ? (update ? arrival : story) : story + arrival;
    },
  });
  const { page, button } = game;
  const opening = split ? ['story', 'update'] : ['story'];
  async function complete(step, expected) {
    await openSettlement(page);
    const prior = calls.length;
    await button('补全档案').click();
    assert.equal(calls.length, prior, '确认前不能请求');
    phase = step;
    await button('确定').click();
    const notice = page.locator('p[role="status"]').filter({ hasText: /已补全.*项|本次没有可补全|原档案未变/ }).last();
    await notice.waitFor();
    assert.match(await notice.innerText(), expected);
    if (step === 'partial') {
      const report = await notice.locator('..').innerText();
      assert.match(report, /(?:AI 补录|返回中采纳)\s*0\s*项.*本地补齐\s*0\s*项/);
      assert.match(report, /已跳过\s*·\s*3\s*项/);
      assert.match(report, /三类均达标的在场 NPC\s*2\s*人/);
    }
    assert.equal(await page.locator('pre[aria-label="本次补全档案的 MVU 代码"]').last().textContent(),
      step === 'partial' ? partial : empty);
    assert.equal(calls.length, prior + 1, '批量补全只能请求一次');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const before = await game.start('秋林');
    assert.deepEqual(calls, opening);
    assert.ok(Number.isFinite(before.live.hero.wallet?.乐园币));
    assert.deepEqual(before.live.first.bag.slice(0, 2).map(i => [i.name, i.quantity]), [['巡夜短枪', 1], ['信号灯', 2]]);
    assert.equal(before.live.first.skills[0].name, '拦路刺');
    assert.equal(before.live.first.bag[0].effect, '刺击');
    assert.equal(before.live.first.skills[0].effect, '长枪拦住去路');
    assert.ok(!before.live.first.bag[0].effectDetail && !before.live.first.skills[0].effectDetail);
    for (const npc of [before.live.first, before.live.second]) {
      assert.equal(npc.bag.filter(gear).length, 3);
      assert.equal(npc.skills.length, 3);
      assert.equal(npc.talents.length, 2);
    }
    assert.deepEqual(before.auto, before.live);
    await page.setViewportSize({ width: 320, height: 740 });
    await complete('partial', /已补全.*项/);
    const after = await game.until(s => s.live.second.look === look && s.live.second.talents.length >= 2);
    assertComplete(after, before);
    await reload(game);
    const saved = await game.current();
    assertComplete(saved, before);
    assert.deepEqual(saved.live, after.live);
    await complete('empty', /本次没有可补全|原档案未变/);
    const repeated = await game.current();
    assert.deepEqual(repeated.live, saved.live);
    assert.deepEqual(repeated.chat, before.chat);
    await reload(game);
    assert.deepEqual((await game.current()).live, saved.live);
    assert.deepEqual(calls, [...opening, 'partial', 'empty']);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, '2 NPCs, 3 gear + 3 skills + 2 talents each, effectDetail only on originals, reload, empty retry, 320px', calls);
  } catch (error) {
    console.error(mode, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /档案|失败|补全|未应用/.test(line)).slice(-9));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
