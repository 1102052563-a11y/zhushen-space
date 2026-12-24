'use strict';
// node scripts/verify-story-upgrade.cjs。只写入 verify-domain-common 创建的隔离浏览器，所有接口使用本地应答。
const assert = require('node:assert/strict');
const { compressToUTF16 } = require('lz-string');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const retired = ['drpg-tables', 'drpg-row-scope', 'drpg-table-journal', 'drpg-dbadvance'];
const keys = [...retired, 'drpg-misc', 'drpg-player-evo', 'drpg-items', 'drpg-settings', 'drpg-prompt-override'];
const packed = (state, version = 0) => 'LZ' + compressToUTF16(JSON.stringify({ version, state }));
const original = '港口仍有一盏灯';
const clue = '旧档编号' + 'QUAY'.repeat(28);
const oldRoutes = { text: ['text'], table: ['table'], dbadvance: ['dbadvance'] };

function oldStores(rawMisc, mark, turn) {
  const misc = read({ rawMisc }, 'rawMisc');
  assert.equal(misc.turnCount, turn);
  delete misc.storyMemory; // 模拟尚无编号档案的真实旧版本。
  return {
    'drpg-misc': packed({ ...misc, smallSummaries: [original], largeSummaries: ['前情'],
      archivedNotes: ['旧手记'], storyThreads: [{ id: 'keep', title: '原伏笔' }],
      truths: ['门卫认得船长'], narrativeFacts: Array.from({ length: 31 }, (_, i) => ({
        id: 'F_' + i, title: '港务记录' + i, text: '船队已返港', keywords: ['红帆', '船队', '旧港词' + i], addedAt: i,
      })) }),
    'drpg-tables': packed({ tables: {
      chronicle: { content: [['ID', '时间', '地点', '事'], ['1', '夜', '西港', mark], ['2', '', '', original]] },
      big_summary: { content: [['ID', '摘要'], ['3', mark + '小结']] },
      foreshadowing: { content: [['ID', '标题', '时间', '对象', '状态', '预计', '备注'],
        ['F1', mark + '暗号', '暮色', '哨兵', '推进', '次日', '木牌']] },
      pacts: { content: [['ID', '承诺'], ['4', mark + '约定']] },
      progress: { content: [['ID', '进度'], ['5', mark + '寻人']] },
      'custom:clue': { name: '线索', content: [['ID', '物证'], ['6', mark + '信物' + clue]] },
    } }),
    'drpg-row-scope': JSON.stringify({ version: 0, state: { scopes: { 'foreshadowing:F1': { world: '雾城', turn: 0 } } } }),
    'drpg-table-journal': packed({ entries: [turn, 0].map(t => ({ uid: 'foreshadowing', rowId: 'F1', turn: t })) }, 1),
    'drpg-dbadvance': packed({ enabled: true, content: '废弃推进哨标' }),
  };
}

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const items = read(stores, 'drpg-items');
  return {
    turn: misc.turnCount, obsolete: retired.filter(key => stores[key] != null),
    business: { hero: read(stores, 'drpg-player-evo').profile?.name, coins: items.currency?.['乐园币'],
      bag: items.items?.filter(i => i.name === '渡船凭证').map(i => [i.id, i.quantity]) },
    threads: misc.storyThreads, notes: misc.archivedNotes, memory: misc.storyMemory,
    retiredMemory: ['smallSummaries', 'largeSummaries', 'narrativeFacts', 'summaryRound'].filter(k => k in misc),
  };
}

function checkStory(live, mark, turn, business) {
  assert.deepEqual(live.obsolete, []);
  assert.deepEqual(live.business, business);
  assert.equal(live.turn, turn);
  assert.deepEqual(live.threads, [{ id: 'keep', title: '原伏笔' }, { id: 'F1', title: mark + '暗号',
    time: '暮色', subject: '哨兵', state: '推进', expect: '次日', note: '木牌', world: '雾城', touched: turn }]);
  assert.deepEqual(live.notes, ['【线索】物证 ' + mark + '信物' + clue, '旧手记']);
  assert.deepEqual(live.retiredMemory, []);
  const memory = live.memory;
  assert.equal(memory.version, 1);
  assert.equal(memory.turn, turn);
  assert.equal(memory.pending.length, 0);
  const all = [...memory.small, ...memory.large];
  assert.ok(all.every(s => s.legacy && s.from === 0 && s.to === 0 && s.rowIds.length === 0));
  assert.equal(new Set(all.map(s => s.id)).size, all.length);
  assert.ok(memory.small.every(s => /^S\d{4}$/.test(s.id)) && memory.large.every(s => /^L\d{4}$/.test(s.id)));
  const facts = memory.small.filter(s => s.legacyFact);
  assert.equal(facts.length, 31);
  facts.forEach(({ legacyFact, title, text }, i) => {
    assert.equal(title, '港务记录' + i);
    assert.equal(text, '船队已返港');
    assert.deepEqual(legacyFact, { id: 'F_' + i, addedAt: i, keywords: ['红帆', '船队', '旧港词' + i] });
  });
  assert.deepEqual(memory.small.filter(s => !s.legacyFact).map(s => s.text), ['夜 · 西港 · ' + mark, '【历史记录 · 约定】承诺 ' + mark + '约定',
    '【历史记录 · 进程】进度 ' + mark + '寻人', original]);
  assert.deepEqual(memory.large.map(s => s.text), [mark + '小结', '前情']);
}

