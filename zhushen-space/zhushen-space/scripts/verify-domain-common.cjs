'use strict';
// 仅加载本地 dist。浏览器独立临时上下文，所有模型请求由场景函数应答。
const assert = require('node:assert/strict');
const { resolve, sep } = require('node:path');
const { statSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { decompressFromUTF16 } = require('lz-string');
const dist = resolve(__dirname, '../dist');
const bundle = process.env.ZS_TEST_BUNDLE ? resolve(process.env.ZS_TEST_BUNDLE) : dist;
const origin = 'https://local.test';

function read(stores, key) {
  const raw = stores[key] || '{}';
  const value = JSON.parse(raw.startsWith('LZ') ? decompressFromUTF16(raw.slice(2)) : raw);
  return value.state ?? value;
}

async function snapshot(page, keys, progress) {
  const data = await page.evaluate(async keys => {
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
  }, keys);
  const slots = Object.fromEntries(data.slots.map(([id, stores]) => [id, progress(stores)]));
  return { live: progress(data.stores), chat: data.chat,
    auto: slots.autosave, undo: slots['undo-point'],
    manual: Object.entries(slots).filter(([id]) => id.startsWith('slot_')).map(([, slot]) => slot),
    rolls: Object.entries(slots).filter(([id]) => id.startsWith('autosnap_')).map(([, s]) => s).sort((a, b) => a.turn - b.turn) };
}

async function openGame(browser, { keys, progress, models, respond, delayed, onDialog, settings = {}, dice = { autoMode: false } }) {
  const ctx = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 960 } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const errors = [];
  await ctx.addInitScript(({ origin, models, delayed, settings, dice }) => {
    if (window !== top || location.origin !== origin) return;
    if (!localStorage.getItem('drpg-settings')) {
      // 普通场景只为正文与指定模块提供桩。检定场景自行指定开关和识别方式。
      if (!localStorage.getItem('drpg-dice')) {
        localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: { settings: dice } }));
      }
      const apiLibrary = models.map(id => ({ id, name: id, modelId: id, enabled: true,
        baseUrl: origin + '/offline/v1', apiKey: 'local-test', temperature: 0.2, topP: 1, maxTokens: 4096 }));
      const apiRoutes = Object.fromEntries(models.map(id => [id, [id]]));
      localStorage.setItem('drpg-settings', JSON.stringify({ version: 2, state: {
        apiLibrary, apiRoutes, autoSaveEnabled: true, autoSaveEvery: 1, navGrouped: false,
        textStream: false, forceNarrativeThinking: false, smartEvolution: false, ...settings,
      } }));
      if (models.includes('npc')) {
        localStorage.setItem('drpg-npc-evo', JSON.stringify({ version: 0, state: { settings: {
          enabled: true, frequency: 1, strategy: 'A', entries: [{ identifier: 'npc', name: 'npc', enabled: true, content: '安排补给商人' }],
        } } }));
      }
    }
    // 模拟无视取消的服务端，特定请求由场景手动放行。读完响应体再核对迟到副作用。
    if (!delayed) return;
    const send = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      if (url !== origin + '/offline/v1/chat/completions' || !init?.body?.includes(delayed)) return send(url, init);
      const response = await send(url, { ...init, signal: undefined });
      await response.clone().text();
      window.__delayedReturned = true;
      return response;
    };
  }, { origin, models, delayed, settings, dice });
  await ctx.routeWebSocket(/.*/, socket => socket.close());
  await ctx.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort('blockedbyclient');
    if (req.method() === 'POST' && url.pathname.endsWith('/chat/completions')) {
      const { model, messages } = req.postDataJSON();
      const prompt = messages.map(m => m.content).join('\n');
      const content = await respond({ model, messages, prompt, gate });
      return route.fulfill({ json: { model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] } });
    }
    const base = url.pathname === '/' || url.pathname === '/index.html' || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/presets/') ? bundle : dist;
    const file = resolve(base, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (req.method() === 'GET' && file.startsWith(base + sep) && statSync(file, { throwIfNoEntry: false })?.isFile())
      return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: 'missing' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async dialog => {
    const response = onDialog?.(dialog);
    if (response === true) return dialog.accept();
    if (response !== false) errors.push(dialog.message());
    await dialog.dismiss();
  });
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const composer = page.getByPlaceholder(/^在此输入你的行动/);
  const current = () => snapshot(page, keys, progress);
  async function until(test) {
    const deadline = Date.now() + 20000;
    do {
      const s = await current();
      if (await test(s)) return s;
      await page.waitForTimeout(120);
    } while (Date.now() < deadline);
    throw Error('等待写入超时');
  }
  const settled = n => until(s => s.live.turn === n && s.auto?.turn === n && s.rolls.at(-1)?.turn === n && s.chat.length === 2 * n);
  async function deliver() {
    release();
    await page.waitForFunction(() => window.__delayedReturned);
    await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
  }
  async function start(hero) {
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await button('开始游戏').click();
    const name = page.getByPlaceholder('主角姓名');
    // 大型构建冷启动慢时，创建对话框可能已打开，避免再次点击被遮挡的开始按钮。
    try { await name.waitFor({ timeout: 10000 }); } catch (error) {
      if (!await page.locator('dialog[open]').count()) await button('开始游戏').click();
      else if (!await name.isVisible()) throw error;
    }
    await name.fill(hero);
    for (const attr of ['力量', '敏捷', '体质', '智力'])
      await page.getByText(attr, { exact: true }).first().locator('..').locator('input').fill('10');
    await button(/下一步.*确认设定/).click();
    await button(/确认.*进入/).click();
    if (settings.autoSaveEnabled === false || settings.autoSaveEvery > 1)
      return until(s => s.live.turn === 1 && s.chat.length === 2 && !!s.chat[1][1]);
    return settled(1);
  }
  async function rollback(turn) {
    await button(/回退上一回合/).click();
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
    await composer.waitFor();
    return until(s => s.live.turn === turn && s.chat.length === turn * 2);
  }
  async function close() { release(); await ctx.close(); }
  return { page, button, composer, current, until, settled, deliver, start, rollback, errors, close };
}

async function run(scenario, modes, defaults = modes) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const args = process.argv.slice(2);
    for (const mode of args.length ? args : defaults) {
      assert.ok(modes.includes(mode), '未知场景 ' + mode);
      await scenario(browser, mode);
    }
  } finally { await browser.close(); }
}

module.exports = { openGame, read, run };
