import { afterEach, expect, it, vi } from 'vitest';
import { restoreSettingsLibrary, useSettings, type WorldBook } from '../store/settingsStore';
import { markWbRestored } from './builtinPresets';
import { flushPersistWrites } from './compressedStorage';
import { hydrateLibrary } from './libraryStartup';
import * as db from './wbDb';

vi.mock('./builtinPresets', () => ({ markWbRestored: vi.fn() }));
const book: WorldBook = { id: 'w', name: '档案原件', entries: [], enabled: true, createdAt: 1 };
const library = { worldBooks: [book], textWorldBooks: [], textPresets: [] };
const original = useSettings.getState();
const oldBook = { ...book, id: 'old', name: '旧资料' };
const live = () => true;
let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  restoreSettingsLibrary(original);
  flushPersistWrites();
  localStorage.removeItem('drpg-settings');
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function persisted() {
  flushPersistWrites();
  return JSON.parse(localStorage.getItem('drpg-settings')!).state;
}

it('读失败不替换旧状态，不放行内置，也不订阅写盘。重试以磁盘原件为准', async () => {
  useSettings.setState({ worldBooks: [oldBook] });
  vi.spyOn(db, 'loadWb').mockRejectedValueOnce(new Error('读取中断')).mockResolvedValueOnce(library);
  const migrate = vi.spyOn(db, 'migrateWebLibrary');
  const mirror = vi.spyOn(db, 'scheduleWb').mockImplementation(() => {});
  await expect(hydrateLibrary(live)).rejects.toThrow('读取中断');
  expect(markWbRestored).not.toHaveBeenCalled();
  expect(useSettings.getState().worldBooks).toEqual([oldBook]);
  useSettings.setState({ worldBooks: [] });
  expect(mirror).not.toHaveBeenCalled();
  dispose = await hydrateLibrary(live);
  expect(markWbRestored).toHaveBeenCalledOnce();
  expect(useSettings.getState().worldBooks).toEqual([book]);
  expect(migrate).not.toHaveBeenCalled();
  expect(mirror).not.toHaveBeenCalled();
});

it('旧版自动升级、无关设置写入和迁移失败不清空原件，重试成功才从旧存储移除', async () => {
  const builtin = { ...book, builtin: true };
  localStorage.setItem('drpg-settings', JSON.stringify({ version: 0, state: { worldBooks: [oldBook, builtin] } }));
  await useSettings.persist.rehydrate();
  expect(persisted().worldBooks).toEqual([oldBook, builtin]);
  vi.spyOn(db, 'loadWb').mockResolvedValue(null);
  const migrate = vi.spyOn(db, 'migrateWebLibrary').mockRejectedValueOnce(new Error('配额不足')).mockResolvedValueOnce();
  await expect(hydrateLibrary(live)).rejects.toThrow('配额不足');
  expect(markWbRestored).not.toHaveBeenCalled();
  useSettings.setState({ smartEvolution: false });
  expect(persisted().worldBooks).toEqual([oldBook, builtin]);
  dispose = await hydrateLibrary(live);
  expect(migrate).toHaveBeenCalledTimes(2);
  expect(migrate).toHaveBeenLastCalledWith({ ...library, worldBooks: [oldBook] });
  expect(markWbRestored).toHaveBeenCalledOnce();
  expect(useSettings.getState().worldBooks).toEqual([oldBook]);
  expect(persisted().worldBooks).toEqual([]);
});

it('同一毫秒补种六本正文世界书，关闭第三本只保存一份用户副本，重新载入后仍指向该书', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
  vi.spyOn(db, 'loadWb').mockResolvedValue(library);
  const mirror = vi.spyOn(db, 'scheduleWb').mockImplementation(() => {});
  dispose = await hydrateLibrary(live);
  const keys = ['twb-modular', 'twb-novel', 'twb-pose', 'twb-bdsm', 'twb-power', 'twb-misc'];
  const seed = () => keys.forEach(key => useSettings.getState().reconcileBuiltinTextWorldBook(
    JSON.stringify({ entries: [{ uid: 1, content: key }] }), key, key));
  seed();
  expect(mirror).not.toHaveBeenCalled();
  const books = () => useSettings.getState().textWorldBooks;
  const third = books()[2];
  useSettings.getState().toggleTextWorldBook(third.id);
  expect(books().filter(b => !b.enabled).map(b => b.builtinKey)).toEqual([keys[2]]);
  expect(new Set(books().map(b => b.id)).size).toBe(6);
  expect(mirror).toHaveBeenCalledExactlyOnceWith({ ...library, textWorldBooks: [{ ...third, enabled: false, builtin: false }] });
  restoreSettingsLibrary(mirror.mock.calls[0][0]);
  seed();
  expect(books()).toHaveLength(6);
  expect(books().filter(b => !b.enabled)).toEqual([{ ...third, enabled: false, builtin: false }]);
});

it('内置书与个人资料冲突时只为新书换号，同来源副本不互相覆盖', () => {
  const key = 'twb-pose';
  const personal = { ...book, id: 'builtin:' + key, name: '用户自建' };
  const seed = () => useSettings.getState().reconcileBuiltinTextWorldBook(
    JSON.stringify({ entries: [{ uid: 3, content: '内置正文' }] }), '资料三', key);
  useSettings.setState({ textWorldBooks: [personal] });
  seed();
  const builtin = useSettings.getState().textWorldBooks[1];
  expect(builtin.id).not.toBe(personal.id);
  const fork = { ...builtin, builtin: false, enabled: false };
  const copy = { ...fork, id: 'copy', name: '单独修改的副本', entries: [{ ...fork.entries[0], content: '保留修改', userEdited: true }] };
  useSettings.setState({ textWorldBooks: [personal, fork, copy] });
  seed();
  expect(useSettings.getState().textWorldBooks).toEqual([personal, fork, copy]);
});