// 在真实两回合的自动档上补回旧版本字段，保留正文、回退点标记及应用写入的历史引用。
async function archive(page, patch) {
  return page.evaluate(async patch => {
    const result = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await result(indexedDB.open('drpg-archive'));
    try {
      const tx = db.transaction('slots', patch ? 'readwrite' : 'readonly');
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      const slots = tx.objectStore('slots');
      const slot = await result(slots.get('autosave'));
      const { stores, undo } = slot.data;
      if (patch) {
        Object.assign(stores, patch.body);
        Object.assign(undo.stores, patch.undo);
        slots.put(slot);
      }
      await done;
      return [stores['drpg-misc'], undo.stores['drpg-misc'], stores['drpg-tables'], undo.stores['drpg-tables']];
    } finally { db.close(); }
  }, patch);
}

async function seed(page) {
  const [body, undo] = await archive(page);
  const oldConfig = JSON.stringify({ version: 2, state: {
    historyLimit: 9, tableFill: { enabled: true }, apiRoutes: oldRoutes,
  } });
  const saved = await archive(page, {
    body: { ...oldStores(body, '存档', 2), 'drpg-settings': oldConfig },
    undo: { ...oldStores(undo, '回退', 1), 'drpg-settings': oldConfig },
  });
  const raw = await page.evaluate(() => localStorage.getItem('drpg-misc'));
  const local = oldStores(raw, '本机', 2);
  await page.addInitScript(stores => {
    if (window !== top || location.origin !== 'https://local.test' || sessionStorage.storySeeded) return;
    sessionStorage.storySeeded = '1';
    for (const [key, value] of Object.entries(stores)) localStorage.setItem(key, value);
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    // 首次打开时模拟浏览器存储已满。重试前必须仍可完整读回原文和所有历史行。
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === 'drpg-misc') throw new DOMException('旧档合并写入失败', 'QuotaExceededError');
      return put.call(this, key, value);
    };
  }, local);
  await page.reload();
  const alert = page.getByRole('alert');
  await alert.getByText(/旧档合并写入失败/).waitFor();
  const failed = await page.evaluate(keys =>
    Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)])), Object.keys(local));
  assert.deepEqual(failed, local, '合并失败时不能删除原记录');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), alert.getByRole('button', { name: '重新尝试' }).click()]);
  return saved;
}

async function checkConfig(page) {
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('drpg-settings'))?.version >= 4);
  const raw = await page.evaluate(() => ({
    settings: localStorage.getItem('drpg-settings'), prompts: localStorage.getItem('drpg-prompt-override'),
  }));
  const settings = read(raw, 'settings'), prompts = read(raw, 'prompts');
  for (const key of ['tableFill', 'dbAdvance', 'dbadvance', 'vectorMemory', 'narrativeMemory']) assert.ok(!(key in settings), key);
  assert.deepEqual(settings.apiRoutes, { text: ['text'] });
  assert.deepEqual(settings.apiRouteProfiles[0].routes, { text: ['text'] });
  assert.deepEqual(settings.phaseSched, { player: { every: 2, read: 2 } });
  assert.equal(settings.historyLimit, 7);
  assert.equal(settings.storyConfig.smallEvery, 5);
  assert.equal(settings.storyConfig.largeEvery, 20);
  assert.equal(settings.storyConfig.mode, 'auto');
  assert.equal(settings.storyConfig.indexModel, 'legacy-index');
  assert.equal(settings.storyConfig.summaryModel, 'legacy-summary');
  for (const map of [prompts.overrides, prompts.sigs]) {
    assert.equal(map.KEEP, '保留自定义');
    assert.ok(!('TABLE_FILL_RULE' in map) && !('TABLE_FILL_MANUAL_RULE' in map));
  }
}

