import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appVersion } from './app-version.mjs';

// 便携版、安装包与验签共用同一套 Rust 和构建目录，不更改系统 PATH。
export function prepareRust() {
  const env = process.env;
  if (process.platform !== 'win32' || !env.LOCALAPPDATA ||
      spawnSync('cargo', ['-V'], { stdio: 'ignore' }).error?.code !== 'ENOENT') return;
  const tools = join(env.LOCALAPPDATA, 'LunhuiBuild');
  const bin = join(tools, 'cargo', 'bin');
  if (existsSync(join(bin, 'cargo.exe'))) {
    env.CARGO_HOME = join(tools, 'cargo');
    env.RUSTUP_HOME = join(tools, 'rust-home');
    env.CARGO_TARGET_DIR ??= join(tools, 'windows');
    env.PATH = [bin, join(tools, 'mingw64', 'bin'), env.PATH].join(delimiter);
  }
}

function checkOutput(out, name) {
  const info = lstatSync(out, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory()) throw new Error(`安装包目录异常 ${out}`);
  const allowed = new Set([name, name + '.sig', 'latest.json']);
  const files = readdirSync(out);
  if ((files.length && !files.includes(name)) ||
      files.some(file => !allowed.has(file) || !lstatSync(join(out, file)).isFile())) {
    throw new Error(`请先将其他版本或非构建文件移出 ${out}`);
  }
}

async function signAndVerify(root, dir, artifact, name, version, run) {
  // 只允许签名脚本接触签名凭据。即使它失败也不回显其输出。
  const signer = run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-File', join(root, 'scripts/desktop-signer.ps1'),
    '-Artifact', artifact, '-Version', version,
  ], { cwd: root, stdio: 'ignore', windowsHide: true });
  if (signer.error || signer.status !== 0) throw new Error('安装包签名失败，请检查当前账户的签名密钥');
  const sigPath = artifact + '.sig';
  if (!lstatSync(sigPath).isFile()) throw new Error('签名文件异常');
  const signature = readFileSync(sigPath, 'utf8').trim();
  if (!signature) throw new Error('签名文件为空');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(artifact)) hash.update(chunk);
  const url = `https://github.com/1102052563-a11y/zhushen-space/releases/download/desktop-v${version}/${name}`;
  const manifest = {
    version,
    notes: '整合开场与续玩、装备图鉴与阶位特效、参谋、合成和剧情检定。改进联机交易、NPC 日记与私信、MVU 结算和剧情恢复。新增女性人形 NPC 私密档案（不限制年龄），合并 96 项资料，首次生成一次提交完整档案，支持编辑和锁定。此次含原生存储更新，请先备份存档，再覆盖安装。',
    pub_date: new Date().toISOString(),
    platforms: {
      'windows-x86_64': { url, signature, size: lstatSync(artifact).size, sha256: hash.digest('hex') },
    },
  };
  writeFileSync(join(dir, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  const env = { ...process.env, LUNHUI_RELEASE_DIR: dir, CARGO_NET_OFFLINE: 'true' };
  for (const key of Object.keys(env)) if (/^TAURI_SIGNING_PRIVATE_KEY/i.test(key)) delete env[key];
  const verify = run('cargo', [
    'test', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'tauri/custom-protocol', '--', 'verify_release_artifact',
  ], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  // cargo test 的过滤器匹配不到测试也会返回 0。
  if (verify.error || verify.status !== 0 || !/verify_release_artifact .*\.\.\. ok/m.test(verify.stdout ?? '')) {
    throw new Error('安装包校验未通过或未执行 verify_release_artifact，已取消生成更新清单');
  }
}

// 未签名构建只保留新 MSI，防止旧清单和旧签名被误用。验签失败保留原目录。
export async function stageInstaller({ root = process.cwd(), release, run = spawnSync } = {}) {
  root = resolve(root);
  const version = appVersion(root);
  const name = `Lunhui-${version}-x64.msi`;
  const out = join(root, 'dist-installer');
  checkOutput(out, name);
  const src = release
    ? join(release, 'bundle/msi', `轮回乐园_${version}_x64_zh-CN.msi`)
    : join(out, name);
  const info = lstatSync(src);
  if (!info.isFile() || !info.size) throw new Error(`安装包异常 ${src}`);
  const stage = mkdtempSync(join(root, '.desktop-stage-'));
  const next = join(stage, 'next');
  const previous = join(stage, 'previous');
  const artifact = join(next, name);
  try {
    mkdirSync(next);
    copyFileSync(src, artifact, constants.COPYFILE_EXCL);
    if (lstatSync(artifact).size !== info.size) throw new Error('安装包复制不完整');
    if (!release) await signAndVerify(root, next, artifact, name, version, run);
    checkOutput(out, name);
    if (existsSync(out)) renameSync(out, previous);
    try {
      renameSync(next, out);
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, out);
      throw error;
    }
    if (existsSync(previous)) {
      for (const file of readdirSync(previous)) unlinkSync(join(previous, file));
      rmdirSync(previous);
    }
  } finally {
    if (existsSync(next)) {
      for (const file of readdirSync(next)) unlinkSync(join(next, file));
      rmdirSync(next);
    }
    if (!existsSync(previous)) rmdirSync(stage);
  }
  return join(out, name);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.platform !== 'win32') throw new Error('请在 Windows 上生成更新包');
  prepareRust();
  const artifact = await stageInstaller();
  console.log(`安装包签名、更新清单与本地验签已完成 ${artifact}`);
}
