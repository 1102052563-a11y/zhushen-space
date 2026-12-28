'use strict';
// 在隔离的浏览器档案里用模拟响应复现完整回合、自动存档和下一楼续写，不调用外部服务。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const place = '四方世界·西部边境领·边境林道（灰石村东北向针叶林车辙道，老霍克遇袭现场）';
const summary = `<state>
时间结算：+170分钟（适应期剩余135分钟＋投放后35分钟）｜任务世界时间：四方世界·第一日 16:05
当前位置：${place}
身份伪装：自由佣兵
体力状态：轻度消耗，无伤
世界之源：0%（本回合+0%）
</state>
<upstore>
【获得】
- 深褐色粗羊毛连帽斗篷（已穿戴）
【转移】
- 羊皮水囊（半袋清水）→ 已抛予马洛
【人物】
- 马洛｜Lv.2｜一阶｜灰石村巡路民兵：左小腿划伤已感染（灰紫肿胀、黄黑脓血），低烧虚弱；态度由敌对转为戒备性求助
</upstore>`;
const code = ops => '<UpdateVariable><Analysis>Local.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
async function scenario(browser, mode) {
  const mvu = mode === 'mvu';
  const calls = [];
  let turn = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-player-evo', 'drpg-items'],
    models: mvu ? ['text'] : ['text', 'player', 'npc'],
    settings: { storyConfig: { mode: 'local', autoSummary: false }, variableAutoRepair: true, mvuSeparate: false, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress: s => ({
      turn: read(s, 'drpg-misc').turnCount,
      place: read(s, 'drpg-player-evo').profile?.location,
      npcs: Object.values(read(s, 'drpg-npc').npcs ?? {}).map(n => [n.id, n.name, n.status, n.items?.map(i => i.name)]),
      bag: (read(s, 'drpg-items').items ?? []).map(i => i.name),
    }),
    respond({ model, prompt }) {
      if (model === 'npc' && prompt.includes('NPC 初始物资')) {
        calls.push('kit');
        return '{"kits":[{"npcId":"C1","storage":[{"name":"纱布"}]}]}';
      }
      calls.push(model);
      if (model === 'text') {
        turn++;
        const body = turn === 1 ? '林远在边境林道遇见灰石村巡路民兵马洛。马洛抱着受伤的左小腿，手边放着一卷纱布。' : '马洛包扎了伤口，低烧已退，仍在林道休息。';
        return body + (mvu ? code(turn === 1 ? [
          { op: 'replace', path: '/世界/地点', value: place },
          { op: 'insert', path: '/NPC/马洛', value: { 身份: '灰石村巡路民兵' } },
          { op: 'replace', path: '/NPC/马洛/状态', value: '左小腿划伤已感染' },
          { op: 'insert', path: '/NPC/马洛/物品/-', value: { 名称: '纱布', 类型: '消耗品', 数量: 1, 效果: '包扎伤口' } },
        ] : [{ op: 'replace', path: '/NPC/C1/状态', value: '低烧已退' }]) : '');
      }
      if (model === 'player') return turn === 1 ? summary : '<state></state><upstore></upstore>';
      if (model === 'npc') return turn === 1 ? summary : '【人物】\nC1｜马洛｜状态：低烧已退';
      throw Error('意外路由 ' + model);
    },
  });
  const { page, composer } = game;
  try {
    await page.addInitScript(mvu => {
      if (location.origin !== 'https://local.test' || window !== top) return;
      localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: mvu ? 'mvu' : 'standard' } }));
      if (!mvu) localStorage.setItem('drpg-player-evo', JSON.stringify({ version: 0, state: {
        settings: { enabled: true, frequency: 1, entries: [{ identifier: 'player', name: '主角', enabled: true, content: '按本轮结算' }] },
      } }));
    }, mvu);
    const first = await game.start('林远');
    await composer.fill('给马洛包扎伤口，等他退烧。');
    await composer.press('Enter');
    const second = await game.settled(2);
    for (const s of [first, second]) for (const row of [s.live, s.auto, s.rolls.at(-1)]) {
      assert.equal(row.place, place);
      assert.equal(row.npcs.length, 1);
      assert.deepEqual(row.npcs[0].slice(0,2), ['C1','马洛']);
      assert.match(row.npcs[0][2], s === first ? /小腿/ : /低烧已退/);
      assert.equal(row.npcs[0][3].filter(name => name === '纱布').length, 1);
      assert.deepEqual(row.npcs[0][3], first.live.npcs[0][3]);
      assert.ok(!row.bag.includes('深褐色粗羊毛连帽斗篷'));
    }
    assert.deepEqual(game.errors, []);
    assert.deepEqual([...calls].sort(), (mvu ? ['text','text'] : ['text','player','npc','kit','text','player','npc']).sort());
    console.log('PASS', mode, calls, 'two turns, actor summary, one NPC, autosave and undo');
  } catch (e) {
    const snap = await game.current();
    console.error(mode, calls, JSON.stringify(snap.live), game.errors, (await page.locator('body').innerText()).slice(-380));
    throw e;
  } finally { await game.close(); }
}
run(scenario, ['standard', 'mvu']).catch(e => { console.error(e); process.exitCode = 1; });
