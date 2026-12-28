'use strict';
// 运行示例：node scripts/verify-long-context.cjs --rows=1000,10000 --rounds=3 --history=3
// --dist=路径 可切换本地构建，缺少的静态素材从项目 dist 读取。--trace 额外测量逐楼 JSON 序列化，有计时开销。
// 默认沿用平衡模式和最近三楼。显式测试更长或不限历史时，改用原始模式，避免提示词预算再次裁切。
// --legacy-count 模拟没有累计回合数的老档。--require-paging 严格检查已有回合数时只读末页及连续保存时共享历史。
// --rollback 在性能测量结束后读入最早保留的滚动备份，再实际回退一轮。
// --rollback --resend 回退后改发不同的行动，核对新旧分支。--require-reuse 用于不跨块的已有长档。
// --compose-ms=800 测量首次聚焦后停留一段时间再发送的路径，重发仍然立即执行。
// --require-rewarm 在预读过期后聚焦，确认按发送前已补读，提交时不重复读取全部历史。
// --small-memory 将 navigator.deviceMemory 设为 4。--require-prepared 要求发送前已完成单次扫描。
// 仅用新的临时 Chrome 上下文、合成对话和本地模型桩。默认每组独立浏览器上下文。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolve, sep } = require('node:path');
const { chromium } = require('playwright-core');
const origin = 'https://local.test';
const args = process.argv.slice(2);
const arg = (key, fallback) => args.find(a => a.startsWith('--' + key + '='))?.slice(key.length + 3) ?? fallback;
const sizes = arg('rows', '1000,10000').split(',').map(Number);
const rounds = Number(arg('rounds', '3'));
const history = Number(arg('history', '3'));
const mode = history === 3 ? 'balanced' : 'original';
const trace = args.includes('--trace');
const legacyCount = args.includes('--legacy-count');
const requirePaging = args.includes('--require-paging');
const rollback = args.includes('--rollback');
const resend = args.includes('--resend');
const requireReuse = args.includes('--require-reuse');
assert.ok(!resend || rollback, '--resend 需配合 --rollback');
assert.ok(!requireReuse || resend, '--require-reuse 需配合 --resend');
const reopen = args.includes('--reopen');
const direct = args.includes('--direct');
const repeatSearch = args.includes('--repeat-search');
const requireIndex = args.includes('--require-index');
assert.ok(!requireIndex || (repeatSearch && !direct && reopen), '校验索引需指定 --repeat-search 和 --reopen，且不能跳过搜索');
const idleMs = Number(arg('idle-ms', '0'));
assert.ok(Number.isInteger(idleMs) && idleMs >= 0 && idleMs <= 120000);
const composeMs = Number(arg('compose-ms', '0'));
assert.ok(Number.isInteger(composeMs) && composeMs >= 0 && composeMs <= 120000);
const requireRewarm = args.includes('--require-rewarm');
const noCompression = args.includes('--no-compression');
const smallMemory = args.includes('--small-memory');
const requireCompact = args.includes('--require-compact');
const requirePrepared = args.includes('--require-prepared');
const requireSingleScan = requirePrepared || args.includes('--require-single-scan');
if (requireSingleScan) assert.ok(direct && !legacyCount && !requireRewarm && history > 0 && history <= 96 &&
  idleMs + composeMs < 20000 && sizes.every(n => n >= 512 && n <= 10000),
  '单次扫描检查需指定 --direct，使用有回合计数的 512 至 10000 楼纯文字旧档，等待不超过 20 秒');
const holdFocus = args.includes('--hold-focus');
assert.ok(!requireCompact || (requireRewarm && !noCompression && sizes.every(n => n >= 1152 && n <= 10000)),
  '压缩缓存检查需要 --require-rewarm，使用 1152 至 10000 楼纯文字旧档');
if (requireRewarm) assert.ok(direct && !legacyCount && idleMs >= 33000 && composeMs > 0 && sizes.every(n => n >= 1024),
  '过期后预读检查需要有回合计数的长档，以及 --direct --idle-ms=34000 --compose-ms=1100');
const observeScroll = args.includes('--observe-scroll');
const dist = resolve(__dirname, '../dist');
const build = resolve(arg('dist', dist));
const index = resolve(build, 'index.html');
assert.ok(fs.existsSync(index), '找不到网页构建 ' + index);
assert.ok(sizes.every(n => Number.isInteger(n) && n >= 20 && n % 2 === 0), '楼层数应为不小于 20 的偶数');
assert.ok(Number.isInteger(rounds) && rounds > 0 && Number.isInteger(history) && history >= 0);
const round = value => Math.round(value * 10) / 10;
const mib = bytes => round(bytes / 1048576);
const tag = id => 'QHIST' + String(id).padStart(6, '0');

