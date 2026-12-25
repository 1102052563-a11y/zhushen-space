// 独立运行时从 public/ 读取准备好的素材。桌面构建会先更新百科、图集清单、世界详情等。
// node scripts/resource-packs.mjs [--release 0.5.1]
import { createHash } from 'node:crypto';
import {
  closeSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync,
  readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const CATALOG = 'resource-packs.json';
const SIGNATURE = CATALOG + '.sig';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const AUDIO = /\.(mp3|ogg|m4a|aac|flac|opus|wav)$/i;
const COMPRESSED = /\.(webp|avif|png|jpe?g|gif|gz|zip|mp3|ogg|m4a|aac|flac|opus|woff2?)$/i;
const MAX_FILE = 128 * 1024 * 1024;
const MAX_PACK = 2 * 1024 * 1024 * 1024;
const MAX_CATALOG = 12 * 1024 * 1024;
const MAX_FILES = 50_000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const packName = ({ id, version }) => id + '-' + version + '.lhpack';

function validName(name) {
  return name.length > 0 && !/[<>:"/\\|?*\p{Cc}\uFFFD]|[. ]$/u.test(name)
    && !/^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:lpt|com)[0-9¹²³]) *(?:\.|$)/i.test(name);
}

function readIds(root) {
  const ids = readFileSync(join(root, 'src-tauri/resources.txt'), 'utf8').trim().split(/\s+/);
  if (new Set(ids).size !== ids.length || ids.some(id => !ID.test(id) || !validName(id))) {
    throw new Error('资源目录名无效或重复');
  }
  return ids;
}

function defaultRelease(root) {
  const toml = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
  const section = toml.split(/^\[package\]\s*$/m)[1]?.split(/^\[/m)[0];
  return section?.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];
}

