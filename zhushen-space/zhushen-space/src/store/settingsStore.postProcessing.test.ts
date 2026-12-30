import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import PromptPostProcessingField from '../components/PromptPostProcessingField';
import { searchSettings } from '../components/settingsCatalog';
import { ensureViDict, hasCJK, translateToEn, translateToVi } from '../i18n/translate';
import { flushPersistWrites } from '../systems/compressedStorage';
import { buildGlobalConfig, importGlobalConfig } from '../systems/configExport';
import { endpointToConfig, resolveApiChain, useSettings } from './settingsStore';

const initial = useSettings.getState();
const key = 'drpg-settings';
const modes = ['auto', 'none', 'merge', 'semi', 'strict', 'single'] as const;

afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it('同地址的接口独立保存后处理模式，路由切换、刷新和配置导入导出均保留', async () => {
  initial.addApiEndpoint();
  initial.addGatewayEndpoints('https://gateway.test');
  initial.addVertexEndpoint();
  expect(useSettings.getState().apiLibrary.map(e => e.promptPostProcessing)).toEqual(['auto', 'auto', 'auto']);
  const [a, b] = useSettings.getState().apiLibrary;
  const common = { baseUrl: 'https://example.test', apiKey: 'test-key' };
  initial.updateApiEndpoint(a.id, { ...common, promptPostProcessing: 'strict' });
  initial.updateApiEndpoint(b.id, { ...common, promptPostProcessing: 'merge' });
  initial.setApiRoute('text', [b.id, a.id]);
  const route = () => resolveApiChain('text', undefined).map(e => e.promptPostProcessing);
  expect(route()).toEqual(['merge', 'strict']);
  flushPersistWrites();
  await useSettings.persist.rehydrate();
  expect(route()).toEqual(['merge', 'strict']);
  const exported = buildGlobalConfig(true);
  expect(buildGlobalConfig(false).stores[key].apiLibrary[0]).toMatchObject({ promptPostProcessing: 'strict', apiKey: '' });
  initial.updateApiEndpoint(a.id, { promptPostProcessing: 'single' });
  expect(route()).toEqual(['merge', 'single']);
  expect(importGlobalConfig(JSON.stringify({ ...exported, stores: { [key]: exported.stores[key] } })).ok).toBe(true);
  expect(route()).toEqual(['merge', 'strict']);
});

it('快捷填入旧接口时，独立配置恢复自动适配，不沿用上个接口的设置', () => {
  const endpoint = { ...initial.api, id: 'legacy', name: '旧接口', enabled: true };
  delete endpoint.promptPostProcessing;
  for (const mode of modes) {
    initial.setMvuApi(endpointToConfig({ ...endpoint, promptPostProcessing: mode }));
    expect(useSettings.getState().mvuApi.promptPostProcessing).toBe(mode);
    initial.setMvuApi(endpointToConfig(endpoint));
    expect(useSettings.getState().mvuApi.promptPostProcessing).toBe('auto');
  }
});

it('设置搜索指向接口库，后处理列表默认自动适配，六项说明均支持离线翻译', async () => {
  expect(searchSettings('提示词后处理')).toContainEqual(expect.objectContaining({ page: 'general', tab: 'api' }));
  await ensureViDict();
  for (const mode of modes) {
    const html = renderToStaticMarkup(createElement(PromptPostProcessingField, {
      value: mode === 'auto' ? undefined : mode, onChange: () => {},
    }));
    expect(html.match(/<option /g)).toHaveLength(6);
    expect(html).toContain('value="' + mode + '" selected');
    expect(html).toContain('前端按功能需要自动决定是否调用工具。');
    const texts = html.split(/<[^>]+>/).filter(hasCJK);
    for (const translate of [translateToEn, translateToVi]) {
      expect(texts.map(t => translate(t)).filter(hasCJK)).toEqual([]);
    }
  }
});
