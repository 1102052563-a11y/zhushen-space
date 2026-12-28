import { afterEach, expect, it, vi } from 'vitest';
import { interruptedGuest, reserveGuestBackup } from './mpSolo';

afterEach(() => vi.unstubAllGlobals());
it('来宾中断后使用新备份，旧还原不能把新备份标为可复用', async () => {
  const entries = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => entries.get(k), setItem: (k: string, v: string) => entries.set(k, v) });
  const save = async (id: string) => id;
  expect(interruptedGuest()).toBe(false);
  const first = await reserveGuestBackup(save);
  expect(interruptedGuest()).toBe(true);
  const second = await reserveGuestBackup(save);
  expect(second.id).not.toBe(first.id);
  first.restored();
  expect(interruptedGuest()).toBe(true);
  second.restored();
  expect(interruptedGuest()).toBe(false);
  await expect(reserveGuestBackup(async () => { throw Error('保存失败'); })).rejects.toThrow('保存失败');
  expect(interruptedGuest()).toBe(false);
  expect((await reserveGuestBackup(save)).id).toBe(second.id);
});
