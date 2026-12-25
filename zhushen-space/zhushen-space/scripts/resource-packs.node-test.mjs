import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildResourcePacks, reuseResourcePacks } from './resource-packs.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const output = (out, pack) => join(out, pack.id + '-' + pack.version + '.lhpack');
const cli = fileURLToPath(new URL('resource-packs.mjs', import.meta.url));

function removeFixture(root) {
  for (const name of readdirSync(root)) {
    const file = join(root, name);
    if (lstatSync(file).isDirectory()) removeFixture(file);
    else unlinkSync(file);
  }
  rmdirSync(root);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lunhui-分包-'));
  t.after(() => removeFixture(root));
  const source = join(root, 'public');
  const out = join(root, 'dist-packs');
  const json = join(out, 'resource-packs.json');
  const sig = json + '.sig';
  mkdirSync(join(root, 'src-tauri'));
  writeFileSync(join(root, 'src-tauri/Cargo.toml'), '[package]\r\nname="test"\r\nversion = "0.5.0"\r\n[dependencies]\r\nversion = "9"\r\n');
  writeFileSync(join(root, 'src-tauri/resources.txt'), 'wiki\r\nportraits\r\nbgm\r\n');
  mkdirSync(join(source, 'wiki/百科'), { recursive: true });
  mkdirSync(join(source, 'portraits'));
  mkdirSync(join(source, 'bgm'));
  writeFileSync(join(source, 'wiki/百科/index.html'), '冬季百科'.repeat(4000));
  writeFileSync(join(source, 'wiki/a.css'), 'a{}');
  writeFileSync(join(source, 'portraits/a.webp'), Buffer.from([0, 99, 1]));
  writeFileSync(join(source, 'bgm/manifest.json'), '[]');
  return { root, source, out, json, sig };
}

function published(t) {
  const paths = fixture(t);
  const { root, json, sig } = paths;
  const release = '0.4.9';
  const catalog = buildResourcePacks({ root, release });
  writeFileSync(sig, 'published-signature\n');
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts/pack-sources.json'), JSON.stringify({
    [release]: { catalog: sha(readFileSync(json)), signature: sha(readFileSync(sig)) },
  }));
  return { ...paths, release, catalog };
}

test('桌面补丁原样沿用已发布资源，不改清单、签名、下载版本或旧包', t => {
  const { root, source, out, release, catalog } = published(t);
  const snapshot = () => readdirSync(out).sort().map(name => [name, sha(readFileSync(join(out, name)))]);
  const before = snapshot();
  writeFileSync(join(source, 'wiki/a.css'), 'b{}');
  assert.deepEqual(reuseResourcePacks({ root, release }), catalog);
  assert.deepEqual(snapshot(), before);
  for (const version of ['0.4.8', '0.5.0', '0.10.0', '0.04.9', '../0.4.9']) {
    assert.throws(() => reuseResourcePacks({ root, release: version }), /未登记|必须明确指定/);
  }
});

test('桌面补丁遇到改动、缺件或新增必要分组时停止，绝不自动全量替换', t => {
  const { root, out, json, sig, release, catalog } = published(t);
  const read = () => reuseResourcePacks({ root, release });
  for (const file of [json, sig, output(out, catalog.packs[0])]) {
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes, Buffer.from(' ')]));
    assert.throws(read, /不一致|已修改/);
    unlinkSync(file);
    assert.throws(read);
    assert.equal(existsSync(file), false);
    writeFileSync(file, bytes);
  }
  writeFileSync(join(root, 'src-tauri/resources.txt'), 'wiki\nportraits\nworlddetail\n');
  assert.throws(read, /缺失或与当前客户端不匹配/);
});

test('连续文件区间、逐项双哈希、整包校验、中文路径和原文解压一致', t => {
  const { root, source, out, json } = fixture(t);
  const catalog = buildResourcePacks({ root });
  assert.equal(catalog.schema, 1);
  assert.equal(catalog.release, '0.5.0');
  assert.equal(readFileSync(json, 'utf8'), JSON.stringify(catalog) + '\n');
  assert.deepEqual(catalog.packs.map(p => p.id), ['wiki', 'portraits']);
  assert.deepEqual(catalog.packs[0].files.map(f => f.gzip), [false, true]);
  assert.equal(readdirSync(out).length, 3);
  for (const pack of catalog.packs) {
    const body = readFileSync(output(out, pack));
    assert.equal(body.length, pack.size);
    assert.equal(sha(body), pack.sha256);
    assert.equal(sha(JSON.stringify(pack.files)).slice(0, 16), pack.version);
    let offset = 0;
    for (const file of pack.files) {
      assert.equal(file.offset, offset);
      const stored = body.subarray(offset, offset + file.length);
      assert.equal(sha(stored), file.storedHash);
      const plain = file.gzip ? gunzipSync(stored) : stored;
      assert.equal(sha(plain), file.sha256);
      assert.equal(plain.length, file.size);
      assert.deepEqual(plain, readFileSync(join(source, pack.id, file.path)));
      offset += file.length;
    }
    assert.equal(offset, body.length);
  }
});

