import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const directory = Directory.Cache;
const exportsPath = 'lunhui-exports';
const chunkSize = 384 * 1024;

function safeFilename(name: string) {
  const clean = name.replace(/[\\/:*?"<>|%#\p{Cc}]/gu, '_').replace(/^[. ]+/, '') || 'export';
  const extension = clean.match(/\.[a-z\d]{1,10}$/i)?.[0] ?? '';
  return [...clean.slice(0, clean.length - extension.length)].slice(0, 60).join('') + extension;
}

// Android 上分享面板关闭时，接收方可能还在读取文件。下次导出才清理过期缓存。
async function clearOldExports() {
  const { files } = await Filesystem.readdir({ directory, path: exportsPath });
  const before = Date.now() - 24 * 3600_000;
  for (const file of files) {
    if (file.type === 'directory' && /^\d+-[a-z\d]+$/.test(file.name) && file.mtime < before) {
      await Filesystem.rmdir({ directory, path: exportsPath + '/' + file.name, recursive: true });
    }
  }
}

async function encodeChunk(chunk: Blob): Promise<string> {
  const bytes = new Uint8Array(await chunk.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export async function shareFile(blob: Blob, filename: string): Promise<void> {
  const folder = exportsPath + '/' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const title = safeFilename(filename);
  const path = folder + '/' + title;
  await clearOldExports().catch(() => {}); // 首次使用时目录尚不存在
  try {
    // 按字节分块，避免大存档整份转成 Base64，或把 UTF-8 多字节字符截断。
    const data = await encodeChunk(blob.slice(0, chunkSize));
    const { uri } = await Filesystem.writeFile({ directory, path, data, recursive: true });
    for (let start = chunkSize; start < blob.size; start += chunkSize) {
      const next = await encodeChunk(blob.slice(start, start + chunkSize));
      await Filesystem.appendFile({ directory, path, data: next });
    }
    await Share.share({ files: [uri], title, dialogTitle: '保存或分享文件' });
  } catch (e) {
    await Filesystem.rmdir({ directory, path: folder, recursive: true }).catch(() => {});
    if (e instanceof Error && e.message === 'Share canceled') throw new DOMException('已取消导出', 'AbortError');
    throw e;
  }
}
