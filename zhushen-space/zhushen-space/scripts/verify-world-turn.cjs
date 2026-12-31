'use strict';
// node scripts/verify-world-turn.cjs。在独立 Chrome 上下文中，从本地 dist 发起世界选择、预览、进入与回退。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const common = { type: '衍生世界', dangerLevel: 'LV.3', entryPoint: '守卫交班前',
  peakPower: '卫队长 LV.10', contractorDist: '天启乐园 3 人，轮回乐园 1 人',
  sideMission: '检查值守名册', warning: '注意交班时间', reward: '世界之源 1%' };
const card = { ...common, name: '雾港浮桥', desc: '海港浮桥上的灯塔已经熄灭。', identity: '巡灯见习生',
  mainMission: '重燃北塔', tier: '一阶', region: '旧港' };
const staleName = '封冻的旧航道';
const anchor = '每座灯塔只能用潮汐晶石点亮';
const quest = { name: '修复雾角', desc: '检查发声铜管', reward: '潮汐沙漏' };
const edited = '沿旧城墙绘制港口地图，完成后领取火种。';
const custom = { name: '绘制港口地图', desc: '沿旧城墙测绘', reward: '火种' };
const ridge = { ...common, name: '南岭哨所', identity: '哨所司号员', tier: '一阶', desc: '尖峰之上的小小哨所。',
  mainMission: '点亮烽火', region: '南岭' };
const legacy = '留在浮桥上的三枚铜灯罩';

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const records = read(stores, 'drpg-worldrecord');
  return {
    turn: misc.turnCount, world: misc.worldName, identity: read(stores, 'drpg-player-evo').profile?.identity,
    coin: read(stores, 'drpg-items').currency?.['乐园币'],
    tasks: (misc.tasks || []).filter(t => t.prof).map(({ name, desc, reward }) => ({ name, desc, reward })),
    frozen: (misc.frozenTasks || []).filter(t => t.prof).map(t => [t.name, t.worldName]),
    active: records.activeId ?? null,
    records: (records.records || []).map(({ id, name, status, worldview, summary, fromInstance, inheritAnchors }) =>
      ({ id, name, status, lore: worldview?.核心设定?.[0], summary: summary?.继承要点?.遗留局势,
        fromInstance, inherited: inheritAnchors?.遗留局势 })),
  };
}

