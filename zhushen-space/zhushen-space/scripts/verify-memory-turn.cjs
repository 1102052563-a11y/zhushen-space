'use strict';
// node scripts/verify-memory-turn.cjs [recall|cancel|retry]
// 仅在本地构建的独立浏览器上下文中运行。所有模型由 verify-domain-common 拦截，禁止外网。
const assert = require('node:assert/strict');
const { compressToUTF16 } = require('lz-string');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const indexModel = 'offline-index';
const summaryModel = 'offline-summary';
const keys = ['drpg-misc', 'drpg-settings'];
const scene = '雾港城门紧闭，墙头哨兵叫住了你。';
const action = '向白枫出示青铜叶片，询问当年的约定。';
const interrupt = '索引取消测试，请等我再问问哨兵。';
const first = '白枫曾借给旅人一枚青铜叶片作为通行证。';
const second = '巡逻队已在北门完成第二次换防。';
const long = '雾港只在潮落时开放北门。';
const thread = '重逢时归还通行证';
const emptySelection = { largeSummaries: [], smallSummaries: [], characters: [], items: [], player: [] };
const limits = { largeSummaries: 1, smallSummaries: 1, characters: 1, items: 1, player: 1 };

function progress(stores) {
  const { turnCount, storyMemory } = read(stores, 'drpg-misc');
  return { turn: turnCount, memory: storyMemory, config: read(stores, 'drpg-settings').storyConfig };
}

async function reopen(game) {
  await game.page.reload({ waitUntil: 'domcontentloaded' });
  await game.button(/返回当前对话/).click();
  await game.composer.waitFor();
}

// 只往当前隔离档加人物、物品和职业。剧情、总结、伏笔和回退点全部由实际回合流程产生。
async function addFixtures(game) {
  const { page } = game;
  const raw = await page.evaluate(() => ({
    player: localStorage.getItem('drpg-player-evo'), items: localStorage.getItem('drpg-items'),
  }));
  const player = JSON.parse(raw.player), items = JSON.parse(raw.items);
  player.state.profile.profession = '雾港铸造师';
  items.state.items = ['青铜叶片', '无关长刀'].map((name, i) => ({
    id: 'I' + (i + 1), name, category: i ? '武器' : '材料', quantity: 1, equipped: !!i,
    effect: i ? '不得补入已装备的长刀' : '印有雾港密纹', tags: [], gradeDesc: '普通', addedAt: i + 1,
  }));
  const npc = (id, name) => ({ id, name, profession: '哨兵', realm: '一阶', onScene: false,
    favor: 7, relations: 'B1:合作者', status: '边城轮值', items: [], deedLog: [] });
  const pack = { version: 0, state: { npcs: { C1: npc('C1', '白枫'), C2: npc('C2', '无关哨兵') } } };
  await page.evaluate(records => {
    if (location.origin !== 'https://local.test') throw Error('只允许使用隔离测试档');
    for (const [key, value] of Object.entries(records)) localStorage.setItem(key, value);
  }, {
    'drpg-npc': 'LZ' + compressToUTF16(JSON.stringify(pack)),
    'drpg-items': JSON.stringify(items), 'drpg-player-evo': JSON.stringify(player),
  });
  await reopen(game);
}

function summary(text, title, threads = []) {
  return JSON.stringify({ title, text, characters: ['白枫'], items: ['青铜叶片'], threads });
}

function summaryMaterial(input, tag) {
  const lines = input.split('\n');
  const material = lines.find(line => line.startsWith(tag));
  assert.ok(material, '应有独立的总结素材行');
  assert.match(lines.at(-1), /^【归档要求】/);
  return JSON.parse(material.slice(tag.length));
}

