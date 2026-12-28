'use strict';
// 使用隔离的临时 Chrome 数据库，直接执行项目存储层，不访问用户已有档案。
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const { resolve } = require('node:path');

async function exercise() {
  const { saveDb, legacySlots, webReplaceMessages, readWebWindow, webEditMessage, webPatchMessages } = window.storageTest;
  const checks = [];
  function check(value, label) {
    if (!value) throw new Error(label);
    checks.push(label);
  }
  async function rejects(work, label) {
    try { await work(); } catch { checks.push(label); return; }
    throw new Error('应阻止 ' + label);
  }
  const result = request => new Promise((ok, fail) => {
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(request.error);
  });
  const finish = tx => new Promise((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => fail(tx.error);
  });
  const row = id => ({ id, content: '楼' + id, role: id % 2 ? 'user' : 'assistant', think: '思考' + id });
  const slot = id => ({ id, createdAt: 1, updatedAt: 2, data: { messages: [], stores: { state: id } } });
  const v1 = indexedDB.open('drpg-archive', 1);
  v1.onupgradeneeded = () => v1.result.createObjectStore('slots', { keyPath: 'id' });
  const old = await result(v1);
  const tx = old.transaction('slots', 'readwrite');
  tx.objectStore('slots').put({ id: 'v1', data: { messages: [row(1)], stores: {} } });
  await finish(tx);
  old.close();
  check((await saveDb.get('v1')).data.messages[0].content === '楼1', '保留旧档');
  const archive = await result(indexedDB.open('drpg-archive'));
  const count = () => result(archive.transaction('historyParts').objectStore('historyParts').count());
  const pictures = () => result(archive.transaction('archiveImages').objectStore('archiveImages').count());
  const raw = id => result(archive.transaction('slots').objectStore('slots').get(id));
  const rows = Array.from({ length: 382 }, (_, i) => row(i + 1));
  rows[0].images = [{ url: 'data:image/png;base64,AA==', anchor: '楼1' }];
  const photo = rows[0].images[0].url;
  const other = 'data:image/jpeg;base64,Ag==';
  const remote = 'https://example.invalid/1.png';
  rows[380].inputImages = [photo, other, remote, photo];
  rows[381].images = [{ url: other, anchor: '尾页' }, { url: remote, anchor: '网页' }];
  rows[1].raw = '旧原文';
  rows[2].choices = ['向北', '返航'];
  rows[2].dice = [{ detail: { rolls: [2, 3] } }];
  rows[2].inputImages = [other, photo];
  await webReplaceMessages(rows);
  const page = await readWebWindow({}, 96);
  const undo = 'undo-point';
  const before = await saveDb.planWeb(page.version, false);
  await saveDb.put(slot(undo), before);
  check(await count() === 1 && (await raw(undo)).data.messages.length === 254, '首块与尾部拆分');
  const version = await webPatchMessages([row(383), row(384)], [], page.version, page.rows[0].id);
  await rejects(() => saveDb.planWeb(page.version, false), '旧版本保存');
  const after = await saveDb.planWeb(version, true);
  await Promise.all(['autosave', 'autosnap_1'].map(id => saveDb.put(slot(id), after)));
  check(await count() === 2, '跨块并发提交仅追加一块');
  const parts = await result(archive.transaction('historyParts').objectStore('historyParts').getAll());
  const stored = await raw('autosnap_1');
  const storedInputs = stored.data.messages.at(-4).inputImages;
  check(archive.version === 4 && await pictures() === 2 &&
    storedInputs[0] === parts[0][0].images[0].url && storedInputs[1] === stored.data.undo.messages.at(-1).images[0].url &&
    storedInputs[2] === remote && storedInputs[0] === storedInputs[3] &&
    !JSON.stringify([stored, parts]).includes('data:image/'), '历史块、正文、附件及内嵌回退点共用两张图片');
  await saveDb.del(undo);
  const proto = IDBObjectStore.prototype;
  const get = proto.get, getAll = proto.getAll;
  let images = 0, blocks = 0, calls = 0, interrupt = false;
  const hints = {};
  let saved;
  try {
    proto.getAll = function (...args) {
      const req = getAll.apply(this, args);
      if (this.name === 'historyParts') {
        calls++;
        req.addEventListener('success', () => { blocks += req.result.length; });
      }
      return req;
    };
    proto.get = function (...args) {
      const req = get.apply(this, args);
      if (this.name === 'archiveImages' && ++images === 2 && interrupt) {
        req.addEventListener('success', () => this.transaction.abort(), { once: true });
      }
      return req;
    };
    saved = await saveDb.get('autosnap_1', { restore: hints });
    check(calls === 1 && blocks === 2 && images === 2 && hints.main.count === 256 && hints.undo.count === 128,
      '同源正文与较短回退点只取一次最长前缀，每张图一次');
    calls = blocks = images = 0;
    const all = await saveDb.all();
    const a = all.find(s => s.id === 'autosnap_1').data;
    const b = all.find(s => s.id === 'autosave').data;
    check(calls === 1 && blocks === 2 && images === 2, '两档四段历史共同读取两块和两图');
    a.messages[0].images[0].anchor = '新图';
    a.messages[1].raw = '新原文';
    a.messages[2].choices.pop();
    a.messages[2].dice[0].detail.rolls[0] = 10;
    a.messages[2].inputImages.shift();
    check([a.undo, b, b.undo].every(({ messages: rows }) => rows[0].images[0].anchor === '楼1' &&
      rows[1].raw === '旧原文' && rows[2].choices.length === 2 && rows[2].dice[0].detail.rolls[0] === 2 &&
      rows[2].inputImages[0] === other), '修改正文的骰卡、选项、原文和配图不影响回退点或其他导出槽');
    const stale = {};
    images = 0;
    interrupt = true;
    await rejects(() => saveDb.get('autosnap_1', { restore: stale }), '最后一张配图返回时事务中止');
    check(images === 2 && !Object.keys(stale).length, '中止时不发布可借用的历史来源');
  } finally { proto.get = get; proto.getAll = getAll; }
  const clone = window.structuredClone;
  try {
    window.structuredClone = undefined;
    const legacy = await saveDb.get('autosnap_1');
    legacy.data.messages[2].choices.pop();
    check(legacy.data.undo.messages[2].choices.length === 2, '缺少原生深拷贝时独立还原旧档');
  } finally { window.structuredClone = clone; }
  check(saved.data.messages.at(-4).inputImages.join('|') === rows[380].inputImages.join('|') &&
    saved.data.undo.messages.at(-1).images[0].url === other && saved.data.messages.at(-3).images[1].anchor === '网页',
    '还原附件次序、重复图片和 URL，保留锚点');
  check(saved.data.messages.length === 384 && saved.data.undo.messages.length === 382 &&
    saved.data.messages[0].images[0].url === rows[0].images[0].url && saved.data.undo.messages[1].raw === '旧原文' &&
    !saved.data.history && !saved.data.undo.history, '删除固定回退点后仍可独立还原含图滚动档');
  const migrated = [];
  for await (const item of legacySlots()) migrated.push(item);
  check(migrated.find(s => s.id === 'autosave').data.messages.length === 384, '桌面旧库迁移获得完整档');
  check((await saveDb.all()).find(s => s.id === 'autosnap_1').data.undo.messages.length === 382, '批量导出内嵌历史');
  const packed = await raw('autosnap_1');
  await rejects(() => saveDb.addMany([{ ...packed, id: 'bad' }]), '导入本地引用');
  await rejects(() => saveDb.addMany([slot('other'), slot('v1')]), '整批导入冲突');
  check(!await raw('other'), '冲突时无残留新槽');
  const edit = await webEditMessage(version, 2, '编辑后的楼2');
  const different = await saveDb.planWeb(edit.version, false);
  check(different.body.history.origin !== after.body.history.origin, '编辑旧楼使原前缀失效');
  const original = proto.add;
  let writes = 0;
  try {
    proto.add = function (...args) {
      if (this.name === 'historyParts' && ++writes === 2) throw new DOMException('测试配额', 'QuotaExceededError');
      return original.apply(this, args);
    };
    await rejects(() => saveDb.put(slot('autosave'), different), '中途空间不足回滚');
  } finally { proto.add = original; }
  check(writes === 2 && await count() === 2 && (await saveDb.get('autosave')).data.messages[1].content === '楼2',
    '写入中断后旧档和分块保持不变');
  await saveDb.put(slot('autosave'), different);
  check(await count() === 4 && (await saveDb.get('autosave')).data.messages[1].content === '编辑后的楼2' &&
    (await saveDb.get('autosnap_1')).data.messages[1].content === '楼2', '同楼号不同分支互不影响');
  const branches = await saveDb.all();
  check(branches.find(s => s.id === 'autosave').data.messages[1].content === '编辑后的楼2' &&
    branches.find(s => s.id === 'autosnap_1').data.messages[1].content === '楼2', '批量读取分支时按来源分离同楼号历史');
  const corrupt = archive.transaction('slots', 'readwrite');
  packed.data.undo.messages[0].id = 128;
  corrupt.objectStore('slots').put(packed);
  await finish(corrupt);
  await rejects(() => saveDb.get('autosnap_1'), '较短回退点的尾部与其前缀重复时拒绝读档');
  await saveDb.del('autosnap_1');
  check(await count() === 2, '仅回收没有引用的分块');
  await saveDb.put(slot('autosave'));
  check(await count() === 0, '完整存档覆盖后回收旧块');
  check(await pictures() === 0, '删除最后一个块和槽后回收配图');

  const manual = slot('manual');
  manual.data.messages = [{ ...row(1), inputImages: [photo] }];
  manual.data.undo = { stores: {}, messages: [{ ...row(1), images: [{ url: other }] }] };
  const imported = slot('imported');
  imported.data.messages = [{ ...row(1), inputImages: [photo] }];
  await saveDb.addMany([manual, imported]);
  check(await pictures() === 2 && manual.data.messages[0].inputImages[0] === photo &&
    (await saveDb.get('manual')).data.undo.messages[0].images[0].url === other, '批量导入独立图片及内嵌回退，不改源对象');
  const internal = await raw('manual');
  await rejects(() => saveDb.addMany([{ ...internal, id: 'forged' }]), '拒绝外部存档携带本机图片引用');
  const changed = await saveDb.get('manual');
  changed.name = '新名字';
  await saveDb.put(changed);
  check(await pictures() === 2 && (await saveDb.get('manual')).name === '新名字', '改名后保留配图');
  changed.data.messages[0].inputImages = ['data:image/webp;base64,Aw=='];
  try {
    proto.add = function (...args) {
      if (this.name === 'archiveImages') throw new DOMException('图片配额', 'QuotaExceededError');
      return original.apply(this, args);
    };
    await rejects(() => saveDb.put(changed), '图片空间不足');
  } finally { proto.add = original; }
  check((await saveDb.get('manual')).data.messages[0].inputImages[0] === photo && await pictures() === 2,
    '写图失败后旧数据完整');
  await saveDb.put(changed);
  check(await pictures() === 3 && (await saveDb.get('imported')).data.messages[0].inputImages[0] === photo,
    '覆盖配图后其他槽继续引用原图');
  await saveDb.del('manual');
  check(await pictures() === 1, '清理单槽独占的配图及回退附件');
  const lost = archive.transaction('archiveImages', 'readwrite');
  lost.objectStore('archiveImages').clear();
  await finish(lost);
  await rejects(() => saveDb.get('imported'), '图片缺失时阻止残缺导出');
  await saveDb.del('imported');
  await saveDb.put(slot('bad-block'), different);
  const damaged = archive.transaction('historyParts', 'readwrite');
  damaged.objectStore('historyParts').delete([different.body.history.origin, 0]);
  await finish(damaged);
  await rejects(() => saveDb.get('bad-block'), '缺块时阻止读取残缺对话');
  await rejects(() => saveDb.put(slot('bad-block'), different), '缺块时阻止覆盖旧档');
  archive.close();
  return checks;
}