test('重建结果稳定，独立清单升级复用未变的包，清单改变后不沿用旧签名', t => {
  const { root, source, out, sig } = fixture(t);
  const initial = buildResourcePacks({ root });
  writeFileSync(sig, 'signature\n');
  assert.deepEqual(buildResourcePacks({ root }), initial);
  assert.equal(readFileSync(sig, 'utf8'), 'signature\n');
  const upgraded = buildResourcePacks({ root, release: '0.5.1' });
  assert.equal(upgraded.release, '0.5.1');
  assert.deepEqual(upgraded.packs, initial.packs);
  assert.equal(existsSync(sig), false);
  // 文件改名，字节未变时也应产生独立版本，防止继续按旧 URL 读取。
  renameSync(join(source, 'portraits/a.webp'), join(source, 'portraits/b.webp'));
  const next = buildResourcePacks({ root });
  assert.deepEqual(next.packs[0], initial.packs[0]);
  assert.equal(next.packs[1].sha256, initial.packs[1].sha256);
  assert.notEqual(next.packs[1].version, initial.packs[1].version);
  assert.equal(existsSync(output(out, initial.packs[1])), false);
  assert.ok(existsSync(output(out, next.packs[1])));
  assert.equal(readdirSync(root).some(n => n.startsWith('.pack-stage-')), false);
});

test('CLI 独立发布从 public 读取音乐文件并在内存生成曲目清单，不修改源目录', t => {
  const { root, source, out, json } = fixture(t);
  mkdirSync(join(source, 'bgm/森林'));
  writeFileSync(join(source, 'bgm/森林/回声.ogg'), 'track');
  const result = spawnSync(process.execPath, [cli, '--release', '1.2.3'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const catalog = JSON.parse(readFileSync(json, 'utf8'));
  assert.equal(catalog.release, '1.2.3');
  const pack = catalog.packs.find(p => p.id === 'bgm');
  const row = pack.files.find(f => f.path === 'manifest.json');
  const stored = readFileSync(output(out, pack)).subarray(row.offset, row.offset + row.length);
  assert.deepEqual(JSON.parse((row.gzip ? gunzipSync(stored) : stored).toString()), [
    { file: '森林/回声.ogg', name: '回声', category: '森林', bytes: 5 },
  ]);
  assert.equal(readFileSync(join(source, 'bgm/manifest.json'), 'utf8'), '[]');
  assert.notEqual(spawnSync(process.execPath, [cli, '--release', '1.2.03'], { cwd: root }).status, 0);
});

test('输出中混有未知文件，或存在同名但内容已变的包时，保留旧文件并拒绝替换', t => {
  const { root, out, json } = fixture(t);
  const previous = buildResourcePacks({ root });
  const text = readFileSync(json, 'utf8');
  const other = join(out, 'wiki-0123456789abcdef.lhpack');
  writeFileSync(other, 'keep');
  assert.throws(() => buildResourcePacks({ root }), /非构建文件/);
  assert.equal(readFileSync(other, 'utf8'), 'keep');
  unlinkSync(other);
  const changed = output(out, previous.packs[0]);
  writeFileSync(changed, 'modified');
  assert.throws(() => buildResourcePacks({ root }), /非构建文件/);
  assert.equal(readFileSync(changed, 'utf8'), 'modified');
  assert.equal(readFileSync(json, 'utf8'), text);
});

test('资源缺失或读到链接时拒绝构建，原有产物不动', t => {
  const { root, source, json, sig } = fixture(t);
  buildResourcePacks({ root });
  writeFileSync(sig, 'signature');
  const old = readFileSync(json, 'utf8');
  const dir = join(source, 'portraits');
  const outside = join(root, 'outside');
  renameSync(dir, outside);
  assert.throws(() => buildResourcePacks({ root }), /ENOENT/);
  symlinkSync(outside, dir, 'junction');
  assert.throws(() => buildResourcePacks({ root }), /链接/);
  unlinkSync(dir);
  mkdirSync(dir);
  linkSync(join(outside, 'a.webp'), join(dir, 'linked.webp'));
  assert.throws(() => buildResourcePacks({ root }), /链接/);
  assert.equal(readFileSync(sig, 'utf8'), 'signature');
  assert.equal(readFileSync(json, 'utf8'), old);
  assert.equal(readdirSync(root).some(n => n.startsWith('.pack-stage-')), false);
});

test('拒绝目录逃逸、Windows 保留名称和重复包名', t => {
  const { root, out } = fixture(t);
  for (const id of ['../wiki', 'wiki/sub', 'wiki\\sub', 'aux', 'COM1', 'nul', 'wiki\nwiki']) {
    writeFileSync(join(root, 'src-tauri/resources.txt'), id);
    assert.throws(() => buildResourcePacks({ root }), /目录名/);
    assert.equal(existsSync(out), false);
  }
});
