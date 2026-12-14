import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { prepareRust, stageInstaller } from './desktop-release.mjs';

const args = process.argv.slice(2);
const windows = process.platform === 'win32';
const env = process.env;

prepareRust();
if (args[0] === 'build') env.LUNHUI_REQUIRE_PACKS = '1';

if (args[0] !== 'package') {
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
  const result = args[0] === 'test'
    ? spawnSync('cargo', ['test', '--locked', '--release', '--manifest-path', 'src-tauri/Cargo.toml', '--features', 'tauri/custom-protocol'], { stdio: 'inherit' })
    : spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// 与 vite.config.ts 一致，避免在此 Windows 环境下调用 Node 原生递归复制和删除。
function copyAssets(src, dest) {
  mkdirSync(dest);
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dest, entry.name);
    if (entry.isDirectory()) copyAssets(from, to);
    else if (entry.isFile()) copyFileSync(from, to);
    else throw new Error(`不支持的资源类型 ${from}`);
  }
}

function removeStage(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) removeStage(path);
    else unlinkSync(path);
  }
  rmdirSync(dir);
}

// 保持 Cargo 中间产物与可直接分发的 Windows 目录分离。
if (windows && ['build', 'package'].includes(args[0])) {
  const release = resolve(env.CARGO_TARGET_DIR || 'src-tauri/target', 'release');
  const out = resolve('dist-windows');
  // perf:soak 复用 Cargo 缓存，禁止通过单独的 package 命令把测试程序分发出去。
  if (readFileSync(join(release, 'lunhui.exe')).includes('app.zhushen.lunhui.soak')) {
    throw new Error('检测到稳定性测试客户端，请用 npm run desktop:build 重新构建正式版');
  }
  // 整目录替换，避免已移除的资源出现在下一版中。只替换本脚本的标准产物。
  const known = new Set(['轮回乐园.exe', 'WebView2Loader.dll', 'static']);
  if (existsSync(out) && (!lstatSync(out).isDirectory()
      || readdirSync(out).some(name => !known.has(name) || lstatSync(join(out, name)).isSymbolicLink())
      || !existsSync(join(out, '轮回乐园.exe')))) {
    throw new Error(`请将非构建文件移出 ${out} 后重试`);
  }
  const stage = mkdtempSync(resolve('.desktop-stage-'));
  const next = join(stage, 'next');
  const previous = join(stage, 'previous');
  try {
    mkdirSync(next);
    copyFileSync(join(release, 'lunhui.exe'), join(next, '轮回乐园.exe'));
    const loader = join(release, 'WebView2Loader.dll');
    if (existsSync(loader)) copyFileSync(loader, join(next, 'WebView2Loader.dll'));
    copyAssets('dist-desktop-resources', join(next, 'static'));
    if (existsSync(out)) renameSync(out, previous);
    renameSync(next, out);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, out);
    removeStage(stage);
    throw error;
  }
  removeStage(stage);
  console.log(`Windows 便携版已生成，请保留完整目录 ${out}`);
  if (args.includes('--bundles=msi') || args.some((arg, i) => arg === '--bundles' && args[i + 1] === 'msi')) {
    const installer = await stageInstaller({ release });
    console.log(`Windows 安装包已生成 ${installer}`);
  }
}
