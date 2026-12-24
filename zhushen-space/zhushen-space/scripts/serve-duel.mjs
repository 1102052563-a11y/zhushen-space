import {preview} from 'vite';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
if(!existsSync('dist-duel/training.html')) throw Error('独立测试版尚未构建，请在此目录运行 node scripts/build-duel.mjs --game');
const app=await preview({
  configFile:false,
  build:{outDir:'dist-duel'},
  preview:{host:'127.0.0.1',port:14637,strictPort:true,open:!process.argv.includes('--no-open')},
});
console.log('独立测试版使用本机 14637 端口。关闭此窗口即停止服务。');
app.printUrls();