async function checkPanels({ page, button }) {
  const removed = /数据库|填表|表格|向量记忆|叙事记忆|记忆回溯/;
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  await button(/重算变量$/).click();
  await button(/物品 \/ 背包/).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), removed);
  await button('关闭').click();
  await menu.getByText('设置', { exact: true }).click();
  await page.getByRole('navigation', { name: '设置栏目' }).waitFor();
  await button('搜索设置').click();
  const search = page.getByRole('combobox', { name: '搜索设置' });
  for (const term of ['数据库', '填表', '表格', '向量记忆', '叙事记忆']) {
    await search.fill(term);
    await page.locator('#pref-matches [role=status]').waitFor();
  }
  await search.fill('API 接口库');
  await search.press('Enter');
  await page.getByRole('heading', { name: 'API 接口库' }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), removed);
  await button('← 系统设置').click();
  await button('变量管理').click();
  await page.getByLabel('搜索变量管理模块').waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), removed);
  await button('← 系统设置').click();
  await page.locator('.pref-links').getByText('演化调度').click();
  await page.getByRole('switch', { name: '按本轮剧情安排演化' }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), removed);
  await button('← 系统设置').click();
  await button('剧情记忆').click();
  await page.getByRole('heading', { name: '回合前索引' }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), removed);
  await button('← 返回主界面').click();
}

async function checkLookup({ page, button }, mark, turn, width) {
  const size = page.viewportSize();
  await page.setViewportSize({ width, height: 740 });
  await button('功能菜单').click();
  await page.getByRole('navigation', { name: '游戏功能' }).getByText('剧情记忆', { exact: true }).click();
  const panel = page.getByRole('dialog', { name: '剧情记忆' });
  const cards = panel.getByRole('article');
  const fits = async () => {
    const ok = await panel.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && [...el.querySelectorAll('button,input,article,.sm-body,.sm-card')]
        .every(node => node.getBoundingClientRect().left >= rect.left && node.getBoundingClientRect().right <= rect.right &&
          node.scrollWidth <= node.clientWidth + 1);
    });
    assert.ok(ok, width + 'px 下剧情记忆面板横向溢出');
  };
  await panel.getByText('第 ' + turn + ' 回合', { exact: true }).waitFor();
  await page.context().setOffline(true);
  try {
    const input = panel.getByRole('searchbox', { name: '搜索编号、剧情、人物或物品' });
    await input.fill('港务记录 红帆');
    assert.equal(await cards.count(), 30);
    await panel.getByRole('button', { name: /继续查看/ }).click();
    assert.equal(await cards.count(), 31);
    await input.fill('旧港词30');
    assert.equal(await cards.count(), 1);
    assert.ok((await cards.innerText()).includes('港务记录30'));
    // Zustand 读旧快照时先在内存迁移。正常保存同一条记录触发持久化，不改写存档原件。
    await cards.getByRole('button', { name: /港务记录30/ }).click();
    await cards.getByText('船队已返港').waitFor();
    await cards.getByRole('button', { name: '编辑' }).click();
    await cards.getByRole('button', { name: '保存' }).click();
    for (const [query, text] of [['西港 ' + mark, '夜 · 西港 · ' + mark], [mark + '小结', mark + '小结']]) {
      await input.fill(query);
      assert.equal(await cards.count(), 1, query);
      assert.ok((await cards.innerText()).includes(text), query);
    }
    for (const [query, text] of [['已确认事实 门卫', '门卫认得船长'], ['旧档笔记 物证', mark + '信物' + clue]]) {
      await input.fill(query);
      await panel.getByText(text, { exact: false }).waitFor();
      await fits();
    }
    await panel.getByRole('button', { name: /剧情伏笔/ }).click();
    const filter = panel.getByRole('searchbox', { name: '搜索伏笔、编号或世界' });
    await filter.fill('雾城 暗号 哨兵');
    assert.equal(await cards.count(), 1);
    assert.ok((await cards.innerText()).includes(mark + '暗号'));
    await filter.fill(mark === '存档' ? '本机暗号' : '存档暗号');
    await panel.getByText('没有符合条件的伏笔').waitFor();
    assert.equal(await cards.count(), 0, '不得串入其他进度的伏笔');
    await panel.getByRole('button', { name: '记忆设置' }).click();
    await panel.getByRole('switch', { name: '自动总结' }).waitFor();
    for (const label of ['大总结', '小总结', '人物', '物品', '主角资料']) {
      await panel.getByRole('button', { name: '增加' + label, exact: true }).waitFor();
    }
    await fits();
    await panel.getByRole('button', { name: '关闭剧情记忆' }).click();
  } finally {
    await page.context().setOffline(false);
    await page.setViewportSize(size);
  }
}

