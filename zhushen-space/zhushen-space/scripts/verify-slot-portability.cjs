'use strict';
// ZS_TEST_BUNDLE 指向当前网页，ZS_V3_BUNDLE 指向未升级存档库的上一版网页。均使用新建的隔离浏览器上下文。
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { readFile } = require('node:fs/promises');

function loadGame(bundle) {
  if (bundle) process.env.ZS_TEST_BUNDLE = bundle;
  else delete process.env.ZS_TEST_BUNDLE;
  const path = require.resolve('./verify-domain-common.cjs');
  delete require.cache[path];
  const { openGame, read } = require(path);
  return browser => openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    respond: () => '海风吹过港湾。',
  });
}

const openPanel = page => page.locator('header').getByRole('button', { name: /存档/ }).first().click();
const manual = (page, name) => page.getByText(name, { exact: typeof name === 'string' }).first()
  .locator('xpath=ancestor::*[.//button[normalize-space(.)="读取"]][1]');

async function profile(game, version) {
  const { page, button } = game;
  // 40 个各含 512 KiB 附件的槽。记录真实存档面板的只读事务，从开始到 complete。
  await page.evaluate(version => new Promise((resolve, reject) => {
    const req = indexedDB.open('drpg-archive');
    req.onsuccess = () => {
      const db = req.result;
      if (db.version !== version) return reject(Error('存档版本不符 ' + db.version));
      const tx = db.transaction('slots', 'readwrite');
      const payload = 'x'.repeat(512 * 1024);
      for (let i = 0; i < 40; i++) {
        const id = (i < 16 ? 'slot_' : i < 26 ? 'autosnap_' : 'branch_') + 'fixture_' + i;
        tx.objectStore('slots').put({
          id, name: '测量存档' + i, createdAt: i, updatedAt: i, appVersion: '测试', tipMsgId: 100,
          preview: { playerName: '夜航员', location: '北港', lastText: '归来', turn: i },
          data: { messages: [], stores: {}, images: { player: payload } },
          ...(i >= 26 && { branch: { origin: 'manual', parentMsgId: i, pinned: true } }),
        });
      }
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  }), version);
  await page.evaluate(() => {
    const traces = window.slotTraces = [];
    const active = new WeakMap();
    const db = IDBDatabase.prototype, store = IDBObjectStore.prototype;
    const transaction = db.transaction, get = store.get, cursor = store.openCursor;
    db.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (this.name === 'drpg-archive' && tx.mode === 'readonly' && tx.objectStoreNames.length === 1 &&
          tx.objectStoreNames.contains('slots')) {
        const entry = { reads: 0, bytes: 0, ms: 0 };
        active.set(tx, entry);
        const start = performance.now();
        tx.addEventListener('complete', () => { entry.ms = performance.now() - start; traces.push(entry); });
      }
      return tx;
    };
    const watch = (target, req, isCursor) => {
      const entry = active.get(target.transaction);
      if (entry) req.addEventListener('success', () => {
        const value = isCursor ? req.result?.value : req.result;
        if (value) {
          entry.reads++;
          if (value.id.includes('fixture_')) entry.bytes += value.data.images.player.length;
        }
      });
      return req;
    };
    store.get = function (...args) { return watch(this, get.apply(this, args), false); };
    store.openCursor = function (...args) { return watch(this, cursor.apply(this, args), true); };
  });
  for (let i = 0; i < 5; i++) {
    await openPanel(page);
    await page.getByText('测量存档0', { exact: true }).waitFor();
    assert.equal(await page.getByText(/^测量存档\d+$/).count(), version === 3 ? 16 : 30);
    await button('关闭存档管理').click();
  }
  const traces = await page.evaluate(() => window.slotTraces);
  assert.equal(traces.length, 5);
  for (const entry of traces) {
    assert.equal(entry.bytes, version === 3 ? 20 * 1024 * 1024 : 0);
    if (version === 4) assert.equal(entry.reads, 0);
  }
  console.log('PANEL v' + version, JSON.stringify({ reads: traces.map(t => t.reads), fixtureMiB: traces[0].bytes / 1048576,
    medianMs: traces.map(t => t.ms).sort((a, b) => a - b)[2] }));
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('drpg-archive');
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('slots', 'readwrite');
      for (let i = 0; i < 40; i++) {
        tx.objectStore('slots').delete((i < 16 ? 'slot_' : i < 26 ? 'autosnap_' : 'branch_') + 'fixture_' + i);
      }
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  }));
}

async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'),
    manual(page, name).getByRole('button', { name: '导出', exact: true }).click()]);
  return JSON.parse(await readFile(await file.path(), 'utf8'));
}

