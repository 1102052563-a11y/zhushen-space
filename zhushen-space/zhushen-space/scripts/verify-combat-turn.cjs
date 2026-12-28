'use strict';
// node scripts/verify-combat-turn.cjs。使用临时 Chrome 上下文、本地 dist 和模型桩。
// 战斗在真实面板发起，使用游戏本地 AI 出手。只延迟战斗总结，不替换战斗引擎和存档代码。
const assert = require('node:assert/strict');
const { resolve, sep } = require('node:path');
const { statSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { decompressFromUTF16 } = require('lz-string');
const dist = process.env.ZS_TEST_BUNDLE ? resolve(process.env.ZS_TEST_BUNDLE) : resolve(__dirname, '../dist');
const origin = 'https://local.test';
const summary = '训练结束，哨兵松开握剑的手。';
const draft = '我收剑回营。';
const opening = '积雪压低了松枝，哨兵白松提着木剑，邀请你在营地旁切磋。';
const sequel = '白松收好木剑，沿着来时的路返回岗哨。';

function read(stores, key) {
  const raw = stores[key] || '{}';
  const value = JSON.parse(raw.startsWith('LZ') ? decompressFromUTF16(raw.slice(2)) : raw);
  return value.state ?? value;
}
function progress(stores) {
  const player = read(stores, 'zhushen-save-v1').player;
  const npc = read(stores, 'drpg-npc').npcs?.C1;
  return { turn: read(stores, 'drpg-misc').turnCount, hp: player?.hp, ep: player?.mp, enemy: npc?.hp,
    coin: read(stores, 'drpg-items').currency?.['乐园币'], stage: read(stores, 'drpg-combat').battle?.stage };
}

async function snapshot(page) {
  const data = await page.evaluate(async () => {
    const keys = ['zhushen-save-v1', 'drpg-misc', 'drpg-items', 'drpg-npc', 'drpg-combat'];
    const pick = stores => Object.fromEntries(keys.map(k => [k, stores[k]]));
    const rows = async (name, table) => {
      if (!(await indexedDB.databases()).some(db => db.name === name)) return [];
      return new Promise((yes, no) => {
        const req = indexedDB.open(name);
        req.onerror = () => no(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const q = db.transaction(table).objectStore(table).getAll();
          q.onsuccess = () => { db.close(); yes(q.result); };
          q.onerror = () => { db.close(); no(q.error); };
        };
      });
    };
    const slots = (await rows('drpg-archive', 'slots')).map(s => [s.id, pick(s.data.stores)]);
    const chat = (await rows('drpg-chat', 'messages')).map(m => [m.role, m.content]);
    return { stores: pick(localStorage), slots, chat };
  });
  const slots = Object.fromEntries(data.slots.map(([id, stores]) => [id, progress(stores)]));
  return { live: progress(data.stores), battle: read(data.stores, 'drpg-combat').battle, chat: data.chat,
    auto: slots.autosave, undo: slots['undo-point'],
    rolls: Object.entries(slots).filter(([id]) => id.startsWith('autosnap_')).map(([, s]) => s).sort((a, b) => a.turn - b.turn) };
}

async function scenario(browser, mode) {
  const ctx = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 960 } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const errors = [], requests = [], battles = [];
  await ctx.addInitScript(({ origin, fault }) => {
    if (window !== top || location.origin !== origin) return;
    if (!localStorage.getItem('drpg-settings')) {
      localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: { settings: { autoMode: false } } }));
      const models = ['text', 'npc', 'combat'];
      const apiLibrary = models.map(id => ({ id, name: id, modelId: id, enabled: true,
        baseUrl: origin + '/offline/v1', apiKey: 'local-test', temperature: 0.2, topP: 1, maxTokens: 4096 }));
      const apiRoutes = Object.fromEntries(models.map(id => [id, [id]]));
      localStorage.setItem('drpg-settings', JSON.stringify({ version: 2, state: {
        apiLibrary, apiRoutes, autoSaveEnabled: true, autoSaveEvery: 1, navGrouped: false,
        textStream: false, forceNarrativeThinking: false, smartEvolution: false,
      } }));
      localStorage.setItem('drpg-npc-evo', JSON.stringify({ version: 0, state: { settings: {
        enabled: true, frequency: 1, strategy: 'A', entries: [{ identifier: 'npc', name: 'npc', enabled: true, content: '安排切磋对手' }],
      } } }));
    }
    // 即便请求已经中止，也让模拟模型把战报返回给前端。
    const send = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      if (url !== origin + '/offline/v1/chat/completions' || JSON.parse(init.body).model !== 'combat') return send(url, init);
      const response = await send(url, { ...init, signal: undefined });
      window.__summaryReturned = true;
      return response;
    };
    if (fault) {
      // 只在写入战后 HP 的第一次尝试触发，允许后续补偿和玩家重试。
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === fault && !window.__refused) {
          const hp = key === 'drpg-npc' ? 0 : JSON.parse(value).player?.hp;
          if (window.__armed && hp < 200) {
            window.__refused = { key, hp };
            throw new DOMException('本地模拟写入失败', 'QuotaExceededError');
          }
        }
        return set.call(this, key, value);
      };
    }
  }, { origin, fault: mode === '写入重试' ? 'zhushen-save-v1' : mode === '档案重试' ? 'drpg-npc' : null });
  await ctx.routeWebSocket(/.*/, socket => socket.close());
  await ctx.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort('blockedbyclient');
    if (req.method() === 'POST' && url.pathname.endsWith('/chat/completions')) {
      const { model, messages } = req.postDataJSON();
      const prompt = messages.map(m => m.content).join('\n');
      let content = '[]';
      if (model === 'text') {
        requests.push(prompt);
        content = requests.length === 1 ? opening + '\n<state>\ncurrency.乐园币 += 500\n</state>'
          : sequel + '\n<state>\ncurrency.乐园币 += 37\nhp.B1 -= 13\n</state>';
      } else if (model === 'npc') {
        if (prompt.includes('NPC 初始物资')) content = '{"kits":[]}';
        else if (requests.length === 1) content = '<upstore>\nadd("C1",{"1":"白松|男","2":"一阶","4":"疲倦"})\n</upstore>\n<state>\nhp.C1 = 1\n' +
          ['str', 'agi', 'con', 'int', 'cha'].map(k => 'character.C1.attrs.' + k + ' = 1').join('\n') + '\n</state>';
      } else if (model === 'combat') {
        battles.push(prompt);
        await gate;
        content = '<think_battle>内部示例</think_battle>' + summary;
      }
      return route.fulfill({ json: { model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] } });
    }
    const file = resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (req.method() === 'GET' && file.startsWith(dist + sep) && statSync(file, { throwIfNoEntry: false })?.isFile())
      return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: 'missing' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const composer = page.getByPlaceholder(/^在此输入你的行动/);
  async function until(test) {
    const deadline = Date.now() + 20000;
    do {
      const s = await snapshot(page);
      if (await test(s)) return s;
      await page.waitForTimeout(120);
    } while (Date.now() < deadline);
    throw Error('等待写入超时');
  }
  const settled = n => until(s => s.live.turn === n && s.auto?.turn === n && s.rolls.at(-1)?.turn === n && s.chat.length === 2 * n);
  try {
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await button('开始游戏').click();
    const name = page.getByPlaceholder('主角姓名');
    try { await name.waitFor({ timeout: 2400 }); } catch { await button('开始游戏').click(); }
    await name.fill('切磋演练');
    for (const attr of ['力量', '敏捷', '体质', '智力'])
      await page.getByText(attr, { exact: true }).first().locator('..').locator('input').fill('10');
    await button(/下一步.*确认设定/).click();
    await button(/确认.*进入/).click();
    const first = await settled(1);
    assert.equal(first.live.enemy, 1);
    await page.getByText('战斗', { exact: true }).first().click();
    await button('敌方').click();
    await button('开始战斗').click();
    // 先让敌人实际反击，核对撤销是否还原双方的状态和行动记录。
    const start = await until(s => s.live.stage === 'awaiting_player');
    const defend = async () => {
      await button('防御').click();
      await button('出手').click();
      await button(/撤销上一手/).waitFor();
    };
    await defend();
    const hit = await snapshot(page);
    assert.ok(hit.battle.participants.B1.curHp < first.live.hp);
    await button(/撤销上一手/).click();
    const undone = await until(s => s.battle.round === start.battle.round);
    assert.deepEqual(undone.battle.participants, start.battle.participants);
    assert.deepEqual(undone.battle.log, start.battle.log);
    await defend();
    if (mode.endsWith('重试')) await page.evaluate(() => { window.__armed = true; });
    await page.getByTitle(/^自动战斗/).first().click();
    let failed;
    if (mode.endsWith('重试')) {
      const retry = button(/重试战斗结算/);
      await retry.waitFor();
      failed = await snapshot(page);
      assert.deepEqual(await page.evaluate(() => window.__refused), mode === '写入重试'
        ? { key: 'zhushen-save-v1', hp: failed.battle.participants.B1.curHp } : { key: 'drpg-npc', hp: 0 });
      assert.equal(failed.battle.participants.C1.curHp, 0);
      assert.deepEqual([failed.live.hp, failed.live.enemy], [first.live.hp, first.live.enemy]);
      assert.equal(battles.length, 0);
      await retry.click();
      await retry.waitFor({ state: 'hidden' });
    }
    await page.getByText(/战斗胜利/).first().waitFor();
    const ended = await until(s => s.live.stage === 'ended' && battles.length);
    if (failed) {
      assert.deepEqual(ended.battle.participants, failed.battle.participants);
      assert.deepEqual(ended.battle.log, failed.battle.log, '仅重试战斗结算，不得重复出手');
    }
    const { B1, C1 } = ended.battle.participants;
    assert.equal(ended.battle.victor, 'player');
    assert.ok(B1.curHp < first.live.hp);
    assert.equal(C1.curHp, 0);
    assert.ok(ended.battle.log.some(l => l.type === 'action'));
    assert.equal(requests.length, 1);
    assert.deepEqual(ended.chat, first.chat);
    assert.deepEqual(ended.auto, first.auto);
    assert.deepEqual([ended.live.hp, ended.live.ep, ended.live.enemy], [B1.curHp, B1.curEp, C1.curHp], '总结未返回时战斗数值就应落盘');
    await button('关闭').click();
    const report = await composer.inputValue();
    assert.match(report, /战斗结果/);
    const checkLate = async expected => {
      release();
      await page.waitForFunction(() => window.__summaryReturned);
      await page.waitForTimeout(400);
      assert.equal(await composer.inputValue(), expected);
    };
    const editedByPlayer = mode === '已编辑' || mode === '已发送';
    if (!editedByPlayer) {
      release();
      await until(async () => (await composer.inputValue()).includes(summary));
      assert.doesNotMatch(await composer.inputValue(), /内部示例|【战斗结果】/);
    } else {
      const edited = report + '\n' + draft;
      await composer.fill(edited);
      if (mode === '已编辑') await checkLate(edited);
    }
    const action = await composer.inputValue();
    await composer.press('Enter');
    const second = await settled(2);
    assert.equal(requests.length, 2);
    assert.ok(requests[1].includes(editedByPlayer ? draft : summary));
    assert.equal(second.chat[2][1], action);
    assert.equal(second.live.coin, 537);
    assert.deepEqual([second.live.hp, second.live.ep, second.live.enemy], [B1.curHp, B1.curEp, 0]);
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls, [first.auto, second.live]);
    assert.deepEqual(second.undo, { ...ended.live, stage: 'idle' });
    if (mode === '已发送') {
      await composer.fill('这是下一回合的草稿。');
      await checkLate('这是下一回合的草稿。');
      assert.deepEqual((await snapshot(page)).live, second.live);
    }
    await button(/回退上一回合/).click();
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
    await composer.waitFor();
    const back = await until(s => s.live.turn === 1 && s.chat.length === 2);
    assert.deepEqual(back.live, second.undo);
    assert.deepEqual(back.chat, first.chat);
    assert.equal(battles.length, 1);
    assert.ok(battles[0].includes('白松'));
    assert.equal(requests.length, 2);
    assert.deepEqual(errors, []);
    console.log('COMBAT', mode, '2 → 1', back.live);
  } catch (error) {
    console.error('当前进度', (await snapshot(page)).live, '请求数', requests.length, battles.length, errors);
    console.error((await page.locator('body').innerText()).slice(-480));
    throw error;
  } finally { release(); await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const mode of ['未修改', '已编辑', '已发送', '写入重试', '档案重试']) await scenario(browser, mode);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
