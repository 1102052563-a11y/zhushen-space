import { afterEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { flushPersistWrites } from './compressedStorage';
import { buildGlobalConfig, importGlobalConfig, preparePortableConfig } from './configExport';

vi.mock('./wbDb', () => ({ saveWb: vi.fn() }));

const initial = useSettings.getState();
const key = 'drpg-settings';
afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it('全局配置与迁移包保存模型适配选择，旧版导入不覆盖已有选择', async () => {
  useSettings.getState().setPromptProfile('deepseek');
  const data = buildGlobalConfig(false);
  const promptProfile = data.stores[key].promptProfile;
  expect(promptProfile).toBe('deepseek');
  const pack = (fields: object) => ({ ...data, stores: { [key]: fields } });
  const load = (fields: object) => expect(importGlobalConfig(JSON.stringify(pack(fields))).ok).toBe(true);
  useSettings.getState().setPromptProfile('off');
  load({ systemPrompt: '旧版个人设置' });
  expect(useSettings.getState().promptProfile).toBe('off');
  load({ promptProfile });
  expect(useSettings.getState().promptProfile).toBe('deepseek');
  load({ promptProfile: 'unknown' });
  expect(useSettings.getState().promptProfile).toBe('auto');
  const apply = preparePortableConfig(pack({ promptProfile: 'gemini' }));
  expect(useSettings.getState().promptProfile).toBe('auto');
  await apply();
  expect(useSettings.getState()).toMatchObject({ promptProfile: 'gemini', systemPrompt: '旧版个人设置' });
});
