// Only the release manifest and the files it names can cross the sandbox.
// Rebuild each request here so no script-supplied query, header or body leaves it.
const repo = 'xxs-ddc/st-4a-guard';
const api = 'https://api.github.com/repos/' + repo + '/contents/';
const roots = [
  'https://raw.githubusercontent.com/' + repo + '/main/', api,
  ...['cdn', 'fastly', 'testingcf'].map(name => 'https://' + name + '.jsdelivr.net/gh/' + repo + '@main/'),
];
const manifest = 'update.json';
const maxPackage = 16 * 1024 * 1024;

async function readBytes(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > limit)
    throw Error('无法读取更新文件。');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error('更新文件过大。');
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes.buffer;
}

export function createUpdateReader() {
  const files = new Set<string>([manifest]);
  function allow(path: unknown, suffix: RegExp) {
    if (typeof path === 'string' && /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(path)
      && path.length <= 160 && !path.includes('..') && suffix.test(path)) files.add(path);
  }
  return async (input: unknown) => {
    if (typeof input !== 'string' || input.length > 512) throw Error('无效的更新地址。');
    const url = new URL(input);
    const resource = url.origin + url.pathname;
    const root = roots.find(prefix => resource.startsWith(prefix));
    const file = root && resource.slice(root.length);
    if (!root || !file || !files.has(file) || url.username || url.password) throw Error('不支持的更新地址。');
    const binary = /\.enc$/i.test(file);
    if (root === api && binary) throw Error('不支持的更新来源。');
    const response = await window.fetch(root + file + (root === api ? '?ref=main' : ''), {
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(binary ? 30000 : 8000),
    });
    const bytes = await readBytes(response, binary ? maxPackage : 256 * 1024);
    if (file === manifest) {
      const decoder = new TextDecoder();
      let info = JSON.parse(decoder.decode(bytes));
      if (root === api && info.encoding === 'base64') {
        info = JSON.parse(decoder.decode(Uint8Array.from(atob(info.content), c => c.charCodeAt(0))));
      }
      allow(info.announcementPath, /\.(txt|md)$/i);
      allow(info.package?.path, /\.enc$/i);
    }
    return bytes;
  };
}
