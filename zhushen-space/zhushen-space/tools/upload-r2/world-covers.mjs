/** node tools/upload-r2/world-covers.mjs <已核对的原图目录> <世界名到文件名的 JSON> [--upload]
 * 预览图只在此处生成。客户端只带图片地址，绝不复制目录或凭据。
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

const [folder, index, action] = process.argv.slice(2);
if (!folder || !index || action && action !== '--upload') throw Error('需要原图目录和索引路径，可选 --upload');
const input = JSON.parse(await readFile(index, 'utf8'));
const files = [...new Set(Object.values(input))];
const mime = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const ids = new Map();
const digest = data => createHash('sha256').update(data).digest('hex');
const config = action && JSON.parse(await readFile(new URL('config.json', import.meta.url), 'utf8'));
const s3 = config && new S3Client({
  region: 'auto', endpoint: 'https://' + config.accountId + '.r2.cloudflarestorage.com',
  credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
});
let uploaded = 0, verified = 0, originalBytes = 0, previewBytes = 0;
async function put(file, data) {
  if (!s3) return;
  const params = { Bucket: config.bucket, Key: 'world-covers/' + file };
  const head = () => s3.send(new HeadObjectCommand(params));
  const sha256 = digest(data);
  let info;
  try { info = await head(); }
  catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await s3.send(new PutObjectCommand({
      ...params, Body: data, IfNoneMatch: '*', Metadata: { sha256 },
      ContentType: mime[extname(file)], CacheControl: 'public, max-age=31536000, immutable',
    }));
    uploaded++;
    info = await head();
  }
  if (info.Metadata?.sha256 !== sha256 || info.ContentLength !== data.length) throw Error('R2 校验不符 ' + file);
  verified++;
}

let cursor = 0;
async function worker() {
  while (cursor < files.length) {
    const file = files[cursor++];
    if (!/^[\w-]+\.(jpg|png|webp)$/.test(file)) throw Error('非预期文件名');
    const path = join(folder, file);
    const bytes = await readFile(path);
    const name = digest(bytes).slice(0, 32) + extname(file);
    const { stdout: small } = await promisify(execFile)('ffmpeg', [
      '-loglevel', 'error', '-nostdin', '-threads', '1', '-i', path, '-frames:v', '1',
      '-vf', 'scale=360:360:force_original_aspect_ratio=decrease', '-threads', '1',
      '-c:v', 'libwebp', '-quality', '82', '-f', 'webp', 'pipe:1',
    ], { encoding: 'buffer', windowsHide: true });
    if (small.toString('ascii', 8, 12) !== 'WEBP') throw Error('封面预览生成失败 ' + file);
    ids.set(file, name);
    originalBytes += bytes.length;
    previewBytes += small.length;
    await put(name, bytes);
    await put(name + '.sm.webp', small);
    if (ids.size % 20 === 0) console.log('处理进度', ids.size, '/', files.length);
  }
}
try {
  await Promise.all(Array.from({ length: 5 }, worker));
  const output = Object.fromEntries(Object.entries(input).map(([key, file]) => [key, ids.get(file)]));
  await writeFile(new URL('../../src/data/cloudWorldCovers.json', import.meta.url), JSON.stringify(output, null, 2) + '\n');
  console.log({ names: Object.keys(output).length, images: files.length, originalBytes, previewBytes, uploaded, verified });
} catch (error) {
  console.error('封面处理失败', error.name, error.$metadata?.httpStatusCode ?? '', error.message.slice(0, 150));
  process.exitCode = 1;
} finally {
  s3?.destroy();
}
