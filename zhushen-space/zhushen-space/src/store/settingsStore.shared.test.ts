import { expect, it } from 'vitest';
import { resolveFeatureApiChain, useSettings } from './settingsStore';

const direct = { ...useSettings.getState().api, modelId: '记忆独立', baseUrl: 'https://mock.invalid', apiKey: 'dummy' };
const config = {
  apiLibrary: ['正文一', '正文二', '专用', '已禁用'].map(id => ({
    ...direct, id, name: id, modelId: id, enabled: id !== '已禁用',
  })),
  apiRoutes: { text: ['已禁用', '正文一', '正文二'] },
  api: { ...direct, modelId: '全局' }, textApi: { ...direct, modelId: '旧正文' }, textUseSharedApi: false,
};

it.each(['nm','enhance','dice','arena','item','player','craft'])('共用正文只跟随所选链，独立配置和专用路由仍优先 %s', key => {
  const models = (shared: boolean, routes: Record<string, string[]>) =>
    resolveFeatureApiChain(key, shared, direct, { ...config, apiRoutes: routes }).map(api => api.modelId);
  expect(models(true, config.apiRoutes)).toEqual(['正文一', '正文二']);
  expect(models(false, config.apiRoutes)).toEqual(['记忆独立']);
  expect(models(false, { ...config.apiRoutes, [key]: ['专用'] })).toEqual(['专用']);
  expect(models(true, { ...config.apiRoutes, [key]: ['专用'] })).toEqual(['专用']);
  expect(models(true, {})).toEqual(['旧正文']);
  expect(models(false, {})).toEqual(['记忆独立']);
  expect(resolveFeatureApiChain(key, true, direct, { ...config, textUseSharedApi: true, apiRoutes: {} })[0].modelId).toBe('全局');
});