async function scenario(browser, mode) {
  const requests = [], calls = [];
  const { page, current, start, button, until, settled, rollback, deliver, errors, close } = await openGame(browser, {
    // 将跨世界自动归档与世界选择、入场的调用次数分开验证。
    settings: { storyConfig: { mode: 'local', autoSummary: false } },
    keys: ['drpg-misc', 'drpg-items', 'drpg-player-evo', 'drpg-worldrecord'], progress,
    models: mode === 'inherit' ? ['text', 'world', 'misc'] : ['text', 'world'],
    delayed: mode === 'close' ? '世界观骨架 JSON' : mode === 'cancel' ? staleName : undefined,
    onDialog(dialog) {
      if (mode === 'normal' && dialog.type() === 'confirm' && dialog.message().includes('删除这批 1 张世界卡')) return true;
      if (mode !== 'inherit' || dialog.type() !== 'confirm') return;
      const message = dialog.message();
      if (message.includes('离世总结')) return message.includes(card.name);
      if (message.includes('继承') && message.includes(card.name)) return true;
    },
    async respond({ model, messages, prompt, gate }) {
      let content = '[]';
      if (model === 'text') {
        requests.push(prompt);
        content = requests.length === 1 ? '钟声响起，准备出发。\n<state>\ncurrency.乐园币 += 500\n</state>'
          : requests.length === 3 ? '哨所号角在山间回响。'
          : '海雾中，旧港的灯塔若隐若现。\n<state>\ncurrency.乐园币 += 37\n</state>';
      } else if (model === 'misc' && prompt.includes('WorldSummary JSON')) {
        calls.push('summary');
        content = JSON.stringify({ 状态: '中途离场', 继承要点: { 遗留局势: legacy } });
      } else if (model === 'world') {
        const user = messages.at(-1).content;
        if (user.includes('世界观骨架 JSON')) {
          calls.push('lore');
          if (mode === 'close') await gate;
          content = JSON.stringify({ 世界名: card.name, 核心设定: [anchor] });
        } else if (user.includes('【目标世界卡】')) {
          calls.push('quest');
          content = quest.name + '，' + quest.desc + '。\n<职业任务>' + JSON.stringify([quest]) + '</职业任务>';
        } else if (user.includes(staleName)) {
          calls.push('stale');
          await gate;
          content = JSON.stringify([{ ...card, name: staleName }]);
        } else if (user.includes('【指定世界清单】')) {
          calls.push('list');
          content = JSON.stringify([user.includes(ridge.name) ? ridge : card]);
        }
      }
      return content;
    },
  });
  const select = async world => {
    await button(/^🌍 选择世界$/).click();
    await page.getByPlaceholder(/^手动输入想生成的世界/).fill(world);
    await button(/单独生成/).click();
  };
  const title = page.getByRole('heading', { name: card.name, exact: true });
  try {
    const first = await start('浮桥测试');
    await page.getByTitle(/展开.*选择世界/).click();
    if (mode === 'cancel') {
      await select(staleName);
      await until(() => calls.includes('stale'));
      await button('取消').click();
    }
    await select(card.name);
    await title.waitFor();
    if (mode === 'close') {
      await button(/生成世界观/).click();
      await until(() => calls.includes('lore'));
      await button('✕ 关闭').click();
      await title.waitFor({ state: 'hidden' });
    }
    if (mode === 'cancel' || mode === 'close') {
      await deliver();
      assert.equal(await title.isVisible(), mode === 'cancel', '迟到请求改变了卡片状态');
      assert.deepEqual(calls, mode === 'cancel' ? ['stale', 'list'] : ['list', 'lore']);
      assert.deepEqual(await current(), first, '取消或关闭后不能写入世界档案');
      assert.deepEqual(errors, []);
      console.log('WORLD', mode, 'OK');
      return;
    }
    await button(/生成世界观/).click();
    await button(/重生成世界观/).waitFor();
    await button(/生成职业任务/).click();
    const enter = button(/带入并进入此世界/);
    await enter.waitFor();
    if (mode === 'edit' || mode === 'structured') {
      const taskEdit = page.getByText(/^🎯 职业专属任务/).locator('..').getByRole('button');
      await taskEdit.click();
      const text = mode === 'edit' ? edited : edited + '\n<职业任务>' + JSON.stringify([custom]) + '</职业任务>';
      await page.getByPlaceholder(/^手动填写.*本世界的职业任务/).fill(text);
      await taskEdit.click();
    }
    const before = await until(s => s.live.records.some(r => r.status === 'draft' && r.lore === anchor));
    assert.equal(before.live.active, null);
    assert.deepEqual(before.live.tasks, []);
    assert.equal(requests.length, 1);
    assert.deepEqual(calls, ['list', 'lore', 'quest']);
    if (mode === 'retry') {
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, ...args) {
          if (this.name === 'slots' && value?.id === 'undo-point') {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('模拟回退点空间不足', 'QuotaExceededError');
          }
          return put.call(this, value, ...args);
        };
      });
      await enter.click();
      await page.getByText(/未能保存回退点/).first().waitFor();
      assert.deepEqual(await current(), before, '写回退点失败必须保留世界、草稿和存档');
      assert.equal(requests.length, 1);
      assert.ok(await enter.isVisible());
    }
    if (mode === 'write') {
      // 已写回退点，世界草稿激活后，模拟角色身份落盘失败。检查跨表补偿及原卡可重试。
      await page.evaluate(identity => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'drpg-player-evo' && JSON.parse(value).state?.profile?.identity === identity) {
            Storage.prototype.setItem = set;
            throw new DOMException('模拟世界身份写入失败', 'QuotaExceededError');
          }
          return set.call(this, key, value);
        };
      }, card.identity);
      await enter.click();
      await page.getByText(/模拟世界身份写入失败/).first().waitFor();
      const failed = await current();
      assert.deepEqual(failed.live, before.live);
      assert.deepEqual(failed.chat, before.chat);
      assert.deepEqual(failed.auto, before.auto);
      assert.deepEqual(failed.rolls, before.rolls);
      assert.equal(requests.length, 1);
      assert.ok(await enter.isVisible());
    }
    // 同一事件循环内双击，覆盖 React 更新按钮状态之前的重入窗口。
    await enter.evaluate(el => { el.click(); el.click(); });
    const second = await settled(2);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].split('【进入世界：' + card.name + '】').length - 1, 1);
    assert.ok(requests[1].includes(anchor), '生成的世界观必须注入正文');
    const action = second.chat[2];
    assert.equal(action[0], 'user');
    assert.ok(action[1].includes('【进入世界：' + card.name + '】'));
    assert.ok(action[1].includes(mode === 'edit' || mode === 'structured' ? edited : quest.name));
    assert.equal(second.live.world, card.name);
    assert.equal(second.live.identity, card.identity);
    assert.equal(second.live.coin, first.live.coin + 37);
    assert.equal(second.live.active, before.live.records[0].id);
    assert.deepEqual(second.live.records, [{ ...before.live.records[0], status: 'active' }]);
    if (mode === 'edit' || mode === 'structured') {
      assert.deepEqual(second.live.tasks, mode === 'edit' ? [] : [custom], '职业任务手动改写后不得沿用旧任务');
      assert.ok(!action[1].includes(quest.name));
      assert.ok(!action[1].includes('<职业任务>'));
    } else assert.deepEqual(second.live.tasks, [quest]);
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls, [first.auto, second.live]);
    assert.deepEqual(second.undo, before.live);
    if (mode === 'normal') {
      await button('删除世界卡').click();
      await button(/重看世界卡/).waitFor({ state: 'detached' });
      assert.deepEqual(await current(), second, '删除重看卡不应更改已入场的世界、职业任务或存档');
    }
    let destination = before;
    if (mode === 'inherit') {
      const travel = async name => {
        // 入场后世界卡自动收起，下一次旅行应直接回到“选择世界”入口。
        await button(/^🌍 选择世界$/).waitFor();
        await select(name);
        await page.getByRole('heading', { name, exact: true }).waitFor();
        await button('进入此世界').click();
      };
      await travel(ridge.name);
      await settled(3);
      const third = await until(s => s.live.records[0]?.summary === legacy);
      assert.equal(third.live.world, ridge.name);
      assert.equal(third.live.identity, ridge.identity);
      assert.deepEqual(third.undo, second.live);
      assert.equal(third.live.records[0].status, 'left');
      await travel(card.name);
      const fourth = await settled(4);
      assert.deepEqual(fourth.undo, third.live);
      assert.equal(fourth.live.world, card.name);
      const active = fourth.live.records.find(r => r.id === fourth.live.active);
      assert.equal(active.fromInstance, second.live.active);
      assert.equal(active.inherited, legacy);
      assert.ok(requests[3].includes(legacy), '同名继承的上次进度应注入本回合');
      assert.deepEqual(calls, ['list', 'lore', 'quest', 'list', 'summary', 'list']);
      assert.deepEqual(third.live.tasks, [], '离世时职业任务应封存');
      assert.deepEqual(third.live.frozen, [[quest.name, card.name]]);
      assert.deepEqual(third.auto.frozen, third.live.frozen);
      assert.deepEqual(fourth.live.tasks, [quest], '继承后只解封一份职业任务');
      assert.deepEqual(fourth.live.frozen, []);
      assert.deepEqual(fourth.auto, fourth.live);
      destination = third;
    }
    const n = destination.live.turn;
    const back = await rollback(n);
    assert.deepEqual(back.live, destination.live);
    assert.deepEqual(back.chat, destination.chat);
    assert.equal(requests.length, n + 1);
    assert.deepEqual(errors, []);
    console.log('WORLD', mode, 'OK', second.live.world, n + 1, '→', n);
  } catch (error) {
    console.error(mode, (await current()).live, '请求数', requests.length, calls, errors);
    console.error((await page.locator('body').innerText()).split('📋')[0].slice(-320));
    throw error;
  } finally { await close(); }
}

const scenarios = ['retry', 'write', 'edit', 'structured', 'cancel', 'close', 'inherit'];
run(scenario, ['normal', ...scenarios], scenarios)
  .catch(error => { console.error(error); process.exitCode = 1; });
