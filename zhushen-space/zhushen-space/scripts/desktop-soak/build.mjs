import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { prepareRust } from '../desktop-release.mjs';

// 只编译隔离客户端，不启动、不安装，也不替换便携版或安装包。
const seconds = Number(process.argv[2] ?? 600);
const compare = process.argv[3] === 'compare';
const probe = compare ? '' : process.argv[3] ?? '';
if (probe && (!['idle', 'ipc', 'single', 'batch'].includes(probe) || seconds < 35)) {
  throw new Error('独立对照模式为 idle、ipc、single 或 batch，至少需要 35 秒');
}
if (compare && seconds < 140) throw new Error('对照模式至少需要 140 秒');
if (process.platform !== 'win32' || !process.env.LOCALAPPDATA ||
    !Number.isSafeInteger(seconds) || seconds < 10 || seconds > 86_000) {
  throw new Error('请在 Windows 上运行 npm run perf:soak -- <10 到 86000 秒>');
}
prepareRust();
const root = fileURLToPath(new URL('.', import.meta.url));
const project = resolve(root, '../..');
const nonce = randomBytes(8).toString('hex');
const identifier = 'app.zhushen.lunhui.soak' + nonce;
const dir = join(process.env.LOCALAPPDATA, 'LunhuiBuild', 'soak-' + nonce);
// Tauri 会把带盘符的绝对路径解析成 URL，必须交给它相对 src-tauri 的资源目录。
let frontendDist = relative(join(project, 'src-tauri'), join(dir, 'ui'));
if (isAbsolute(frontendDist)) frontendDist = '../.desktop-stage-soak-' + nonce;
if (existsSync(join(process.env.LOCALAPPDATA, identifier))) throw new Error('测试目录已存在');
mkdirSync(resolve(dir, '..'), { recursive: true });
mkdirSync(dir);
await build({
  root, configFile: false, publicDir: false, envFile: false,
  define: {
    __SOAK_ID__: JSON.stringify(identifier), __SOAK_SECONDS__: String(seconds),
    __COMPARE__: String(compare), __PROBE__: JSON.stringify(probe),
  },
  build: { outDir: resolve(project, 'src-tauri', frontendDist), emptyOutDir: false, target: 'es2022' },
});
const result = spawnSync('cargo', [
  'build', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
  '--features', 'tauri/custom-protocol', '--message-format=json-render-diagnostics',
], {
  cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 32 * 1024 * 1024,
  env: { ...process.env, TAURI_CONFIG: JSON.stringify({ identifier, build: { frontendDist } }) },
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error('隔离客户端编译失败');
const artifact = result.stdout.trim().split('\n').map(line => JSON.parse(line))
  .find(item => item.reason === 'compiler-artifact' && item.target.name === 'lunhui' && item.executable);
if (!artifact || !readFileSync(artifact.executable).includes(identifier)) throw new Error('隔离标识校验失败');
const loader = join(project, 'dist-windows', 'WebView2Loader.dll');
if (existsSync(loader)) copyFileSync(loader, join(dir, 'WebView2Loader.dll'));
copyFileSync(artifact.executable, join(dir, 'lunhui-soak.exe'));
writeFileSync(join(dir, 'run.json'), JSON.stringify({ identifier, seconds, compare, probe }));
console.log('测试目录', dir);
console.log('独立数据目录', join(process.env.LOCALAPPDATA, identifier));
