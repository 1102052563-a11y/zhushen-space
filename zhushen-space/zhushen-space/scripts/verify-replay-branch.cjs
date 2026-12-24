'use strict';
// node scripts/verify-replay-branch.cjs [regen|revar]。两页共用临时资料，切到相同回合、不同内容的存档。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  let requests = 0;
  const { page, start, current, composer, close, errors } = await openGame(browser, {
    keys: ['drpg-misc'], progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    models: ['text'],
    respond() { return ++requests === 1 ? '甲分支序章' : '不应产生的新正文'; },
  });
  try {
    const opening = await start('守桥人');
    const other = await page.context().newPage();
    await other.goto('https://local.test/empty-test');
    // 第一页领取操作后，暂缓个人库事务的完成。仅占用测试页的资料库，不阻止另一页切换对话。
    await page.addInitScript(() => {
      if (window !== top) return;
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (...args) {
        const req = get.apply(this, args);
        if (this.transaction.db.name === 'drpg-wb' && args[0] === 'books') {
          req.addEventListener('success', () => {
            window.__holdLibrary = true;
            const keep = () => { if (window.__holdLibrary) this.getKey('books').onsuccess = keep; };
            keep();
          });
        }
        return req;
      };
    });
    await page.evaluate(mode => {
      const input = '只属于甲分支的行动';
      const value = mode === 'regen' ? '\0turn-regen:1\n' + JSON.stringify({ turn: 2, input })
        : JSON.stringify({ turn: 2, input, user: { content: input }, narrative: '只属于甲分支的正文', drops: [] });
      localStorage.setItem('drpg-pending-' + mode, JSON.stringify({
        __rf: 1, v: value, t: Date.now(), ready: 1, id: 'branch-a',
      }));
    }, mode);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__holdLibrary);
    const next = '乙分支独立序章';
    try {
      const claimed = await other.evaluate(mode => ({
        pending: localStorage.getItem('drpg-pending-' + mode),
        token: localStorage.getItem('drpg-replay-claim'),
      }), mode);
      assert.equal(claimed.pending, null, '第一窗口尚未领取重放记录');
      assert.ok(claimed.token, '第一窗口领取的重放必须可被切档撤销');
      await other.evaluate(async next => {
        // 对齐 clearReplay()。只替换末条正文，保持回合、角色、楼号完全相同。
        for (const key of ['drpg-replay-claim', 'drpg-pending-regen', 'drpg-pending-revar', 'drpg-pending-rollback']) {
          localStorage.removeItem(key);
          sessionStorage.removeItem(key);
        }
        const db = await new Promise((resolve, reject) => {
          const open = indexedDB.open('drpg-chat');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => resolve(open.result);
        });
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction('messages', 'readwrite');
            const store = tx.objectStore('messages');
            const rows = store.getAll();
            rows.onsuccess = () => store.put({ ...rows.result.at(-1), content: next, raw: next });
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
        } finally { db.close(); }
        localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
      }, next);
    } finally {
      await page.evaluate(() => { window.__holdLibrary = false; });
    }
    await page.getByText(/启动期间进度已切换/).first().waitFor();
    await composer.waitFor();
    const result = await current();
    assert.equal(requests, 1, '只允许开局请求，禁止自动发出甲分支行动');
    assert.deepEqual(result.chat, [opening.chat[0], ['assistant', next]]);
    assert.deepEqual(result.live, opening.live);
    assert.deepEqual(result.undo, opening.undo);
    assert.deepEqual(result.rolls, opening.rolls);
    assert.deepEqual(result.auto, opening.auto);
    assert.equal(await composer.inputValue(), '');
    assert.deepEqual(errors, []);
    console.log('REPLAY BRANCH OK', mode, '旧操作已撤销，乙分支回合与对话保持不变');
  } finally { await close(); }
}

run(scenario, ['regen', 'revar']).catch(error => { console.error(error); process.exitCode = 1; });