it('同毫秒批量导入自建世界书或正文预设时，新资料不占用已有 id', () => {
  vi.spyOn(Date, 'now').mockReturnValue(123);
  useSettings.setState({ worldBooks: [], textWorldBooks: [], textPresets: [] });
  for (const name of ['甲', '乙', '丙']) {
    const state = useSettings.getState();
    const raw = JSON.stringify({ name, entries: [{ uid: 1, content: name }] });
    expect(state.importWorldBook(raw, name).ok).toBe(true);
    expect(state.importTextWorldBook(raw, name).ok).toBe(true);
    expect(state.importTextPreset(JSON.stringify({ name, prompts: [{ name, content: name }] }), name).ok).toBe(true);
  }
  const state = useSettings.getState();
  for (const group of [state.worldBooks, state.textWorldBooks, state.textPresets]) {
    expect(new Set(group.map(item => item.id)).size).toBe(3);
    expect(group.map(item => item.name)).toEqual(['甲', '乙', '丙']);
  }
  expect(state.activeTextPresetId).toBe(state.textPresets[2].id);
});

it('仅镜像个人条目内容或顺序变化，内置补种、复制数组、首个无关设置及退订后的编辑不写盘', async () => {
  const builtin = { ...book, id: 'b', builtin: true };
  vi.spyOn(db, 'loadWb').mockResolvedValue(library);
  const mirror = vi.spyOn(db, 'scheduleWb').mockImplementation(() => {});
  dispose = await hydrateLibrary(live);
  useSettings.setState({ smartEvolution: true });
  useSettings.setState({ worldBooks: [book] });
  useSettings.setState({ worldBooks: [book, builtin] });
  expect(mirror).not.toHaveBeenCalled();
  useSettings.setState({ worldBooks: [book, oldBook, builtin] });
  useSettings.setState({ worldBooks: [oldBook, book, builtin] });
  useSettings.getState().renameWorldBook('w', '新版');
  expect(mirror).toHaveBeenCalledTimes(3);
  expect(mirror).toHaveBeenLastCalledWith({ ...library, worldBooks: [oldBook, { ...book, name: '新版' }] });
  dispose?.();
  useSettings.setState({ worldBooks: [] });
  expect(mirror).toHaveBeenCalledTimes(3);
});

it.each(['读取', '读取异常', '迁移'])('启动已取消时忽略迟到的%s，不修改现有内容', async phase => {
  let active = true;
  useSettings.setState({ worldBooks: [oldBook] });
  vi.spyOn(db, 'loadWb').mockImplementation(async () => {
    if (phase === '迁移') return null;
    active = false;
    if (phase === '读取异常') throw new Error('过期');
    return library;
  });
  vi.spyOn(db, 'migrateWebLibrary').mockImplementation(async () => { active = false; });
  expect(await hydrateLibrary(() => active)).toBeUndefined();
  expect(markWbRestored).not.toHaveBeenCalled();
  expect(useSettings.getState().worldBooks).toEqual([oldBook]);
});

it('旧设备升级仅清除下线模式的配置及内置副本，保留同名个人预设、普通路由与历史楼层', async () => {
  const id = 'builtin:Fairy_Tale 2.3.0';
  const sameName = { id: 'custom123', name: 'Fairy_Tale 2.3.0', entries: [], regexScripts: [] };
  const routes = { text: ['A'], agent: ['B'], agentReview: ['C'], advisor: ['D'] };
  const state = { historyLimit: 23, activeTextPresetId: id, activeTextPresetName: sameName.name,
    agentNarrative: { enabled: true }, agentApi: { modelId: 'removed' }, agentProfiles: [{}],
    apiRoutes: routes, apiRouteProfiles: [{ id: 'first', routes, presetId: id, presetName: sameName.name }],
    globalRegexScripts: [],
  };
  localStorage.setItem('drpg-settings', JSON.stringify({ version: 2, state }));
  localStorage.setItem('drpg-agentskills', 'old');
  await useSettings.persist.rehydrate();
  vi.spyOn(db, 'loadWb').mockResolvedValue({ ...library, textPresets: [{ ...sameName, id }, sameName] });
  const mirror = vi.spyOn(db, 'scheduleWb').mockImplementation(() => {});
  dispose = await hydrateLibrary(live);
  const clean = persisted();
  expect(clean).toMatchObject({ historyLimit: 23, activeTextPresetId: null, globalRegexScripts: [] });
  expect(clean.apiRoutes).toEqual({ text: ['A'], advisor: ['D'] });
  expect(clean.apiRouteProfiles).toEqual([{ id: 'first', routes: { text: ['A'], advisor: ['D'] } }]);
  expect(Object.keys(clean).filter(key => key.startsWith('agent'))).toEqual([]);
  expect(localStorage.getItem('drpg-agentskills')).toBeNull();
  expect(useSettings.getState().textPresets).toEqual([sameName]);
  expect(mirror).toHaveBeenCalledWith({ ...library, textPresets: [sameName] });
});
