import { afterEach, expect, it } from 'vitest';
import { useDice } from '../store/diceStore';
import { buildGlobalConfig, importGlobalConfig, preparePortableConfig } from './configExport';
import { flushPersistWrites } from './compressedStorage';

const initial = useDice.getState();
afterEach(() => {
  useDice.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem('drpg-dice');
});

it('旧骰子配置保留原开关和自定义难度，缺失的新设置不被清空', async () => {
  const snapshot = buildGlobalConfig(false);
  const original = initial.settings;
  expect(original).toMatchObject({ tabletop: true, tableManual: true, mode: 'd20' });
  const legacy = { ...snapshot, stores: { 'drpg-dice': {
    settings: { enabled: true, autoMode: false, diffOverride: { 普通: { dc: 13, rate: 50 } }, tuning: {} },
    diceApi: { modelId: 'offline' },
  } } };
  expect(importGlobalConfig(JSON.stringify(legacy)).ok).toBe(true);
  expect(useDice.getState()).toMatchObject({
    settings: { enabled: true, autoMode: false, tabletop: true, tableManual: true, mode: 'd20',
      tuning: original.tuning, diffOverride: legacy.stores['drpg-dice'].settings.diffOverride },
    diceApi: { ...initial.diceApi, modelId: 'offline' },
  });
  useDice.getState().setSettings({ tableManual: false, autoMode: true });
  await preparePortableConfig(legacy)();
  expect(useDice.getState().settings).toMatchObject({ autoMode: false, tabletop: true, tableManual: false });
  expect(buildGlobalConfig(false).stores['drpg-dice']).not.toHaveProperty('history');
});
