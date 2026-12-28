import { localWorker } from '../multiplayer-worker/local.mjs';
import { fileURLToPath } from 'node:url';
import { preview } from '../zhushen-space/zhushen-space/scripts/preview-mp.mjs';
import { existsSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { openGateway, pickAddress } from './lan.mjs';

const client = fileURLToPath(new URL('../zhushen-space/zhushen-space/', import.meta.url));
const host = '127.0.0.1';
const pages = [15748, 15749];
const servers = [];
const lan = process.argv.includes('--lan');
const storage = fileURLToPath(new URL(process.argv.includes('--verification') ? './验证记录/.local-worker/' : './房间数据/', import.meta.url));
let worker;
async function shutdown() {
  await Promise.allSettled(servers.map(s => s.close()));
  await worker?.dispose();
}
try {
  if (!existsSync(client + 'dist/index.html')) throw Error('请先在 zhushen-space 目录执行 npm run build。');
  for (const port of [...pages, 15750]) {
    await new Promise((resolve,reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(port, host, () => probe.close(resolve));
    });
  }
  const address = lan ? await pickAddress() : null;
  mkdirSync(storage, { recursive:true });
  worker = await localWorker(15750, storage);
  for (const port of pages) {
    servers.push(await preview({ root: client, configFile: false, build: { outDir: 'dist' },
      preview: { host, port, strictPort: true, open: false } }));
  }
  console.log('轮回乐园 · 主版联机\n房主入口  http://127.0.0.1:15748/');
  if (address) {
    const gateway = await openGateway(address);
    servers.push(gateway);
    console.log('队友在同一局域网打开  ' + gateway.origin + '/\n本次访问码  ' + gateway.pass +
      '\n进入游戏后，再在联机面板使用房间邀请码。仅供受信任的家庭网络，HTTP 明文传输。请勿做公网端口映射。');
  } else console.log('本机来宾入口  http://127.0.0.1:15749/');
  console.log('下次续玩前请先保存冒险进度。按 Ctrl+C 结束。');
  if (!process.argv.includes('--no-open')) {
    for (const port of lan ? [pages[0]] : pages)
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', 'http://127.0.0.1:' + port + '/'], { windowsHide: true, stdio: 'ignore' });
  }
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, async () => { await shutdown(); process.exit(0); });
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? '端口 ' + error.port + ' 已占用，请检查主版是否已启动。' : error);
  await shutdown();
  process.exitCode = 1;
}