// 在同源空白页建库，再导航至游戏。预填耗时和构造数据的堆空间均不进入启动指标。
async function seed({ count, history, mode, initialTurn }) {
  const api = { id: 'local', enabled: true, name: '离线测试', modelId: 'long-local', temperature: 0.2,
    topP: 1, maxTokens: 4096, baseUrl: location.origin + '/offline/openai/v1', apiKey: 'mock-only' };
  const state = { apiLibrary: [api], apiRoutes: { text: [api.id] }, textStream: false, historyLimit: history, narrativePromptMode: mode,
    forceNarrativeThinking: false, autoSaveEnabled: true, autoSaveEvery: 1 };
  localStorage.setItem('drpg-settings', JSON.stringify({ version: 2, state }));
  localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: { settings: { autoMode: false } } }));
  if (initialTurn != null) localStorage.setItem('drpg-misc', JSON.stringify({ version: 0, state: { turnCount: initialTurn } }));
  const db = await new Promise((ok, fail) => {
    const req = indexedDB.open('drpg-chat', 3);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('messages', { keyPath: 'id' });
      req.result.createObjectStore('archive', { keyPath: 'seq', autoIncrement: true });
      req.result.createObjectStore('restore');
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const places = ['河谷', '渡口', '灯塔', '杉林', '冰湖', '矿道', '雪山', '岩壁'];
  const lines = [
    '一队巡逻兵从坡地另一侧走来，靴底碾过地面上的薄冰。领头人举起提灯，辨认出地图上那枚褪色的蓝色标记，便示意众人放低声音。',
    '“再往前走两里就到旧营地了。”向导指了指东面的石桥。桥头新堆起的土接近半人高，一串断断续续的脚印消失在路边。',
    '你翻开皮革封面的日志，在昨夜记下的路线旁画了一条虚线。远处传来钟声，云层遮住月亮，守夜人把最后一把干柴放到篝火旁。',
    '副队长取出两只空水壶，带着几名新兵沿石阶去接融雪。留下的人拆开行囊，清点绷带、干粮和火石，整理下一段路所需的补给。',
  ];
  let bytes = 0;
  const tx = db.transaction('messages', 'readwrite');
  const store = tx.objectStore('messages');
  for (let id = 1; id <= count; id++) {
    const mark = 'QHIST' + String(id).padStart(6, '0');
    const place = places[Math.floor(id / 2) % places.length];
    const user = id % 2 !== 0;
    const content = mark + ' ' + (user ? '沿' + place + '的小路缓慢前进，检查路上的足迹，记下能安全露营的位置。'
      : '第' + id / 2 + '次巡查，队伍抵达' + place + '。' + (id === 2 ? '鹤羽铜铃留在起点。' : '') +
        Array.from({ length: 8 + id % 5 }, (_, j) => lines[(j + id / 2) % lines.length]).join('\n\n'));
    const row = { id, role: user ? 'user' : 'assistant', content };
    if (!user) {
      row.think = 'HIDDENLOG' + id + ' 仅供界面折叠展示，不随历史发出。';
      if (id % 4 === 0) row.smallSummary = '巡查' + place + '并补充行囊，准备出发。';
      if (id % 6 === 0) row.choices = ['前往渡口', '停下来准备补给', '询问守夜人'];
    }
    bytes += new TextEncoder().encode(JSON.stringify(row)).length;
    store.add(row);
  }
  await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error); });
  db.close();
  localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  return bytes;
}