async function exported(game) {
  const { page, composer, start, until, button } = game;
  await start('夜航员');
  await profile(game, 4);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('drpg-chat');
    req.onsuccess = () => {
      const tx = req.result.transaction(['messages', 'restore', 'archive'], 'readwrite');
      tx.objectStore('messages').clear();
      for (let id = 1; id <= 300; id++) tx.objectStore('messages').put({
        id, role: id % 2 ? 'user' : 'assistant', content: '北港记录' + id,
        ...([1, 299].includes(id) && { inputImages: ['data:image/png;base64,AQ=='] }),
        ...([2, 300].includes(id) && { images: [{ url: 'data:image/png;base64,Ag==', anchor: '', prompt: '海景' }] }),
      });
      tx.objectStore('restore').delete('message-state');
      tx.objectStore('archive').put({ seq: 1, content: '旧海域', role: 'assistant' });
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await page.reload();
  await button('返回当前对话').click();
  await button('载入全部').waitFor();
  await composer.fill('向北航行');
  await composer.press('Enter');
  await until(s => s.chat.length === 302 && s.undo && s.live.turn === s.auto?.turn);
  await button('载入全部').waitFor();
  await openPanel(page);
  await button('+ 新建存档').click();
  await page.getByText(/已新建存档/).waitFor();
  const first = await download(page, /^存档 \d/);
  assert.equal(first.data.messages.length, 302);
  assert.equal(first.data.undo.messages.length, 300);
  assert.equal(first.data.narrativeArchive[0].content, '旧海域');
  for (const rows of [first.data.messages, first.data.undo.messages]) {
    for (const i of [0, 298]) assert.equal(rows[i].inputImages[0], 'data:image/png;base64,AQ==');
    for (const i of [1, 299]) assert.equal(rows[i].images[0].url, 'data:image/png;base64,Ag==');
  }
  assert.ok(!JSON.stringify(first).includes('lunhui-archive-image:'));
  await button('关闭存档管理').click();
  return first;
}

async function imported(game, slot, version) {
  const { page, composer, button } = game;
  await game.start('导入端');
  await profile(game, version);
  await openPanel(page);
  await page.locator('input[type=file][accept=".json"]').first().setInputFiles({
    name: '迁移.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(slot)),
  });
  await page.getByText(/已导入存档/).waitFor();
  const check = await download(page, slot.name);
  const expectedData = structuredClone(slot.data);
  const point = JSON.parse(expectedData.undo.stores.__turnPointV1);
  assert.ok(point.id && Number.isSafeInteger(point.before) && Array.isArray(point.missing));
  // 旧端仅转存自己认识的业务键。新版必须原样保留回退凭据，所有版本逐项比对实际进度。
  if (version === 3) delete expectedData.undo.stores.__turnPointV1;
  assert.deepEqual(check.data, expectedData);
  assert.deepEqual(check.preview, slot.preview);
  await manual(page, slot.name).getByRole('button', { name: '读取', exact: true }).click();
  const reload = async label => {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button(label).click()]);
    await composer.waitFor();
  };
  await reload('确认读取');
  for (const expected of [slot.data.messages, slot.data.undo.messages]) {
    const contents = await page.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('drpg-chat');
      req.onsuccess = () => {
        const tx = req.result.transaction(['messages', 'messageImages', 'archive']);
        const rows = tx.objectStore('messages').getAll();
        const archive = tx.objectStore('archive').getAll();
        const attachments = [1, 2, 299, 300].map(id => tx.objectStore('messageImages').get(id));
        tx.oncomplete = () => { req.result.close(); resolve({ rows: rows.result, archive: archive.result, images: attachments.map(a => a.result) }); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    assert.deepEqual(contents.rows.map(row => [row.id, row.role, row.content]), expected.map(row => [row.id, row.role, row.content]));
    assert.equal(contents.archive[0].content, '旧海域');
    assert.deepEqual(contents.images.map(attachments => attachments[0][2]),
      ['AQ==', 'Ag==', 'AQ==', 'Ag=='].map(data => 'data:image/png;base64,' + data));
    if (expected === slot.data.messages) { await button(/回退上一回合/).click(); await reload('确定'); }
  }
}

(async () => {
  assert.ok(process.env.ZS_V3_BUNDLE, '需指定独立的 ZS_V3_BUNDLE 上版网页目录');
  const current = loadGame(process.env.ZS_TEST_BUNDLE), previous = loadGame(process.env.ZS_V3_BUNDLE);
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const writer = await current(browser);
    let slot;
    try { slot = await exported(writer); assert.deepEqual(writer.errors, []); }
    finally { await writer.close(); }
    for (const version of [4, 3]) {
      const reader = await (version === 4 ? current : previous)(browser);
      try { await imported(reader, slot, version); assert.deepEqual(reader.errors, []); }
      finally { await reader.close(); }
      console.log('PORTABLE v4 → v' + version + ' OK');
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(String(error).slice(0, 640), error.stack?.split('\n').slice(-4)); process.exitCode = 1; });
