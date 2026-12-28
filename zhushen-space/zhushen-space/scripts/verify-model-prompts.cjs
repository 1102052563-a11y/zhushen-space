'use strict';
// node scripts/verify-model-prompts.cjs
// 独立浏览器档，只向 local.test 的模拟接口发请求。预览规则、出站报文和自动档分别取样。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const text = 'gemini-3.8-flash';
const index = 'deepseek-flash';
const backup = 'relay/deepseek-flash';
const player = 'deepseek-ai/deepseek-flash';
const item = 'models/gemini-3.8-flash';
const summary = 'google/gemini-3.8-flash';
const targets = {
  [text]: 'narrative', [backup]: 'narrative', [index]: 'storyIndex',
  [player]: 'playerEvolution', [item]: 'itemEvolution', [summary]: 'storySmall',
};
const labels = { auto: '自动匹配', off: '原样发送', deepseek: 'DeepSeek 版', gemini: 'Gemini 版' };
const variants = ['auto', 'off', 'deepseek', 'gemini', 'auto'];
const story = '北门商人将封好的信交给旅人。';
const custom = '本档自定义索引偏好：相近内容优先近期。';
const action = n => '在北门查验第' + n + '封信。';

async function switchProfile(game, mode, previews) {
  const { page, button, composer, until } = game;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('系统设置').click();
  await page.getByRole('navigation', { name: '设置栏目' }).getByText('预设中心', { exact: true }).click();
  const profile = page.getByRole('group', { name: '模型适配' });
  await profile.waitFor();
  assert.equal(await page.locator('.pref-model-current code').innerText(), text);
  if (!Object.keys(previews).length) {
    await page.getByText('对比两版提示词', { exact: true }).click();
    for (const task of new Set(Object.values(targets))) {
      await page.getByLabel('预览功能').selectOption(task);
      const [gemini, deepseek] = await page.locator('.pref-model article p').allInnerTexts();
      assert.ok(gemini && deepseek && gemini !== deepseek);
      previews[task] = { gemini, deepseek };
    }
  }
  await profile.getByText(labels[mode], { exact: true }).click();
  await until(s => s.live.profile === mode);
  await button('← 返回主界面').click();
  await button(/返回当前对话/).click();
  await composer.waitFor();
}

function isThinkPrefill(messages) {
  const tail = messages.at(-1);
  return tail.role === 'assistant' && tail.content.trim() === '<think>';
}

function checkRequest(body, mode, turn, previews) {
  const { model, messages } = body;
  const task = targets[model], { gemini, deepseek } = previews[task];
  const prompt = messages.map(m => m.content).join('\n');
  const expected = mode === 'auto' ? (model.includes('deepseek') ? 'deepseek' : 'gemini') : mode;
  const label = '第 ' + turn + ' 回合 ' + task + ' · ' + model + ' · ' + expected;
  assert.equal(prompt.split(gemini).length - 1, Number(expected === 'gemini'), label + ' Gemini 规则数');
  assert.equal(prompt.split(deepseek).length - 1, Number(expected === 'deepseek'), label + ' DeepSeek 规则数');
  assert.equal(prompt.includes('省略推理草稿'), expected !== 'off', label + ' 通用约束');
  if (expected === 'gemini') {
    assert.equal(messages[0].role, 'system', label);
    assert.ok(messages[0].content.startsWith('<constraints>'), label + ' 缺少系统约束');
    assert.equal(messages.at(-1).role, 'user', label);
    assert.ok(messages.at(-1).content.endsWith('<task>' + gemini + '</task>'), label + ' 任务没有落在末尾');
  } else if (expected === 'deepseek') {
    assert.equal(messages[0].role, 'system', label);
    assert.ok(messages[0].content.split('\n')[0].endsWith(deepseek), label + ' 缺少稳定任务前缀');
  }
  if (model === text || model === backup) {
    assert.ok(prompt.includes('<主角核心>'), label + ' 未保留角色资料');
    assert.equal(isThinkPrefill(messages), mode === 'off', label + ' 默认单标签预填处理');
    if (turn > 1) assert.ok(prompt.includes(action(turn)), label + ' 缺少玩家行动');
    if (model === text) for (const key of ['temperature', 'top_p']) {
      assert.equal(key in body, mode === 'off', label + ' ' + key);
    }
  }
  if (model === index) {
    assert.ok(prompt.includes(custom), label + ' 丢失自定义提示词');
    const data = JSON.parse(messages.at(-1).content.split('\n\n<task>')[0]);
    assert.ok(data.candidates && data.limits);
    if (turn > 1) assert.equal(data.input, action(turn));
  }
  if (model === item || model === player) {
    assert.ok(prompt.includes(story + '第' + turn + '次。'), label + ' 本轮正文未送至结算');
    const business = model === item ? '只维护本轮已经交付的物品、装备和钱款' : '技能品级与等级系统';
    if (model === item) assert.ok(prompt.includes('更新库存用 updateItemQuantity 的 newQuantity'), label + ' 物品预设未升级');
    assert.ok(prompt.includes(business), label + ' 既有预设缺失');
    assert.equal(prompt.includes('先输出一个 <think>'), model === player && mode === 'off', label + ' 草稿约束');
    assert.ok(prompt.includes('<state>') && prompt.includes('<upstore>'), label + ' 结算协议缺失');
  }
  if (model === summary) {
    const material = prompt.split('【待总结的回合原文】').at(-1).split('\n\n<task>')[0].trimEnd();
    const boundary = material.lastIndexOf('\n【归档要求】');
    assert.ok(boundary > 0, '总结材料后缺少归档要求');
    const rows = JSON.parse(material.slice(0, boundary));
    assert.deepEqual(rows.map(r => r.turn), [turn - 1, turn]);
  }
}

