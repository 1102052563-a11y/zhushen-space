import { afterEach, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { flushPersistWrites } from '../compressedStorage';
import { buildGlobalConfig, importGlobalConfig, preparePortableConfig } from '../configExport';
import { contextBudget, contextLimits, readMvuContext } from './contextOptions';

vi.mock('../wbDb', () => ({ saveWb: vi.fn() }));

const initial = useSettings.getState();
const key = 'drpg-settings';
afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it('默认前一百回合全量，预算使用字符，完整模式和关闭时不设上限', () => {
  expect(initial.mvuContext).toEqual({
    enabled: true, mode: 'balanced', fullTurns: 100, maxChars: 0, npcDetail: 8, npcIndex: 20, sleepTurns: 30,
    itemDetail: 15, skillDetail: 12, recentDeeds: 5, sideQuests: 3, autoWake: true, dynamicRules: true,
  });
  for (const [mode, target] of Object.entries({ economy: 24000, balanced: 42000, extended: 68000, full: 0 })) {
    expect(contextBudget(readMvuContext({ mode }))).toBe(target);
    expect(contextBudget(readMvuContext({ mode, maxChars: 12345 }))).toBe(target ? 12345 : 0);
    expect(contextBudget(readMvuContext({ enabled: false, mode, maxChars: 12345 }))).toBe(0);
  }
});

it('按白名单清洗导入内容，保留合法的零值和关闭偏好', () => {
  const dirty = {
    enabled: 'false', mode: 'all', fullTurns: -5, sleepTurns: 7.8, maxChars: Infinity, skillDetail: 9e20,
    npcDetail: 0, npcIndex: '5', itemDetail: null, sideQuests: 0, autoWake: false, dynamicRules: false,
    prompt: '不能保存的预览', protectHero: false,
  };
  expect(readMvuContext(dirty)).toEqual({
    ...readMvuContext(), fullTurns: 0, sleepTurns: 7, skillDetail: contextLimits.skillDetail,
    npcDetail: 0, sideQuests: 0, autoWake: false, dynamicRules: false,
  });
  for (const value of [null, true, 'full', [], undefined]) expect(readMvuContext(value)).toEqual(readMvuContext());
});

it('局部设置、本机重载、全局配置和迁移包一致，导入旧配置不会覆盖已有偏好', async () => {
  initial.setMvuContext({ fullTurns: 0, mode: 'extended', maxChars: 54321, dynamicRules: false });
  initial.setMvuContext({ npcIndex: 45, sideQuests: 0 });
  const selected = useSettings.getState().mvuContext;
  expect(selected).toMatchObject({ fullTurns: 0, mode: 'extended', npcIndex: 45, sideQuests: 0, maxChars: 54321, dynamicRules: false });
  flushPersistWrites();
  const persisted = localStorage.getItem(key);
  expect(persisted).toBeTruthy();
  initial.setMvuContext({ mode: 'economy' });
  flushPersistWrites();
  localStorage.setItem(key, persisted!);
  await useSettings.persist.rehydrate();
  expect(useSettings.getState().mvuContext).toEqual(selected);
  const data = buildGlobalConfig(false);
  expect(data.stores[key].mvuContext).toEqual(selected);
  const pack = (fields: object) => ({ ...data, stores: { [key]: fields } });
  const load = (fields: object) => expect(importGlobalConfig(JSON.stringify(pack(fields))).ok).toBe(true);
  load({ systemPrompt: '旧配置' });
  expect(useSettings.getState().mvuContext).toEqual(selected);
  load({ mvuContext: { mode: 'wrong', npcDetail: -3, prompt: '不可写入' } });
  expect(useSettings.getState().mvuContext).toEqual({ ...readMvuContext(), npcDetail: 0 });
  const apply = preparePortableConfig(pack({ mvuContext: selected }));
  expect(useSettings.getState().mvuContext.mode).toBe('balanced');
  await apply();
  expect(useSettings.getState().mvuContext).toEqual(selected);
  load({ mvuContext: { mode: 'full', fullTurns: 250 } });
  expect(useSettings.getState().mvuContext).toEqual(readMvuContext({ mode: 'full', fullTurns: 250 }));
});
