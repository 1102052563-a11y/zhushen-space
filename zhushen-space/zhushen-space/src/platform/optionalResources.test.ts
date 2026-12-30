import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudResourceUrl, portableResourceUrl, resourceUrl, setLocalResourcePacks } from './resourceUrl';
import { getBaseWorldDetail } from '../systems/worldDetail';

const site = 'https://zhushen-space.pages.dev';
const local = (id: string, damaged = false) => ({ id, installedVersion: 'v1', damaged });
beforeEach(() => {
  vi.stubEnv('MODE', 'desktop');
  vi.stubEnv('DEV', false);
  setLocalResourcePacks([]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); setLocalResourcePacks([]); });

describe('按需资源来源', () => {
  it('桌面缺包和损坏走云端，正常离线包优先，卸载后及时切换', () => {
    const ids = ['wiki', 'wiki-shenmi', 'portraits', 'enhance-bosses', 'joy-girls', 'worlddetail',
      'outfit-packs', 'novel-vectors', 'wiki-vectors', 'worldbook-vectors'];
    for (const id of ids) {
      const file = '/' + id + '/manifest.json';
      expect(resourceUrl(file)).toBe(site + file);
      setLocalResourcePacks([local(id)]);
      expect(resourceUrl(file)).toBe(file);
      expect(cloudResourceUrl(file)).toBe(site + file);
      setLocalResourcePacks([local(id, true)]);
      expect(resourceUrl(file)).toBe(site + file);
      setLocalResourcePacks([]);
      expect(resourceUrl(file)).toBe(site + file);
    }
    expect(portableResourceUrl(resourceUrl('./portraits/示例.webp'))).toBe('/portraits/示例.webp');
  });
  it('不改写自定义链接、非资源目录、跨目录路径和外部存档内容', () => {
    for (const path of ['//a/portraits/', '/wiki/../portraits/a', '/wiki/%2E%2e/api', '/wiki/%252e%252e/a',
      '/portraits\\x/y', '/worlddetail-extra/', '/api/worlddetail/overrides', '/presets/data', 'data:image/png;base64,AA==',
      'https://example.org/a', 'https://zhushen-space.pages.dev.evil.invalid/portraits/a', '/bgm/manifest.json']) {
      expect(resourceUrl(path)).toBe(path);
      expect(portableResourceUrl(path)).toBe(path);
    }
    vi.stubEnv('MODE', 'production');
    expect(resourceUrl('/wiki/')).toBe('/wiki/');
    vi.stubEnv('MODE', 'mobile');
    setLocalResourcePacks([local('wiki')]);
    expect(resourceUrl('/wiki/')).toBe(site + '/wiki/');
  });
  it('并发点同一个世界只取一个文件，读取旧离线包仍使用原分片', async () => {
    const name = '单项核对世界';
    const id = '1a'.repeat(16);
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      calls.push(path);
      const data = path.endsWith('manifest.json') ? { worlds: { [name]: { s: 1, l: 'main', item: path.startsWith(site) ? id : undefined } } }
        : { [name]: { p: path.startsWith(site) ? '云端' : '离线' } };
      return Response.json(data);
    });
    const one = await Promise.all([getBaseWorldDetail(name), getBaseWorldDetail(name)]);
    expect(one.map(v => v?.plot)).toEqual(['云端', '云端']);
    await getBaseWorldDetail(name);
    expect(calls).toEqual([site + '/worlddetail/manifest.json', site + '/worlddetail/items/' + id + '.json']);
    setLocalResourcePacks([local('worlddetail')]);
    expect((await getBaseWorldDetail(name))?.plot).toBe('离线');
    expect(calls.slice(2)).toEqual(['/worlddetail/manifest.json', '/worlddetail/s1.json']);
  });
});
