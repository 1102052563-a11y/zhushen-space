import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVersion, missingFiles } from './publish-release.mjs';

test('跳过已完整上传的文件，拒绝不同的文件或未完成的附件', () => {
  const local = new Map([
    ['latest.json', { path: 'dist-installer/latest.json', size: 20, digest: 'sha256:abc' }],
    ['test.msi', { path: 'dist-installer/test.msi', size: 100, digest: 'sha256:def' }],
  ]);
  const manifest = { name: 'latest.json', state: 'uploaded', size: 20, digest: 'sha256:abc' };
  const installer = { name: 'test.msi', state: 'uploaded', size: 100, digest: 'sha256:def' };
  assert.deepEqual(missingFiles(local, [manifest]), ['dist-installer/test.msi']);
  assert.deepEqual(missingFiles(local, [installer, manifest]), []);
  for (const patch of [{ size: 17 }, { state: 'starter' }, { digest: 'sha256:xyz' }, { name: 'unknown' }]) {
    assert.throws(() => missingFiles(local, [{ ...manifest, ...patch }]), /草稿/);
  }
});

test('正式通道按三段数字升版，允许续传草稿，忽略预发布', () => {
  const item = { tag_name: 'desktop-v0.19.0' };
  for (const version of ['0.19.0', '0.9.0', '0.18.999']) {
    assert.throws(() => checkVersion(version, [item]), /版本/);
  }
  checkVersion('0.19.1', [item]);
  checkVersion('1.0.0', [item]);
  checkVersion('0.19.0', [{ ...item, draft: true }, { ...item, prerelease: true }]);
});
