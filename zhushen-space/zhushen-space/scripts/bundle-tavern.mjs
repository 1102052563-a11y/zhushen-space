// node scripts/bundle-tavern.mjs [output-directory] [plugin-id]
// Git archive reads pinned blobs, never the working directory or a user's plugin profile.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const plugins = [
  ['N0VI028', 'JS-Slash-Runner', '4.13.2', 'c73b9b497d46eaa704b95159f20a9c4cea611667'],
  ['zonde306', 'ST-Prompt-Template', '1.17.10.1', '49bc7edb87fa41f2283d5eec31c91a73ce9338dd'],
];
const project = fileURLToPath(new URL('../', import.meta.url));
const upstream = resolve(process.env.LUNHUI_PLUGIN_SOURCES || join(project, '../../../LunHui-Tavern/upstream'));
const out = resolve(process.argv[2] || join(project, 'dist-desktop-resources/plugins'));
const selected = process.argv[3];
if (process.argv.length > 4 || (selected && !plugins.some(([,id]) => id === selected))) throw Error('不支持的内置插件');
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), 'browser-plugins-'));
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8' });
}
function browserFile(file) {
  if (['manifest.json', 'LICENSE', 'settings.html', 'dist/@types.zip'].includes(file)) return true;
  return /^(dist|lib|libs|locales|i18n)\/[\w./@-]+\.(js|mjs|json|css|html|txt|ttf|woff2?|svg|png|webp)$/.test(file);
}
try {
  for (const [owner, id, version, revision] of plugins) {
    if (selected && selected !== id) continue;
    let repo = join(upstream, id);
    if (!existsSync(join(repo, '.git')) || !git(repo, 'rev-parse', '--is-inside-work-tree').trim()) {
      repo = join(stage, id);
      git(stage, 'init', '--quiet', '--bare', id);
      git(repo, 'fetch', '--quiet', '--depth=1', 'https://github.com/' + owner + '/' + id + '.git', revision);
    }
    const manifest = JSON.parse(git(repo, 'show', revision + ':manifest.json'));
    const files = git(repo, 'ls-tree', '-r', '-z', revision).split('\0')
      .filter(line => /^100(644|755) blob /.test(line))
      .map(line => line.split('\t')[1]).filter(browserFile);
    const required = ['manifest.json', 'LICENSE', manifest.js, manifest.css, ...Object.values(manifest.i18n || {})];
    if (manifest.version !== version || !manifest.js || required.some(file => file && !files.includes(file))) {
      throw Error(id + ' 浏览器资源或版本不完整');
    }
    const zip = join(stage, id + '.zip');
    git(repo, 'archive', '--format=zip', '-6', '--output=' + zip, revision, '--', ...files);
    // Git embeds its commit ID in the ZIP comment. The desktop reader uses it for manual updates.
    if (readFileSync(zip).subarray(-40).toString() !== revision) throw Error(id + ' 提交信息缺失');
    renameSync(zip, join(out, id + '.zip'));
    console.log(id, version, revision, files.length + ' 个浏览器文件');
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
