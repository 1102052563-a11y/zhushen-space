/**
 * 手机安装包只内置主程序和基础资源。可选资源目录与 src-tauri/resources.txt
 * 一致，在使用时直连资源站。打包内的文件、用户填写的地址保持原样。
 */
const remotePack = /^\/(?:bgm|enhance-bosses|joy-girls|novel-vectors|outfit-packs|portraits|wiki|wiki-shenmi|wiki-vectors|worldbook-vectors|worlddetail)(?:\/|$)/;

export function resourceUrl(path: string): string {
  if (import.meta.env.MODE !== 'mobile') return path;
  const relative = path.replace(/^\.\//, '/');
  return remotePack.test(relative) ? 'https://zhushen-space.pages.dev' + relative : path;
}
