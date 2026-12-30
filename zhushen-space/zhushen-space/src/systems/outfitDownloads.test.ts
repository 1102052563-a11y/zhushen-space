import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadOutfit, filterOutfitDownloads, listBuiltinPacks, listOutfitDownloads, outfitSize, readOutfitShard,
} from './outfitDownloads';

vi.mock('../platform/resourceUrl', () => ({
  cloudResourceUrl: (path: string) => 'https://cloud.example' + path,
  resourceUrl: (path: string) => 'local:' + path,
}));

const first = { id: 'a'.repeat(32), name: '红风衣', tags: '秋季,Classic', key: '测试包#coat', bytes: 1200 };
const second = { id: 'b'.repeat(32), name: '雨衣', tags: '春季', key: '测试包#rain', bytes: 1600 };
const manifest = [{ id: 'pack1', name: '测试包', items: [first, second] }];
const selected = { ...first, packName: '测试包' };
const source = { id: 'coat', name: '红风衣', season: '秋季', style: 'Classic' };
const pack = { charName: '测试包', outfits: [source] };

function mockFiles(...files: unknown[]) {
  const get = vi.fn(async (_url: string, _options: RequestInit) => {
    if (!files.length) throw new Error('意外的网络请求');
    const data = files.shift();
    return data instanceof Response ? data : Response.json(data);
  });
  vi.stubGlobal('fetch', get);
  return get;
}

afterEach(() => vi.unstubAllGlobals());

describe('按套下载成衣', () => {
  it('打开和搜索只读取轻量目录，选择后只请求对应文件，沿用整包去重键', async () => {
    const get = mockFiles(manifest, pack);
    const [items] = await Promise.all([listOutfitDownloads(), listOutfitDownloads()]);
    expect(items).toHaveLength(2);
    expect(filterOutfitDownloads(items, '秋季，风衣 classic')).toEqual([selected]);
    expect(filterOutfitDownloads(items, '测试包')).toHaveLength(2);
    expect(filterOutfitDownloads(items, '春季 风衣')).toHaveLength(0);
    expect(get).toHaveBeenCalledTimes(1);
    const parsed = await downloadOutfit(items[0]);
    expect(parsed.outfits.map(o => o.key)).toEqual(['测试包#coat']);
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      'https://cloud.example/outfit-packs/items/index.json',
      `https://cloud.example/outfit-packs/items/${first.id}.json`,
    ]);
    for (const [, options] of get.mock.calls) expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('不把目录里的非法路径和无效元数据用于下载', async () => {
    const invalid = [
      { ...first, id: '../pack1-s1' }, { ...first, id: 'A'.repeat(32) }, { ...first, bytes: -1 },
      { ...first, key: '其他包#coat' }, { ...first, key: '测试包#' }, { ...first, name: '' }, null,
    ];
    const get = mockFiles([{ ...manifest[0], items: [...invalid, first, first] }]);
    expect(await listOutfitDownloads()).toEqual([selected]);
    await expect(downloadOutfit({ ...selected, id: '../pack1-s1' })).rejects.toThrow('文件名');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...pack, charName: '别的包' },
    { ...pack, outfits: [{ ...source, id: 'rain' }] },
    { ...pack, outfits: [source, source] },
    { ...pack, outfits: [source, {}] },
  ])('拒绝与所选条目不符或包含多套的响应 %#', async data => {
    mockFiles(data);
    await expect(downloadOutfit(selected)).rejects.toThrow('不符');
  });

  it('目录或单套读取失败可重试，失败时不降级拉整包', async () => {
    const get = mockFiles(new Response('', { status: 503 }), manifest, new Response('', { status: 404 }), pack);
    await expect(listOutfitDownloads()).rejects.toThrow('503');
    const items = await listOutfitDownloads();
    await expect(downloadOutfit(items[0])).rejects.toThrow('404');
    await expect(downloadOutfit(items[0])).resolves.toMatchObject({ charName: '测试包' });
    expect(get.mock.calls.map(([url]) => url).every(url => url.startsWith('https://cloud.example/outfit-packs/items/'))).toBe(true);
  });

  it('按实际文件字节数展示大小', () => {
    expect(outfitSize(900)).toBe('900 B');
    expect(outfitSize(1280)).toBe('1.3 KiB');
    expect(outfitSize(1572864)).toBe('1.5 MiB');
  });

  it('手动整包导入仍走已安装的离线资源路径，且不读取越级分片', async () => {
    const builtin = { id: 'pack1', name: '测试包', count: 1, shards: ['pack1-s1.json'] };
    const get = mockFiles([builtin, { ...builtin, shards: ['../pack1-s1.json'] }], pack);
    expect(await listBuiltinPacks()).toEqual([builtin]);
    await expect(readOutfitShard('../pack1-s1.json')).rejects.toThrow('文件名');
    const parsed = await readOutfitShard('pack1-s1.json');
    expect(parsed.outfits[0].key).toBe(selected.key);
    expect(get.mock.calls.map(([url]) => url)).toEqual(['local:/outfit-packs/manifest.json', 'local:/outfit-packs/pack1-s1.json']);
  });
});
