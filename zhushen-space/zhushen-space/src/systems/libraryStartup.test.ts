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
  expect(clean.apiRoutes).toEqual({ text: ['A'] });
  expect(clean.apiRouteProfiles).toEqual([{ id: 'first', routes: { text: ['A'] } }]);
  expect(Object.keys(clean).filter(key => key.startsWith('agent'))).toEqual([]);
  expect(localStorage.getItem('drpg-agentskills')).toBeNull();
  expect(useSettings.getState().textPresets).toEqual([sameName]);
  expect(mirror).toHaveBeenCalledWith({ ...library, textPresets: [sameName] });
});
