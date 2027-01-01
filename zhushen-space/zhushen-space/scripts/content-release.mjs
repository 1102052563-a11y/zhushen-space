// 签名覆盖外壳、平台、递增序号和 ZIP 的 SHA-256。ZIP 始终相对安装包生成，允许跳版。
import { createHash, createPublicKey, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';
import { appVersion } from './app-version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = resolve(root, '../..');
const repo = '1102052563-a11y/zhushen-space';
const platforms = ['windows', 'android'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => readFileSync(path, 'utf8').trim();
const json = path => JSON.parse(read(path));
const put = (path, doc) => writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
const run = (exe, args, opts) => execFileSync(exe, args, { cwd: root, encoding: 'utf8', ...opts })?.trim();
const git = (...args) => run('git', ['-c', 'safe.directory=' + repoRoot.replaceAll('\\', '/'), '-C', repoRoot, ...args]);
const localCli = join(process.env.LOCALAPPDATA ?? '', 'LunhuiBuild/aux-tools/gh_2.108.0_windows_amd64/bin/gh.exe');
const gh = process.platform === 'win32' && process.env.LOCALAPPDATA && existsSync(localCli) ? localCli : 'gh';
const release = (...args) => run(gh, ['release', ...args, '--repo', repo]);
const asset = (shell, revision, platform) => 'Lunhui-' + shell + '-r' + revision + '-' + platform + '.zip';

function assertRevision(revision) {
  if (!Number.isSafeInteger(revision) || revision < 1 || revision > 2147483647) throw Error('内容序号必须是正整数');
}

export function inventory(dir) {
  const files = Object.create(null);
  const found = new Set();
  function scan(folder, prefix) {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const key = prefix + name;
      const stat = lstatSync(path);
      if (/^[.]|[\\/:*?"<>|%#\u0000-\u001f]|[. ]$/.test(name) || found.has(key.toLowerCase())
          || key.length > 1024 || key.split('/').length > 32
          || !stat.isFile() && !stat.isDirectory()) throw Error('文件名不安全或重复 ' + key);
      found.add(key.toLowerCase());
      if (stat.isDirectory()) scan(path, key + '/');
      else {
        if (!/\.(?:js|mjs|css|html|json|webmanifest|md|txt|zip|png|jpg|jpeg|webp|avif|ico|svg|woff2?|ttf|otf|wav|ogg|mp3|mp4|webm|wasm)$/i.test(name)
            || /^(?:cordova|capacitor\.|_capacitor_|native-bridge\.js)/i.test(key)) throw Error('不支持的内容文件 ' + key);
        files[key] = sha(readFileSync(path));
      }
    }
  }
  scan(dir, '');
  if (!files['index.html']) throw Error('没有 index.html');
  return files;
}

export function difference(dir, baseline, revision) {
  assertRevision(revision);
  const now = inventory(dir);
  const data = Object.create(null);
  let size = 0;
  let changes = 0;
  // 0.19.5 的旧安装包仍有脚本和 URL 模块。两端都会从安装包补回未覆盖的文件。
  // 每次跳版都要屏蔽这两个路径，不改动安装基线或玩家的脚本库。
  for (const [name, empty] of [
    ['assets/twintail-v5.6.53-BW3U5bZi.js', 'export default null;\n'],
    ['assets/twintail-v5.6.53-D4arIHC3.json', 'null\n'],
  ]) {
    if (now[name]) throw Error('构建产物不应包含已移除的内置双马尾脚本 ' + name);
    if (!Object.hasOwn(baseline, name)) continue;
    data[name] = Buffer.from(empty);
    size += data[name].length;
    changes++;
  }
  for (const [name, digest] of Object.entries(now)) {
    if (name !== 'index.html' && baseline[name] === digest) continue;
    if (baseline[name] !== digest) changes++;
    let bytes = readFileSync(join(dir, name));
    if (name === 'index.html') {
      const html = bytes.toString('utf8');
      if (!html.includes('<head>') || html.includes('lunhui-revision')) throw Error('内容入口必须由原始构建生成');
      bytes = Buffer.from(html.replace('<head>', '<head>\n    <meta name="lunhui-revision" content="' + revision + '">'));
    }
    size += bytes.length;
    if (size > 192 * 1024 ** 2 || Object.keys(data).length >= 4096) throw Error('内容过大，请更新安装包');
    data[name] = bytes;
  }
  const zip = Buffer.from(zipSync(data, { level: 6, mtime: new Date(2020, 0, 1) }));
  if (zip.length > 96 * 1024 ** 2) throw Error('内容压缩包超过下载上限');
  return { changes, zip, paths: Object.keys(data) };
}

function nativeHash() {
  // 只比较 Git 记录的原生层与插件锁定版本，避免换行差异或前端依赖升级触发整包。
  const files = git('ls-files', '-s', '--', ...['src-tauri', 'android', 'capacitor.config.json']
    .map(p => 'zhushen-space/zhushen-space/' + p));
  if (!files.includes('Cargo.toml') || !files.includes('AndroidManifest.xml')) throw Error('未找到原生工程');
  const plugins = Object.entries(json(join(root, 'package-lock.json')).packages)
    .filter(([name]) => name.startsWith('node_modules/@capacitor/')).map(([name, p]) => [name, p.version]).sort();
  return sha(JSON.stringify([files, plugins]));
}

export function sign(dir, doc) {
  const file = join(dir, 'content-' + doc.platform + '.json');
  const payload = Buffer.from(JSON.stringify(doc));
  writeFileSync(file, payload, { flag: 'wx' });
  const android = doc.platform === 'android';
  const signer = join(root, 'scripts', android ? 'sign-content-android.ps1' : 'desktop-signer.ps1');
  const args = android ? ['-Payload', file] : ['-Artifact', file, '-Version', doc.shell];
  run(android ? 'pwsh' : 'powershell.exe', ['-NoProfile', '-NonInteractive', '-File', signer, ...args], { stdio: 'ignore' });
  const signature = read(file + '.sig');
  if (!signature) throw Error('未生成签名');
  if (android) {
    const spki = read(join(root, 'android/app/src/main/res/raw/content_key.txt'));
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
    if (!verify('sha256', payload, key, Buffer.from(signature, 'base64'))) throw Error('Android 内容签名与内置公钥不匹配');
  }
  return { payload: payload.toString('base64'), signature };
}

function buildFrontend() {
  for (const mode of ['desktop', 'mobile']) {
    run(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', mode],
      { env: { ...process.env, LUNHUI_CONTENT_BUILD: '1' }, stdio: 'inherit' });
  }
}

function cleanCommit() {
  if (git('diff', '--name-only', 'HEAD') || git('ls-files', '--others', '--exclude-standard') ||
      git('diff', '--cached', '--name-only')) throw Error('请先提交工作区的改动，再构建和发布补丁');
  return git('rev-parse', 'HEAD');
}

function baseline(shell, channel) {
  const output = join(channel, 'base.json');
  if (existsSync(output)) throw Error('不能覆盖已发布版本的内容基线');
  const msi = json(join(root, 'dist-installer/latest.json'));
  if (msi.version !== shell || !existsSync(join(root, 'dist-mobile-release', 'Lunhui-' + shell + '-android.apk'))) {
    throw Error('请从同一版本的 Windows 和安卓正式构建生成内容基线');
  }
  const files = { windows: inventory(join(root, 'dist-desktop')), android: inventory(join(root, 'dist-mobile')) };
  mkdirSync(channel, { recursive: true });
  put(output, { schema: 1, shell, native: nativeHash(), files });
  console.log('已建立安装包基线，请与版本一起提交 ' + output);
}

function checkChannel(channel, shell, revision) {
  const base = json(join(channel, 'base.json'));
  if (base.shell !== shell || base.schema !== 1 || base.native !== nativeHash()) {
    throw Error('客户端原生层或插件已变化，请递增外壳版本并发布安装包');
  }
  for (const platform of platforms) {
    const file = join(channel, platform + '.json');
    if (!existsSync(file)) continue;
    const last = JSON.parse(Buffer.from(json(file).payload, 'base64').toString('utf8'));
    if (last.revision >= revision) throw Error('内容序号必须比已发布版本高');
  }
  return base.files;
}

async function build(shell, revision, channel, out, notes) {
  if (!notes || notes.length > 600) throw Error('请填写 1 至 600 字的更新说明');
  const commit = cleanCommit();
  const files = checkChannel(channel, shell, revision);
  buildFrontend();
  const stage = mkdtempSync(join(root, 'dist-content/.sign-'));
  const digests = {};
  let changes = 0;
  for (const platform of platforms) {
    const dir = join(root, 'dist-content', platform === 'android' ? 'mobile' : 'desktop');
    const delta = difference(dir, files[platform], revision);
    if (platform === 'android' && delta.paths.some(name => /^plugins\//i.test(name))) {
      throw Error('安卓游戏插件必须在 game-plugins 目录中，不能覆盖原生桥');
    }
    const filename = asset(shell, revision, platform);
    const digest = sha(delta.zip);
    const signed = sign(stage, { schema: 1, platform, shell, revision, size: delta.zip.length, sha256: digest, notes });
    const manifest = platform + '.json';
    put(join(stage, manifest), signed);
    writeFileSync(join(stage, filename), delta.zip);
    digests[filename] = digest;
    digests[manifest] = sha(readFileSync(join(stage, manifest)));
    console.log(filename, delta.paths.length, '个文件', delta.zip.length, '字节');
    changes += delta.changes;
  }
  if (!changes && !platforms.some(p => existsSync(join(channel, p + '.json')))) {
    throw Error('当前内容和安装包完全一致，不需要补丁');
  }
  const { prepareRust } = await import('./desktop-release.mjs');
  prepareRust();
  const result = run('cargo', ['test', '--locked', '--release', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'tauri/custom-protocol', '--', 'verify_windows_content_release', '--nocapture'],
    { env: { ...process.env, LUNHUI_WINDOWS_CONTENT_DIR: stage }, stdio: ['ignore', 'pipe', 'inherit'] });
  if (!/verify_windows_content_release .*ok/.test(result)) throw Error('未完成 Windows 内容验签');
  if (cleanCommit() !== commit) throw Error('构建期间源码发生变化，请重新构建');
  mkdirSync(out, { recursive: true });
  for (const name of Object.keys(digests)) writeFileSync(join(out, name), readFileSync(join(stage, name)));
  put(join(out, 'verified.json'), { shell, revision, notes, commit, digests });
  console.log('生成完成 ' + out);
}

function publish(shell, revision, channel, out, live) {
  const record = json(join(out, 'verified.json'));
  const tag = 'content-v' + shell + '-r' + revision;
  if (record.shell !== shell || record.revision !== revision || cleanCommit() !== record.commit) {
    throw Error('补丁和当前提交不符，请重新构建');
  }
  checkChannel(channel, shell, revision);
  const names = platforms.flatMap(p => [p + '.json', asset(shell, revision, p)]);
  for (const name of names) {
    if (sha(readFileSync(join(out, name))) !== record.digests[name]) throw Error('文件已变动 ' + name);
  }
  if (!live) return console.log('已校验 ' + tag + '。加 --publish 后才会上传附件、提交清单并推送 master。');
  const api = path => JSON.parse(run(gh, ['api', 'repos/' + repo + '/' + path]));
  if (git('branch', '--show-current') !== 'master' || api('git/ref/heads/master').object.sha !== record.commit ||
      api('releases/latest').tag_name !== 'desktop-v' + shell) throw Error('请核对正式版本及 master 同步状态');
  const releases = api('releases?per_page=100');
  const existing = releases.find(r => r.tag_name === tag);
  if (existing && (!existing.prerelease || existing.target_commitish !== record.commit)) throw Error('同名补丁对应其他提交');
  if (!existing) {
    release('create', tag, '--draft', '--prerelease', '--target', record.commit, '--title',
      '游戏内容更新 ' + shell + ' R' + revision, '--notes', record.notes);
  }
  const view = () => JSON.parse(release('view', tag, '--json', 'databaseId,isDraft,isPrerelease,targetCommitish'));
  const missing = () => {
    const info = view();
    if (info.targetCommitish !== record.commit || !info.isPrerelease) throw Error('补丁发行状态异常');
    const remote = api('releases/' + info.databaseId + '/assets');
    return names.filter(name => {
      const item = remote.find(a => a.name === name);
      if (!item) return true;
      if (item.state !== 'uploaded' || item.digest !== 'sha256:' + record.digests[name]) throw Error('远端文件不符 ' + name);
      return false;
    });
  };
  for (const name of missing()) release('upload', tag, join(out, name));
  if (missing().length) throw Error('附件未上传完整');
  if (view().isDraft) release('edit', tag, '--draft=false', '--prerelease', '--latest=false');
  if (view().isDraft || missing().length || api('releases/latest').tag_name !== 'desktop-v' + shell) throw Error('发行状态异常，未推送清单');
  if (cleanCommit() !== record.commit) throw Error('上传期间源码发生变化，请检查已上传的附件');
  const paths = platforms.map(p => 'updates/' + shell + '/' + p + '.json');
  for (const p of platforms) put(join(channel, p + '.json'), json(join(out, p + '.json')));
  git('add', '--', ...paths);
  git('commit', '--only', '-m', '发布游戏内容更新 ' + tag, '--', ...paths);
  git('push', 'origin', 'HEAD:refs/heads/master');
  console.log('已发布 ' + tag);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [action, value, ...args] = process.argv.slice(2);
  const shell = appVersion(root);
  const channel = join(repoRoot, 'updates', shell);
  if (action === 'baseline') baseline(shell, channel);
  else {
    const revision = Number(value);
    assertRevision(revision);
    const out = join(root, 'dist-content', shell + '-r' + revision);
    if (action === 'build') await build(shell, revision, channel, out, args.join(' ').trim());
    else if (action === 'publish') publish(shell, revision, channel, out, args.length === 1 && args[0] === '--publish');
    else throw Error('未知内容发布命令');
  }
}
