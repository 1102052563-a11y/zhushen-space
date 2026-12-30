import { afterEach, expect, it } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { flushPersistWrites } from './compressedStorage';
import { buildGlobalConfig, importGlobalConfig } from './configExport';
import { collectApiSlots } from './apiSlots';
import { socialApiChain } from './socialApi';

const initial = useSettings.getState();
const key = 'drpg-settings';
const endpoint = (modelId: string) => ({
  ...initial.api, baseUrl: 'https://example.test/v1', modelId, apiKey: modelId + '-key',
});

afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it('初次使用不会借用其他接口，日记和群聊的本机设置互相独立，导出时按需去掉密钥', async () => {
  useSettings.setState({ api: endpoint('global'), textApi: endpoint('story'), mvuApi: endpoint('mvu') });
  expect(socialApiChain('npcDiary')).toEqual([]);
  expect(socialApiChain('groupChat')).toEqual([]);
  initial.setNpcDiaryApi(endpoint('diary'));
  initial.setGroupChatApi(endpoint('group'));
  initial.setNpcDiaryApi({ temperature: 0 });
  flushPersistWrites();
  await useSettings.persist.rehydrate();
  const saved = { npcDiaryApi: { ...endpoint('diary'), temperature: 0 }, groupChatApi: endpoint('group') };
  expect(useSettings.getState()).toMatchObject(saved);
  expect(collectApiSlots().filter(slot => ['npcDiaryApi', 'groupChatApi'].includes(slot.field)).map(s => s.label))
    .toEqual(['NPC 日记 API', '群聊 API']);
  const clean = buildGlobalConfig(false);
  expect(clean.stores[key]).toMatchObject({
    npcDiaryApi: { modelId: 'diary', apiKey: '' }, groupChatApi: { modelId: 'group', apiKey: '' },
  });
  expect(buildGlobalConfig(true).stores[key]).toMatchObject(saved);
  expect(importGlobalConfig(JSON.stringify({ ...clean, stores: { [key]: { textStream: false } } })).ok).toBe(true);
  expect(useSettings.getState()).toMatchObject(saved);
});

it('禁用、无模型和空密钥的路由都跳过，移除全部路由后恢复该功能的手填配置', () => {
  const route = (id: string) => ({ ...endpoint(id), id, name: id, enabled: true });
  useSettings.setState({
    groupChatApi: endpoint('manual'),
    apiLibrary: [{ ...route('off'), enabled: false }, { ...route('no-key'), apiKey: ' , ' },
      { ...route('no-model'), modelId: '  ' }, route('valid')],
    apiRoutes: { groupChat: ['off', 'no-key', 'no-model', 'valid'] },
  });
  expect(socialApiChain('groupChat').map(api => api.modelId)).toEqual(['valid']);
  initial.setApiRoute('groupChat', ['off', 'no-key', 'no-model']);
  expect(socialApiChain('groupChat')).toEqual([]);
  initial.setApiRoute('groupChat', []);
  expect(socialApiChain('groupChat')).toEqual([endpoint('manual')]);
});