async function scenario(browser) {
  const previews = {}, calls = [], errors = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-settings'],
    models: [text, backup, player, item, summary],
    progress(stores) {
      const misc = read(stores, 'drpg-misc');
      return { turn: misc.turnCount, profile: read(stores, 'drpg-settings').promptProfile,
        summaries: misc.storyMemory?.small?.length };
    },
    settings: {
      forceNarrativeThinking: true,
      apiRoutes: { text: [text, backup], nm: [text], item: [item], player: [player] },
      storyConfig: { mode: 'always', autoSummary: true, smallEvery: 2, largeEvery: 20,
        indexModel: index, indexPrompt: custom, summaryModel: summary },
    },
    respond({ model, messages }) {
      if (model === index) return JSON.stringify({ largeSummaries: [], smallSummaries: [], characters: [], items: [], player: [] });
      if (model === summary) return JSON.stringify({ title: '北门来信', text: story, characters: [], items: [], threads: [] });
      if (model === text || model === backup) return (isThinkPrefill(messages) ? '</think>\n' : '') + story + '第' + turn + '次。\n<state>\nevolve = 主角,物品\n</state>';
      if (model === player || model === item) return '<state></state>\n<upstore></upstore>';
      errors.push(model);
      return '{}';
    },
  });
  const { page, composer, start, settled } = game;
  try {
    // 开启每回合演化，使用启动时同步的内置条目。
    await page.addInitScript(() => {
      if (location.origin !== 'https://local.test' || window !== top) return;
      for (const key of ['drpg-items', 'drpg-player-evo']) {
        if (localStorage.getItem(key)) continue;
        localStorage.setItem(key, JSON.stringify({ version: 0, state: {
          settings: { enabled: true, frequency: 1 },
        } }));
      }
    });
    await page.route('https://local.test/**/chat/completions', async route => {
      const body = route.request().postDataJSON();
      calls.push({ turn, body });
      if (turn === variants.length && body.model === text) {
        return route.fulfill({ status: 503, json: { error: { message: '模拟正文主接口不可用' } } });
      }
      await route.fallback();
    });
    const opening = await start('北门信使');
    assert.equal(opening.live.profile, 'auto');
    for (turn = 2; turn <= variants.length; turn++) {
      const mode = variants[turn - 1];
      await switchProfile(game, mode, previews);
      await composer.fill(action(turn));
      await composer.press('Enter');
      const saved = await settled(turn);
      assert.equal(saved.live.profile, mode);
      assert.equal(saved.live.summaries, Math.floor(turn / 2));
      assert.equal(saved.auto.summaries, saved.live.summaries);
      assert.ok(!JSON.stringify(saved.chat).includes('省略推理草稿'), '适配规则不得污染历史');
    }
    assert.deepEqual([...game.errors, ...errors], []);
    variants.forEach((mode, i) => {
      const n = i + 1;
      const round = calls.filter(row => row.turn === n).map(row => row.body);
      const expected = [index, text, item, player];
      if (n % 2 === 0) expected.push(summary);
      if (n === variants.length) expected.push(backup);
      assert.deepEqual(round.map(b => b.model).sort(), expected.sort(), '第 ' + n + ' 回合调用数或路由异常');
      assert.equal(round[0].model, index);
      assert.equal(round[1].model, text);
      if (n === variants.length) assert.equal(round[2].model, backup);
      for (const request of round) checkRequest(request, mode, n, previews);
    });
    console.log('MODEL PROMPTS OK', variants.length, 'turns,', calls.length, 'requests including 1 controlled failover');
  } catch (error) {
    console.error('requests', calls.map(c => [c.turn, c.body.model]), game.errors, errors);
    throw error;
  } finally { await game.close(); }
}

run(scenario, ['turns']).catch(error => { console.error(error); process.exitCode = 1; });