function listFiles(source, id) {
  const entries = [];
  function walk(dir, prefix) {
    if (!lstatSync(dir).isDirectory()) throw new Error('不支持链接或无效资源目录 ' + dir);
    const seen = new Set();
    for (const name of readdirSync(dir).sort()) {
      const path = prefix + name;
      const canonical = name.normalize('NFC').toLowerCase();
      if (!validName(name) || Buffer.byteLength(path) > 4096 || seen.has(canonical)) {
        throw new Error('资源路径无效或在 Windows 上冲突 ' + path);
      }
      seen.add(canonical);
      const file = join(dir, name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        walk(file, path + '/');
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('不支持链接或特殊文件 ' + file);
      if (id === 'bgm' && !AUDIO.test(name)) continue;
      if (!stat.size || stat.size > MAX_FILE) throw new Error('资源文件为空或超过 128 MiB ' + file);
      entries.push({ path, file, size: stat.size });
      if (entries.length > MAX_FILES) throw new Error('资源文件数量超限 ' + id);
    }
  }

  const dir = join(source, id);
  if (id === 'bgm' && !lstatSync(dir, { throwIfNoEntry: false })) return [];
  walk(dir, '');
  if (id === 'bgm') {
    // 单独发音乐包时也要重算曲目清单，避免 public/bgm/manifest.json 过期或不存在。
    if (!entries.length) return [];
    const tracks = entries.map(({ path, size }) => {
      const parts = path.split('/');
      return { file: path, name: parts.at(-1).replace(AUDIO, ''), category: parts.at(-2) ?? 'bgm', bytes: size };
    });
    tracks.sort((a, b) => (a.category + '/' + a.file).localeCompare(b.category + '/' + b.file, 'zh'));
    const bytes = Buffer.from(JSON.stringify(tracks, null, 2));
    entries.push({ path: 'manifest.json', bytes, size: bytes.length });
  }
  if (!entries.length || entries.length > MAX_FILES) throw new Error('资源包文件数量无效 ' + id);
  return entries;
}

// 按文件压缩，偏移和长度直接指向该文件的存储字节，客户端可以独立校验或只取变更区段。
function writePack(output, id, entries) {
  const tmp = join(output, id + '.tmp');
  const hash = createHash('sha256');
  const files = [];
  let offset = 0;
  const fd = openSync(tmp, 'wx');
  try {
    for (const entry of entries) {
      const { path, size } = entry;
      const bytes = entry.bytes ?? readFileSync(entry.file);
      if (bytes.length !== size) throw new Error('打包时资源发生变化 ' + path);
      let stored = COMPRESSED.test(path) ? bytes : gzipSync(bytes, { level: 6 });
      if (stored.length >= size) stored = bytes;
      const gzip = stored !== bytes;
      const length = stored.length;
      if (offset + length > MAX_PACK) throw new Error('资源包超过 2 GiB ' + id);
      const digest = sha256(bytes);
      files.push({ path, offset, length, size, gzip, sha256: digest, storedHash: gzip ? sha256(stored) : digest });
      writeFileSync(fd, stored);
      hash.update(stored);
      offset += length;
    }
  } finally {
    closeSync(fd);
  }
  const version = sha256(JSON.stringify(files)).slice(0, 16);
  const pack = { id, version, size: offset, sha256: hash.digest('hex'), files };
  renameSync(tmp, join(output, packName(pack)));
  return pack;
}

function fileHash(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(file, 'r');
  try {
    for (;;) {
      const n = readSync(fd, buffer);
      if (!n) return hash.digest('hex');
      hash.update(buffer.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
}

// 只替换可由旧清单逐项证明的构建产物，拒绝来源不明、修改过或混入其他文件的目录。
function checkPrevious(out) {
  const stat = lstatSync(out, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isDirectory()) throw new Error('资源包输出路径不是普通目录 ' + out);
  const names = readdirSync(out);
  if (!names.length) return { names };
  const foreign = new Error('请先将非构建文件或已修改的资源包移出 ' + out);
  for (const name of names) {
    const st = lstatSync(join(out, name));
    if (!st.isFile() || st.nlink !== 1 || (name === CATALOG && st.size > MAX_CATALOG) ||
        (name === SIGNATURE && st.size > 4096)) throw foreign;
  }
  if (!names.includes(CATALOG)) throw foreign;
  const text = readFileSync(join(out, CATALOG), 'utf8');
  const old = JSON.parse(text);
  if (old?.schema !== 1 || !RELEASE.test(old.release) || !Array.isArray(old.packs)) throw foreign;
  const expected = new Map();
  for (const pack of old.packs) {
    if (!ID.test(pack.id) || !Array.isArray(pack.files) ||
        sha256(JSON.stringify(pack.files)).slice(0, 16) !== pack.version) throw foreign;
    expected.set(packName(pack), pack);
  }
  for (const name of names) {
    if (name === CATALOG || name === SIGNATURE) continue;
    const pack = expected.get(name);
    if (!pack || fileHash(join(out, name)) !== pack.sha256) throw foreign;
  }
  return { names, text };
}

// 仅供桌面补丁版使用。固定已发布的两份附件，原样保留 release 及其对应的下载地址。
// 新增可复用版本时，从已确认全部资源齐全的 GitHub Release 记录两个附件的 SHA-256。
export function reuseResourcePacks({ root = process.cwd(), release }) {
  const current = defaultRelease(root);
  if (!RELEASE.test(release) || !RELEASE.test(current) ||
      release.localeCompare(current, 'en', { numeric: true }) >= 0) {
    throw Error('复用资源时必须明确指定低于本次客户端的已发布版本');
  }
  const pin = JSON.parse(readFileSync(join(root, 'scripts/pack-sources.json'), 'utf8'))[release];
  if (!pin) throw Error('未登记已发布的资源版本 ' + release);
  const dir = join(root, 'dist-packs');
  const previous = checkPrevious(dir);
  if (!previous?.text || !previous.names.includes(SIGNATURE) ||
      fileHash(join(dir, CATALOG)) !== pin.catalog || fileHash(join(dir, SIGNATURE)) !== pin.signature) {
    throw Error('本地资源清单或签名与已发布版本不一致 ' + release);
  }
  const catalog = JSON.parse(previous.text);
  const ids = readIds(root);
  const found = new Set(catalog.packs.map(p => p.id));
  if (catalog.release !== release || found.size !== catalog.packs.length ||
      ids.some(id => id !== 'bgm' && !found.has(id)) ||
      catalog.packs.some(p => !ids.includes(p.id) || !previous.names.includes(packName(p)) ||
        lstatSync(join(dir, packName(p))).size !== p.size)) {
    throw Error('已发布的资源包缺失或与当前客户端不匹配 ' + release);
  }
  return catalog;
}

function removeFlat(dir, names) {
  // 本机 Node 的递归删除有静默失败记录。只移除暂存目录中明确生成或已检查过的普通文件。
  for (const name of names) unlinkSync(join(dir, name));
  rmdirSync(dir);
}

export function buildResourcePacks({ root = process.cwd(), release } = {}) {
  root = resolve(root);
  release ??= defaultRelease(root);
  if (!RELEASE.test(release)) throw new Error('资源清单版本必须是 x.y.z');
  const source = join(root, 'public');
  if (!lstatSync(source).isDirectory()) throw new Error('资源源目录无效');
  const out = join(root, 'dist-packs');
  const ids = readIds(root);
  const previous = checkPrevious(out);
  const stage = mkdtempSync(join(root, '.pack-stage-'));
  const next = join(stage, 'next');
  const old = join(stage, 'previous');
  mkdirSync(next);
  try {
    const packs = [];
    for (const id of ids) {
      const files = listFiles(source, id);
      if (files.length) packs.push(writePack(next, id, files));
    }
    if (!packs.length) throw new Error('没有可构建的资源包');
    const catalog = { schema: 1, release, packs };
    const text = JSON.stringify(catalog) + '\n';
    if (Buffer.byteLength(text) > MAX_CATALOG) throw new Error('资源清单超过 12 MiB');
    writeFileSync(join(next, CATALOG), text, { flag: 'wx' });
    if (previous?.text === text && previous.names.includes(SIGNATURE)) {
      copyFileSync(join(out, SIGNATURE), join(next, SIGNATURE));
    }

    // 在同一卷预先准备整套输出。两次改名之间若第二步失败，回滚上一版。
    if (previous) renameSync(out, old);
    try {
      renameSync(next, out);
    } catch (error) {
      if (previous) renameSync(old, out);
      throw error;
    }
    if (previous) removeFlat(old, previous.names);
    return catalog;
  } finally {
    if (lstatSync(next, { throwIfNoEntry: false })) removeFlat(next, readdirSync(next));
    // 回滚失败时不能清掉上一版。
    if (!lstatSync(old, { throwIfNoEntry: false })) rmdirSync(stage);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--release')) {
    throw new Error('用法: node scripts/resource-packs.mjs [--release x.y.z]');
  }
  const { release, packs } = buildResourcePacks({ release: args[1] });
  console.log('已生成 dist-packs/resource-packs.json，版本 ' + release + '，共 ' + packs.length + ' 个资源包');
}
