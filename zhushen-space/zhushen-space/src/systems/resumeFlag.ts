/* 续玩标志（跨 location.reload 传递「重启后回到游戏」的信号）
   ─────────────────────────────────────────────────────────────
   普通读档和异常恢复跨页传递。原页重放只登记互斥凭据，正文与附件不进 Web Storage。

   【为何从 sessionStorage 改用 localStorage】
   原实现把标志写进 sessionStorage，但在部分手机环境——微信/QQ 内置浏览器、iOS 隐私模式、
   以及「添加到主屏幕」的 PWA 独立窗口——sessionStorage 跨 location.reload() 会丢失，或 setItem
   直接抛 QuotaExceeded 被 catch 吞掉。结果重启后读不到标志 → started=false → 读档后弹回主界面
   （用户报「手机读存档读不了，点了直接回主界面」的根因；存档数据其实已落 localStorage/IndexedDB，
   丢的只是这个「回到游戏」的信号）。localStorage 跨 reload 在各端稳定存活。

   【为何加时间戳 + TTL】localStorage 不像 sessionStorage 在标签关闭时自动清除。若只写不清，下次
   重新打开 App 会误判为「有续玩标志」而自动跳进上一局、绕过主界面。故写入带 t=Date.now()，读取仅在
   TTL 内有效（只覆盖「reload 那一瞬」），过期即视为无并顺手清掉（含体积较大的 revar 载荷）。 */

const TTL = 60_000;   // 标志有效期（ms）：只需覆盖 reload 重启这一小段；超时即失效，防陈旧标志误触发续玩

export const PENDING_STARTED_KEY = 'drpg-pending-started';
export const PENDING_REGEN_KEY = 'drpg-pending-regen';
export const PENDING_REVAR_KEY = 'drpg-pending-revar';
export const PENDING_ROLLBACK_KEY = 'drpg-pending-rollback';
const CLAIM_KEY = 'drpg-replay-claim';
const newId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);

export function resumingGame() {
  return !!(getResumeFlag(PENDING_STARTED_KEY) || getResumeFlag(PENDING_REGEN_KEY) ||
    getResumeFlag(PENDING_REVAR_KEY) || getResumeFlag(PENDING_ROLLBACK_KEY));
}

// 只有已进入游戏时，动态模块过期触发的自动刷新才需要新建续玩标志。
// 初始封面也会加载主模块，此时保留原有读档或重算标志即可。
let gameActive = false;
export function setGameActive(active: boolean) {
  gameActive = active;
}
export function prepareChunkReload() {
  if (gameActive) setResumeFlag(PENDING_STARTED_KEY);
}

interface Wrapped { __rf: 1; v: string; t: number; ready?: 0 | 1; id?: string }

function isWrapped(o: unknown): o is Wrapped {
  return !!o && typeof o === 'object' && (o as Wrapped).__rf === 1;
}

/** 写续玩标志。value 可为任意字符串（如 revar 的 JSON 载荷），默认 '1'。 */
export function setResumeFlag(key: string, value = '1'): void {
  const payload = JSON.stringify({ __rf: 1, v: value, t: Date.now() } as Wrapped);
  try {
    localStorage.setItem(key, payload);
    try { sessionStorage.removeItem(key); } catch { /* 会话存储可能不可用 */ }
  } catch {
    // 后备路径也保留过期时间，避免刷新时取到上次遗留的行动。
    try { sessionStorage.setItem(key, payload); } catch { return; }
    try { localStorage.removeItem(key); } catch { /* 隐私模式 */ }
  }
}

export function clearReplay() {
  clearResumeFlag(CLAIM_KEY);
  clearResumeFlag(PENDING_REGEN_KEY);
  clearResumeFlag(PENDING_REVAR_KEY);
  clearResumeFlag(PENDING_ROLLBACK_KEY);
}

