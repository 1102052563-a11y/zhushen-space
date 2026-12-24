// 只发布已签名的标准产物。GitHub CLI 负责认证，失败后可从同一草稿继续上传。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appVersion } from './app-version.mjs';

const repo = '1102052563-a11y/zhushen-space';
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const read = path => readFileSync(path, 'utf8').trim();

export async function collectRelease(root) {
  const version = appVersion(root);
  const tag = 'desktop-v' + version;
  const installer = join(root, 'dist-installer');
  const packs = join(root, 'dist-packs');
  const manifest = join(installer, 'latest.json');
  const catalog = join(packs, 'resource-packs.json');
  const update = json(manifest);
  const resources = json(catalog);
  const msi = 'Lunhui-' + version + '-x64.msi';
  const win = update.platforms['windows-x86_64'];
  if (update.version !== version || resources.release !== version ||
      win.url !== 'https://github.com/' + repo + '/releases/download/' + tag + '/' + msi ||
      !win.signature || win.signature !== read(join(installer, msi + '.sig')) || !read(catalog + '.sig')) {
    throw Error('版本、下载地址或签名不匹配，请重新运行 npm run desktop:release');
  }
  const files = new Map();
  async function add(path, expected) {
    const name = basename(path);
    const info = lstatSync(path);
    if (!info.isFile() || !info.size || files.has(name)) throw Error('发行文件异常 ' + name);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    const digest = hash.digest('hex');
    if (expected && (expected.size !== info.size || expected.sha256 !== digest)) {
      throw Error('文件与清单不匹配 ' + name);
    }
    files.set(name, { path, size: info.size, digest: 'sha256:' + digest });
  }
  await add(manifest);
  await add(join(installer, msi), win);
  await add(join(installer, msi + '.sig'));
  await add(catalog);
  await add(catalog + '.sig');
  for (const pack of resources.packs) {
    if (!/^[a-z][a-z0-9-]*$/.test(pack.id) || !/^[0-9a-f]{16}$/.test(pack.version)) {
      throw Error('无效资源文件名');
    }
    await add(join(packs, pack.id + '-' + pack.version + '.lhpack'), pack);
  }
  return { version, tag, files, notes: update.notes, msi };
}

export function missingFiles(files, assets) {
  const remaining = new Map(files);
  for (const { name, size, digest, state } of assets) {
    const local = remaining.get(name);
    if (!local || state !== 'uploaded' || local.digest !== digest || local.size !== size) {
      throw Error('草稿中有未完成、不同或额外的附件，请核对 ' + name);
    }
    remaining.delete(name);
  }
  return Array.from(remaining.values(), file => file.path);
}

export function checkVersion(version, releases) {
  const current = version.split('.').map(Number);
  for (const item of releases) {
    if (item.draft || item.prerelease) continue;
    const match = /^desktop-v(\d+)\.(\d+)\.(\d+)$/.exec(item.tag_name);
    if (!match) continue;
    const previous = match.slice(1).map(Number);
    const index = current.findIndex((n, i) => n !== previous[i]);
    if (index < 0 || current[index] < previous[index]) throw Error('已存在相同或更高的版本 ' + item.tag_name);
  }
}

const run = (cmd, args) => execFileSync(cmd, args,
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }).trim();
const gh = (...args) => run('gh', ['release', ...args, '--repo', repo]);
const api = (path, select = '.') => JSON.parse(run('gh', ['api', 'repos/' + repo + '/' + path, '--jq', select]));

async function publish(mode) {
  const { version, tag, files, notes, msi } = await collectRelease(process.cwd());
  console.log(tag + ' 已核对 ' + files.size + ' 个本地文件');
  if (mode === '--check') return;
  const commit = run('git', ['rev-parse', 'HEAD']);
  // 只读取分支引用。大型提交附带的文件差异可能超过子进程的输出限制。
  if (api('git/ref/heads/master').object.sha !== commit || run('git', ['status', '--porcelain', '--', '.'])) {
    throw Error('请先提交客户端改动并同步到 GitHub master');
  }
  const releases = api('releases?per_page=100', 'map({tag_name,draft,prerelease})');
  checkVersion(version, releases);
  const existing = releases.find(r => r.tag_name === tag);
  if (existing && !existing.draft) throw Error('此版本已发布，不能覆盖');
  if (api('git/matching-refs/tags/' + tag).some(ref => ref.ref === 'refs/tags/' + tag && ref.object.sha !== commit)) {
    throw Error('此版本的标签已指向其他提交');
  }
  if (!existing) {
    const body = [
      notes, '',
      '- Windows x64 请下载 [' + msi + '](https://github.com/' + repo + '/releases/download/' + tag + '/' + msi + ')。已有客户端可在「系统设置 → 版本与更新」里检查。',
      '- 安卓和 iPhone 请[打开手机版](https://zhushen-space.pages.dev/)，点「安装与更新」，按提示添加到主屏幕。',
      '- .lhpack 为可选离线资源，可在 Windows 的「资源管理中心」内按需安装。升级前建议先备份存档。',
    ].join('\n');
    gh('create', tag, '--draft', '--target', commit, '--title', '轮回乐园 ' + version, '--notes', body);
  }
  const draft = () => {
    const info = JSON.parse(gh('view', tag, '--json', 'isDraft,targetCommitish,databaseId'));
    if (!info.isDraft || info.targetCommitish !== commit) throw Error('已有草稿与当前提交不一致');
    return api('releases/' + info.databaseId + '/assets?per_page=100');
  };
  const pending = missingFiles(files, draft());
  for (const path of pending) {
    console.log('上传 ' + basename(path));
    gh('upload', tag, path);
  }
  if (missingFiles(files, draft()).length) throw Error('附件未传完，保留草稿');
  if (mode === '--publish') {
    gh('edit', tag, '--draft=false', '--latest');
    console.log('已发布 https://github.com/' + repo + '/releases/tag/' + tag);
  } else console.log('草稿已核对。运行 npm run desktop:publish -- --publish 正式发布。');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const mode = process.argv[2] ?? '--draft';
  if (!['--check', '--draft', '--publish'].includes(mode) || process.argv.length > 3) {
    throw Error('用法：npm run desktop:publish -- [--check | --draft | --publish]');
  }
  await publish(mode);
}
