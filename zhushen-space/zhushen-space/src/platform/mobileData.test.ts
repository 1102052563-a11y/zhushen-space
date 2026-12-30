import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadFile, saveConfigFile } from './downloadFile';
import { saveMobileConfig } from './mobileFiles';
import { portableResourceUrl, resourceUrl } from './resourceUrl';
import { modelFetch } from './network';
import { fetchWithProxy } from '../systems/apiChat';
import { imageProxyPatch, imageProxyValue } from '../store/imageGenStore';

const mobile = vi.hoisted(() => ({
  request: vi.fn(), platform: vi.fn(),
  files: {
    writeFile: vi.fn(), appendFile: vi.fn(), readdir: vi.fn(), rmdir: vi.fn(),
    checkPermissions: vi.fn(), stat: vi.fn(), rename: vi.fn(), deleteFile: vi.fn(),
  },
  share: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ CapacitorHttp: { request: mobile.request }, Capacitor: { getPlatform: mobile.platform } }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE', Documents: 'DOCUMENTS' }, Filesystem: mobile.files }));
vi.mock('@capacitor/share', () => ({ Share: { share: mobile.share } }));

beforeEach(() => {
  vi.stubEnv('MODE', 'mobile');
  vi.stubGlobal('fetch', vi.fn());
  mobile.platform.mockReturnValue('android');
  mobile.files.checkPermissions.mockResolvedValue({ publicStorage: 'granted' });
  mobile.files.stat.mockRejectedValue({ code: 'OS-PLUG-FILE-0008' });
  mobile.files.rename.mockResolvedValue(undefined);
  mobile.files.deleteFile.mockResolvedValue(undefined);
  mobile.files.writeFile.mockResolvedValue({ uri: 'file:///cache/export.json' });
  mobile.files.appendFile.mockResolvedValue({});
  mobile.files.readdir.mockResolvedValue({ files: [] });
  mobile.files.rmdir.mockResolvedValue({});
  mobile.share.mockResolvedValue({});
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('手机资源', () => {
  it('手机包只重定向可选资源，保留本地文件、绝对地址、网页与桌面路径', () => {
    for (const id of ['bgm', 'enhance-bosses', 'joy-girls', 'novel-vectors', 'outfit-packs', 'portraits',
      'wiki', 'wiki-shenmi', 'wiki-vectors', 'worldbook-vectors', 'worlddetail']) {
      expect(resourceUrl('/' + id + '/file')).toBe('https://zhushen-space.pages.dev/' + id + '/file');
    }
    expect(resourceUrl('./portraits/')).toBe('https://zhushen-space.pages.dev/portraits/');
    expect(portableResourceUrl(resourceUrl('/portraits/人物.png'))).toBe('/portraits/人物.png');
    for (const path of ['/wiki-backup', '/wiki/../api/test', '/presets/data.json', '/api/test', '//host/wiki/', 'https://cdn.test/bgm', 'data:image/png;base64,abc']) {
      expect(resourceUrl(path)).toBe(path);
      expect(portableResourceUrl(path)).toBe(path);
    }
    for (const mode of ['desktop', 'production']) {
      vi.stubEnv('MODE', mode);
      expect(resourceUrl('/wiki/')).toBe('/wiki/');
    }
  });
});

describe('手机存档导出', () => {
  it('大存档按字节保真分块，在缓存中使用单一安全文件名，再调系统分享', async () => {
    const source = '一'.repeat(131071) + '😀跨设备';
    await downloadFile(new Blob([source]), '../存档/测试?.json');
    const first = mobile.files.writeFile.mock.calls[0][0];
    const second = mobile.files.appendFile.mock.calls[0][0];
    expect(first).toMatchObject({ directory: 'CACHE', recursive: true });
    expect(first.path).toMatch(/^lunhui-exports\/[\da-z-]+\/_存档_测试_\.json$/);
    expect(second.path).toBe(first.path);
    expect(new TextDecoder().decode(Uint8Array.from(atob(first.data) + atob(second.data), c => c.charCodeAt(0)))).toBe(source);
    expect(mobile.share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///cache/export.json'] }));
    expect(mobile.files.rmdir).not.toHaveBeenCalled();
  });

  it('分块写入失败不分享残缺文件，取消分享时也清理本次缓存', async () => {
    mobile.files.appendFile.mockRejectedValueOnce(new Error('空间不足'));
    await expect(downloadFile(new Blob([new Uint8Array(500000)]), 'save.json')).rejects.toThrow('空间不足');
    expect(mobile.share).not.toHaveBeenCalled();
    mobile.share.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(downloadFile(new Blob(['{}']), 'save.json')).rejects.toMatchObject({ name: 'AbortError' });
    expect(mobile.files.rmdir).toHaveBeenCalledTimes(2);
  });

  it('下次导出只清理专用目录下的过期临时目录', async () => {
    mobile.files.readdir.mockResolvedValue({ files: [
      { type: 'directory', name: '123-abc', mtime: 1 },
      { type: 'directory', name: '456-def', mtime: Date.now() },
      { type: 'directory', name: '../other', mtime: 1 },
    ] });
    await downloadFile(new Blob(['{}']), 'save.json');
    expect(mobile.files.rmdir).toHaveBeenCalledExactlyOnceWith({ directory: 'CACHE', path: 'lunhui-exports/123-abc', recursive: true });
  });
});

describe('手机全局配置导出', () => {
  const name = '轮回乐园-全局配置-2026-12-29-235959-031-abc.json';
  const path = '轮回乐园/' + name;
  const directory = 'DOCUMENTS';
  const blob = new Blob(['{}']);
  function stagedFile(size: number) {
    mobile.files.stat.mockRejectedValueOnce({ code: 'OS-PLUG-FILE-0008' }).mockResolvedValueOnce({ size });
  }

  it('安卓先按字节写临时文件，校验大小再改名并返回 Documents 中的保存位置', async () => {
    const source = JSON.stringify({ note: '一'.repeat(131068) + '😀跨设备' });
    const data = new Blob([source], { type: 'application/json' });
    stagedFile(data.size);
    await expect(saveConfigFile(data, name)).resolves.toEqual({ kind: 'saved', name: 'Documents/' + path });
    const first = mobile.files.writeFile.mock.calls[0][0];
    const next = mobile.files.appendFile.mock.calls[0][0];
    expect(first).toMatchObject({ directory, recursive: true, path: expect.stringMatching(/^轮回乐园\/[^/]+\.part$/) });
    expect(next).toMatchObject({ directory, path: first.path });
    expect(new TextDecoder().decode(Uint8Array.from(atob(first.data) + atob(next.data), c => c.charCodeAt(0)))).toBe(source);
    expect(mobile.files.stat).toHaveBeenNthCalledWith(2, { directory, path: first.path });
    expect(mobile.files.stat).toHaveBeenLastCalledWith({ directory, path });
    expect(mobile.files.rename).toHaveBeenCalledExactlyOnceWith({ directory, from: first.path, to: path });
    expect(mobile.share).not.toHaveBeenCalled();
    expect(mobile.files.deleteFile).not.toHaveBeenCalled();
  });

  it.each(['ios', 'android'])('%s 无公共目录权限时直接分享，不触碰 Documents', async platform => {
    mobile.platform.mockReturnValue(platform);
    mobile.files.checkPermissions.mockResolvedValue({ publicStorage: 'prompt' });
    await expect(saveMobileConfig(blob, name)).resolves.toEqual({ kind: 'shared', name });
    if (platform === 'ios') expect(mobile.files.checkPermissions).not.toHaveBeenCalled();
    expect(mobile.files.stat).not.toHaveBeenCalled();
    expect(mobile.files.writeFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ directory: 'CACHE' }));
    expect(mobile.share).toHaveBeenCalledWith(expect.objectContaining({ title: name, files: ['file:///cache/export.json'] }));
  });

  it('分块失败只清理本次临时文件，用原始数据重新写完整的分享副本', async () => {
    const data = new Blob([new Uint8Array(500000)]);
    mobile.files.appendFile.mockRejectedValueOnce(new Error('写入中断'));
    await expect(saveMobileConfig(data, name)).resolves.toEqual({ kind: 'shared', name });
    const temp = mobile.files.writeFile.mock.calls[0][0].path;
    expect(mobile.files.deleteFile).toHaveBeenCalledExactlyOnceWith({ directory, path: temp });
    expect(mobile.files.rename).not.toHaveBeenCalled();
    const first = mobile.files.writeFile.mock.calls[1][0];
    const next = mobile.files.appendFile.mock.calls[1][0];
    expect(next).toMatchObject({ directory: 'CACHE', path: first.path });
    expect(atob(first.data).length + atob(next.data).length).toBe(data.size);
    expect(mobile.share).toHaveBeenCalledOnce();
  });

  it('临时路径已存在时不覆盖和删除原有文件', async () => {
    mobile.files.stat.mockResolvedValueOnce({ size: 10 });
    await expect(saveMobileConfig(blob, name)).resolves.toEqual({ kind: 'shared', name });
    expect(mobile.files.writeFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ directory: 'CACHE' }));
    expect(mobile.files.deleteFile).not.toHaveBeenCalled();
    expect(mobile.files.rename).not.toHaveBeenCalled();
  });

  it.each(['长度不符', '已有同名文件', '无法检查目标'])('%s 时不生成 JSON，也不删除原有文件', async reason => {
    stagedFile(reason === '长度不符' ? 0 : blob.size);
    if (reason === '已有同名文件') mobile.files.stat.mockResolvedValueOnce({ size: 10 });
    if (reason === '无法检查目标') mobile.files.stat.mockRejectedValueOnce({ code: 'OS-PLUG-FILE-0007' });
    await expect(saveMobileConfig(blob, name)).resolves.toEqual({ kind: 'shared', name });
    expect(mobile.files.rename).not.toHaveBeenCalled();
    expect(mobile.files.deleteFile).toHaveBeenCalledExactlyOnceWith({ directory, path: mobile.files.writeFile.mock.calls[0][0].path });
  });

  it('安卓改名失败后若用户取消分享，仍然返回取消', async () => {
    stagedFile(blob.size);
    mobile.files.rename.mockRejectedValueOnce(new Error('目录不可用'));
    mobile.share.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(saveMobileConfig(blob, name)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mobile.files.deleteFile).toHaveBeenCalledExactlyOnceWith({ directory, path: mobile.files.writeFile.mock.calls[0][0].path });
    expect(mobile.files.rmdir).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ directory: 'CACHE' }));
  });
});

