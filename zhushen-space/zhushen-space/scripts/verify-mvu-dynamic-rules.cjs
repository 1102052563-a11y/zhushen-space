'use strict';
// 浏览器使用独立的本地夹具，保留默认变量上下文，将剧情记忆调用从计数中隔离，检查实际发出的变量段和规则段。
const assert = require('node:assert/strict');
const { load } = require('js-yaml');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');

async function scenario(browser, mode) {
  const separate = mode === 'split';
  const actions = [
    ['', '你在乐园接引大厅觉醒了初始天赋「回声」，随后走出房间。'],
    ['原地休息。', '你安静地坐了一会儿。'],
    [separate ? '我环顾四周。' : '我遇到一名陌生守卫，他自称沈禾。', '一名陌生守卫走上前来，自称沈禾。'],
    [separate ? '我查看手中的卷轴。' : '我正式学会了技能飞雪术。', '你学会了技能飞雪术。'],
    ['在店内询问药剂价格。', '店主开价四枚金币，你没有购买。'],
    ['原地休息。', '你停下来休息片刻。'],
    [separate ? '我走进店铺。' : '一名新店员自称云禾。', '一名新店员自称云禾，在柜台展示铁矿。'],
    ['我和云禾聊家常。', '云禾点点头，移步窗边。'],
    ['查看云禾的物品。', '你仔细观察她带来的材料。'],
    [separate ? '我环顾屋内。' : '敌人来袭，拔剑迎敌！', '敌人来袭，拔剑迎敌！'],
    ['战斗结束，我坐下休息。', '店内恢复宁静。'],
    ['我在路边拾到两份薄荷。', '你将两份薄荷收入背包。'],
    ['查看背包里的薄荷。', '薄荷仍有两份。'],
    ['获得长剑并学会火球术。', '你获得长剑并学会火球术。'],
    ['用三块铁矿换取短刀。', '你提出以铁矿换取短刀，对方还未答应。'],
    ['原地休息。', '突然敌人来袭，拔剑迎敌！'],
  ];
  const sent = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    settings: { storyConfig: { mode: 'local', autoSummary: false }, mvuSeparate: separate, variableJson: false, mvuBreak: { strategy: 'off' } },
    progress(state) { return { turn: read(state, 'drpg-misc').turnCount }; },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      const start = prompt.indexOf('<status_current_variable>\n');
      const end = prompt.indexOf('</status_current_variable>', start);
      const table = start < 0 ? '' : prompt.slice(start + '<status_current_variable>\n'.length, end);
      sent.push({ turn, update, table, rules: prompt.slice(end) });
      const story = actions[turn - 1][1];
      if (separate && !update) return story;
      const ops = turn === 1 ? openingHero() : turn === 7 ? [{ op: 'insert', path: '/NPC/云禾', value: { 姓名: '云禾', 身份: '店员',
        物品: [{ 名称: '铁矿', 类型: '材料', 品级: '白色', 效果: '可冶炼铁锭', 简介: '可冶炼铁锭' }] } }] : [];
      if (turn === 12) ops.push({ op: 'insert', path: '/物品/-', value: {
        名称: '薄荷', 类型: '材料', 品级: '白色', 数量: 2, 效果: '清凉提神', 简介: '清凉提神',
      } });
      if (turn === 8) {
        const id = Object.entries(load(table).NPC).find(([, npc]) => npc.姓名 === '云禾')?.[0];
        assert.ok(id);
        ops.push({ op: 'replace', path: '/NPC/' + id + '/附加信息/位置', value: '窗边' });
      }
      return (separate ? '' : story) + '<UpdateVariable><Analysis>Checked.</Analysis><JSONPatch>' +
        JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    },
  });
  try {
    await game.page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    await game.start('冬青');
    for (turn = 2; turn <= actions.length; turn++) {
      await game.composer.fill(actions[turn - 1][0]);
      await game.composer.press('Enter');
      await game.settled(turn);
    }
    assert.equal(sent.length, actions.length * (separate ? 2 : 1));
    let originalId;
    for (const row of sent) {
      assert.ok(row.table.length > 0);
      const data = load(row.table);
      assert.equal(Object.hasOwn(data, '_精简说明'), row.turn > 5, mode + ' ' + row.turn);
      assert.ok(data.NPC && data.物品 && data.技能 && data.交易事件);
      assert.ok(Object.hasOwn(data.主角, '外观') && Object.hasOwn(data.主角, '状态'));
      assert.ok(Array.isArray(data.主角档案._锁定));
      assert.equal(data.主角档案.契约者编号, row.turn === 1 ? '' : '00123');
      if (row.turn === 13) {
        const mints = Object.values(data.物品).filter(item => item.名称 === '薄荷');
        assert.equal(mints.length, 1);
        assert.equal(mints[0].数量, 2);
        assert.equal(mints[0].效果, '清凉提神');
        assert.equal(mints[0].已装备, false);
        assert.ok(!Object.hasOwn(mints[0], '简介') && !Object.hasOwn(mints[0], '备注'));
      }
      if (row.turn >= 8) {
        const found = Object.entries(data.NPC).filter(([, npc]) => npc.姓名 === '云禾');
        assert.equal(found.length, 1);
        const [[id, npc]] = found;
        originalId ??= id;
        assert.equal(id, originalId);
        assert.ok(!Object.hasOwn(npc, '外观'));
        assert.equal(npc.附加信息.位置, row.turn === 8 ? undefined : '窗边');
        assert.equal(npc.战斗中, false);
        assert.equal(typeof npc.好感度, 'number');
        assert.equal(Object.keys(npc.技能).length, 0);
        assert.equal(Object.keys(npc.天赋).length, 0);
        const items = Object.values(npc.物品);
        assert.equal(items.length, 3);
        const ore = items.find(item => item.名称 === '铁矿');
        assert.ok(ore);
        assert.ok(!Object.hasOwn(ore, '简介'));
        assert.ok(!Object.hasOwn(ore, '_编号'));
        assert.ok(!Object.hasOwn(ore, '备注'));
        assert.equal(ore.类型, '材料');
        assert.equal(ore.已装备, false);
        const gear = items.filter(item => ['武器', '防具', '饰品', '法宝'].includes(item.类型));
        assert.equal(gear.length, 2);
        assert.equal(new Set(gear.map(item => item.名称)).size, 2);
        assert.ok(gear.every(item => item.已装备 && item.槽位));
        assert.equal(new Set(gear.map(item => item.槽位)).size, 2);
        // 第 15 回合直接点名铁矿。第 16 回合只有看到正文后的独立接口知道遇袭。
        const rich = row.turn === 9 || row.turn === 15 || (row.turn === 10 && (!separate || row.update)) || (row.turn === 16 && row.update);
        assert.equal(ore.效果, rich ? '可冶炼铁锭' : undefined, mode + ' item detail ' + row.turn);
        assert.ok(!row.rules.includes('/NPC/' + id + ' 尚无'));
      }
      if (separate && !row.update) {
        assert.ok(!row.rules.includes('变量更新规则:'));
        continue;
      }
      const includes = text => row.rules.includes(text);
      assert.ok(includes('/交易事件/-'));
      if (row.turn === 1) {
        assert.ok(includes('创建和更新共用同一变量'));
        assert.ok(includes('至少 3 件不同名的可穿戴装备'));
        continue;
      }
      assert.ok(includes('JSONPatch 按顺序执行'));
      assert.ok(!includes('创建和更新共用同一变量'));
      if (row.turn >= 8) assert.ok(includes('有新事实时按原路径逐项 replace'));
      assert.ok(includes('每名新 NPC 至少2件不同名的可穿戴装备'));
      assert.equal(includes('"path":"/NPC/林川"'), row.turn === 3, mode + ' NPC ' + row.turn);
      assert.equal(includes('技能示例 {'), row.turn === 4 || row.turn === 14, mode + ' skill ' + row.turn);
      // 分离更新第 7 回合的行动明确进入店铺，第三轮的交易模板也在该回合启用。
      assert.equal(includes('出售示例 {'), row.turn === 5 || row.turn === 15 || (separate && row.turn === 7), mode + ' trade ' + row.turn);
      const rules = load(row.rules.split(/^---\n/m)[1]).变量更新规则;
      assert.ok(rules.任务 && rules.限时状态 && rules.NPC && rules.交易事件);
      if (row.turn === 2) assert.ok(includes('磨损只改耐久，0/上限时破损'), mode + ' quiet');
      if (row.turn === 14 || row.turn === 15) assert.ok(includes('装备示例 {'), mode + ' mixed ' + row.turn);
      if (row.turn === 16 && row.update) assert.ok(includes('磨损只改耐久，不扣数量'), 'sudden combat');
      if ([2, 6].includes(row.turn)) assert.ok(!includes('装备示例 {') && !includes('物品示例 {'));
    }
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, '16 turns. Verified daily rules, first write, hero inventory, NPC, combat, budget, trade, mixed actions, unexpected attack and parsed YAML. Calls', sent.length);
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
