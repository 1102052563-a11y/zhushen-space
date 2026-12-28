import { build } from 'esbuild';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
const out = resolve(process.argv[2] || 'weather-preview');
mkdirSync(out, { recursive: true });
const { outputFiles } = await build({
  entryPoints: ['scripts/weather-preview/preview.tsx'], write: false, outdir: out, bundle: true,
  minify: true, jsx: 'automatic', legalComments: 'inline', define: { 'process.env.NODE_ENV': '"production"' },
});
const source = ext => outputFiles.find(file => file.path.endsWith(ext)).text;
const html = '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>杂项演化 · 天气预览</title><style>'
  + source('.css') + '</style><body><div id="root"></div><script>' + source('.js').replace(/<\/script/gi, '<\\/script') + '</script></body></html>';
writeFileSync(resolve(out, '天气预览.html'), html);
