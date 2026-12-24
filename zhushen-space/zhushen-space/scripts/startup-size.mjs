// 按 Vite 构建产物的静态 ESM 依赖计算首个封面所需的 JS。忽略字体、图片、CSS 及异步功能页。
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';

const root = resolve(process.argv[2] ?? 'dist-desktop');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const entry = html.match(/<script\b[^>]*type="module"[^>]*src="([^"]+\.js)"/)?.[1];
if (!entry) throw new Error('请先构建前端。');
const chunks = new Map();
const files = new Set();
const imports = new Map();
function scan(file) {
  if (chunks.has(file)) return;
  const code = readFileSync(file);
  const ast = ts.createSourceFile(file, code.toString(), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const deps = [];
  chunks.set(file, { bytes: code.length, gzip: gzipSync(code).length, deps });
  const pathFor = s => s.startsWith('/') ? join(root, s) : resolve(dirname(file), s);
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const spec = node.moduleSpecifier.text;
      if (spec.endsWith('.js')) deps.push(pathFor(spec));
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const spec = node.arguments[0]?.text;
      if (spec?.endsWith('.js')) imports.set(basename(spec).split('-')[0], pathFor(spec));
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}
function include(file) {
  if (files.has(file)) return;
  if (!file) throw new Error('缺少启动入口，请检查 Vite 的模块名。');
  files.add(file);
  scan(file);
  for (const dep of chunks.get(file).deps) include(dep);
}
include(join(root, entry));
const desktop = process.argv.includes('--desktop') || basename(root) === 'dist-desktop';
// 与 bootstrap.ts 同步。网页也会在 main 之前等待恢复检查，其静态依赖包括图片存储。
const bootstrap = desktop ? ['desktopStorage', 'images', 'wbDb', 'storageLifecycle'] : ['webRestore'];
for (const key of bootstrap) {
  const mod = imports.get(key);
  if (mod) include(mod); // 共享模块可能已经内联
}
include(imports.get('main'));
function measure() {
  let bytes = 0, gzip = 0;
  for (const file of files) { bytes += chunks.get(file).bytes; gzip += chunks.get(file).gzip; }
  return { bytes, gzip, count: files.size };
}
const cover = measure();
const before = Array.from(files).map(f => basename(f));
// 桌面普通启动会在绘制封面后加载音乐和更新入口。单独核算停留封面期间的依赖。
let idleMenu;
if (desktop) {
  include(imports.get('DesktopMenuTools'));
  if (files.has(imports.get('GameRuntime'))) throw new Error('封面提前加载了游戏运行时。');
  idleMenu = measure();
}
if (imports.has('GameRuntime')) include(imports.get('GameRuntime'));
console.log(JSON.stringify({ cover, idleMenu, withRuntime: measure(), before }, null, 2));