// 所有时刻均取自同一页面 performance.now()，避免 Playwright 往返耗时计入按键、浏览和请求。
function instrument({ trace, prefix }) {
  if (location.pathname !== '/' || window.top !== window) return;
  const now = () => performance.now();
  const stats = window.__bench = { actions: {}, slots: [], gets: [], reads: [], parts: [], partReads: [], long: [], serial: { n: 0, ms: 0 } };
  const seen = prefix ? new Set() : null;
  if (seen) stats.prefix = { unique: 0, duplicates: 0 };
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) stats.long.push({ start: e.startTime, ms: e.duration });
  }).observe({ type: 'longtask', buffered: true });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (e.target.matches('input[type=search]')) stats.actions.search = now();
    if (e.target.matches('textarea')) {
      stats.actions.send = now();
      stats.serial = { n: 0, ms: 0 };
    }
  }, true);
  window.addEventListener('click', e => {
    if (e.target.closest('button')?.textContent.includes('最新')) stats.actions.latest = now();
  }, true);
  const fetch = window.fetch.bind(window);
  window.fetch = (url, init) => {
    if (String(url).endsWith('/chat/completions')) {
      stats.actions.request = now();
      stats.atRequest = { ...stats.serial };
    }
    return fetch(url, init);
  };
  if (trace) {
    const stringify = JSON.stringify;
    JSON.stringify = function (value, ...rest) {
      if (!value?.role || !value.id || typeof value.content !== 'string') return stringify(value, ...rest);
      const t = now();
      const result = stringify(value, ...rest);
      stats.serial.n++;
      stats.serial.ms += now() - t;
      return result;
    };
  }
  const proto = IDBObjectStore.prototype;
  // Chrome 在同一事件的多个监听之间可能执行微任务。先于应用的 tx.oncomplete
  // 记录完成时刻，避免把事件内触发的 fetch 误判为早于提交。
  const pending = new WeakMap();
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    if (this.name === 'drpg-archive' && tx.mode === 'readwrite') {
      const batch = { parts: [], slots: [] };
      pending.set(tx, batch);
      tx.addEventListener('complete', () => {
        const end = now();
        stats.parts.push(...batch.parts);
        for (const slot of batch.slots) stats.slots.push({ ...slot, end });
      }, { once: true });
    }
    return tx;
  };
  for (const op of ['get', 'getAll', 'getAllRecords', 'getAllKeys', 'openCursor', 'openKeyCursor']) {
    const original = proto[op];
    if (!original) continue;
    proto[op] = function (...args) {
      const start = now();
      const req = original.apply(this, args);
      if (this.transaction.db.name === 'drpg-chat' && this.name === 'messages') {
        const read = { op, start, n: 0, keys: op === 'getAllKeys' || op === 'openKeyCursor' };
        stats.reads.push(read);
        req.addEventListener('success', () => {
          const result = req.result;
          if (seen && !read.keys && !stats.actions.request) {
            for (const row of Array.isArray(result) ? result : [result]) {
              if (row?.id > 0 && row.id <= prefix) {
                if (seen.has(row.id)) stats.prefix.duplicates++;
                seen.add(row.id);
              }
            }
            stats.prefix.unique = seen.size;
          }
          read.n += Array.isArray(result) ? result.length : Number(result != null);
          read.end = now();
        });
      } else if (this.transaction.db.name === 'drpg-archive' && this.name === 'historyParts' && (op === 'get' || op === 'getAll')) {
        req.addEventListener('success', () => {
          const blocks = op === 'get' ? [req.result] : req.result;
          stats.partReads.push({ start, n: blocks.reduce((n, block) => n + (block?.length ?? 0), 0) });
        });
      } else if (op === 'get' && this.transaction.db.name === 'drpg-archive' && this.name === 'slots') {
        req.addEventListener('success', () => {
          const n = req.result?.data?.messages?.length;
          stats.gets.push({ id: args[0], start, end: now(), n });
        });
      }
      return req;
    };
  }
  for (const op of ['put', 'add']) {
    const original = proto[op];
    proto[op] = function (row, ...rest) {
      const tx = this.transaction;
      const start = now();
      const request = original.call(this, row, ...rest);
      const batch = pending.get(tx);
      if (!batch) return request;
      if (this.name === 'historyParts') {
        batch.parts.push({ start, n: row.length, clone: now() - start });
      } else if (this.name === 'slots') {
        const data = row.data;
        const tail = data.messages.length;
        const slot = { id: row.id, n: tail + (data.history?.count ?? 0), tail,
          undoTail: data.undo?.messages?.length ?? 0, turn: row.preview.turn, start, clone: now() - start };
        batch.slots.push(slot);
      }
      return request;
    };
  }
}

async function heap(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  return mib((await cdp.send('Runtime.getHeapUsage')).usedSize);
}

const sum = (items, key = 'n') => items.reduce((total, item) => total + item[key], 0);
function chatReads(reads) {
  return { rows: sum(reads.filter(r => !r.keys)), keys: sum(reads.filter(r => r.keys)), requests: reads.length };
}

