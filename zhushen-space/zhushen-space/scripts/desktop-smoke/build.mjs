// 复用桌面构建产物和 Rust 编译缓存。测试入口、测试库和程序仅存在于随机的独立目录中。
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { prepareRust } from '../desktop-release.mjs';

if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) throw Error('需要 Windows、Node.js 24 和桌面开发环境');
prepareRust();
const root = fileURLToPath(new URL('../..', import.meta.url));
const base = join(root, 'dist-desktop');
const html = readFileSync(join(base, 'index.html'), 'utf8');
const tag = html.match(/<script type="module"[^>]*src="(\/assets\/index-[\w-]+\.js)"[^>]*><\/script>/);
if (!tag || !existsSync(join(base, tag[1]))) throw Error('请先构建桌面前端');
const nonce = randomBytes(8).toString('hex');
const identifier = 'app.zhushen.lunhui.soak' + nonce;
const profile = join(process.env.LOCALAPPDATA, identifier);
const dir = join(process.env.LOCALAPPDATA, 'LunhuiBuild', 'ui-' + nonce);
const ui = join(dir, 'ui');
const frontendDist = relative(join(root, 'src-tauri'), ui);
if (isAbsolute(frontendDist) || existsSync(profile) || existsSync(dir)) throw Error('无法建立独立测试工作区');
mkdirSync(dir, { recursive: true });
console.log('测试目录', dir);
await build({
  root, configFile: false, publicDir: false, envFile: false,
  define: { __SMOKE_ID__: JSON.stringify(identifier), __ENTRY__: JSON.stringify(tag[1]) },
  build: { outDir: ui, emptyOutDir: false, target: 'es2022',
    lib: { entry: join(root, 'scripts/desktop-smoke/run.js'), formats: ['es'], fileName: () => 'run.js' } },
});
mkdirSync(join(ui, 'assets'));
for (const file of readdirSync(join(base, 'assets'))) {
  writeFileSync(join(ui, 'assets', file), readFileSync(join(base, 'assets', file)));
}
writeFileSync(join(ui, 'index.html'), html.replace(tag[0], '<script type="module" src="/run.js"></script>'));
const config = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const windows = [{ ...config.app.windows[0], title: '隔离回归检查', visible: false, skipTaskbar: true, focus: false }];
console.log('桌面脚本已复制，开始编译独立客户端');
const built = spawnSync('cargo', [
  'build', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
  '--features', 'tauri/custom-protocol', '--message-format=json-render-diagnostics',
], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  env: { ...process.env, TAURI_CONFIG: JSON.stringify({ identifier, build: { frontendDist }, app: { windows } }) },
});
if (built.error) throw built.error;
if (built.status) throw Error('隔离客户端编译失败');
const artifact = built.stdout.trim().split('\n').map(line => JSON.parse(line))
  .find(item => item.reason === 'compiler-artifact' && item.target.name === 'lunhui' && item.executable);
if (!artifact || !readFileSync(artifact.executable).includes(identifier) || existsSync(profile))
  throw Error('独立标识或数据目录检查失败');
const exe = join(dir, 'test-ui.exe');
copyFileSync(artifact.executable, exe);
const loader = join(root, 'dist-windows/WebView2Loader.dll');
if (existsSync(loader)) copyFileSync(loader, join(dir, 'WebView2Loader.dll'));
const result = spawnSync(exe, [], { cwd: dir, windowsHide: true, timeout: 90000, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw Error('测试窗口异常退出');
const db = new DatabaseSync(join(profile, 'game.sqlite3'), { readOnly: true });
try {
  const row = db.prepare("SELECT meta FROM slots WHERE id = 'test-report'").get();
  if (!row) throw Error('未取得桌面测试结果');
  const report = JSON.parse(row.meta).preview;
  const total = db.prepare('SELECT count(*) AS n FROM messages').get().n;
  console.log(JSON.stringify(report));
  if (!report.passed || total !== 0) throw Error('桌面界面或 SQLite 恢复检查失败');
} finally { db.close(); }
