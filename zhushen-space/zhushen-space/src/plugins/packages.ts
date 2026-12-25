import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../platform';

export const bundled = [
  { id:'JS-Slash-Runner', name:'酒馆助手', version:'4.13.2' },
  { id:'ST-Prompt-Template', name:'提示词模板', version:'1.17.10.1' },
];
interface Metadata { id:string; version:string; current?:boolean; revision?:string }
export interface PluginPackage extends Metadata {
  files: Record<string,string>;
  manifest: { js:string; css?:string; version:string };
}
function local<T>(action:string, plugin?:string):Promise<T> {
  return invoke<T>('plugin_package', { request:{action,plugin} });
}
export function requireId(id:string) {
  if (!bundled.some(p=>p.id===id)) throw Error('未支持的插件。');
  return id;
}
export const versions = ():Promise<Metadata[]> => isDesktop() ? local('list') : Promise.resolve(bundled);
export async function manage(action:'check'|'update'|'reset',id:string) {
  if (!isDesktop()) throw Error('在线更新请使用桌面版。');
  return local<Metadata>(action,requireId(id));
}

export async function readPackage(id:string):Promise<PluginPackage> {
  requireId(id);
  if (isDesktop()) return local('read',id);
  const { unzipSync,strFromU8 } = await import('fflate');
  const base = import.meta.env.MODE === 'mobile' ? '/game-plugins/' : '/plugins/';
  const response = await window.fetch(base+id+'.zip',{ signal:AbortSignal.timeout(30000) });
  if (!response.ok) throw Error('无法加载本地插件包 '+response.status);
  const bytes = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const manifest = JSON.parse(strFromU8(bytes['manifest.json']));
  const files:Record<string,string>={};
  for (const [name,data] of Object.entries(bytes)) {
    let text='';
    for (let i=0;i<data.length;i+=16384) text+=String.fromCharCode(...data.subarray(i,i+16384));
    files[name]=btoa(text);
  }
  return { id, manifest, files, version:manifest.version };
}