// 计时、堆测量结束后在空白同源页检查落盘结果。校验读取不计入游戏的启动、搜索和保存开销。
async function verifyArchive({ last, rollingId, turn, rollback, branch }) {
  const request = req => new Promise((ok, fail) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const chat = await request(indexedDB.open('drpg-chat'));
  const saves = await request(indexedDB.open('drpg-archive'));
  try {
    const live = await request(chat.transaction('messages').objectStore('messages').getAll());
    if (live.length !== last) throw Error('实时消息楼数错误 ' + live.length);
    if (branch && (live.at(-2).content !== branch.action || live.at(-1).content !== branch.answer)) {
      throw Error('重发后未写入新行动或新回复');
    }
    for (const [i, row] of live.entries()) {
      const tag = 'QHIST' + String(i + 1).padStart(6, '0');
      if (row.id !== i + 1 || row.role !== (i % 2 ? 'assistant' : 'user') || !row.content.includes(tag)) {
        throw Error('实时消息缺失或错位 ' + tag);
      }
    }
    const split = saves.objectStoreNames.contains('historyParts');
    const tx = saves.transaction(split ? ['slots', 'historyParts'] : ['slots']);
    const ids = ['undo-point', 'autosave', rollingId];
    if (branch) ids.push(branch.originalId);
    const [undo, fixed, rolling, original] = await Promise.all(ids
      .map(id => request(tx.objectStore('slots').get(id))));
    const seen = new Map();
    const check = (rows, start, label, source = live) => {
      for (const [i, row] of rows.entries()) {
        const expected = source[start + i];
        if (!expected || row.id !== expected.id || row.role !== expected.role ||
            row.content !== expected.content || row.think !== expected.think) {
          throw Error(label + ' 与实时对话不一致，楼号 ' + (start + i + 1));
        }
      }
    };
    function verify(data, n, label, source = live) {
      const { origin, count = 0 } = data.history ?? {};
      if (!Number.isSafeInteger(count) || count < 0 || count % 128 || count + data.messages.length !== n) {
        throw Error(label + ' 历史前缀或总楼数异常');
      }
      if (count) {
        if (!origin || !split) throw Error(label + ' 缺少分块信息');
        if (source === live) seen.set(origin, Math.max(count, seen.get(origin) ?? 0));
      }
      check(data.messages, count, label, source);
      return count;
    }
    const previous = verify(undo.data, last - 2, '本轮回退点');
    const prefix = verify(fixed.data, last, '固定自动档');
    if (verify(rolling.data, last, '滚动备份') !== prefix) throw Error('固定档与滚动档分块长度不符');
    for (const slot of [fixed, rolling]) {
      if (verify(slot.data.undo, last - 2, '内嵌回退点') !== previous) throw Error('内嵌回退点与单独回退点分块长度不符');
      if (slot.preview.turn !== turn || undo.preview.turn !== turn - 1) throw Error('存档累计回合数错误');
    }
    const checks = [];
    function verifyBlocks(origin, count, source, label) {
      if (!count) return;
      const parts = tx.objectStore('historyParts');
      for (let i = 0; i < count / 128; i++) {
        checks.push(request(parts.get([origin, i])).then(rows => {
          if (!Array.isArray(rows) || rows.length !== 128) throw Error('存档缺少完整分块 ' + i);
          check(rows, i * 128, label + '分块 ' + i, source);
        }));
      }
    }
    for (const [origin, count] of seen) verifyBlocks(origin, count, live, '存档');
    const blocks = checks.length;
    if (branch) {
      const old = window.expectedRows;
      check(live.slice(0, -2), 0, '重发前的旧楼', old);
      if (original?.preview.turn !== branch.originalTurn) throw Error('重发覆盖或丢失了原分支的最新滚动备份');
      for (const [data, n] of [[original.data, old.length], [original.data.undo, old.length - 2]]) {
        const count = verify(data, n, '原分支档案', old);
        verifyBlocks(data.history?.origin, count, old, '原分支');
      }
    }
    await Promise.all(checks);
    if (rollback) window.expectedRows = live;
    return { version: saves.version, split, prefix, previous, origins: seen.size, blocks };
  } finally {
    chat.close();
    saves.close();
  }
}

// 操作真实存档界面。用独立的校验页持有加载前的正文副本，读档和回退后逐楼比对。
async function verifyRollback(page, inspector, count, initialTurn) {
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const restore = async (label, n, inspect = true) => {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button(label).click()]);
    await visible(page, n);
    // 重发时在新回退点和实时消息中逐楼核对旧正文，避免此处两次操作之间插入整库读取。
    if (!inspect) return;
    await inspector.evaluate(async length => {
      const read = req => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const db = await read(indexedDB.open('drpg-chat'));
      try {
        const rows = await read(db.transaction('messages').objectStore('messages').getAll());
        if (rows.length !== length) throw Error('读档楼数不符，预期 ' + length + ' 实际 ' + rows.length);
        for (const [i, row] of rows.entries()) {
          const old = window.expectedRows[i];
          if (old.id !== row.id || old.role !== row.role || old.content !== row.content || old.think !== row.think) {
            throw Error('读档后第 ' + (i + 1) + ' 楼正文不一致');
          }
        }
      } finally {
        db.close();
      }
    }, n);
  };
  const offset = Math.max(1, rounds - 14);
  const turn = initialTurn + offset;
  const n = count + offset * 2;
  await page.bringToFront();
  await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
  await button(/🛟.*自动备份|🛟.*快照/).click();
  const row = page.getByText(new RegExp('^回合 ' + turn + ' ')).filter({ visible: true }).locator('../..')
    .filter({ has: page.getByRole('button', { name: '回滚', exact: true }) }).first();
  await row.getByRole('button', { name: '回滚', exact: true }).click();
  await restore('确认', n);
  await button(/回退上一回合/).click();
  await restore('确定', n - 2, !resend);
  assert.equal(await button(/回退上一回合/).isDisabled(), true, '同一回退点不可重复使用');
  console.log('ROLLBACK', JSON.stringify({ count, turn, restoredRows: n, afterUndo: n - 2 }));
  return offset;
}

