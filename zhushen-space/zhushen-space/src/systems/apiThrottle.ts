/* 全局 API 请求节流闸门：限制「同时在飞的请求数」+ 强制「两次请求开始之间的最小间隔」。
   缓解中转站 429（请求过于频繁）——每回合正文后物品/主角/NPC/势力/领地/冒险团/杂项/记忆等阶段
   会并发发起大量请求，若都打向同一中转站极易触发限流。所有走 apiChatFallback 的调用共用此闸门。
   （主正文流式调用是单条、不在此列；NAI 生图另有自己的串行队列 naiGate。）*/

let active = 0;
let cap = 1;
let gap = 0;
let lastStart = -Infinity;
let timer: ReturnType<typeof setTimeout> | undefined;
// 只有桌面后台逻辑调用带调度标识。网页和正文前置调用仍受并发上限约束，但不受暂停影响。
interface BackgroundTicket { id: number; cancel: () => void }
interface QueueState { paused: boolean; waiting: readonly number[] }
// 只在两类任务同时等待时计数。网页只有普通队列，继续按到达顺序放行。
export const FOREGROUND_BURST = 3;
let burst = 0;
type Grant = () => void;
const foreground = new Set<Grant>();
const background = new Map<Grant, BackgroundTicket>();
const listeners = new Set<() => void>();
let paused = false;
let snapshot: QueueState = { paused: false, waiting: [] };

const normalizeCap = (value: number) => Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;

function publish() {
  const waiting = Array.from(background.values(), ticket => ticket.id);
  if (paused === snapshot.paused && waiting.length === snapshot.waiting.length
    && waiting.every((id, i) => id === snapshot.waiting[i])) return;
  snapshot = { paused, waiting };
  for (const listener of listeners) listener();
}

/** 仅公开在逻辑闸门等待的任务编号。已放行后即使还在原生层排队/授权，也不再属于此队列。 */
export const backgroundQueue = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot: () => snapshot,
  setPaused(value: boolean) {
    if (value === paused) return;
    paused = value;
    burst = 0;
    pump(true);
  },
  setMaxConcurrent(value: number) {
    const next = normalizeCap(value);
    if (cap === next) return;
    cap = next;
    pump();
  },
  promote(id: number) {
    if (snapshot.waiting.indexOf(id) <= 0) return;
    const entries = [...background];
    const index = entries.findIndex(([, ticket]) => ticket.id === id);
    if (index < 0) return;
    entries.unshift(...entries.splice(index, 1));
    background.clear();
    for (const [grant, ticket] of entries) background.set(grant, ticket);
    publish();
  },
  // 确认框可以传入打开时的编号，避免误取消随后加入或已放行的任务。
  cancelWaiting(ids = snapshot.waiting) {
    const selected = new Set(ids);
    const aborts: Array<() => void> = [];
    // 先整体出队，再触发中止回调。避免逐项中止时放行下一项或逐次刷新列表。
    for (const [grant, ticket] of background) {
      if (!selected.has(ticket.id)) continue;
      background.delete(grant);
      aborts.push(ticket.cancel);
    }
    for (const abort of aborts) abort();
    if (aborts.length) pump(true);
  },
};

function pump(changed = false) {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
  // 全队列共用一个唤醒时间。只有真正放行时才占名额，避免多条等待同时到期。
  if (!background.size) burst = 0;
  while (active < cap && (foreground.size || (!paused && background.size))) {
    const now = performance.now();
    const wait = lastStart + gap - now;
    if (wait > 0) {
      timer = setTimeout(pump, Math.min(Math.ceil(wait), 0x7fffffff));
      break;
    }
    // 只有实际取得名额才消耗优先次数。前置调用与置顶都不能打断已开始的请求。
    const eligible = !paused && background.size > 0;
    let grant: Grant;
    if (eligible && (!foreground.size || burst >= FOREGROUND_BURST)) {
      grant = background.keys().next().value!;
      background.delete(grant);
      burst = 0;
      changed = true;
    } else {
      grant = foreground.values().next().value!;
      foreground.delete(grant);
      if (eligible) burst++;
    }
    lastStart = now;
    active++;
    grant();
  }
  if (changed) publish();
}

/** 等待逻辑调用名额。排队时支持取消，放行后由调用方在 finally 中释放。
 *  网页同时限制启动间隔，桌面将 minGapMs 传 0，由原生层控制实际发送间隔。 */
export function acquireApiSlot(maxConcurrent: number, minGapMs: number, signal?: AbortSignal, ticket?: BackgroundTicket): Promise<() => void> {
  return new Promise((resolve, reject) => {
    function cancel() {
      signal?.removeEventListener('abort', cancel);
      if (ticket ? background.delete(grant) : foreground.delete(grant)) pump(!!ticket);
      reject(new DOMException('已取消排队请求', 'AbortError'));
    }
    function grant() {
      signal?.removeEventListener('abort', cancel);
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        active--;
        pump();
      });
    }
    if (signal?.aborted) return cancel();
    // 每次入队读取最新全局配置，旧请求完成时不会恢复过去的限制。
    cap = normalizeCap(maxConcurrent);
    gap = Number.isFinite(minGapMs) ? Math.max(0, minGapMs) : 0;
    if (ticket) {
      background.set(grant, { id: ticket.id, cancel() {
        // 即使调用方没有传 signal 或取消回调本身未中止信号，也必须结束等待。
        cancel();
        ticket.cancel();
      } });
    } else foreground.add(grant);
    signal?.addEventListener('abort', cancel, { once: true });
    pump(!!ticket);
  });
}