describe('手机原生模型网络', () => {
  const url = 'https://model.test/v1/chat/completions';
  const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

  it('直接请求 HTTPS，保留 UTF-8 SSE、JSON 响应和二进制', async () => {
    const body = '{"stream":true}';
    const stream = 'data: {"content":"正文"}\n\ndata: [DONE]\n\n';
    mobile.request.mockResolvedValueOnce({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, data: encode(stream) });
    const response = await fetchWithProxy(url, { method: 'POST', body, headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' } });
    expect(await response.text()).toBe(stream);
    expect(mobile.request).toHaveBeenCalledWith(expect.objectContaining({
      url, data: body, method: 'POST', disableRedirects: true,
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
    }));
    mobile.request.mockResolvedValueOnce({ status: 429, headers: { 'content-type': 'application/json' }, data: { error: '稍后再试' } });
    const error = await modelFetch(url);
    expect(error.status).toBe(429);
    expect(await error.json()).toEqual({ error: '稍后再试' });
    mobile.request.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'image/png' }, data: 'iVBORw==' });
    expect(new Uint8Array(await (await modelFetch(url)).arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('安卓和 iOS 均还原非 JSON 错误，失败不改经公共代理', async () => {
    for (const platform of ['android', 'ios']) {
      mobile.platform.mockReturnValue(platform);
      mobile.request.mockResolvedValueOnce({ status: 500, headers: {}, data: platform === 'android' ? '错误' : encode('错误') });
      expect(await (await modelFetch(url)).text()).toBe('错误');
    }
    mobile.request.mockRejectedValueOnce(new Error('无法连接'));
    await expect(fetchWithProxy(url)).rejects.toThrow('无法连接');
    await expect(fetchWithProxy('http://model.test')).rejects.toThrow('HTTPS');
    expect(fetch).not.toHaveBeenCalled();
    const proxy = 'https://zhushen-space.pages.dev/proxy';
    const cfg = { ...imageProxyPatch(proxy), desktopWebProxy: false } as Parameters<typeof imageProxyValue>[0];
    expect(imageProxyValue(cfg)).toBe('');
    expect(imageProxyValue({ ...cfg, ...imageProxyPatch(proxy) })).toBe(proxy);
  });

  it('用户中止后立即退出等待，本地文件仍由 WebView 读取', async () => {
    const controller = new AbortController();
    mobile.request.mockReturnValueOnce(new Promise(() => {}));
    const result = modelFetch(url, { signal: controller.signal });
    await vi.waitFor(() => expect(mobile.request).toHaveBeenCalledOnce());
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await expect(modelFetch(url, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    vi.mocked(fetch).mockResolvedValue(new Response('ok'));
    await modelFetch('/presets/test.json');
    expect(fetch).toHaveBeenCalledWith('/presets/test.json', {});
    expect(mobile.request).toHaveBeenCalledOnce();
  });
});