// 各请求的延迟可重叠，分组之和并非总耗时。保留空槽查询次数，并单列读出过多少楼。
function slotReads(gets) {
  const bySlot = {};
  for (const key of ['undo-point', 'autosave', 'other']) {
    const matched = gets.filter(r => key === 'other' ? !['undo-point', 'autosave'].includes(r.id) : r.id === key);
    if (key === 'other' && !matched.length) continue;
    bySlot[key] = { calls: matched.length, rows: matched.reduce((n, r) => n + (r.n || 0), 0),
      ms: round(matched.reduce((n, r) => n + r.end - r.start, 0)) };
  }
  return bySlot;
}

// 目标内容落在聊天视口内，并再等一帧，以排除尚未完成跳转的占位行。
async function visible(page, id, action, measureStartup = false) {
  const result = await page.waitForFunction(({ id, marker, action, measureStartup }) => {
    const chat = document.getElementById('chat');
    const row = chat?.querySelector('[data-floor="' + id + '"]');
    if (!row?.textContent.includes(marker)) return false;
    const a = chat.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.bottom <= a.top || b.top >= a.bottom) return false;
    return new Promise(resolve => requestAnimationFrame(() => {
      const start = action ? window.__bench.actions[action] : 0;
      // 首屏取可见帧的快照。等待输入框和强制 GC 期间可能已启动空闲预读。
      const reads = measureStartup ? window.__bench.reads.map(({ keys, n }) => ({ keys, n })) : undefined;
      resolve({ elapsed: performance.now() - start, nodes: chat.querySelectorAll('[data-floor]').length, reads });
    }));
  }, { id, marker: tag(id), action, measureStartup });
  const data = await result.jsonValue();
  await result.dispose();
  assert.ok(Number.isFinite(data.elapsed));
  return { ms: round(data.elapsed), rendered: data.nodes, ...(measureStartup ? { startup: chatReads(data.reads) } : {}) };
}

function checkRequest(req, actionId) {
  const body = req.postDataJSON();
  assert.equal(body.model, 'long-local');
  assert.equal(body.stream ?? false, false);
  const rows = body.messages.flatMap(m => [...JSON.stringify(m.content).matchAll(/QHIST(\d{6})/g)]
    .map(hit => ({ id: Number(hit[1]), role: m.role })));
  const first = history ? Math.max(1, actionId - history) : 1;
  const expected = Array.from({ length: actionId - first + 1 }, (_, i) => ({
    id: first + i, role: (first + i) % 2 ? 'user' : 'assistant',
  }));
  assert.deepEqual(rows, expected, '历史楼层、角色和本轮行动须顺序正确且只出现一次');
  assert.ok(!req.postData().includes('HIDDENLOG'), '折叠思考内容不能出现在模型请求里');
  return { history: rows.length - 1, first, actionId, requestKiB: round(req.postDataBuffer().length / 1024) };
}

