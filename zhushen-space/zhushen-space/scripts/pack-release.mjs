// 只对本次生成的资源清单签名。包内文件和拼接数据的 SHA-256 都在签名覆盖范围内。
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { prepareRust } from './desktop-release.mjs';

if (process.platform !== 'win32') throw new Error('请在 Windows 上签名资源包');
prepareRust();
const folder = resolve('dist-packs');
const name = 'resource-packs.json';
const file = join(folder, name);
if (!lstatSync(folder).isDirectory() || !lstatSync(file).isFile()) throw new Error('资源清单路径异常');
const { release } = JSON.parse(readFileSync(file, 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(release)) throw new Error('资源清单版本无效');
const stage = mkdtempSync(join(process.cwd(), '.pack-stage-'));
const copy = join(stage, name);
try {
  copyFileSync(file, copy);
  const signed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    resolve('scripts/desktop-signer.ps1'), '-Artifact', copy, '-Version', release], { stdio: 'pipe' });
  if (signed.error || signed.status !== 0) throw new Error('资源清单签名失败，请检查当前用户的签名密钥');
  const env = { ...process.env, LUNHUI_PACK_SIGNATURE: copy + '.sig', LUNHUI_PACK_DIR: folder };
  for (const k of Object.keys(env)) if (/^TAURI_SIGNING_PRIVATE_KEY/i.test(k)) delete env[k];
  if (process.argv.includes('--desktop')) env.LUNHUI_VERIFY_EMBEDDED = '1';
  const verified = spawnSync('cargo', ['test', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'tauri/custom-protocol', '--', 'verify_pack_release', '--nocapture'],
    { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (verified.error || verified.status !== 0 || !/verify_pack_release .*\.\.\. ok/m.test(verified.stdout ?? '')) {
    throw new Error('资源包完整性检查或清单验签未通过');
  }
  renameSync(copy + '.sig', file + '.sig');
  console.log('资源包校验和签名已完成', release);
} finally {
  for (const temp of [copy, copy + '.sig']) if (existsSync(temp)) unlinkSync(temp);
  rmdirSync(stage);
}
