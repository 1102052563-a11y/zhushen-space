import { Capacitor } from '@capacitor/core';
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

// 按字节分块，避免大文件整份转成 Base64，或把 UTF-8 多字节字符截断。
async function writeChunks(blob: Blob, directory: Directory, path: string) {
  const data = await encodeChunk(blob.slice(0, chunkSize));
  const { uri } = await Filesystem.writeFile({ directory, path, data, recursive: true });
  for (let start = chunkSize; start < blob.size; start += chunkSize) {
    const next = await encodeChunk(blob.slice(start, start + chunkSize));
    await Filesystem.appendFile({ directory, path, data: next });
  }
  return uri;
}

// 只将插件明确返回的「文件不存在」视为空闲路径。读权限不足时不能覆盖旧备份。
async function requireUnusedPath(path: string) {
  try {
    await Filesystem.stat({ directory: Directory.Documents, path });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'OS-PLUG-FILE-0008') return;
    throw error;
  }
  throw new Error('已存在同名文件');
}

async function saveAndroidConfig(blob: Blob, title: string) {
  const directory = Directory.Documents;
  const path = '轮回乐园/' + title;
  const temp = path + '.' + Math.random().toString(36).slice(2) + '.part';
  await requireUnusedPath(temp);
  try {
    await writeChunks(blob, directory, temp);
    const file = await Filesystem.stat({ directory, path: temp });
    if (file.size !== blob.size) throw new Error('配置文件未完整写入');
    await requireUnusedPath(path);
    await Filesystem.rename({ directory, from: temp, to: path });
    return 'Documents/' + path;
  } catch (error) {
    await Filesystem.deleteFile({ directory, path: temp }).catch(() => {});
    throw error;
  }
}

export async function saveMobileConfig(blob: Blob, filename: string): Promise<{ kind: 'saved' | 'shared'; name: string }> {
  const name = safeFilename(filename);
  if (Capacitor.getPlatform() === 'android') {
    try {
      // 旧版 Android 可能没有公共目录写权限，不额外申请，沿用系统分享。
      if ((await Filesystem.checkPermissions()).publicStorage === 'granted') {
        return { kind: 'saved', name: await saveAndroidConfig(blob, name) };
      }
    } catch { /* 公共目录不可用，改用原始数据生成完整的分享副本。 */ }
  }
  await shareFile(blob, name);
  return { kind: 'shared', name };
}

export async function shareFile(blob: Blob, filename: string): Promise<void> {
  const folder = exportsPath + '/' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const title = safeFilename(filename);
  const path = folder + '/' + title;
  await clearOldExports().catch(() => {}); // 首次使用时目录尚不存在
  try {
    const uri = await writeChunks(blob, directory, path);
    await Share.share({ files: [uri], title, dialogTitle: '保存或分享文件' });
  } catch (e) {
    await Filesystem.rmdir({ directory, path: folder, recursive: true }).catch(() => {});
    if (e instanceof Error && e.message === 'Share canceled') throw new DOMException('已取消导出', 'AbortError');
    throw e;
  }
}