async function measure(browser, count) {
  const ctx = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block',
    viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  const errors = [], requests = [];
  let branch;
  const prefixLength = Math.floor((count - 128) / 128) * 128;
  await ctx.addInitScript(instrument, { trace, prefix: requireSingleScan ? prefixLength : 0 });
  if (smallMemory) await ctx.addInitScript(() => {
    // 只模拟选择缓存预算的设备信号，不限制 Chrome 实际使用的物理内存。
    Object.defineProperty(navigator, 'deviceMemory', { value: 4 });
  });
  if (noCompression) await ctx.addInitScript(() => {
    Object.defineProperty(window, 'CompressionStream', { value: undefined });
  });
  await ctx.routeWebSocket(/.*/, socket => socket.close());
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin !== origin) return route.abort('blockedbyclient');
    if (u.pathname === '/seed') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    if (req.method() === 'POST' && u.pathname.endsWith('/chat/completions')) {
      const id = branch?.last ?? count + 2 * (requests.length + 1);
      requests.push(req);
      const content = branch?.answer ?? tag(id) + ' 巡查结束，队员们沿小路回到营地。';
      return route.fulfill({ json: { id: 'offline-' + id, model: 'long-local', object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] } });
    }
    if (req.method() === 'GET') {
      const relative = '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
      for (const dir of new Set([build, dist])) {
        const file = resolve(dir, relative);
        if (file.startsWith(dir + sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
      }
    }
    return route.fulfill({ status: 404, body: 'missing' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', e => errors.push(e.message.slice(0, 120)));
  const cdp = await ctx.newCDPSession(page);
  try {
    await page.goto(origin + '/seed');
    // 多出的累计回合模拟此前世界的进度，防止只用本世界用户楼数碰巧通过。
    const initialTurn = count / 2 + (legacyCount ? 0 : 37);
    const seedMiB = mib(await page.evaluate(seed, { count, history, mode, initialTurn: legacyCount ? null : initialTurn }));
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const { startup, ...open } = await visible(page, count, undefined, true);
    const composer = page.getByPlaceholder(/^在此输入你的行动/);
    await composer.waitFor();
    const heapOpenMiB = await heap(cdp);
    const afterOpenHeap = chatReads(await page.evaluate(() => window.__bench.reads));
    if (requirePaging && !legacyCount && count > 256) {
      assert.ok(startup.rows > 0 && startup.rows <= 128, '带回合计数的长档开局只应读取末页，实读 ' + startup.rows + ' 楼');
    }
    const search = page.getByRole('searchbox', { name: '搜索正文或跳到楼层' });
    const latestButton = page.getByRole('button', { name: /最新 ↓/ });
    if (holdFocus) await composer.focus();
    if (idleMs) await page.waitForTimeout(idleMs);
    async function findOld(term) {
      const at = await page.evaluate(() => window.__bench.reads.length);
      await search.fill(term);
      await search.press('Enter');
      const timing = await visible(page, 2, 'search');
      const reads = chatReads(await page.evaluate(offset => window.__bench.reads.slice(offset), at));
      return { ...timing, rows: reads.rows };
    }
    let findFirst, jump, latest, repeat;
    if (!direct) {
      findFirst = await findOld('鹤羽铜铃');
      await search.fill('#' + count / 2);
      await search.press('Enter');
      jump = await visible(page, count / 2, 'search');
      await latestButton.click();
      latest = await visible(page, count, 'latest');
      if (repeatSearch) {
        repeat = await findOld('铜铃留在起点');
        if (requireIndex && count >= 1000) assert.ok(repeat.rows <= 512, '再次搜索应跳过已有索引的无关分块');
        await latestButton.click();
        await visible(page, count, 'latest');
      }
    }
    const heapBrowsedMiB = await heap(cdp);
    const before = await page.evaluate(() => window.__bench);
    console.log('BROWSE', JSON.stringify({ count, seedMiB, open, findFirst, repeat, jump, latest, heapOpenMiB, heapBrowsedMiB,
      startup, afterOpenHeap, browse: chatReads(before.reads), gets: slotReads(before.gets),
      chatReads: before.reads.filter(r => !r.keys).map(r => [r.n, round(r.end - r.start)]),
      maxLongTask: Math.max(0, ...before.long.map(t => t.ms)) }));
    async function sendTurn(i) {
      const id = count + i * 2;
      const oldAction = tag(id - 1) + ' 巡查营地周围的脚印，清点物资。';
      if (holdFocus && i === 1 && !branch)
        assert.ok(await composer.evaluate(el => document.activeElement === el), '等待期间输入框丢失焦点');
      await composer.fill(branch?.action ?? oldAction);
      if (composeMs && i === 1 && !branch) await page.waitForTimeout(composeMs);
      const startGap = await page.locator('#chat').evaluate(el => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
      await composer.press('Enter');
      await page.waitForFunction(n => {
        const slots = window.__bench.slots.filter(s => s.n === n);
        return slots.some(s => s.id === 'autosave') && slots.some(s => s.id.startsWith('autosnap_'));
      }, id);
      const s = await page.evaluate(() => window.__bench);
      const { send, request } = s.actions;
      const writes = s.slots.filter(slot => slot.start >= send);
      const undo = writes.find(slot => slot.id === 'undo-point' && slot.n === id - 2);
      const saved = writes.find(slot => slot.id === 'autosave' && slot.n === id);
      assert.ok(undo && send <= undo.start && undo.end <= request && request <= saved.end, '必须先提交上一回合的回退点');
      const rolling = writes.find(slot => slot.id.startsWith('autosnap_'));
      assert.deepEqual([undo.turn, saved.turn, rolling.turn], [initialTurn + i - 1, initialTurn + i, initialTurn + i],
        '上一回合回退点、自动档和滚动备份的累计回合数');
      assert.equal(requests.length, branch ? rounds + 1 : i);
      const checked = checkRequest(requests.at(-1), id - 1);
      if (branch) {
        const text = requests.at(-1).postData();
        assert.ok(text.includes(branch.action) && !text.includes(oldAction), '重发请求须携带新行动并排除原行动');
        assert.notEqual(rolling.id, branch.originalId, '重发不能覆盖原分支滚动备份');
        assert.equal(writes.filter(slot => slot.id.startsWith('autosnap_')).length, 1, '重发只应多写一个滚动备份');
      }
      const inView = await page.evaluate(async n => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const chat = document.getElementById('chat');
        const a = chat.getBoundingClientRect(), b = chat.querySelector('[data-floor="' + n + '"]')?.getBoundingClientRect();
        return !!b && b.bottom > a.top && b.top < a.bottom;
      }, id);
      if (!observeScroll && Math.abs(startGap) <= 1) {
        assert.ok(inView, '发送前已贴底，追加新回复后应继续显示最新楼层');
      }
      if (!inView) await latestButton.click();
      await visible(page, id, 'send');
      const tasks = s.long.filter(e => e.start >= send && e.start < saved.end);
      const newParts = s.parts.filter(p => p.start >= send);
      const result = { count, i, ...checked, startGap, inView, prepare: round(request - send),
        ...(i === 1 && !branch && composeMs ? { composeMs, readsBeforeSend: chatReads(s.reads.filter(r => r.start < send)) } : {}),
        undoWait: round(undo.start - send), undoWrite: round(undo.end - undo.start), undoClone: round(undo.clone),
        afterUndo: round(request - undo.end), autoSaved: round(saved.end - send), maxLongTask: Math.max(0, ...tasks.map(t => t.ms)),
        chat: chatReads(s.reads.filter(r => r.start >= send)), newBlocks: newParts.length, newPartRows: sum(newParts),
        slotRows: sum(writes, 'tail') + sum(writes, 'undoTail'), partRowsRead: sum(s.partReads.filter(r => r.start >= send)),
        gets: slotReads(s.gets.filter(r => r.start >= send)),
        getBeforeFetch: round(s.gets.filter(r => r.start >= send && r.end <= request).reduce((n, r) => n + r.end - r.start, 0)),
        ...(trace ? { reads: s.reads.filter(r => r.end >= send && r.start < request).map(r => [r.n, round(r.start - send), round(r.end - send)]),
          cloneBlocks: round(sum(newParts, 'clone')), beforeFetchJSON: [s.atRequest.n, round(s.atRequest.ms)], totalJSON: [s.serial.n, round(s.serial.ms)] } : {}) };
      if (requireSingleScan && !branch && i === 1) {
        assert.deepEqual(s.prefix, { unique: prefixLength, duplicates: 0 },
          '首次封存每一楼只读一次，不能漏读或重复扫描正在预读的一批');
        assert.equal(newParts.length, prefixLength / 128);
        assert.equal(before.parts.length + before.slots.length, 0);
        if (requirePrepared) {
          assert.equal(chatReads(before.reads).rows, startup.rows + prefixLength, '首轮发送前应已预读全部可封存的旧楼');
          assert.ok(result.chat.rows <= (count - prefixLength) * 2 + 2, '回退点与自动档只需各读取一次可变尾部');
        }
        console.log('SCAN', JSON.stringify(s.prefix));
      }
      if (requireRewarm && !branch && i === 1) {
        const reread = result.readsBeforeSend.rows - chatReads(before.reads).rows;
        if (noCompression) assert.ok(reread >= 128, '旧浏览器缓存过期后应补读历史');
        if (requireCompact) {
          const prefix = Math.floor((count - 128) / 128) * 128;
          assert.equal(chatReads(before.reads).rows, startup.rows + prefix, '空闲准备应只读一次旧楼');
          assert.equal(reread, 0, '复用压缩缓存时不能再次扫描旧楼');
          assert.ok(result.chat.rows <= (count - prefix) * 2 + 2, '只允许读取回退点与自动档尾部');
          assert.equal(before.parts.length + before.slots.length, 0, '预读不得隐式写入存档');
        }
        assert.ok(result.chat.rows < count, '已预读仍在发送时重扫全部历史');
        assert.equal(newParts.length, Math.floor((count - 128) / 128), '预读不能改变初次封存范围');
      }
      if (branch) return { result, rollingId: rolling.id,
        largestSlotRead: Math.max(0, ...s.gets.filter(r => r.start >= send).map(r => r.n ?? 0)) };
      console.log('SEND', JSON.stringify(result));
    }
    for (let i = 1; i <= rounds; i++) await sendTurn(i);
    assert.deepEqual(errors, []);
    const stats = await page.evaluate(() => window.__bench);
    const totalGets = slotReads(stats.gets);
    const heapEndMiB = await heap(cdp);
    const rollingId = stats.slots.find(slot => slot.n === count + rounds * 2 && slot.id.startsWith('autosnap_')).id;
    const inspector = await ctx.newPage();
    await inspector.goto(origin + '/seed');
    const archive = await inspector.evaluate(verifyArchive, { last: count + rounds * 2, rollingId, turn: initialTurn + rounds, rollback });
    if (requirePaging && count > 256 && history > 0 && history <= 96) {
      assert.ok(archive.prefix > 0 && archive.previous > 0, '长对话和回退点都应使用分块存档');
      assert.ok(stats.slots.every(s => s.tail < 256 && s.undoTail < 256), '连续追加时保存的尾部不应达到 256 楼');
      assert.equal(archive.origins, 1, '连续追加期间应共享同一组历史块');
      assert.equal(sum(stats.parts), archive.prefix, '每个已封存历史块只写一次');
    }
    if (reopen) {
      await page.bringToFront();
      await page.waitForTimeout(550);
      await visible(page, count + rounds * 2, 'send');
      await page.evaluate(() => localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() })));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await visible(page, count + rounds * 2);
      await composer.waitFor();
      await page.getByRole('button', { name: /回退上一回合/ }).first().click({ trial: true });
      const current = await page.evaluate(() => window.__bench);
      const reads = chatReads(current.reads);
      if (requirePaging && count >= 512) {
        assert.ok(reads.rows < 400, '已有分块的对话重新打开时只校验近期内容');
        assert.equal(sum(current.partReads), 0, '重新打开不加载历史块');
      }
      assert.equal(requests.length, rounds, '刷新后不能自动重发行动');
      assert.deepEqual(errors, []);
      console.log('REOPEN', JSON.stringify({ count, reads, partRowsRead: sum(current.partReads) }));
      if (repeatSearch) {
        const again = await findOld('羽铜铃留在起点');
        if (requireIndex && count >= 1000) assert.ok(again.rows <= 512, '刷新后仍应复用持久化索引');
        console.log('REOPEN FIND', JSON.stringify(again));
        await latestButton.click();
        await visible(page, count + rounds * 2, 'latest');
      }
    }
    if (rollback) {
      const offset = await verifyRollback(page, inspector, count, initialTurn);
      assert.equal(requests.length, rounds, '回退时不应重发行动');
      if (resend) {
        const last = count + offset * 2;
        branch = { last, originalId: rollingId, originalTurn: initialTurn + rounds,
          action: tag(last - 1) + ' 改走东岸，寻找失落的铜钥匙。',
          answer: tag(last) + ' 在东岸的白桦树下找到了那把铜钥匙。' };
        const retry = await sendTurn(offset);
        const saved = await inspector.evaluate(verifyArchive, { last, rollingId: retry.rollingId, turn: initialTurn + offset, branch });
        const { result } = retry;
        console.log('RESEND', JSON.stringify({ ...result, archive: saved }));
        if (requireReuse) {
          assert.ok(saved.previous && saved.previous === saved.prefix, '复用测试需要重发前后已封存的块数相同');
          assert.equal(result.newBlocks, 0, '重发不应重写已有历史块');
          assert.equal(result.partRowsRead, 0, '重发不应重新展开存档历史块');
          assert.ok(retry.largestSlotRead < 256, '重发时从存档槽读取的消息应限于末尾，实读 ' + retry.largestSlotRead + ' 楼');
          assert.ok(result.chat.rows <= 512, '重发不应重新读取长对话，实读 ' + result.chat.rows + ' 楼');
        }
        assert.equal(requests.length, rounds + 1, '回退后只允许一条新正文请求');
      }
      assert.deepEqual(errors, []);
    }
    console.log('END', JSON.stringify({ count, heapEndMiB, verified: requests.length, totalGets, archive,
      partRowsWritten: sum(stats.parts), partRowsRead: sum(stats.partReads), totalChatReads: chatReads(stats.reads) }));
  } catch (error) {
    const debug = await page.evaluate(() => ({ actions: window.__bench?.actions, slots: window.__bench?.slots.slice(-4),
      rendered: [...document.querySelectorAll('#chat [data-floor]')].map(el => el.getAttribute('data-floor')),
      ui: document.getElementById('chat')?.innerText.slice(-240) || document.body.innerText.slice(0, 100) })).catch(() => ({}));
    console.error('FAILED', { count, requests: requests.length, errors, ...debug });
    throw error;
  } finally {
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking',
    '--disable-sync', '--no-first-run', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    console.log('LONG CONTEXT', JSON.stringify({ chrome: browser.version(), build: fs.statSync(index).mtime,
      history, mode, rounds, trace, legacyCount, requirePaging, rollback, resend, requireReuse, direct, idleMs, repeatSearch,
      requireCompact, requireSingleScan, requirePrepared, noCompression, smallMemory, holdFocus, time: 'ms', memory: 'JS heap after GC in MiB' }));
    for (const n of sizes) await measure(browser, n);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(String(e.stack || e).slice(0, 1000)); process.exitCode = 1; });
