// 正常离房后复用同一个存档。上次页面在还原前中断时，下一次另建存档，保留原备份供手动恢复。
const KEY = 'drpg-mp-solo-slot-v1';
function read() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (typeof value?.id === 'string' && /^mp-solo-backup-[a-f0-9-]+$/.test(value.id)) {
      return { id: value.id as string, restored: value.restored === true };
    }
  } catch {}
}
function mark(id: string, restored: boolean) {
  try { localStorage.setItem(KEY, JSON.stringify({ id, restored })); } catch {}
}
export function interruptedGuest() {
  return read()?.restored === false;
}
export function existingGuestBackup() {
  const current = read();
  if (current && !current.restored) return backup(current.id);
}
function backup(id: string) {
  return { id, restored() { if (read()?.id === id) mark(id, true); } };
}
export async function reserveGuestBackup(write: (id: string) => Promise<string>) {
  const previous = read();
  const id = previous?.restored ? previous.id : 'mp-solo-backup-' + crypto.randomUUID();
  await write(id);
  mark(id, false);
  return backup(id);
}
