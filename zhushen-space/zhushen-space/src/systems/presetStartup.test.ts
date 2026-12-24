import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorldBook, useSettings, type WorldBook } from '../store/settingsStore';
import { createPresetLoader, installWorldBook, resolveActivePreset } from './presetStartup';

const original = useSettings.getState().worldBooks;
const key = 'wb-worldsel';
const raw = (content: string) => JSON.stringify({ name: '世界选择', entries: [{ content, comment: '城镇' }] });
const book = (content: string) => parseWorldBook(raw(content), '世界选择');
const old: WorldBook = { ...book('旧版'), id: 'old', enabled: false, builtin: true, builtinKey: key, createdAt: 4 };

describe('启动与预设选择', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    useSettings.setState({ worldBooks: original });
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('单独回填不会触发下载，并发入口复用同一任务，完成后没有残留闹钟', async () => {
    const load = vi.fn(async () => undefined);
    const { markWbRestored, ensureBuiltins } = createPresetLoader(load);
    markWbRestored();
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    const first = ensureBuiltins();
    expect(ensureBuiltins()).toBe(first);
    await first;
    await ensureBuiltins();
    expect(load).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('超时放行不提前写入，在个人库就绪后只启动一次', async () => {
    const load = vi.fn(async () => undefined);
    const { markWbRestored, ensureBuiltins } = createPresetLoader(load);
    const first = ensureBuiltins();
    await vi.advanceTimersByTimeAsync(8000);
    await first;
    expect(load).not.toHaveBeenCalled();
    markWbRestored();
    markWbRestored();
    await ensureBuiltins();
    expect(load).toHaveBeenCalledOnce();
  });

  it('优先使用激活 ID 对应的个人版，无 ID 时按同名查找', () => {
    const builtin = { id: 'abc', name: '平静', entries: [], regexScripts: [], builtin: true };
    const personal = { ...builtin, builtin: false };
    const list = { textPresets: [builtin, personal], activeTextPresetName: '平静' };
    expect(resolveActivePreset({ ...list, activeTextPresetId: builtin.id })).toBe(personal);
    expect(resolveActivePreset({ ...list, activeTextPresetId: null })).toBe(personal);
    expect(resolveActivePreset({ textPresets: [], activeTextPresetId: null })).toBeUndefined();
  });

  it('内置更新只替换有效内容，保留 ID、开关与顺序，去掉多余内置项', () => {
    const updated = installWorldBook([old, { ...old, id: 'duplicate' }], key, book('新版'));
    expect(updated).toEqual([{ ...old, ...book('新版') }]);
    expect(installWorldBook(updated, key, { name: '空', entries: [] })).toBe(updated);
    const other = installWorldBook(updated, 'wb-leisure', { ...book('休闲'), name: '休闲' });
    expect(other[1].id).not.toBe(other[0].id);
  });

  it('改名副本和独立导入的同名书不会被覆盖', () => {
    const edited = { ...old, name: '个人', builtin: false };
    const imported = { ...old, builtinKey: undefined, builtin: false };
    for (const own of [edited, imported]) {
      expect(installWorldBook([own], key, book('新版'))).toEqual([own]);
      expect(installWorldBook([own, old], key, book('新版'))).toEqual([own]);
    }
  });

  it('手动覆盖同名内置书后能进入个人资料库', () => {
    useSettings.setState({ worldBooks: [old] });
    expect(useSettings.getState().importWorldBook(raw('自建')).ok).toBe(true);
    const books = useSettings.getState().worldBooks;
    expect(books[0]).toMatchObject({ id: 'old', builtin: false, builtinKey: key, entries: [{ content: '自建' }] });
    expect(installWorldBook(books, key, book('新版'))).toBe(books);
  });

  it('损坏的世界选择书保留旧版，另一份资源仍安装，内嵌预设只下载一次', async () => {
    useSettings.setState({ worldBooks: [old] });
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const file = url.split('/').pop()!;
      requests.push(file);
      const body = file === 'worldgen.json' ? '{"entries":[' : file === 'leisure.json'
        ? raw('休闲').replace('世界选择', '休闲世界') : null;
      return { ok: body != null, text: async () => body };
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { markWbRestored, ensureBuiltins } = await import('./builtinPresets');
    markWbRestored();
    await ensureBuiltins();
    const books = useSettings.getState().worldBooks;
    expect(books[0]).toBe(old);
    expect(books[1]).toMatchObject({ builtinKey: 'wb-leisure', entries: [{ content: '休闲' }] });
    expect(requests.filter(file => file === 'zhushen-claude.json')).toHaveLength(1);
  });
});
