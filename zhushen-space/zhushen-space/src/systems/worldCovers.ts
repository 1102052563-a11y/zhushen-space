import catalog from '../data/worldCovers.json';
import cloudCatalog from '../data/cloudWorldCovers.json';

const cloud: Record<string, string> = cloudCatalog;
const remote: Record<string, string> = catalog;
const base = 'https://zhushen-space.pages.dev/world-covers/';

// 文件名来自审核过的清单，玩家和模型提供的世界名不参与拼接 URL。
export function remoteWorldCover(name: string): string | undefined {
  const key = name.trim();
  return Object.hasOwn(remote, key) ? remote[key] : undefined;
}

export function cloudWorldCover(name: string): string | undefined {
  const key = name.trim();
  return Object.hasOwn(cloud, key) ? base + cloud[key] : undefined;
}

export function worldCover(name: string): string | undefined {
  const full = cloudWorldCover(name);
  return full ? full + '.sm.webp' : remoteWorldCover(name);
}

// 只在玩家打开高清图时请求原图。复用 HTTP 缓存，不将封面写进存档。
export async function loadWorldCover(name: string, signal: AbortSignal): Promise<Blob> {
  const url = cloudWorldCover(name);
  if (!url) throw Error('未收录高清封面');
  const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok || !/^image\/(jpeg|png|webp)\b/i.test(res.headers.get('content-type') ?? '')) {
    throw Error('无法读取高清封面');
  }
  return res.blob();
}
