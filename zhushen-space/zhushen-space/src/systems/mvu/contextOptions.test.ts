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

it('默认前五回合发送完整变量，压缩时优先发送三人详情，更新规则默认按需发送', () => {
  expect(initial.mvuContext).toEqual({
    enabled: true, battleFocus: true, mode: 'balanced', fullTurns: 5, maxChars: 0, npcDetail: 3, npcIndex: 20, sleepTurns: 30,
    itemDetail: 15, skillDetail: 12, recentDeeds: 5, sideQuests: 3, autoWake: true, dynamicRules: true, sceneRules: true,
    tieredNpcs: true, compactNpcLoadout: true, compactNpcFields: true,
    compactHeroFields: true, compactProtocol: true,
  });
  for (const [mode, target] of Object.entries({ economy: 24000, balanced: 42000, extended: 68000, full: 0 })) {
    expect(contextBudget(readMvuContext({ mode }))).toBe(target);
    expect(contextBudget(readMvuContext({ mode, maxChars: 12345 }))).toBe(target ? 12345 : 0);
    expect(contextBudget(readMvuContext({ enabled: false, mode, maxChars: 12345 }))).toBe(0);
  }
});

it('仅为缺失项应用新默认值，保留旧版已保存的完整回合数、NPC 详情人数和开关', () => {
  const saved = { fullTurns: 100, npcDetail: 8, dynamicRules: false };
  expect(readMvuContext(saved)).toEqual({ ...readMvuContext(), ...saved });
  expect(readMvuContext(saved)).toMatchObject({ tieredNpcs: true, compactNpcLoadout: true });
  expect(readMvuContext({ fullTurns: 12 })).toMatchObject({ fullTurns: 12, npcDetail: 3, dynamicRules: true });
});

it('NPC 建档与装备技能摘要可独立开关，旧版压缩及动态规则偏好不变', () => {
  const saved = { enabled: false, dynamicRules: false, fullTurns: 100, npcDetail: 8 };
  initial.setMvuContext(saved);
  initial.setMvuContext({ tieredNpcs: false });
  expect(useSettings.getState().mvuContext).toMatchObject({ ...saved, tieredNpcs: false, compactNpcLoadout: true });
  initial.setMvuContext({ compactNpcLoadout: false });
  expect(useSettings.getState().mvuContext).toMatchObject({ ...saved, tieredNpcs: false, compactNpcLoadout: false });
  initial.setMvuContext({ tieredNpcs: true });
  expect(useSettings.getState().mvuContext).toMatchObject({ ...saved, tieredNpcs: true, compactNpcLoadout: false });
});

it('第四轮配置默认开启 NPC 空字段精简，关闭或重开只改变这一项', () => {
  const old = { enabled: false, mode: 'full', fullTurns: 100, npcDetail: 8, dynamicRules: false,
    tieredNpcs: false, compactNpcLoadout: true };
  const migrated = readMvuContext(old);
  expect(migrated).toMatchObject({ ...old, compactNpcFields: true });
  initial.setMvuContext(migrated);
  initial.setMvuContext({ compactNpcFields: false });
  expect(useSettings.getState().mvuContext).toEqual({ ...migrated, compactNpcFields: false });
  initial.setMvuContext({ compactNpcFields: true });
  expect(useSettings.getState().mvuContext).toEqual(migrated);
});

