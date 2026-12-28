import { Miniflare } from 'miniflare';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 仅开启本地房间和大厅，不挂真实账号、存储或网关。
export async function localWorker(port = 15750, storage = false) {
  const src = fileURLToPath(new URL('./src/', import.meta.url));
  const files = readdirSync(src).filter(f => f.endsWith('.js'));
  const mf = new Miniflare({
    host: '127.0.0.1', port, compatibilityDate: '2026-05-01',
    modulesRoot: src,
    modules: [
      { type: 'ESModule', path: join(src, 'local-entry.mjs'), contents: `
        import game, { RoomDO, LobbyDO } from './index.js';
        export { RoomDO, LobbyDO };
        export default {
          fetch(request, env) {
            const origin = request.headers.get('Origin');
            if (origin && !['http://127.0.0.1:15748', 'http://127.0.0.1:15749',
                'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'].includes(origin))
              return new Response('Local clients only', {status: 403});
            if (!new URL(request.url).pathname.startsWith('/api/multiplayer/'))
              return new Response('Local rooms only', {status: 404});
            return game.fetch(request, env);
          }
        };` },
      ...files.map(name => ({ type:'ESModule', path: join(src, name), contents: readFileSync(join(src, name), 'utf8') })),
    ],
    durableObjects: { ROOMS: { className:'RoomDO', useSQLite:true }, LOBBY: { className:'LobbyDO', useSQLite:true } },
    durableObjectsPersist: storage,
  });
  try { await mf.ready; return mf; }
  catch (error) { await mf.dispose(); throw error; }
}
