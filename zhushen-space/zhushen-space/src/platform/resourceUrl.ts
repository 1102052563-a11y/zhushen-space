/**
 * 手机安装包只内置主程序和基础资源。可选资源目录与 src-tauri/resources.txt
 * 一致，在使用时直连资源站。打包内的文件、用户填写的地址保持原样。
 */
const remotePack = /^\/(?:bgm|enhance-bosses|joy-girls|novel-vectors|outfit-packs|portraits|wiki|wiki-shenmi|wiki-vectors|worldbook-vectors|worlddetail)(?:\/|$)/;
const origin = 'https://zhushen-space.pages.dev';

export function resourceUrl(path: string): string {
  if (import.meta.env.MODE !== 'mobile' || !(path.startsWith('/') || path.startsWith('./'))) return path;
  const relative = path.replace(/^\.\//, '/');
  return remotePack.test(relative) && remotePack.test(new URL(origin + relative).pathname) ? origin + relative : path;
}

/** 存档保留可移植的目录路径，让桌面版继续使用本机资源包。 */
export function portableResourceUrl(path: string): string {
  if (import.meta.env.MODE !== 'mobile' || !path.startsWith(origin + '/')) return path;
  const relative = path.slice(origin.length);
  return remotePack.test(relative) ? relative : path;
}
