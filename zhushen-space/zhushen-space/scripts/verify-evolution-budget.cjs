'use strict';
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  if (mode === 'actors') return actors(browser);
  const interval = mode === 'interval';
  const calls = [];
  let round = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-turn-insight', 'drpg-items', 'zhushen-save-v1'],
    models: ['text', 'player', 'item'],
    settings: { smartEvolution: true, evolutionCallLimit: interval ? 0 : 1,
      phaseSched: interval ? { item: { every: 2, read: 1 }, player: { every: 3, read: 1 } } : {} },
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      report: read(stores, 'drpg-turn-insight').snapshots?.at(-1)?.evolution,
      hp: read(stores, 'zhushen-save-v1').player?.hp,
      coin: read(stores, 'drpg-items').currency?.['乐园币'] ?? 0,
    }),
    respond({ model }) {
      if (model !== 'text') {
        calls.push([round, model]);
        return model === 'item' ? '<upstore>\n</upstore>' : '<state>\n</state>';
      }
      round++;
      if (!interval && round === 1) return '满天繁星。\n<state>\nevolve = 无\n</state>';
      if (!interval && round === 2) return 'HP-5。获得 20 乐园币。\n<state>\nevolve = 物品,主角\nhp -= 5\n乐园币 += 20\n</state>';
      return '你接过一封委托信，突然觉醒了新的技能。\n<state>\nevolve = 主角,物品\n</state>';
    },
  });
  const { page, composer, start, settled, rollback, errors } = game;
  try {
    await page.addInitScript(interval => {
      if (window !== top || location.origin !== 'https://local.test') return;
      for (const [id, key] of [['item', 'drpg-items'], ['player', 'drpg-player-evo']]) {
        if (localStorage.getItem(key)) continue;
        const entries = [{ identifier: id, name: id, enabled: true, content: '按本轮正文结算' }];
        const frequency = interval ? id === 'item' ? 3 : 2 : 1;
        localStorage.setItem(key, JSON.stringify({ version: 0, state: {
          settings: { enabled: true, frequency, entries },
        } }));
      }
    }, interval);
    const send = async n => {
      await composer.fill('向前走' + n);
      await composer.press('Enter');
      await settled(n);
      // 回退重走时旧槽和新槽的回合号相同。等本次请求和实时记录落地，再比较三个副本。
      const s = await game.until(row => row.live.turn === n && row.auto?.turn === n && row.rolls.at(-1)?.turn === n &&
        row.live.report?.used === calls.filter(([at]) => at === round).length &&
        [row.auto, row.rolls.at(-1)].every(save => JSON.stringify(save.report) === JSON.stringify(row.live.report)));
      for (const save of [s.auto, s.rolls.at(-1)]) assert.deepEqual(save.report, s.live.report);
      return s;
    };
    const first = await start('巡星者');
    const second = await send(2);
    assert.deepEqual(calls, [], '无变化、已结清或未到间隔时不应生成额外请求');
    if (!interval) {
      assert.equal(second.live.coin, first.live.coin + 20);
      assert.equal(second.live.hp, first.live.hp - 5);
      assert.equal(second.live.report.used, 0);
    }
    const third = await send(3);
    if (interval) {
      assert.deepEqual(calls.map(c => c[1]).sort(), ['item', 'player']);
      assert.equal(third.live.report.used, 2);
      assert.deepEqual(third.live.report.blocked, []);
      await send(4);
      assert.equal(calls.length, 2);
    } else {
      assert.equal(calls.length, 1);
      assert.equal(third.live.report.used, 1);
      assert.equal(third.live.report.limit, 1);
      assert.ok(third.live.report.blocked.length > 0);
      await page.getByText(/已用完 1 次自动演化额度/).waitFor();
      await page.getByText('回合洞察', { exact: true }).first().click();
      const usage = page.getByRole('region', { name: '本轮自动演化' });
      await usage.getByText('1 / 1 次', { exact: true }).waitFor();
      assert.ok(await usage.getByText('待核对', { exact: true }).count());
      await page.setViewportSize({ width: 320, height: 640 });
      assert.ok(await usage.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.getByRole('heading', { name: '回合洞察' }).locator('xpath=ancestor::header').getByRole('button', { name: '✕' }).click();
      const restored = await rollback(2);
      assert.deepEqual(restored.live, second.live);
      assert.equal(await page.getByText(/已用完 1 次自动演化额度/).count(), 0);
      const replay = await send(3);
      assert.equal(calls.length, 2);
      assert.equal(replay.live.report.used, 1);
      assert.equal(replay.live.coin, second.live.coin);
    }
    assert.deepEqual(errors, []);
    console.log('EVOLUTION', mode, 'OK', JSON.stringify(calls));
  } catch (error) {
    console.error(mode, calls, errors, (await game.current()).live);
    throw error;
  } finally { await game.close(); }
}
async function actors(browser) {
  const calls = [];
  let round = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-turn-insight', 'drpg-npc'],
    models: ['text', 'actors', 'pet'],
    // 只统计角色调度请求。剧情索引与总结在 verify-memory-turn 中独立计数。
    settings: { smartEvolution: true, storyConfig: { mode: 'local', autoSummary: false }, apiRoutes: { text: ['text'], npc: ['actors'], pet: ['pet'] } },
    progress: stores => {
      const npcs = read(stores, 'drpg-npc').npcs;
      return {
        turn: read(stores, 'drpg-misc').turnCount,
        report: read(stores, 'drpg-turn-insight').snapshots?.at(-1)?.evolution,
        status: npcs?.C1?.status, remote: npcs?.C3?.onScene,
        pet: npcs?.G1?.status, idle: npcs?.G2?.status,
      };
    },
    respond({ model, prompt }) {
      if (model === 'text') {
        round++;
        if (round === 1) return '夜色正好。\n<state>\nevolve = 无\n</state>';
        calls.push([round, 'text', prompt.includes('presence = C1:enter')]);
        if (round === 2) return '青衣疲倦地点了点头。白露应了一声。\n<state>\nevolve = 无\npresence = C1:stay,C2:stay\n</state>';
        if (round === 5) return '银霜听令，跃上前方屋顶侦察。\n<state>\nevolve = 无\npresence = G1:stay\n</state>';
        return '电话里传来白鹭的声音。\n<state>\nevolve = 无\npresence = C3:remote\n</state>';
      }
      if (model === 'pet') {
        calls.push([round, model, prompt.includes('银霜') && !prompt.includes('赤莲')]);
        return '<state>character.G1.status = "侦察中"\ncharacter.G2.status = "错误更新"</state>';
      }
      if (round === 3) {
        calls.push([round, model, prompt.includes('为角色 C1 输出变化，禁止更新其他角色') && !prompt.includes('本次 NPC 演化同时核对场景')]);
        return '<upstore>add("C1",{"4":"正常"})</upstore>';
      }
      calls.push([round, model, prompt.includes('同场分段规则')]);
      return '<npc id="C1"><upstore>add("C1",{"4":"疲倦"})</upstore></npc>\n<npc id="C2"><state/></npc>';
    },
  });
  const { start, page, button, composer, settled, errors } = game;
  try {
    await start('巡星者');
    await page.evaluate(() => {
      const put = (k, state) => localStorage.setItem(k, JSON.stringify({ version: 0, state }));
      const entries = [{ identifier: 'test', name: '角色演化', enabled: true, role: 'system', content: '按本轮正文结算' }];
      put('drpg-pet-evo', { settings: { enabled: true, frequency: 1, entries } });
      put('drpg-npc-evo', { settings: { enabled: true, strategy: 'B', frequency: 1, entries, scheduling: {
        targetMode: 'auto', offSceneQuota: 0, friendsPerTurn: 0, evoGateForceFullEvery: 0, retryCount: 0, defaultFreqInterval: 1, evoGateMode: 'ai',
      } } });
      const person = (id, name, onScene) => ({
        id, name, onScene, gender: '', realm: '', personality: '', status: '正常', callPlayer: '', background: '',
        innerThought: '', relations: '', favor: 0, appearance5: '', motiveNow: '', shortGoal: '', longGoal: '',
        trust: 10, respect: 10, lust: 0, corruption: 0, inCombat: false, appearanceDetail: '', baseAppearance: '',
        title: '', items: [], extra: {}, updatedAt: Date.now(),
      });
      put('drpg-npc', { npcs: { C1: person('C1', '青衣', true), C2: person('C2', '白露', true), C3: person('C3', '白鹭', false),
        G1: { ...person('G1', '银霜', true), npcTag: '宠物', isBond: true, partyMember: true },
        G2: { ...person('G2', '赤莲', true), npcTag: '宠物', isBond: true, partyMember: true },
      } });
    });
    await page.reload();
    await button('返回当前对话').click();
    for (const n of [2, 3, 4, 5]) {
      await composer.fill(n === 2 ? '向他们问好' : n === 5 ? '命令银霜侦察' : '接听电话');
      await composer.press('Enter');
      const s = await settled(n);
      // 第三轮仅青衣有未结清的疲倦状态。远程白鹭不能进入现场或触发独立更新。
      assert.equal(s.live.status, n === 2 ? '疲倦' : '正常');
      assert.equal(s.live.remote, false);
      assert.equal(s.live.pet, n === 5 ? '侦察中' : '正常');
      assert.equal(s.live.idle, '正常');
      assert.equal(s.live.report.used, n === 4 ? 0 : 1);
      assert.deepEqual(s.auto, s.live);
    }
    assert.deepEqual(calls, [[2, 'text', true], [2, 'actors', true], [3, 'text', true], [3, 'actors', true], [4, 'text', true], [5, 'text', true], [5, 'pet', true]]);
    assert.deepEqual(errors, []);
    console.log('EVOLUTION actors OK', JSON.stringify(calls));
  } catch (error) {
    console.error(calls, errors, (await game.current()).live);
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['limit', 'interval', 'actors']).catch(error => { console.error(error); process.exitCode = 1; });
