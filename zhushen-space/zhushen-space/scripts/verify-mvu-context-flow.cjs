'use strict';
// 将完整窗口缩到两回合，用相同库存比较相邻两轮的真实请求。只连接本地夹具。
const assert = require('node:assert/strict');
const { load } = require('js-yaml');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');
const names = ['赤铜砂','霜石粉','风铃木','云纹布','白骨片','银月花','琥珀粉','明光石'];
const goods = names.map((name, i) => ({ op: 'insert', path: '/新增物品/-',
  value: { 名称: name, 类型: '材料', 数量: 3, 品级: '白色', 效果: '特有用途' + i + '研磨后用于炼金。'.repeat(12) } }));

async function scenario(browser, mode) {
  const separate = mode === 'split';
  let turn = 1;
  const requests = [];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text'],
    settings: { mvuContext: { fullTurns: 2, itemDetail: 0 }, mvuSeparate: separate, mvuBreak: { strategy: 'off' } },
    progress(state) {
      const items = read(state, 'drpg-items').items ?? [];
      return { turn: read(state, 'drpg-misc').turnCount, items: items.filter(i => names.includes(i.name)) };
    },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      const yaml = prompt.match(/<status_current_variable>\n([\s\S]*?)\n<\/status_current_variable>/)?.[1] ?? '';
      requests.push({ turn, update, yaml, prompt });
      const story = turn === 1 ? '你在乐园觉醒了初始天赋「回声」。你领到' + names.join('、') + '各三份。' :
        turn === 2 ? '你停下来歇了一会儿。' : '你仔细查看了赤铜砂，确认仍有三份。';
      if (separate && !update) return story;
      return (separate ? '' : story) + '<UpdateVariable><Analysis>Checked.</Analysis><JSONPatch>' +
        JSON.stringify(turn === 1 ? [...openingHero(), ...goods] : []) + '</JSONPatch></UpdateVariable>';
    },
  });
  const { page, composer } = game;
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const initial = (await game.start('冬青')).live.items;
    assert.equal(initial.length, 8);
    for (turn = 2; turn <= 3; turn++) {
      await composer.fill(turn === 2 ? '原地休息。' : '查看赤铜砂，不消耗。');
      await composer.press('Enter');
      const result = await game.settled(turn);
      assert.deepEqual(result.live.items, initial);
    }
    assert.equal(requests.length, separate ? 6 : 3);
    for (const { yaml, prompt, update } of requests) {
      const table = load(yaml);
      for (const name of ['万族','领地','冒险团','剧情弧','原著路线','经济','传闻','世界事件','世界历','穿搭','世界声誉','成就','返场NPC','副职业','势力','_势力归档']) {
        assert.ok(!Object.hasOwn(table, name), name);
        assert.ok(!prompt.includes('\n  ' + name + ':\n    type:'), name);
      }
      assert.deepEqual(table.交易事件, []);
      assert.ok(!prompt.includes('/返场NPC/-'));
      if (update || !separate) assert.ok(prompt.includes('/NPC/原编号/在场'));
      assert.ok(table.物品 && table.任务 && table.能量条 && table.NPC);
      if (update || !separate) assert.ok(prompt.includes('/交易事件/-'));
    }
    for (const update of separate ? [true, false] : [false]) {
      const get = n => requests.find(r => r.turn === n && r.update === update).yaml;
      assert.match(get(2), /特有用途7/);
      assert.doesNotMatch(get(2), /_精简说明/);
      assert.match(get(3), /_精简说明/);
      assert.match(get(3), /特有用途0/);
      assert.doesNotMatch(get(3), /特有用途7/);
      for (const name of names) assert.ok(get(3).includes(name));
      assert.ok(get(3).length < get(2).length);
      console.log('PASS', mode, update ? 'update' : 'story', 'YAML', get(2).length, '->', get(3).length,
        'same inventory, selection after turn 2, calls', requests.length);
    }
    assert.deepEqual(game.errors, []);
  } finally { await game.close(); }
}
run(scenario, ['joint','split']).catch(error => { console.error(error); process.exitCode = 1; });