// 页内重放直接交接，避免大附件超出配额，或被另一个正在启动的标签页领走。
export type ReplayReceiver = (intent: StartupIntent) => void;
export function stageReplay(key: typeof PENDING_REGEN_KEY | typeof PENDING_REVAR_KEY | typeof PENDING_ROLLBACK_KEY,
  value: string, receive?: ReplayReceiver) {
  clearReplay();
  if (receive) {
    const confirm = claimReplay();
    if (!confirm) throw Error('无法登记重放凭据，已取消回退。请检查存储权限。');
    return () => receive({
      started: true, blocked: false, confirm,
      regen: key === PENDING_REGEN_KEY ? value : null,
      revar: key === PENDING_REVAR_KEY ? value : null,
      returned: key === PENDING_ROLLBACK_KEY ? value : null,
    });
  }
  // 跨页恢复先预留空间。未提交的标志在异常关页后无效，避免重复执行同一回合。
  const payload: Wrapped = { __rf: 1, t: Date.now(), v: value, ready: 0,
    id: newId() };
  const staged = JSON.stringify(payload);
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = globalThis[name];
      storage.setItem(key, staged);
      if (storage.getItem(key) !== staged) continue;
      return () => {
        if (storage.getItem(key) !== staged) throw new Error('恢复记录已变化');
        storage.setItem(key, JSON.stringify({ ...payload, t: Date.now(), ready: 1 }));
      };
    } catch { /* 换用当前标签页存储 */ }
  }
  throw new Error('无法保存重放记录，已取消回退。请检查存储空间。');
}

/** 兼容旧版裸字符串。两种存储中的新格式标志具有相同的有效期。 */
export function getResumeFlag(key: string): string | null {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = globalThis[name];
      const raw = storage.getItem(key);
      if (raw == null) continue;
      let value: unknown;
      try { value = JSON.parse(raw); } catch { return raw; }
      if (!isWrapped(value)) return raw;
      const age = Date.now() - value.t;
      if (typeof value.v === 'string' && Number.isSafeInteger(value.t) && age >= 0 && age < TTL &&
          (value.ready === undefined || value.ready === 0 || value.ready === 1)) return value.ready === 0 ? null : value.v;
      storage.removeItem(key);
    } catch { /* 继续检查另一种存储 */ }
  }
  return null;
}

/** 消费（清除）续玩标志——localStorage 与 sessionStorage 两处都清，杜绝残留。 */
export function clearResumeFlag(key: string): void {
  try { localStorage.removeItem(key); } catch { /* */ }
  try { sessionStorage.removeItem(key); } catch { /* */ }
}

export type StartupIntent = {
  started: boolean;
  regen: string | null;
  revar: string | null;
  returned: string | null;
  blocked: boolean;
  confirm?: () => boolean;
};

// 读库期间其他窗口可能切换到同回合的另一分支。切档会清掉凭据，旧页不能再自动执行。
function claimReplay(): (() => boolean) | undefined {
  const id = newId();
  try { localStorage.setItem(CLAIM_KEY, id); }
  catch { return; }
  return () => {
    try {
      if (localStorage.getItem(CLAIM_KEY) !== id) return false;
      localStorage.removeItem(CLAIM_KEY);
      return true;
    } catch { return false; }
  };
}

/** 启动时一次领取已提交的动作。未提交的记录可能属于另一个正在切档的窗口，不能删除。 */
export async function claimStartupIntent(active: () => boolean): Promise<StartupIntent | undefined> {
  if (!active()) return;
  function take(): StartupIntent | undefined {
    if (!active()) return;
    let blocked = false;
    function read(key: string) {
      const value = getResumeFlag(key);
      if (value === null) return null;
      clearResumeFlag(key);
      if (getResumeFlag(key) !== null) blocked = true;
      return value;
    }
    const started = !!read(PENDING_STARTED_KEY);
    const returned = read(PENDING_ROLLBACK_KEY);
    const regen = read(PENDING_REGEN_KEY);
    const revar = read(PENDING_REVAR_KEY);
    const replay = !!(returned || regen || revar);
    const confirm = replay && !blocked ? claimReplay() : undefined;
    return { started, returned, regen, revar, blocked: blocked || (replay && !confirm), confirm };
  }
  // 有两页同时启动时，只允许一页取走重放记录。无标志的普通启动不等待锁。
  if (!resumingGame()) return { started: false, returned: null, regen: null, revar: null, blocked: false };
  try {
    const locks = globalThis.navigator?.locks;
    if (locks) return await locks.request('drpg-startup-intent', take);
  } catch {
    // 部分隐私窗口允许访问存储但拒绝加锁。可以取回输入，不冒险跨页自动发送。
    const intent = take();
    if (intent) intent.blocked = true;
    return intent;
  }
  return take();
}
