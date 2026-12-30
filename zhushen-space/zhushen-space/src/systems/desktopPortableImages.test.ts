import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hydrateGameStorage } from '../platform/gameStorage';
import type { SqlRequest } from '../platform/sqlite';
import type { SaveSlot } from './saveManager';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('../platform', () => ({ isDesktop: () => true, hasSameOriginPages: () => false }));

const token = 'lunhui-img:v1:story';
const data = 'data:image/png;base64,YWJj';
const stores = { 'drpg-misc': JSON.stringify({ state: { miscApi: { apiKey: 'local-secret' } }, version: 0 }) };
const live = [
  { id: 1, role: 'user', content: '看图', inputImages: [token] },
  { id: 2, role: 'assistant', content: '正文', images: [{ url: token, anchor: 0, prompt: '夜空' }] },
];
function slot(id: string): SaveSlot {
  return {
    id, name: '测试', createdAt: 10, updatedAt: 20, appVersion: '1',
    preview: { playerName: '测试', location: '', turn: 1, lastText: '正文' },
    data: { stores, messages: live, undo: { stores, messages: live.slice(0, 1) } },
  };
}
const requests: SqlRequest[] = [];
const writes: string[] = [];
let failImage = false;
let saveManager: typeof import('./saveManager');

function mockHost() {
  invoke.mockImplementation(async (command: string, bytes: Uint8Array) => {
    const raw = new TextDecoder().decode(bytes);
    if (command === 'write_backup') { writes.push(raw); return; }
    expect(command).toBe('storage_request');
    const request = JSON.parse(raw) as SqlRequest;
    requests.push(request);
    const reply = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer;
    switch (request.op) {
      case 'slotMeta': return reply([{ id: 'autosave', createdAt: 15 }]);
      case 'slotGet': return reply(slot(request.id));
      case 'slotKeys': return reply(['undo-point']);
      case 'slotHasChat': return reply(true);
      case 'archive': return reply({ rows: [], next: null });
      case 'messages': return reply({ rows: live, next: null });
      case 'storyImage':
        if (failImage) throw new Error('图片已损坏');
        return reply(data);
      default: return reply(null);
    }
  });
}

// 先提供本机状态和通信模拟，首次导入时初始化的 store 才能读到正确数据。
beforeAll(async () => {
  hydrateGameStorage(stores);
  mockHost();
  saveManager = await import('./saveManager');
}, 30_000);

beforeEach(mockHost);
afterEach(() => {
  requests.length = 0;
  writes.length = 0;
  failImage = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function expectComplete(copy: SaveSlot) {
  expect(JSON.stringify(copy)).not.toContain('lunhui-img:');
  expect(JSON.stringify(copy)).not.toContain('local-secret');
  expect(copy.data.messages[0].inputImages).toEqual([data]);
  expect(copy.data.messages[1].images[0]).toEqual({ url: data, anchor: 0, prompt: '夜空' });
  expect(copy.data.undo!.messages[0].inputImages).toEqual([data]);
  expect(live[0].inputImages).toEqual([token]);
}

describe('本机短引用在存档边界的处理', () => {
  it('本地保存只取旧档时间和轻量回退点，检查回退无需读取存档内容', async () => {
    const { saveSlot, hasUndoPoint, undoPointHasChat } = saveManager;
    await saveSlot('autosave', '自动', live, false);
    const put = requests.find(r => r.op === 'slotPut');
    expect(put).toMatchObject({ slot: { createdAt: 15, data: { messages: live, undo: { messages: live } } } });
    expect(requests.filter(r => r.op === 'slotGet')).toEqual([{ op: 'slotGet', id: 'undo-point', deferImages: true }]);
    expect(requests.some(r => r.op === 'storyImage')).toBe(false);
    requests.length = 0;
    expect(await hasUndoPoint()).toBe(true);
    expect(await undoPointHasChat()).toBe(true);
    expect(requests).toEqual([{ op: 'slotKeys' }, { op: 'slotHasChat', id: 'undo-point' }]);
  });

  it('迁移当前进度时恢复正文和回退点的图片，同一张只读取一次', async () => {
    const { migrationBlob, readMigration } = await import('./portableMigration');
    const blob = await migrationBlob([null], live, { config: false });
    expectComplete(readMigration(await blob.text()).slots[0]);
    expect(requests.filter(r => r.op === 'storyImage')).toEqual([{ op: 'storyImage', token }]);
  });

  it('手动和自动文件备份均独立可读，本机自动档和滚动快照仍为轻量写入', async () => {
    const { autoSaveSlot, backupCurrentToFolder } = saveManager;
    const { setFolderAutoEnabled } = await import('./folderBackup');
    await setFolderAutoEnabled(true);
    await backupCurrentToFolder(live);
    await autoSaveSlot(live);
    expect(writes).toHaveLength(2);
    for (const file of writes) expectComplete(JSON.parse(file));
    const puts = requests.flatMap(r => r.op === 'slotPut' ? [r.slot as SaveSlot] : []);
    expect(puts).toHaveLength(2);
    for (const put of puts) expect(put.data.messages).toEqual(live);
  });

  it('导出文件和云端上传使用普通槽读取，并在序列化前确认图片完整', async () => {
    const { exportSlot } = saveManager;
    const { cloudUpload } = await import('./cloudSave');
    const fetch = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const download = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const link = { click: vi.fn(), remove: vi.fn() };
    const appendChild = vi.fn();
    vi.stubGlobal('document', { body: { appendChild }, createElement: () => link });
    await exportSlot('export');
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(appendChild).toHaveBeenCalledBefore(link.click);
    expect(link.click).toHaveBeenCalledBefore(link.remove);
    await cloudUpload('upload');
    expectComplete(JSON.parse(await (download.mock.calls[0][0] as Blob).text()));
    expectComplete(JSON.parse(fetch.mock.calls[0][1].body));
    expect(requests.filter(r => r.op === 'slotGet')).toEqual([
      { op: 'slotGet', id: 'export' }, { op: 'slotGet', id: 'upload' },
    ]);
  });

  it('拒绝含临时引用的外部文件，导入不尝试读取当前游戏图片', async () => {
    const { importSlot } = saveManager;
    const incoming = slot('other');
    incoming.data.messages = [];
    await expect(importSlot(JSON.stringify(incoming))).rejects.toThrow('临时图片引用');
    expect(requests).toEqual([]);
  });

  it('读图失败时不覆盖自动文件，不向云端写入；下次成功后清除错误提示', async () => {
    const { autoSaveSlot, backupCurrentToFolder } = saveManager;
    const { setFolderAutoEnabled, lastAutoBackupError } = await import('./folderBackup');
    const { cloudUpload } = await import('./cloudSave');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    failImage = true;
    await setFolderAutoEnabled(true);
    await expect(backupCurrentToFolder(live)).rejects.toThrow('图片已损坏');
    await expect(cloudUpload('upload')).rejects.toThrow('图片已损坏');
    await autoSaveSlot(live);
    expect(lastAutoBackupError()).toContain('图片已损坏');
    expect(writes).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    failImage = false;
    await autoSaveSlot(live);
    expect(lastAutoBackupError()).toBe('');
    expect(writes).toHaveLength(1);
  });
});