async function exerciseBranches() {
  const { saveDb, restoreWebSlot, webReplaceMessages, readWebWindow, webEditMessage, webPatchMessages } = window.storageTest;
  const checks = [];
  const check = (ok, msg) => { if (!ok) throw Error(msg); checks.push(msg); };
  const slot = id => ({ id, data: { stores: {}, messages: [] } });
  const read = () => readWebWindow({ countUsers: false }, 96);
  const put = async (id, version, undo = false) => {
    const plan = await saveDb.planWeb(version, undo);
    await saveDb.put(slot(id), plan);
    return plan;
  };
  const restore = async id => {
    const hints = {};
    const { data } = await saveDb.get(id, { restore: hints });
    const undo = data.undo && { id: 'undo-point', value: { id: 'undo-point', data: data.undo } };
    await restoreWebSlot(data, {}, undo, () => false, hints);
    return read();
  };
  const row = i => ({ id: 10 + 3 * i, role: i % 2 ? 'assistant' : 'user', content: '分支楼' + i });
  const source = Array.from({ length: 382 }, (_, i) => row(i));
  const photo = 'data:image/png;base64,YQ==';
  source[1].images = [{ url: photo, anchor: '早期配图' }];
  await webReplaceMessages(source);
  const start = (await read()).version;
  const saved = await put('undo-point', start);
  await put('early', start, true);
  const changed = await webEditMessage(start, row(254).id, '原档独有');
  const later = await webPatchMessages([row(382), row(383)], [], changed.version);
  const original = await put('later', later);
  check(original.start === 128 && original.blocks.length === 1, '改动可变尾部时保留旧块');
  const loaded = await restore('early');
  const raw = await saveDb.get('undo-point', { packed: true });
  check(raw.data.history.count === 128 && raw.data.messages.length === 254, '内嵌回退点恢复为分块存档');
  const first = await put('branch', loaded.version);
  check(first.start === 128 && !first.blocks.length && first.body.history.origin === saved.body.history.origin,
    '读档后首存不重写已封存的历史');
  const edit = await webEditMessage(loaded.version, row(254).id, '新剧情');
  const next = await webPatchMessages([row(382), row(383)], [], edit.version);
  const fork = await put('fork', next);
  check(fork.body.history.origin !== saved.body.history.origin && fork.blocks.length === 2 &&
    (await saveDb.get('fork')).data.messages[254].content === '新剧情' &&
    (await saveDb.get('later')).data.messages[254].content === '原档独有',
    '同楼号跨过块边界仍各自保存不同剧情');
  check((await saveDb.get('fork')).data.messages[1].images[0].url === photo, '分支复制前缀时保留独立配图');
  const reload = await restore('branch');
  const earlyEdit = await webEditMessage(reload.version, row(1).id, '改写开局');
  const revised = await put('revised', earlyEdit.version);
  check(revised.start === 0 && (await saveDb.get('revised')).data.messages[1].content === '改写开局' &&
    (await saveDb.get('early')).data.messages[1].content === row(1).content, '编辑封存楼层使借用的前缀失效');
  const noSource = await restore('branch');
  const pending = await saveDb.planWeb(noSource.version, false);
  for (const id of ['branch', 'later', 'early', 'undo-point']) await saveDb.del(id);
  let rejected = false;
  try { await saveDb.put(slot('stale'), pending); } catch { rejected = true; }
  check(rejected && !await saveDb.get('stale'), '准备后原块被回收时拒绝悬空引用');
  const rebuilt = await put('rebuilt', noSource.version);
  check(rebuilt.start === 0 && rebuilt.blocks.length === 1 &&
    (await saveDb.get('rebuilt')).data.messages[1].images[0].url === photo, '源槽删除后从当前对话独立重建');
  return checks;
}

