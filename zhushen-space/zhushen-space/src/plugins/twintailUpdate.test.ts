import { afterEach, expect, it, vi } from 'vitest';
import { createUpdateReader } from './twintailUpdate';

const raw = 'https://raw.githubusercontent.com/xxs-ddc/st-4a-guard/main/';
const mirror = 'https://cdn.jsdelivr.net/gh/xxs-ddc/st-4a-guard@main/';
const api = 'https://api.github.com/repos/xxs-ddc/st-4a-guard/contents/';
afterEach(() => vi.unstubAllGlobals());

it('只读指定仓库清单及其声明的公告和更新包，不带脚本查询参数、凭证或重定向', async () => {
  const read = createUpdateReader();
  const info = { announcementPath: 'release/notes.txt', package: { path: 'release/package.enc' } };
  const fetchFile = vi.fn().mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(new Response('notes')).mockResolvedValueOnce(new Response('bytes'));
  vi.stubGlobal('window', { fetch: fetchFile });
  for (const path of [raw + 'release/package.enc', 'https://example.com/update.json',
    raw + '../update.json', raw + 'update.json/abc', raw.replace('https://', 'http://') + 'update.json']) {
    await expect(read(path)).rejects.toThrow();
  }
  expect(fetchFile).not.toHaveBeenCalled();
  await read(raw + 'update.json?t=0&extra=secret');
  expect(fetchFile).toHaveBeenCalledWith(raw + 'update.json', expect.objectContaining({
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  }));
  const text = new TextDecoder();
  expect(text.decode(await read(mirror + info.announcementPath))).toBe('notes');
  expect(text.decode(await read(raw + info.package.path))).toBe('bytes');
  await expect(read(raw + 'unlisted.enc')).rejects.toThrow();
  await expect(read(api + info.package.path)).rejects.toThrow();
});

it('兼容备用清单，并拒绝路径越界和超大文件', async () => {
  const read = createUpdateReader();
  const info = { announcementPath: '../outside.txt', package: { path: 'test.enc' } };
  const fetchFile = vi.fn().mockResolvedValueOnce(Response.json({ encoding: 'base64', content: btoa(JSON.stringify(info)) }))
    .mockResolvedValueOnce(new Response('test', { headers: { 'Content-Length': String(17 * 1024 * 1024) } }));
  vi.stubGlobal('window', { fetch: fetchFile });
  await read(api + 'update.json?ref=other');
  expect(fetchFile).toHaveBeenCalledWith(api + 'update.json?ref=main', expect.anything());
  await expect(read(raw + info.announcementPath)).rejects.toThrow();
  await expect(read(raw + info.package.path)).rejects.toThrow();
  expect(fetchFile).toHaveBeenCalledTimes(2);
});
