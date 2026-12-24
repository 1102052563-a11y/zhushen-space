'use strict';
// node scripts/verify-group-evolution.cjs。独立临时档中走实际创角、回合和任务面板，模型请求由本地应答。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const card = { name: '北湾群岛', desc: '海岸断崖上矗立着一座旧塔。', identity: '巡灯人', tier: '一阶', region: '断崖' };
const block = command => '<upstore>\n' + command + '\n</upstore>';
const keys = ['drpg-misc', 'drpg-team', 'drpg-territory', 'drpg-faction', 'drpg-cosmos'];
function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  return {
    turn: misc.turnCount, world: misc.worldName, weather: misc.weather,
    tasks: (misc.tasks || []).filter(t => t.kind === '主线').map(t => [t.id, t.name, t.currentRing]),
    team: read(stores, 'drpg-team').name,
    territory: read(stores, 'drpg-territory').name,
    faction: read(stores, 'drpg-faction').factions?.F1?.name,
    cosmos: read(stores, 'drpg-cosmos').entities?.find(e => e.name === '云岛')?.status,
  };
}

async function scenario(browser, mode) {
  const calls = [];
  const manual = mode === 'manualTask';
  const auto = mode === 'merged' || mode === 'truncated';
  let attempts = 0;
  const { page, button, current, start, until, settled, errors, close } = await openGame(browser, {
    keys, progress,
    models: auto ? ['text', 'misc'] : manual ? ['text', 'world', 'misc'] : ['text', 'territory', 'team', 'faction', 'cosmos'],
    async respond({ model, prompt }) {
      calls.push(model);
      if (model === 'text') return auto
        ? '你已经抵达北湾群岛。雾从断崖升起，乐园发布主线任务「巡查旧塔」，要求你查清灯室熄灭的原因。'
        : '雪堡建成，霜翼团正式成立，巡防队抵达港口。';
      if (model === 'world') return JSON.stringify([card]);
      if (auto && model === 'misc') {
        const id = /下一个可用任务ID：(T_\d+)/.exec(prompt)?.[1];
        const task = { 0: id, 1: '巡查旧塔', 2: '查明灯室熄灭的原因', 3: '灯油', 4: '扣除乐园币',
          5: '进行中', kind: '主线', currentRing: 1, rings: [{ idx: 1, goal: '调查旧塔', status: 'active' },
            { idx: 2, goal: '寻找灯油', status: 'planned' }] };
        const reply = block('timeLocation.worldName = "' + card.name + '"\ntimeLocation.weather = "浓雾"\nset(' + JSON.stringify(task) + ')');
        return mode === 'truncated' ? reply + '<upstore>add("T_1",{"progress":"' : reply;
      }
      if (model === 'misc' && prompt.includes('【玩家任务倾向】')) {
        const id = /任务 id 用 "(T_\d+)"/.exec(prompt)?.[1];
        const command = 'set(' + JSON.stringify({ 0: id, 1: ++attempts === 1 ? '巡查旧塔' : '修复灯室',
          kind: '主线', rings: [{ goal: '调查旧塔' }, { goal: '寻找灯油' }] }) + ')';
        return block(attempts === 2 ? command + '\ntimeLocation.worldName = "错误世界"' : command);
      }
      if (model === 'territory') return block('unlockTerritory({"name":"雪堡"})');
      if (model === 'team') return block('establishTeam({"name":"霜翼团"})') + (mode === 'partial' ? '<state>' : '');
      if (model === 'faction') return block('addFaction("F1",{"name":"巡防队"})');
      if (model === 'cosmos') return '{"entities":[{"name":"云岛","status":"振兴"}],"eras":[],"digest":"云岛复苏"}';
      return block('');
    },
  });
  try {
    if (auto) await page.addInitScript(() => {
      if (!localStorage.getItem('drpg-misc')) localStorage.setItem('drpg-misc', JSON.stringify({
        version: 0, state: { settings: { enabled: true, worldEnabled: true, questEnabled: true } },
      }));
    });
    if (!manual && !auto) await page.addInitScript(() => {
      for (const key of ['drpg-team', 'drpg-territory', 'drpg-faction-evo', 'drpg-cosmos']) {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 0, state: {
          settings: { enabled: true, frequency: 1, strategy: 'A', seedMode: 'canon' },
        } }));
      }
    });
    const first = await start('巡灯人');
    if (auto) {
      assert.equal(calls.filter(m => m === 'misc').length, 1, '任务和世界共享一次杂项请求');
      for (const state of [first.live, first.auto, first.rolls.at(-1)]) {
        if (mode === 'truncated') {
          assert.deepEqual(state.tasks, [], '截断的回复不能写入主线');
          assert.notEqual(state.weather, '浓雾', '截断时也不能提前写入天气');
        } else {
          assert.equal(state.world, card.name);
          assert.equal(state.weather, '浓雾');
          assert.deepEqual(state.tasks, [['T_1', '巡查旧塔', 1]]);
        }
      }
      await page.getByText('任务', { exact: true }).last().click();
      await page.getByText('任务进度与世界记录', { exact:true }).waitFor();
      const cardTitle = page.locator('.atlas-task-title').filter({hasText:'巡查旧塔'});
      if (mode === 'truncated') assert.equal(await cardTitle.count(), 0);
      else {
        await cardTitle.waitFor();
        assert.equal(await cardTitle.count(), 1);
      }
    } else if (manual) {
      await page.getByTitle(/展开.*选择世界/).click();
      await button(/^🌍 选择世界$/).click();
      await page.getByPlaceholder(/^手动输入想生成的世界/).fill(card.name);
      await button(/单独生成/).click();
      await page.getByRole('heading', { name: card.name, exact: true }).waitFor();
      await button('进入此世界').click();
      await settled(2);
      await page.getByText('任务', { exact: true }).first().click();
      await button(/手动生成主线/).click();
      const questButton = name => page.locator('footer').filter({ hasText: '重规划主线' }).getByRole('button', { name, exact: true });
      await questButton('生成').click();
      await questButton('完成').click();
      const prior = await until(s => s.live.tasks[0]?.[1] === '巡查旧塔');
      await button(/手动生成主线/).click();
      await questButton('生成').click();
      await page.getByText(/原任务已保留/).first().waitFor();
      assert.deepEqual((await current()).live, prior.live, '错误任务回复不可删除主线或修改世界');
      await questButton('生成').click();
      await questButton('完成').click();
      const replaced = await until(s => s.live.tasks[0]?.[1] === '修复灯室');
      assert.equal(replaced.live.world, card.name);
      assert.equal(replaced.live.tasks.length, 1);
      assert.notEqual(replaced.live.tasks[0][0], prior.live.tasks[0][0]);
      assert.equal(replaced.live.tasks[0][2], 1);
      assert.equal(attempts, 3);
    } else {
      for (const key of ['territory', 'team', 'faction', 'cosmos']) {
        assert.equal(calls.filter(m => m === key).length, 1, key + ' 演化次数');
      }
      for (const state of [first.live, first.auto, first.rolls.at(-1)]) {
        assert.equal(state.territory, '雪堡');
        assert.equal(state.team || '', mode === 'partial' ? '' : '霜翼团');
        assert.equal(state.faction, '巡防队');
        assert.equal(state.cosmos, '振兴');
      }
    }
    assert.deepEqual(errors, []);
    console.log('GROUP', mode, 'OK');
  } catch (error) {
    console.error(mode, (await current()).live, calls, errors);
    console.error((await page.locator('body').innerText()).slice(-500));
    throw error;
  } finally { await close(); }
}

run(scenario, ['normal', 'partial', 'manualTask', 'merged', 'truncated']).catch(error => { console.error(error); process.exitCode = 1; });