it.each([{ enabled: false }, { mode: 'full' }, { mode: 'extended', maxChars: 42000 }])(
  '第五轮配置默认启用主角和协议精简，两者可分别关闭且不改变预算或既有偏好 %j', options => {
    const old = { ...options, fullTurns: 110, npcDetail: 6, dynamicRules: false, tieredNpcs: false,
      compactNpcLoadout: true, compactNpcFields: false };
    const migrated = readMvuContext(old);
    expect(migrated).toMatchObject({ ...old, compactHeroFields: true, compactProtocol: true });
    initial.setMvuContext(migrated);
    initial.setMvuContext({ compactHeroFields: false });
    expect(useSettings.getState().mvuContext).toEqual({ ...migrated, compactHeroFields: false });
    initial.setMvuContext({ compactProtocol: false });
    expect(useSettings.getState().mvuContext).toEqual({ ...migrated, compactHeroFields: false, compactProtocol: false });
    initial.setMvuContext({ compactHeroFields: true });
    expect(useSettings.getState().mvuContext).toEqual({ ...migrated, compactProtocol: false });
    expect(contextBudget(useSettings.getState().mvuContext)).toBe(contextBudget(migrated));
  });

it('旧设置默认启用场景规则，关闭按需规则不覆盖子项、预算或原先的字段偏好', () => {
  const saved = { dynamicRules: false, mode: 'extended', maxChars: 12345, fullTurns: 0, compactHeroFields: false };
  const migrated = readMvuContext(saved);
  expect(migrated).toMatchObject({ ...saved, sceneRules: true });
  initial.setMvuContext(migrated);
  initial.setMvuContext({ dynamicRules: true });
  initial.setMvuContext({ sceneRules: false });
  initial.setMvuContext({ dynamicRules: false });
  expect(useSettings.getState().mvuContext).toEqual({ ...migrated, sceneRules: false });
  initial.setMvuContext({ dynamicRules: true });
  expect(useSettings.getState().mvuContext).toEqual({ ...migrated, sceneRules: false, dynamicRules: true });
  expect(contextBudget(useSettings.getState().mvuContext)).toBe(12345);
});

it('按白名单清洗导入内容，保留合法的零值和关闭偏好', () => {
  const dirty = {
    enabled: 'false', mode: 'all', fullTurns: -5, sleepTurns: 7.8, maxChars: Infinity, skillDetail: 9e20,
    npcDetail: 0, npcIndex: '5', itemDetail: null, sideQuests: 0, autoWake: false, dynamicRules: false,
    tieredNpcs: 'false', compactNpcLoadout: 0, compactNpcFields: 'false', prompt: '不能保存的预览', protectHero: false,
    compactHeroFields: 0, compactProtocol: 'false', sceneRules: 'false',
  };
  expect(readMvuContext(dirty)).toEqual({
    ...readMvuContext(), fullTurns: 0, sleepTurns: 7, skillDetail: contextLimits.skillDetail,
    npcDetail: 0, sideQuests: 0, autoWake: false, dynamicRules: false,
  });
  for (const value of [null, true, 'full', [], undefined]) expect(readMvuContext(value)).toEqual(readMvuContext());
});

it('局部设置、本机重载、全局配置和迁移包一致，导入旧配置不会覆盖已有偏好', async () => {
  initial.setMvuContext({ fullTurns: 0, mode: 'extended', maxChars: 54321, dynamicRules: false, sceneRules: false });
  initial.setMvuContext({ npcIndex: 45, sideQuests: 0, tieredNpcs: false, compactNpcLoadout: false, compactNpcFields: false });
  initial.setMvuContext({ compactHeroFields: false, compactProtocol: false });
  const selected = useSettings.getState().mvuContext;
  expect(selected).toMatchObject({ compactHeroFields: false, compactProtocol: false, sceneRules: false });
  expect(selected).toMatchObject({ tieredNpcs: false, compactNpcLoadout: false, compactNpcFields: false });
  expect(selected).toMatchObject({ fullTurns: 0, mode: 'extended', npcIndex: 45, sideQuests: 0, maxChars: 54321, dynamicRules: false });
  flushPersistWrites();
  const persisted = localStorage.getItem(key);
  expect(persisted).toBeTruthy();
  initial.setMvuContext({ mode: 'economy', tieredNpcs: true, compactNpcLoadout: true, compactNpcFields: true });
  initial.setMvuContext({ compactHeroFields: true, compactProtocol: true, sceneRules: true });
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