async function scenario(browser) {
  const calls = [], forbidden = [];
  const phase = { every: 1, read: 1 };
  const game = await openGame(browser, {
    keys, progress, models: ['text', 'table', 'dbadvance'],
    settings: { historyLimit: 7, tableFill: { enabled: true, everyN: 1 }, dbAdvance: { enabled: true },
      phaseSched: { nm: phase, table: phase, dbadvance: phase, player: { every: 2, read: 2 } },
      narrativeMemory: { enabled: true, compileModelId: 'legacy-index', ingestModelId: 'legacy-summary' },
      vectorMemory: { enabled: false, chronicleRecall: true, topK: 4 },
      apiRouteProfiles: [{ id: 'kept', name: '旧方案', routes: oldRoutes }] },
    respond({ model, prompt }) {
      calls.push(model);
      if (/废弃推进哨标|废弃填表哨标|<tableEdit>/i.test(prompt) || prompt.includes(clue)) forbidden.push(model);
      if (model !== 'text') return '{}';
      if (calls.length === 1) return '收到渡船凭证和酬金。\n<state>\ncurrency.乐园币 += 500\n</state>' +
        '\n<upstore>\ncreateItem({"name":"渡船凭证","category":"消耗品","quantity":1,"gradeDesc":"白色"})\n</upstore>';
      return '收到了额外酬金。\n<state>\ncurrency.乐园币 += 37\n</state>';
    },
  });
  const { page, composer, button, current, settled, rollback, errors } = game;
  page.on('request', req => {
    if (/\/db-presets\/|\/(?:TableManager|CustomTableModal|tableSettlement|dbAdvance)[-.]/i.test(req.url())) forbidden.push(req.url());
  });
  const send = async () => {
    await composer.fill('向船长打听渡口的消息。');
    await composer.press('Enter');
    return settled(2);
  };
  try {
    await page.addInitScript(() => {
      if (window !== top || location.origin !== 'https://local.test' || localStorage.getItem('drpg-prompt-override')) return;
      const map = { TABLE_FILL_RULE: '废弃填表哨标', TABLE_FILL_MANUAL_RULE: '废弃填表哨标', KEEP: '保留自定义' };
      localStorage.setItem('drpg-prompt-override', JSON.stringify({ version: 0, state: { overrides: map, sigs: map } }));
    });
    const first = await game.start('渡口旅人');
    const second = await send();
    assert.equal(first.live.business.hero, '渡口旅人');
    assert.equal(first.live.business.bag.length, 1);
    assert.equal(second.live.business.coins, first.live.business.coins + 37);
    const saved = await seed(page);
    await composer.waitFor();
    await checkLookup(game, '本机', 2, 390);
    const local = await current();
    checkStory(local.live, '本机', 2, second.live.business);
    assert.deepEqual(local.chat, second.chat);
    await checkConfig(page);
    await checkPanels(game);

    await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
    await page.locator('.sv-entry[data-auto=true]').getByRole('button', { name: '读取' }).click();
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确认读取').click()]);
    await composer.waitFor();
    await checkLookup(game, '存档', 2, 390);
    const loaded = await current();
    checkStory(loaded.live, '存档', 2, second.live.business);
    assert.deepEqual(loaded.chat, second.chat);
    await rollback(1);
    await checkLookup(game, '回退', 1, 320);
    const before = await current();
    checkStory(before.live, '回退', 1, first.live.business);
    assert.deepEqual(before.chat, first.chat);
    assert.deepEqual(await archive(page), saved, '读取和回退均不得改写原件');
    await checkConfig(page);
    const next = await send();
    assert.deepEqual(next.auto.business, second.live.business);
    assert.deepEqual(next.auto.threads, before.live.threads);
    for (const snap of [next.live, next.undo, next.auto, next.rolls.at(-1)]) assert.deepEqual(snap.obsolete, []);
    assert.deepEqual(calls, ['text', 'text', 'text']);
    assert.deepEqual(forbidden, []);
    assert.deepEqual(errors, []);
    console.log('PASS 旧档写入失败保护与重试、配置和入口清理、读档与回退、手机离线剧情档案与伏笔检索、再次结算');
  } catch (error) {
    console.error({ calls, forbidden, errors });
    throw error;
  } finally { await game.close(); }
}

run(scenario, ['upgrade']).catch(error => { console.error(error); process.exitCode = 1; });
