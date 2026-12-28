// 联机配置 + 本机身份。后端地址默认指向已部署的 Worker，可被 localStorage / vite env 覆盖。

const DEFAULT_MP_BASE = 'https://zhushen-multiplayer.1102052563.workers.dev';

export function mpBase(): string {
  try {
    const o = localStorage.getItem('drpg-mp-base');
    if (o) return o.replace(/\/+$/, '');
  } catch {}
  const env = (import.meta as any)?.env?.VITE_MP_BASE;
  return String(env || DEFAULT_MP_BASE).replace(/\/+$/, '');
}
export function mpWsBase(): string {
  return mpBase().replace(/^http/i, 'ws');
}

// 本机稳定身份（建房/进房都带这个 pid；房主权威靠 pid===hostId 判定）
export function myPlayerId(): string {
  try {
    let id = localStorage.getItem('drpg-mp-pid');
    if (!id) {
      id = 'p-' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
      localStorage.setItem('drpg-mp-pid', id);
    }
    return id;
  } catch {
    return 'p-' + Math.random().toString(36).slice(2);
  }
}
export function myMpName(): string {
  try { return localStorage.getItem('drpg-mp-name') || ''; } catch { return ''; }
}
export function setMpName(n: string) {
  try { localStorage.setItem('drpg-mp-name', n); } catch {}
}

// 专用入口固定连接本机或同源网关。桌面客户端可按窗口切换房间，其他服务仍使用原配置。
const LOOPBACK_ROOMS = 'http://127.0.0.1:15750';
const ROOM_CHOICE = 'drpg-mp-local-room-v1';
export function lanClient() {
  return typeof location !== 'undefined' && location.protocol === 'http:' && location.port === '15751';
}
export function desktopRooms() {
  return typeof location !== 'undefined' &&
    (location.hostname === 'tauri.localhost' || location.protocol === 'tauri:');
}
let localRooms = false;
try { localRooms = desktopRooms() && sessionStorage.getItem(ROOM_CHOICE) === '1'; } catch {}
export function setLocalRooms(on: boolean) {
  if (!desktopRooms()) return;
  localRooms = on;
  try { sessionStorage.setItem(ROOM_CHOICE, on ? '1' : '0'); } catch {}
}
export function localClient() {
  return localRooms || (typeof location !== 'undefined' && location.hostname === '127.0.0.1' &&
    location.protocol === 'http:' && ['15748', '15749'].includes(location.port));
}
export function roomBase() {
  return lanClient() ? location.origin : localClient() ? LOOPBACK_ROOMS : mpBase();
}
export function roomWsBase() {
  return roomBase().replace(/^http/i, 'ws');
}

// 公开玩家编号之外，独立见闻房用本机凭据确认重连身份。
const sessionKeys = new Map<string, string>();
export function mpClientKey(): string {
  const key = 'drpg-mp-private-key-v1:' + roomBase();
  let sessionKey = sessionKeys.get(key);
  if (sessionKey) return sessionKey;
  try { sessionKey = localStorage.getItem(key) || undefined; } catch {}
  if (!sessionKey) {
    sessionKey = crypto.randomUUID();
    try { localStorage.setItem(key, sessionKey); } catch {}
  }
  sessionKeys.set(key, sessionKey);
  return sessionKey;
}