// 另一个独立 origin 从 v2 分块库升级。两个附件长短与中部采样相同，HTTP 也不能误合并。
async function exerciseLegacyBlocks() {
  const { saveDb, legacySlots } = window.storageTest;
  const read = req => new Promise((ok, fail) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const open = indexedDB.open('drpg-archive', 2);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('slots', { keyPath: 'id' });
    open.result.createObjectStore('historyParts');
    open.result.createObjectStore('historyLinks', { keyPath: 'id' });
  };
  const db = await read(open);
  const tx = db.transaction(['slots', 'historyParts', 'historyLinks'], 'readwrite');
  const a = 'data:image/png;base64,' + 'A'.repeat(128), b = a.slice(0, -1) + 'B';
  const block = Array.from({ length: 128 }, (_, i) => ({ id: i + 1, role: 'assistant', content: String(i) }));
  block[0].images = [{ url: a, anchor: '旧楼' }];
  const tail = [{ id: 129, role: 'user', content: '附件', inputImages: [a, b, a] }];
  const history = { origin: 'old', count: 128 };
  tx.objectStore('historyParts').put(block, ['old', 0]);
  tx.objectStore('historyLinks').put({ id: 'v2', refs: [history] });
  tx.objectStore('slots').put({ id: 'v2', data: { messages: tail, history, stores: {} } });
  await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error); });
  db.close();
  // 最后一块请求已返回、整个只读事务还没确认。此时不能交给迁移消费者，也不能开新版本。
  const getAll = IDBObjectStore.prototype.getAll;
  const transaction = IDBDatabase.prototype.transaction;
  let abort = true, committed = false, yielded = false, rejected = false;
  // 先于应用的 oncomplete 监听，不让同一事件内的微任务抢先观察校验标记。
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    if (tx.objectStoreNames.contains('historyParts')) {
      tx.addEventListener('complete', () => { committed = true; }, { once: true });
    }
    return tx;
  };
  IDBObjectStore.prototype.getAll = function (...args) {
    const request = getAll.apply(this, args);
    if (this.name === 'historyParts') {
      const tx = this.transaction;
      if (abort) request.addEventListener('success', () => tx.abort(), { once: true });
    }
    return request;
  };
  try {
    try { for await (const slot of legacySlots()) yielded = !!slot; } catch { rejected = true; }
    if (yielded || !rejected) throw Error('事务中止后仍返回了旧存档');
    abort = false;
    for await (const slot of legacySlots()) {
      if (!committed || slot.data.messages.length !== 129) throw Error('v2 升级前迁移不完整');
    }
    if (!committed) throw Error('旧库未完整读取');
  } finally {
    IDBDatabase.prototype.transaction = transaction;
    IDBObjectStore.prototype.getAll = getAll;
  }
  const previous = await saveDb.get('v2');
  if (previous.data.messages[0].images[0].url !== a) throw Error('v2 配图丢失');
  await saveDb.put(previous);
  const saved = await saveDb.get('v2');
  const updated = await read(indexedDB.open('drpg-archive'));
  const tables = updated.transaction(['archiveImages', 'historyParts']);
  const [images, blocks] = await Promise.all(['archiveImages', 'historyParts'].map(name => read(tables.objectStore(name).count())));
  if (images !== 2 || blocks !== 0 || saved.data.messages[128].inputImages.join() !== [a, b, a].join()) {
    throw Error('升级或 HTTP 同桶图片还原失败');
  }
  updated.close();
  return ['旧库分块读取中止不提交', 'v2 升级前迁移', '旧块覆盖时保留图片', '同长度同采样图片分别还原'];
}

(async () => {
  const bundle = await build({
    // 此处绕过 Vite 直接打包，存档模块所依赖的平台检测仍需网页构建环境。
    define: { 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false, BASE_URL: '/' }) },
    stdin: { resolveDir: resolve(__dirname, '../src/systems'), contents: [
      'export { saveDb, legacySlots } from "./saveDb";',
      'export { restoreWebSlot } from "./webRestore";',
      'export { webReplaceMessages, readWebWindow, webEditMessage, webPatchMessages } from "./webMessageWindow";',
    ].join('\n') },
    write: false, bundle: true, format: 'iife', globalName: 'storageTest', platform: 'browser',
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
    const page = await ctx.newPage();
    await page.goto('https://local.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const checks = await page.evaluate(exercise);
    await page.goto('https://branches.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    checks.push(...await page.evaluate(exerciseBranches));
    await page.goto('http://legacy.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    checks.push(...await page.evaluate(exerciseLegacyBlocks));
    console.log('Web archive OK', checks.length, checks.join('、'));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