async function scenario(browser, mode) {
  const texts = [], indexes = [], small = [], large = [], unexpected = [];
  const game = await openGame(browser, {
    keys, progress, models: ['text', 'nm'],
    settings: {
      historyLimit: 2,
      storyConfig: {
        mode: 'always', autoSummary: true, smallEvery: 2, largeEvery: 2, indexModel, summaryModel,
        maxLarge: 1, maxSmall: 1, maxNpcs: 1, maxItems: 1, maxPlayer: 1,
      },
    },
    delayed: mode === 'cancel' ? interrupt : undefined,
    async respond({ model, messages, prompt, gate }) {
      if (model === 'text') {
        texts.push(prompt);
        return texts.length === 1 ? scene : '雾港钟楼敲响第' + texts.length + '声。';
      }
      if (model === indexModel) {
        const data = JSON.parse(messages.at(-1).content);
        indexes.push(data);
        if (mode === 'cancel' && data.input === interrupt) await gate;
        if (data.input !== action) return JSON.stringify(emptySelection);
        const job = data.candidates.player?.find(entry => entry.label.includes('雾港铸造师'));
        // 包含重复编号、不存在的编号、越界选择和错类编号，正文只能看到有效首选。
        return JSON.stringify({
          largeSummaries: ['L0001'], smallSummaries: ['S0001', 'S0001', 'S0002'],
          characters: ['C9999', 'C1', 'C1', 'C2'], items: ['C1', 'I1', 'I2'], player: [job?.id],
        });
      }
      if (model === summaryModel && prompt.includes('【待总结的回合原文】')) {
        const source = summaryMaterial(messages.at(-1).content, '【待总结的回合原文】');
        small.push(source);
        if (mode === 'retry' && small.length === 1) return '{"title":"未完整输出"';
        return source[0].turn === 1
          ? summary(first, '雾港旧约', [{ text: thread, status: 'open' }])
          : summary(second, '北门换防');
      }
      if (model === summaryModel && prompt.includes('【待归档小总结】')) {
        large.push(summaryMaterial(messages.at(-1).content, '【待归档小总结】'));
        return summary(long, '雾港篇');
      }
      unexpected.push(model);
      return '{}';
    },
  });
  const { page, button, composer, start, current, until, settled, rollback, deliver, errors, close } = game;
  async function send(text) {
    await composer.fill(text);
    await composer.press('Enter');
  }
  try {
    const opening = await start('北门旅人');
    assert.equal(opening.live.config.mode, 'always');
    assert.deepEqual(opening.live.memory.pending.map(row => row.turn), [1]);
    assert.ok(texts[0].includes('<主角核心>'));
    assert.equal(small.length, 0);
    if (mode === 'cancel') {
      await send(interrupt);
      await until(() => indexes.some(q => q.input === interrupt));
      await button(/停止生成/).click();
      await deliver();
      const stopped = await current();
      assert.equal(texts.length, 1, '取消索引后不能继续发正文');
      assert.equal(indexes.length, 2, '取消不触发第二次索引');
      assert.equal(small.length, 0);
      assert.deepEqual(stopped.live.memory, opening.live.memory, '迟到结果不能提交新回合');
    } else {
      if (mode === 'recall') await addFixtures(game);
      await send('向北门走去。');
      const two = await settled(2);
      assert.equal(small.length, 1);
      assert.deepEqual(small[0].map(r => r.turn), [1, 2]);
      assert.equal(small[0][0].text, scene);
      assert.equal(small[0][1].input, '向北门走去。');
      if (mode === 'retry') {
        assert.equal(two.live.memory.failedBatch, 'small');
        assert.deepEqual(two.live.memory.pending.map(row => row.turn), [1, 2]);
        assert.deepEqual(two.live.memory.small, []);
        await button(/剧情记忆/).click();
        const dialog = page.getByRole('dialog', { name: '剧情记忆' });
        await dialog.getByRole('button', { name: '补生成' }).click();
        const done = await until(s => s.live.memory?.small.length === 1);
        assert.deepEqual(small[1], small[0]);
        assert.equal(done.live.memory.small[0].text, first);
        assert.deepEqual(done.live.memory.pending, []);
        assert.ok(!done.live.memory.error);
        assert.equal(texts.length, 2);
        await dialog.getByRole('button', { name: '关闭剧情记忆' }).click();
      } else {
        assert.deepEqual(two.live.memory.small.map(s => s.id), ['S0001']);
        assert.equal(two.live.memory.threads[0].text, thread);
        assert.deepEqual(two.live.memory.pending, []);
        assert.deepEqual(two.auto.memory, two.live.memory);
        await send('在城门旁歇脚。');
        const three = await settled(3);
        assert.ok(!texts[2].includes(first), 'AI 返回空数组后不补历史资料');
        assert.equal(small.length, 1);
        assert.deepEqual(three.live.memory.pending.map(t => t.turn), [3]);
        await send('等候下一次换班。');
        const four = await settled(4);
        assert.deepEqual(small[1].map(r => r.turn), [3, 4]);
        assert.deepEqual(large[0].map(s => [s.id, s.text]), [['S0001', first], ['S0002', second]]);
        assert.deepEqual(four.live.memory.small.map(s => s.id), ['S0001', 'S0002']);
        assert.deepEqual(four.live.memory.large.map(s => [s.id, s.from, s.to, s.children]),
          [['L0001', 1, 4, ['S0001', 'S0002']]]);
        assert.deepEqual(four.auto.memory, four.live.memory);
        const back = await rollback(3);
        assert.deepEqual(back.live.memory, three.live.memory, '回退撤销父级及覆盖未来回合的子项');
        await send('重新等待换班。');
        await settled(4);
        // 同一回合号可能暂时命中回退之前的快照，需等新正文和记忆都写进自动档。
        const replay = await until(s => s.live.memory.turn === 4 && s.auto?.memory?.turn === 4 &&
          s.auto.memory.small[1]?.rowHashes?.[1] !== four.auto.memory.small[1].rowHashes[1]);
        assert.deepEqual(replay.auto.memory, replay.live.memory);
        assert.equal(replay.live.memory.large.length, 1);
        assert.deepEqual(small[2].map(r => r.turn), [3, 4]);
        assert.equal(small[2][1].input, '重新等待换班。');
        assert.equal(large.length, 2);
        await reopen(game);
        assert.deepEqual((await current()).live.memory, replay.live.memory);
        await send(action);
        const five = await settled(5);
        const query = indexes.at(-1);
        assert.equal(query.input, action);
        assert.deepEqual(query.limits, limits);
        assert.deepEqual(Object.keys(query.candidates).sort(), Object.keys(limits).sort());
        assert.ok(query.candidates.smallSummaries.some(s => s.id === 'S0001' && s.parent === 'L0001'));
        assert.ok(!JSON.stringify(query.candidates).includes(first), '目录不应发送完整历史');
        const prompt = texts.at(-1);
        for (const value of [long, first, thread, '白枫 · 离场', '印有雾港密纹', '职业｜雾港铸造师']) {
          assert.ok(prompt.includes(value), '重载后正文缺失 ' + value);
        }
        assert.equal(prompt.split(first).length, 2, '选中的小总结不重复注入');
        for (const value of [second, '无关哨兵', '不得补入已装备的长刀', 'C9999']) {
          assert.ok(!prompt.includes(value), '正文额外注入了 ' + value);
        }
        assert.equal(small.length, 3, '归档后开启新一轮，不重复总结');
        assert.deepEqual(five.live.memory.pending.map(row => row.turn), [5]);
      }
      assert.equal(indexes.length, texts.length, '每个回合只能有一次五类索引');
    }
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('story memory', mode, 'ok', { turns: texts.length, indexes: indexes.length, small: small.length, large: large.length });
  } catch (error) {
    console.error(mode, { turns: texts.length, indexes: indexes.length, small: small.length, large: large.length, unexpected, errors });
    throw error;
  } finally { await close(); }
}

run(scenario, ['recall', 'cancel', 'retry']).catch(error => { console.error(error); process.exitCode = 1; });
