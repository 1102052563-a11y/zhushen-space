// IndexedDB 的 get 会把整份正文和内嵌回退点反序列化。覆盖固定档时只需要原来的创建时间。
// 只记本页已提交的两个时间戳，不持有对话、角色状态或回退点内容。
const times = new Map<string, number>();
const fixed = (id: string) => id === 'undo-point' || id === 'autosave';
let channel: BroadcastChannel | undefined;

export function clearSlotDates() {
  times.clear();
  channel?.close();
  channel = undefined;
}

function notify(id: string) {
  if (typeof window === 'undefined') return;
  if (typeof BroadcastChannel === 'undefined') return clearSlotDates();
  try {
    if (!channel) {
      channel = new BroadcastChannel('drpg-archive-slot-dates');
      channel.onmessage = event => { times.delete(event.data); };
      window.addEventListener('pagehide', clearSlotDates, { once: true });
    }
    channel.postMessage(id);
  } catch { clearSlotDates(); }
}

// 与 IDB 同步克隆条目时一起取值，事务完成前调用方仍可能改动原对象。
export function slotDate(slot: unknown) {
  const { id, createdAt } = (slot ?? {}) as { id?: string; createdAt?: number };
  if (!id || !fixed(id)) return;
  return { id, createdAt };
}

export function rememberSlotDate(slot: unknown) {
  const date = slotDate(slot);
  if (!date) return;
  const { id, createdAt } = date;
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) times.set(id, createdAt);
  else times.delete(id);
  notify(id);
}

export function forgetSlotDate(id: string) {
  if (!fixed(id)) return;
  times.delete(id);
  notify(id);
}

export function cachedSlotDate(id: string) { return times.get(id); }
