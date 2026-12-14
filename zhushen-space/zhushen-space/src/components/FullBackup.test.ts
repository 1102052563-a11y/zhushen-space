import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { flushDesktopWrites } from '../platform/storageLifecycle';
import { flagCoresReseed } from '../systems/ledger/preloadCores';
import FullBackup, { createFullBackup, restoreFullBackup } from './FullBackup';

vi.mock('../platform', () => ({ isDesktop: vi.fn() }));
vi.mock('../platform/sqlite', () => ({ sqlite: vi.fn() }));
vi.mock('../platform/storageLifecycle', () => ({ flushDesktopWrites: vi.fn() }));
vi.mock('../systems/ledger/preloadCores', () => ({ flagCoresReseed: vi.fn() }));

const pending = ['drpg-pending-started', 'drpg-pending-regen', 'drpg-pending-revar'];
const file = { name: 'backup.zip', size: 495322, createdAt: 1780000000000 };
const reload = vi.fn();

beforeEach(() => {
  vi.stubGlobal('location', { reload });
  vi.mocked(isDesktop).mockReturnValue(true);
  for (const key of pending) {
    localStorage.setItem(key, '1');
    sessionStorage.setItem(key, '1');
  }
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('完整本机备份', () => {
  it('仅桌面版显示入口，提醒用户和明文限制，不会在打开时直接恢复', () => {
    const render = () => renderToStaticMarkup(createElement(FullBackup));
    const output = render();
    expect(output).toContain('同一 Windows 用户');
    expect(output).toContain('聊天和图片仍为明文');
    expect(output).not.toContain('确认恢复并重新加载');
    vi.mocked(isDesktop).mockReturnValue(false);
    expect(render()).toBe('');
    expect(sqlite).not.toHaveBeenCalled();
  });

  it('创建前先完成写入，失败时阻止备份', async () => {
    vi.mocked(flushDesktopWrites).mockRejectedValueOnce(new Error('写入失败'));
    await expect(createFullBackup()).rejects.toThrow('写入失败');
    expect(sqlite).not.toHaveBeenCalled();
    vi.mocked(sqlite).mockResolvedValueOnce(file);
    await expect(createFullBackup()).resolves.toEqual(file);
    expect(sqlite).toHaveBeenCalledWith({ op: 'fullBackup' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('恢复成功后清除两处重发标志、重建事件核心并直接重载', async () => {
    const order: string[] = [];
    vi.mocked(flushDesktopWrites).mockImplementation(async () => { order.push('flush'); });
    vi.mocked(sqlite).mockImplementation(async () => { order.push('restore'); });
    vi.mocked(flagCoresReseed).mockImplementation(() => { order.push('reseed'); });
    reload.mockImplementation(() => { order.push('reload'); });
    localStorage.setItem('preference', 'keep');
    await restoreFullBackup(file.name);
    expect(sqlite).toHaveBeenCalledWith({ op: 'fullRestore', name: file.name });
    expect(order).toEqual(['flush', 'restore', 'reseed', 'reload']);
    for (const key of pending) {
      expect(localStorage.getItem(key)).toBeNull();
      expect(sessionStorage.getItem(key)).toBeNull();
    }
    expect(localStorage.getItem('preference')).toBe('keep');
  });

  it('校验失败时保持原数据与标志，不重新加载', async () => {
    vi.mocked(sqlite).mockRejectedValueOnce(new Error('校验失败'));
    await expect(restoreFullBackup(file.name)).rejects.toThrow('校验失败');
    expect(flagCoresReseed).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem('drpg-pending-started')).toBe('1');
    expect(sessionStorage.getItem('drpg-pending-regen')).toBe('1');
  });
});
