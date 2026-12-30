import { parse, init } from 'es-module-lexer';
import jquery from 'jquery/dist/jquery.min.js?raw';
import widgets from 'jquery-ui-dist/jquery-ui.min.js?raw';
import lodash from 'lodash/lodash.min.js?raw';
import moment from 'moment/min/moment.min.js?raw';
import handlebars from 'handlebars/dist/handlebars.min.js?raw';
import yaml from '../../node_modules/js-yaml/dist/js-yaml.min.js?raw';
import hljs from '../../node_modules/@highlightjs/cdn-assets/highlight.min.js?raw';
import popper from '../../node_modules/@popperjs/core/dist/umd/popper.min.js?raw';
import showdown from '../../node_modules/showdown/dist/showdown.min.js?raw';
import compat from './compat.js?raw';
import bootstrap from './runtime.js?raw';
import skin from './frame.css?raw';
import icons from '@fortawesome/fontawesome-free/css/fontawesome.min.css?raw';
import solid from '@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2?url';
import regular from '@fortawesome/fontawesome-free/webfonts/fa-regular-400.woff2?url';
import scripts from './localScripts.js?raw';
import twintail from './twintailRuntime.js?raw';
import metheus from './metheusRuntime.js?raw';
import gallery from './metheusGalleryShim.js?raw';
import story from './storyRuntime.js?raw';
import type { PluginPackage } from './packages';

const libs = [jquery, widgets, lodash, moment, handlebars, yaml, hljs, popper, showdown];
const base = 'https://plugins.invalid';
async function font(url:string) {
  const res=await window.fetch(url,{signal:AbortSignal.timeout(10000)});
  if (!res.ok) throw Error('无法读取插件图标。');
  const data=new Uint8Array(await res.arrayBuffer());
  let value='';
  for(let i=0;i<data.length;i+=16384)value+=String.fromCharCode(...data.subarray(i,i+16384));
  return 'data:font/woff2;base64,'+btoa(value);
}
export async function prepareModules(plugins: PluginPackage[]) {
  await init;
  const modules:Record<string,string> = {};
  const core = new Set<string>();
  const files:Record<string,string> = {};
  const entries = [];
  const text=(s:string)=>new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
  for (const p of plugins) {
    const root='/scripts/extensions/third-party/'+p.id+'/';
    for (const [file,body] of Object.entries(p.files)) {
      // Only offer files from our versioned extension archives to the isolated frame.
      if (/\.(js|mjs|css|html|json)$/i.test(file)) files[root+file]=text(body);
    }
    const entry = new URL(p.manifest.js,base+root).pathname;
    if (!files[entry]) throw Error(p.id+' 缺少插件入口。');
    entries.push({id:p.id,version:p.version,entry,css:files[root+p.manifest.css]||''});
  }
  function link(path:string) {
    if (Object.hasOwn(modules,path)) return;
    const source=files[path];
    if (!source) { core.add(base+path); return; }
    modules[path]='';
    let output=source;
    for (const {s,e,n,d} of [...parse(source)[0]].reverse()) {
      if (!n || !n.startsWith('.') && !n.startsWith('/')) continue;
      const full=new URL(n,base+path);
      if (full.origin!==base) continue;
      link(full.pathname);
      const spec=base+full.pathname;
      output=output.slice(0,s)+(d===-1 ? spec : JSON.stringify(spec))+output.slice(e);
    }
    modules[path]=output;
    delete files[path];
  }
  for (const p of entries) link(p.entry);
  const helper=entries.find(p=>p.id==='JS-Slash-Runner');
  if(helper){
    // Keep the upstream archive intact. Adapt the helper's hidden script surface
    // to the same isolated JS realm, and omit its optional Vue devtools CDN.
    modules[helper.entry]=modules[helper.entry]
      .replace(/\x60iframe\x60(?=,\w+\(\{id:\x60TH-script--)/g,'\x60lh-local-script\x60')
      .replaceAll('https://testingcf.jsdelivr.net/npm/vue/dist/vue.runtime.global.prod.min.js','data:text/javascript,');
  }
  const fonts=await Promise.all([solid,regular].map(font));
  return { modules, core:[...core], entries, files, libs, base,fonts };
}

export function createFrame() {
  const frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts allow-downloads');
  frame.referrerPolicy='no-referrer';
  frame.title='插件工作区';
  frame.style.cssText='display:block;width:100%;height:100%;border:0;background:#101720;color-scheme:dark';
  // No same-origin access, external script URLs, network, child navigation of the host or game credentials.
  frame.srcdoc='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\' blob: data:; style-src \'unsafe-inline\' blob:; img-src data: blob:; font-src data: blob:; connect-src \'none\'; frame-src blob: data: about:; worker-src blob:; base-uri \'none\'; form-action \'none\'">'+
    '<style>'+icons+skin+'</style></head><body>'+
    '<main id="extensions_settings"></main><section id="extensions_settings2"></section>'+
    '<div id="chat" hidden></div><div id="form_sheld"><div id="extensionsMenu"></div><div id="send_form"><textarea id="send_textarea" placeholder="在此输入内容，再填入游戏草稿"></textarea><button id="send_but">填入草稿</button></div></div>'+
    '<div id="notices" role="status"></div><script>'+[compat,scripts,story,twintail,gallery,metheus,bootstrap].join('\n')+'</script></body></html>';
  return frame;
}
