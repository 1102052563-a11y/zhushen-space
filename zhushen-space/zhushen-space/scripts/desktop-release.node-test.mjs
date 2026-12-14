import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { stageInstaller } from './desktop-release.mjs';

function clean(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) clean(path);
    else unlinkSync(path);
  }
  rmdirSync(dir);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lunhui-安装包-'));
  t.after(() => clean(root));
  const release = join(root, 'release');
  const out = join(root, 'dist-installer');
  mkdirSync(join(root, 'src-tauri'));
  writeFileSync(join(root, 'src-tauri/Cargo.toml'), '[package]\r\nversion = "2.3.4"\r\n[dependencies]\r\nversion = "1"\r\n');
  mkdirSync(join(release, 'bundle/msi'), { recursive: true });
  const source = join(release, 'bundle/msi/轮回乐园_2.3.4_x64_zh-CN.msi');
  writeFileSync(source, 'test fixture');
  return { root, release, out, source };
}

test('按 Cargo 版本生成安装包，模拟签名并验证更新清单', async t => {
  const { root, release, out } = fixture(t);
  const file = await stageInstaller({ root, release });
  assert.equal(file, join(out, 'Lunhui-2.3.4-x64.msi'));
  assert.equal(readFileSync(file, 'utf8'), 'test fixture');
  const calls = [];
  const run = (command, args, options) => {
    calls.push(command);
    if (command === 'powershell.exe') {
      assert.equal(args.at(-1), '2.3.4');
      assert.ok(isAbsolute(args.at(-3)));
      assert.equal(options.stdio, 'ignore');
      writeFileSync(args.at(-3) + '.sig', 'testsig\r\n');
    } else {
      const dir = options.env.LUNHUI_RELEASE_DIR;
      assert.ok(isAbsolute(dir));
      assert.equal(options.env.CARGO_NET_OFFLINE, 'true');
      assert.equal(args.at(-1), 'verify_release_artifact');
      assert.ok(existsSync(join(dir, 'latest.json')));
    }
    return { status: 0, stdout: 'test updates::verify_release_artifact ... ok' };
  };
  await stageInstaller({ root, run });
  assert.deepEqual(calls, ['powershell.exe', 'cargo']);
  const metadata = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
  assert.equal(metadata.version, '2.3.4');
  assert.ok(Date.parse(metadata.pub_date));
  assert.deepEqual(metadata.platforms['windows-x86_64'], {
    url: 'https://github.com/1102052563-a11y/zhushen-space/releases/download/desktop-v2.3.4/Lunhui-2.3.4-x64.msi',
    signature: 'testsig', size: 12, sha256: createHash('sha256').update('test fixture').digest('hex'),
  });
  await stageInstaller({ root, release });
  assert.deepEqual(readdirSync(out), ['Lunhui-2.3.4-x64.msi']);
});

test('拒绝覆盖未知文件，失败时保留原安装包', async t => {
  const { root, release, out } = fixture(t);
  const file = await stageInstaller({ root, release });
  for (const status of [0, 1]) {
    const run = (command, args) => {
      if (command === 'powershell.exe') {
        writeFileSync(args.at(-3) + '.sig', 'demo');
        return { status: 0 };
      }
      return { status, stdout: 'running 0 tests' };
    };
    await assert.rejects(stageInstaller({ root, run }), /校验未通过/);
    assert.deepEqual(readdirSync(out), ['Lunhui-2.3.4-x64.msi']);
    assert.equal(readdirSync(root).some(name => name.startsWith('.desktop-stage-')), false);
  }
  writeFileSync(join(out, 'other.txt'), 'keep');
  await assert.rejects(stageInstaller({ root, release }), /非构建文件/);
  assert.equal(readFileSync(join(out, 'other.txt'), 'utf8'), 'keep');
  assert.equal(readFileSync(file, 'utf8'), 'test fixture');
});

test('签名失败时不回显子进程输出，不遗留半成品', async t => {
  const { root, release, out } = fixture(t);
  await stageInstaller({ root, release });
  const run = (command, args, options) => {
    assert.equal(command, 'powershell.exe');
    assert.equal(options.stdio, 'ignore');
    writeFileSync(args.at(-3) + '.sig', 'partial');
    return { status: 1, stderr: 'sensitive output' };
  };
  await assert.rejects(stageInstaller({ root, run }), error =>
    error.message.includes('签名失败') && !error.message.includes('sensitive output'));
  assert.deepEqual(readdirSync(out), ['Lunhui-2.3.4-x64.msi']);
  assert.equal(readdirSync(root).some(name => name.startsWith('.desktop-stage-')), false);
});
