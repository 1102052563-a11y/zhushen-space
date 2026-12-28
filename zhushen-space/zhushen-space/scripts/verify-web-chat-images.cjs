'use strict';
// 本机 Chrome 临时上下文。验证 v3 升级、实时对话图片、分页、导出与恢复的事务一致性。
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const { resolve } = require('node:path');

async function exercise() {
  const { db, readWebWindow, readWebSpan, webPatchMessages, webEditMessage, webReplaceMessages,
    loadAll, legacyChat, finishRestore, beginRestore, pendingRestore, cancelRestore } = window.chatImagesTest;
  const checks = [];
  function check(value, label) {
    if (!value) throw Error(label);
    checks.push(label);
  }
  async function rejects(work, label) {
    try { await work(); } catch { checks.push(label); return; }
    throw Error('应阻止 ' + label);
  }
  const result = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const finish = tx => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  const v3 = indexedDB.open('drpg-chat', 3);
  v3.onupgradeneeded = () => {
    const d = v3.result;
    d.createObjectStore('messages', { keyPath: 'id' });
    d.createObjectStore('archive', { keyPath: 'seq', autoIncrement: true });
    d.createObjectStore('restore');
  };
  const first = (await result(v3));
  const old = first.transaction('messages', 'readwrite');
  const oldRow = { id: 1, role: 'user', content: '旧档', inputImages: ['data:image/webp;base64,AQ=='] };
  old.objectStore('messages').put(oldRow);
  await finish(old);
  first.close();
  const database = await db();
  const get = (store, id) => result(database.transaction(store).objectStore(store).get(id));
  const raw = id => get('messages', id);
  const media = id => get('messageImages', id);
  const imageCount = () => result(database.transaction('messageImages').objectStore('messageImages').count());
  const page = await readWebWindow({}, 96);
  check(database.version === 4 && await imageCount() === 0 &&
    (await raw(1)).inputImages[0] === oldRow.inputImages[0] &&
    page.rows[0].inputImages[0] === oldRow.inputImages[0], 'v3 升级不预先搬迁老图');
  const remote = 'https://local.test/remote.webp';
  const photo = 'data:image/png;base64,' + 'ABCD'.repeat(65536);
  const sketch = { anchor: '山谷', prompt: '提示', nsfw: '0', ts: 15 };
  const mixed = { id: 2, role: 'assistant', content: '山谷', images: [{ ...sketch, url: remote }, { ...sketch, url: photo }],
    inputImages: [oldRow.inputImages[0], remote] };
  const fresh = Array.from({ length: 220 }, (_, i) => ({ id: i + 3, role: 'assistant', content: '正文' + i }));
  const ver = await webPatchMessages([{ ...oldRow, content: '首楼已修改' }, mixed, ...fresh], [], page.version);
  const packed = await raw(2);
  const encoded = JSON.stringify(packed);
  check((await imageCount()) === 2 && encoded.length < 800 && !encoded.includes('data:image/') &&
    packed.images[0].url === remote && packed.images[1].prompt === '提示' && packed.inputImages[1] === remote,
  '仅拆出内嵌图，外链与锚点留在原位');
  check(mixed.images[1].url === photo && mixed.inputImages[0] === oldRow.inputImages[0], '写入不污染界面数据');
  const getImage = IDBObjectStore.prototype.get;
  let reads = 0;
  IDBObjectStore.prototype.get = function (...args) {
    if (this.name === 'messageImages') reads++;
    return getImage.apply(this, args);
  };
  let found;
  try {
    await readWebWindow({ expected: ver, query: '不存在', backward: true }, 96);
    const tail = await readWebWindow({}, 96);
    check(reads === 0 && tail.userCount === 1, '整库未命中搜索、统计用户和无图末页均不取图片');
    found = await readWebWindow({ expected: ver, id: 2 }, 1);
  } finally { IDBObjectStore.prototype.get = getImage; }
  const same = r => r.images[0].url === remote && r.images[1].url === photo &&
    r.inputImages[0] === oldRow.inputImages[0] && r.inputImages[1] === remote && !('__webImagesV1' in r);
  check(reads === 1 && same(found.rows[0]), '命中单楼时仅读该楼图片并还原全部位置');
  const edit = await webEditMessage(ver, 2, '山谷改为湖边');
  check(same((await readWebSpan(edit.version, 1, 1))[0]), '单楼编辑保留原图');
  check(same((await loadAll())[1]) && same((await legacyChat()).messages[1]), '全量导出与桌面迁移没有内部引用');
  const next = await webPatchMessages([{ ...mixed, images: [{ ...sketch, url: remote }], inputImages: [] }], [1], edit.version);
  check(await imageCount() === 0 && await raw(1) === undefined, '删楼与改为外链同步回收本楼图片');
  const freshImage = { ...mixed, id: 3 };
  const proto = IDBObjectStore.prototype;
  const original = proto.put;
  let failStore;
  proto.put = function (...args) {
    const req = original.apply(this, args);
    if (this.name === failStore) this.transaction.abort();
    return req;
  };
  try {
    // 最后一条请求入队后再中止，以覆盖已写入了图片的情况。
    failStore = 'restore';
    await rejects(() => webPatchMessages([freshImage], [], next), '写入失败必须拒绝');
    check(await imageCount() === 0 && (await raw(3)).content === '正文0' &&
      (await readWebWindow({ expected: next }, 1)).total === 221, '跨表写入回滚且版本未前进');
  } finally { proto.put = original; }
  await webReplaceMessages([freshImage]);
  check((await imageCount()) === 1 && same((await loadAll())[0]), '整局替换图片与正文一致');
  await beginRestore({ states: {} });
  await rejects(() => finishRestore([{ ...mixed, bad: () => {} }]), '还原事务中数据无法复制');
  check((await pendingRestore()) && same((await loadAll())[0]) && !await media(2), '恢复失败保留旧图和撤销日志');
  await cancelRestore();
  await beginRestore({ states: {} });
  await finishRestore([mixed]);
  check(!(await pendingRestore()) && !await media(3) && same((await loadAll())[0]), '恢复成功清旧图、挂新图并删除撤销日志');
  const broken = database.transaction('messageImages', 'readwrite');
  broken.objectStore('messageImages').delete(2);
  await finish(broken);
  await rejects(() => loadAll(), '缺图阻断导出');
  await rejects(() => readWebWindow({}, 1), '缺图阻断分页读取');
  await webReplaceMessages([]);
  check((await imageCount()) === 0 && !(await loadAll()).length, '清空后无残留');
  return { checks, payloadBytes: photo.length, rawMessageBytes: new TextEncoder().encode(encoded).length };
}

(async () => {
  const bundle = await build({
    // 此处绕过 Vite 直接打包，存档模块所依赖的平台检测仍需网页构建环境。
    define: { 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false, BASE_URL: '/' }) },
    stdin: { resolveDir: resolve(__dirname, '../src/systems'), contents: [
      'export { db, beginRestore, pendingRestore, cancelRestore, finishRestore } from "./webChatStorage";',
      'export { readWebWindow, readWebSpan, webPatchMessages, webEditMessage, webReplaceMessages } from "./webMessageWindow";',
      'export { loadAll, legacyChat } from "./chatDb";',
    ].join('\n') },
    write: false, bundle: true, format: 'iife', globalName: 'chatImagesTest', platform: 'browser',
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://local.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const { checks, payloadBytes, rawMessageBytes } = await page.evaluate(exercise);
    if (errors.length) throw Error(errors.join('\n'));
    console.log('Web chat images OK', checks.length, { payloadBytes, rawMessageBytes }, checks.join('、'));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
