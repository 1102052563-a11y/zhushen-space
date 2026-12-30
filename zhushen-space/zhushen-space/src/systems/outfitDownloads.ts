import { cloudResourceUrl, resourceUrl } from '../platform/resourceUrl';
import { parseOutfitPack, type ParsedPack } from './outfitPack';

export interface OutfitDownload {
  id: string;
  packName: string;
  key: string;
  name: string;
  tags: string;
  bytes: number;
}
export interface BuiltinPack { id: string; name: string; count: number; shards: string[] }

const itemId = /^[0-9a-f]{32}$/;
const shardFile = /^pack\d+-s\d+\.json$/;

async function readFile(url: string, timeoutMs: number) {
  const response = await globalThis.fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`资源读取失败（HTTP ${response.status}）`);
  return response;
}

// 严格模式重复挂载或快速切换标签时只共用进行中的请求，失败后允许立即重试。
let catalogRequest: Promise<OutfitDownload[]> | null = null;
export function listOutfitDownloads(): Promise<OutfitDownload[]> {
  return catalogRequest ??= readCatalog().finally(() => { catalogRequest = null; });
}

/** 离线整包没有单套目录。这里只取云端元数据，绝不自动请求分片。 */
async function readCatalog(): Promise<OutfitDownload[]> {
  const response = await readFile(cloudResourceUrl('/outfit-packs/items/index.json'), 15_000);
  const packs = await response.json();
  const entries: OutfitDownload[] = [];
  const seen = new Set<string>();
  if (Array.isArray(packs)) {
    for (const p of packs) {
      if (typeof p?.name !== 'string' || !p.name.trim() || !Array.isArray(p.items)) continue;
      for (const item of p.items) {
        if (typeof item?.id !== 'string' || !itemId.test(item.id)
          || typeof item.name !== 'string' || !item.name.trim() || typeof item.tags !== 'string'
          || !Number.isSafeInteger(item.bytes) || item.bytes <= 0
          || typeof item.key !== 'string' || !item.key.startsWith(p.name + '#')
          || !item.key.slice(p.name.length + 1).trim() || seen.has(item.key)) continue;
        const { id, key, name, tags, bytes } = item;
        entries.push({ id, key, name, tags, bytes, packName: p.name });
        seen.add(key);
      }
    }
  }
  if (!entries.length) throw new Error('未找到可下载的成衣');
  return entries;
}

export async function downloadOutfit(item: OutfitDownload): Promise<ParsedPack> {
  if (!itemId.test(item.id)) throw new Error('无效的成衣文件名');
  const response = await readFile(cloudResourceUrl(`/outfit-packs/items/${item.id}.json`), 60_000);
  const pack = parseOutfitPack(await response.text());
  if (pack.charName !== item.packName || pack.skipped || pack.outfits.length !== 1 || pack.outfits[0].key !== item.key) {
    throw new Error('下载内容与所选成衣不符，请刷新目录后重试');
  }
  return pack;
}

export function filterOutfitDownloads(items: OutfitDownload[], query: string) {
  const words = query.trim().toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter(item => {
    const text = [item.packName, item.name, item.tags].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function outfitSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1048576).toFixed(1)} MiB`;
}

/** 仅在用户展开整包选项后读取，已安装离线包时使用本地文件。 */
export async function listBuiltinPacks(): Promise<BuiltinPack[]> {
  const response = await readFile(resourceUrl('/outfit-packs/manifest.json'), 15_000);
  const packs = await response.json();
  const valid = Array.isArray(packs) && packs.filter(p =>
    typeof p?.name === 'string' && typeof p.id === 'string' && Number.isSafeInteger(p.count)
    && Array.isArray(p.shards) && p.shards.length && p.shards.every((file: unknown) =>
      typeof file === 'string' && shardFile.test(file) && file.startsWith(p.id + '-')));
  if (!valid || !valid.length) throw new Error('暂无可导入的整包');
  return valid;
}

export async function readOutfitShard(file: string): Promise<ParsedPack> {
  if (!shardFile.test(file)) throw new Error('无效的成衣分片文件名');
  const response = await readFile(resourceUrl(`/outfit-packs/${file}`), 120_000);
  return parseOutfitPack(await response.text());
}
