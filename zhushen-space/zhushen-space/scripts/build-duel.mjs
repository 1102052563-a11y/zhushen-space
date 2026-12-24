import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const common={configFile:false,define:{'process.env.NODE_ENV':JSON.stringify('production')}, plugins:[react()],logLevel:'warn'};
if(process.argv.includes('--game')) {
  const reuse = process.argv.includes('--reuse-public') && existsSync('dist-duel/manifest.webmanifest');
  await build({...common,logLevel:'info',publicDir:reuse ? false : 'public',build:{
    target:'es2022',rollupOptions:{maxParallelFileOps:24},outDir:'dist-duel',
    chunkSizeWarningLimit:8000,emptyOutDir:false,
  }});
  const entry='dist-duel/index.html';
  writeFileSync(entry,readFileSync(entry,'utf8').replace('<title>轮回乐园</title>','<title>战斗独立测试版 · 轮回乐园</title>'));
  console.log('整卡构建完成');
}
const res=await build({...common,plugins:[react()],publicDir:false,build:{
  write:false,cssCodeSplit:false,lib:{entry:resolve('src/training.tsx'),name:'TrainingRoom',formats:['iife']},
  rollupOptions:{output:{inlineDynamicImports:true}}, minify:'esbuild',chunkSizeWarningLimit:8000
}});
const files=(Array.isArray(res)?res[0]:res).output;
const code=files.find(f=>f.type==='chunk' && f.isEntry).code;
const styles=files.filter(f=>f.fileName.endsWith('.css')).map(f=>f.source).join(' ')
  .replace(/@font-face\s*\{[^}]*msvista\.woff2[^}]*\}/ig,'');
const template=readFileSync('training.html','utf8');
const output=template.replace('</head>',()=>'<style>'+styles+'</style></head>')
  .replace(/<script type="module"[^>]+><\/script>/,()=>'<script>'+code.replace(/<\/script/gi,'<\\/script')+'</script>');
mkdirSync('dist-duel',{recursive:true});
writeFileSync('dist-duel/training.html',output);
console.log('独立演练场已生成',output.length);

