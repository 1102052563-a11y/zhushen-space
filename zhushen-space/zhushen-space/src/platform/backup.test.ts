import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  checkPermission, FOLDER_AUTOSAVE_FILE, folderAutoEnabled, getBackupDirectoryName,
  isFolderBackupSupported, lastAutoBackupError, listJsonFiles, openBackupDirectory,
  pickFolder, readJsonFile, setFolderAutoEnabled, writeFile,
} from '../systems/folderBackup';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

function desktop() {
  const storage = new Map<string, string>();
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.mocked(isTauri).mockReturnValue(true);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('本地文件夹备份', () => {
  it('桌面版使用应用目录，无需选择目录，自动备份需主动开启', async () => {
    desktop();
    expect(isFolderBackupSupported()).toBe(true);
    expect(await checkPermission(false)).toBe('granted');
    expect(await folderAutoEnabled()).toBe(false);
    await setFolderAutoEnabled(true);
    expect(await folderAutoEnabled()).toBe(true);
    await setFolderAutoEnabled(false);
    expect(await folderAutoEnabled()).toBe(false);
    vi.mocked(invoke).mockResolvedValueOnce('应用/backups')
      .mockResolvedValueOnce(undefined).mockResolvedValueOnce([FOLDER_AUTOSAVE_FILE]);
    expect(await getBackupDirectoryName()).toBe('应用/backups');
    await openBackupDirectory();
    expect(await listJsonFiles()).toEqual([FOLDER_AUTOSAVE_FILE]);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['backup_directory'], ['open_backup_directory'], ['list_backups'],
    ]);
  });

  it('文件名用请求头传输，带中文和长图片的存档按 UTF-8 字节往返', async () => {
    desktop();
    const save = JSON.stringify({ data: {
      stores: { 'drpg-game': '{}' }, messages: ['轮回 🌠'], images: { avatar: 'A'.repeat(1024 * 1024) },
    } });
    const name = '主神空间-存档-2026-06-24-12-30-00.json';
    await writeFile(name, save);
    const [command, bytes, options] = vi.mocked(invoke).mock.calls[0];
    expect(command).toBe('write_backup');
    expect(options?.headers).toEqual({ 'x-save-name': encodeURIComponent(name) });
    expect(bytes).toBeInstanceOf(Uint8Array);
    vi.mocked(invoke).mockResolvedValueOnce((bytes as Uint8Array).buffer);
    expect(await readJsonFile(name)).toBe(save);
    expect(invoke).toHaveBeenLastCalledWith('read_backup', { name });
  });

  it('写入按顺序执行，一次失败后仍可继续备份', async () => {
    desktop();
    let fail!: (err: Error) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValueOnce(undefined);
    const one = writeFile(FOLDER_AUTOSAVE_FILE, '1');
    const two = writeFile(FOLDER_AUTOSAVE_FILE, '2');
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
    fail(new Error('磁盘已满'));
    await expect(one).rejects.toThrow('磁盘已满');
    await two;
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(lastAutoBackupError()).toBe('');
  });

  it('网页继续使用原生目录选择器，不调用桌面命令', async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    vi.stubGlobal('window', {});
    expect(isFolderBackupSupported()).toBe(false);
    const write = vi.fn();
    const close = vi.fn();
    const showDirectoryPicker = vi.fn().mockResolvedValue({
      name: '我的备份', getFileHandle: async () => ({ createWritable: async () => ({ write, close }) }),
    });
    vi.stubGlobal('window', { showDirectoryPicker });
    expect(isFolderBackupSupported()).toBe(true);
    await pickFolder();
    expect(await getBackupDirectoryName()).toBe('我的备份');
    await writeFile('slot.json', '{}');
    expect(write).toHaveBeenCalledWith('{}');
    expect(close).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });
});
