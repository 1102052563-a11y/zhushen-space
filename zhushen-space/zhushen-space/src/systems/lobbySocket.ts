import { mpWsBase } from './mpConfig';
import { chatAvatarVer, chatDicebearSeed } from './chatIdentity';
import { chatNameColor } from './chatCosmetics';

type ConnectionPatch = { status?: 'connecting' | 'connected'; error?: string | null };

// 三个面板共享协议外层，每个实例独立维护连接、身份与计时器。
export function createLobbySocket<Inbound, Outbound>(
  service: 'assist' | 'shop' | 'trade',
  set: (patch: ConnectionPatch) => void,
  dispatch: (message: Inbound) => void,
  reset: () => void,
) {
  let socket: WebSocket | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let currentToken = '';

  function cleanup() {
    clearInterval(heartbeat);
    clearTimeout(retry);
    const old = socket;
    socket = undefined;
    if (old) {
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch { /* 已断开 */ }
    }
  }

  function connect(name: string, token: string) {
    cleanup();
    const nick = (name || '').trim() || '道友';
    if (token) currentToken = token;
    set({ status: 'connecting', error: null });
    const url = `${mpWsBase()}/api/${service}/ws`
      + `?token=${encodeURIComponent(currentToken)}`
      + `&name=${encodeURIComponent(nick)}`
      + `&avv=${chatAvatarVer()}`
      + `&ds=${encodeURIComponent(chatDicebearSeed())}`
      + `&nc=${encodeURIComponent(chatNameColor())}`;
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      if (socket !== ws) return;
      heartbeat = setInterval(() => { try { ws.send('ping'); } catch { /* 等待关闭事件 */ } }, 25000);
      set({ status: 'connected', error: null });
    };
    ws.onmessage = (event) => {
      if (socket !== ws || event.data === 'pong') return;
      let message: Inbound;
      try { message = JSON.parse(event.data); } catch { return; }
      dispatch(message);
    };
    ws.onerror = () => {
      if (socket === ws) set({ error: '连接错误' });
    };
    ws.onclose = () => {
      if (socket !== ws) return; // 切换或离开后，旧连接的迟到事件不得重启连接。
      socket = undefined;
      clearInterval(heartbeat);
      retry = setTimeout(() => connect(nick, currentToken), 2000);
      set({ status: 'connecting' });
    };
  }

  function sendRaw(message: Outbound) {
    if (socket?.readyState !== 1) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  function leave() {
    cleanup();
    reset();
  }

  return { connect, leave, sendRaw, isOpen: () => socket?.readyState === 1 };
}
