import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { difference, inventory } from './content-release.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'content-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = (path, text) => writeFileSync(join(root, path), text);
  mkdirSync(join(root, 'assets'));
  save('index.html', '<!doctype html><html><head></head><body>game</body></html>');
  save('assets/main.js', 'original');
  save('assets/style.css', 'original');
  save('cover.webp', 'photo');
  return { root, save, base: inventory(root) };
}

test('内容包只写入入口和差异文件，并始终以本次安装的内置文件为准', t => {
  const { root, save, base } = setup(t);
  assert.equal(difference(root, base, 1).changes, 0);
  save('assets/main.js', 'first');
  const first = difference(root, base, 1);
  assert.deepEqual(first.paths, ['assets/main.js', 'index.html']);
  assert.deepEqual(difference(root, base, 1).zip, first.zip);
  save('assets/头像 1.png', 'new');
  const second = difference(root, base, 2);
  assert.equal(second.changes, 2);
  const files = unzipSync(second.zip);
  assert.equal(Buffer.from(files['assets/main.js']).toString(), 'first');
  assert.equal(Buffer.from(files['assets/头像 1.png']).toString(), 'new');
  assert.equal(files['cover.webp'], undefined);
  assert.match(Buffer.from(files['index.html']).toString(), /<meta name="lunhui-revision" content="2">/);
  save('assets/main.js', 'original');
  assert(!difference(root, base, 3).paths.includes('assets/main.js'));
});

test('旧安装包跳版时覆盖已移除的脚本和入口，保留适配器，其他基线不添加空文件', t => {
  const { root, save, base } = setup(t);
  const entry = 'assets/twintail-v5.6.53-BW3U5bZi.js';
  const json = 'assets/twintail-v5.6.53-D4arIHC3.json';
  const adapter = 'assets/twintailUpdate-CQKpzpVV.js';
  assert.deepEqual(difference(root, base, 1).paths, ['index.html']);
  const legacy = { ...base, [entry]: 'old', [json]: 'old', [adapter]: 'old' };
  for (const revision of [8, 10]) {
    const patch = difference(root, legacy, revision);
    assert.equal(patch.changes, 2);
    const files = unzipSync(patch.zip);
    assert.equal(Buffer.from(files[entry]).toString().trim(), 'export default null;');
    assert.equal(JSON.parse(Buffer.from(files[json]).toString()), null);
    assert.equal(files[adapter], undefined);
  }
  save(json, 'old script');
  assert.throws(() => difference(root, legacy, 11), /已移除/);
});

test('拒绝非正整数、错误入口以及覆盖原生代码和密钥的内容', t => {
  const { root, save, base } = setup(t);
  for (const revision of [-1, 0, 1.1, 2147483648]) assert.throws(() => difference(root, base, revision));
  save('index.html', '<html>no metadata</html>');
  assert.throws(() => difference(root, base, 1), /入口/);
  for (const file of ['key.p12', 'payload.dex', 'cordova.js', 'native.dll', '.env']) {
    save(file, 'rejected');
    assert.throws(() => inventory(root));
    rmSync(join(root, file));
  }
});
