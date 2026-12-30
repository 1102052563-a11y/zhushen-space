// 这些目录已经由 Cloudflare Pages 或同路径的 R2 函数提供。只重写内置路径，绝不转发自定义 URL。
const directories = /^\/(bgm|enhance-bosses|joy-girls|novel-vectors|outfit-packs|portraits|wiki|wiki-shenmi|wiki-vectors|worldbook-vectors|worlddetail)(?:\/|$)/;
const origin = 'https://zhushen-space.pages.dev';
const desktop = () => import.meta.env.MODE === 'desktop' && !import.meta.env.DEV;
let installed = new Set<string>();

type LocalPack = { id: string; installedVersion: string | null; damaged: boolean };
export function setLocalResourcePacks(packs: readonly LocalPack[]) {
  installed = new Set(packs.filter(p => p.installedVersion && !p.damaged).map(p => p.id));
}

function optionalPath(path: string) {
  if (!path.startsWith('/') && !path.startsWith('./')) return;
  const relative = path.replace(/^\.\//, '/');
  const id = directories.exec(relative)?.[1];
  if (!id || /[\\\x00-\x1f\x7f]|%(?:2f|5c|00|25)/i.test(relative)) return;
  const segments = relative.split(/[?#]/, 1)[0].replace(/%2e/gi, '.').split('/');
  if (segments.some(part => part === '.' || part === '..')) return;
  return { id, relative };
}

/** 仅用于离线包没有的单项资源，例如在线成衣目录。网页和开发环境仍为同源。 */
export function cloudResourceUrl(path: string): string {
  if (!desktop() && import.meta.env.MODE !== 'mobile') return path;
  const entry = optionalPath(path);
  if (!entry || (desktop() && entry.id === 'bgm')) return path;
  return origin + entry.relative;
}

export function resourceUrl(path: string): string {
  if (desktop()) {
    const id = optionalPath(path)?.id;
    if (!id || installed.has(id)) return path;
  }
  return cloudResourceUrl(path);
}

/** 存档只记录内置目录路径，换机时按目标设备的安装情况重新选择来源。 */
export function portableResourceUrl(path: string): string {
  if ((!desktop() && import.meta.env.MODE !== 'mobile') || !path.startsWith(origin + '/')) return path;
  return optionalPath(path.slice(origin.length))?.relative ?? path;
}
