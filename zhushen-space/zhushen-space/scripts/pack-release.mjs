// 只对本次生成的资源清单签名。包内文件和拼接数据的 SHA-256 都在签名覆盖范围内。
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { prepareRust } from './desktop-release.mjs';
import { reuseResourcePacks } from './resource-packs.mjs';

if (process.platform !== 'win32') throw new Error('请在 Windows 上签名资源包');
prepareRust();
const folder = resolve('dist-packs');
const name = 'resource-packs.json';
const file = join(folder, name);
if (!lstatSync(folder).isDirectory() || !lstatSync(file).isFile()) throw new Error('资源清单路径异常');
const { release } = JSON.parse(readFileSync(file, 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(release)) throw new Error('资源清单版本无效');
const desktop = process.argv.includes('--desktop');
const reuse = desktop && process.env.LUNHUI_REUSE_PACKS;

function verify(signature) {
  const env = { ...process.env, LUNHUI_PACK_SIGNATURE: signature, LUNHUI_PACK_DIR: folder };
  for (const k of Object.keys(env)) if (/^TAURI_SIGNING_PRIVATE_KEY/i.test(k)) delete env[k];
  // 全量测试要求清单与程序同版。补丁版单独比较实际发行程序中的原始清单字节。
  if (reuse) delete env.LUNHUI_VERIFY_EMBEDDED;
  else if (desktop) env.LUNHUI_VERIFY_EMBEDDED = '1';
  const verified = spawnSync('cargo', ['test', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'tauri/custom-protocol', '--', 'verify_pack_release', '--nocapture'],
    { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (verified.error || verified.status !== 0 || !/verify_pack_release .*\.\.\. ok/m.test(verified.stdout ?? '')) {
    throw new Error('资源包完整性检查或清单验签未通过');
  }
}

if (reuse) {
  reuseResourcePacks({ release: reuse });
  if (!readFileSync(resolve('dist-windows/轮回乐园.exe')).includes(readFileSync(file))) {
    throw Error('当前桌面程序未内嵌指定的原版资源清单');
  }
  verify(file + '.sig');
  console.log('已验证并保留原版资源清单、签名和全部资源包', release);
} else {
  const stage = mkdtempSync(join(process.cwd(), '.pack-stage-'));
  const copy = join(stage, name);
  try {
    copyFileSync(file, copy);
    const signed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      resolve('scripts/desktop-signer.ps1'), '-Artifact', copy, '-Version', release], { stdio: 'pipe' });
    if (signed.error || signed.status !== 0) throw new Error('资源清单签名失败，请检查当前用户的签名密钥');
    verify(copy + '.sig');
    renameSync(copy + '.sig', file + '.sig');
    console.log('资源包校验和签名已完成', release);
  } finally {
    for (const temp of [copy, copy + '.sig']) if (existsSync(temp)) unlinkSync(temp);
    rmdirSync(stage);
  }
}
