import { afterEach, expect, it, vi } from 'vitest';
import { mpBase, roomBase, mpWsBase, roomWsBase, mpClientKey, setLocalRooms } from './mpConfig';

function open(url: string) {
  vi.stubGlobal('location', new URL(url));
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'drpg-mp-base' ? 'https://custom.test/' : null,
    setItem: vi.fn() });
}
afterEach(() => { setLocalRooms(false); vi.unstubAllGlobals(); });

it('普通页面沿用主版配置，本机及局域网入口固定路由', () => {
  open('https://game.test');
  expect(roomWsBase()).toBe('wss://custom.test');
  for (const port of [15748, 15749]) {
    open('http://127.0.0.1:' + port);
    expect(roomBase()).toBe('http://127.0.0.1:15750');
    expect(mpBase()).toBe('https://custom.test');
  }
  open('http://192.168.1.20:15751');
  expect(roomWsBase()).toBe('ws://192.168.1.20:15751');
});

it('桌面版切换房间时隔离重连凭据，聊天和云端服务维持原地址', () => {
  open('http://tauri.localhost');
  const online = mpClientKey();
  setLocalRooms(true);
  expect(roomWsBase()).toBe('ws://127.0.0.1:15750');
  expect(mpClientKey()).not.toBe(online);
  expect(mpWsBase()).toBe('wss://custom.test');
  setLocalRooms(false);
  expect(roomBase()).toBe('https://custom.test');
  expect(mpClientKey()).toBe(online);
});
