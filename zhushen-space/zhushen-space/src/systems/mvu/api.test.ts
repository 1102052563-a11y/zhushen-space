import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useSettings } from '../../store/settingsStore';
import { flushPersistWrites } from '../compressedStorage';
import { buildGlobalConfig, importGlobalConfig } from '../configExport';
import { resolveRoute, searchSettings } from '../../components/settingsCatalog';
import MvuSettings from '../../components/MvuSettings';
import VariableModeSettings from '../../components/VariableModeSettings';
import { resolveMvuApiChain } from './api';

const initial = useSettings.getState();
const key = 'drpg-settings';
const endpoint = (id: string, enabled = true) => ({
  ...initial.api, id, name: id, enabled, apiKey: 'example-key', modelId: id, baseUrl: 'https://example.test/v1',
});

afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

describe('MVU 接口', () => {
  it('保留一次生成的默认行为，跟随正文时使用其完整路由，忽略 MVU 的旧路由', () => {
    expect(initial).toMatchObject({ mvuSeparate: false, mvuUseSharedApi: true });
    useSettings.setState({
      api: endpoint('shared'), textApi: endpoint('text'), textUseSharedApi: false, mvuApi: endpoint('custom'),
      apiLibrary: [endpoint('one'), endpoint('off', false), endpoint('two'), endpoint('three')],
      apiRoutes: { text: ['one', 'off', 'two'], mvu: ['three', 'one'] },
    });
    const ids = () => resolveMvuApiChain().map(e => e.modelId);
    expect(ids()).toEqual(['one', 'two']);
    initial.setMvuSeparate(true);
    expect(ids()).toEqual(['one', 'two']);
    initial.setApiRoute('text', ['off']);
    expect(ids()).toEqual(['text']);
    initial.setTextUseSharedApi(true);
    expect(ids()).toEqual(['shared']);
    initial.setMvuUseSharedApi(false);
    expect(ids()).toEqual(['three', 'one']);
    initial.setApiRoute('mvu', ['off', 'missing']);
    expect(ids()).toEqual(['custom']);
    initial.setMvuApi({ apiKey: '' });
    expect(resolveMvuApiChain()[0]).toMatchObject({ modelId: 'custom', apiKey: '' });
    initial.setMvuUseSharedApi(true);
    expect(ids()).toEqual(['shared']);
  });

  it('本机保存接口与调用设置，无密钥导出清除凭据及网址内的密钥，导入旧配置时保留已有设置', async () => {
    initial.setMvuSeparate(true);
    initial.setMvuUseSharedApi(false);
    initial.setMvuApi({ baseUrl: 'https://example.test/v1?key=query-secret', apiKey: 'example-key', modelId: 'test-mvu' });
    flushPersistWrites();
    const current = { mvuSeparate: true, mvuUseSharedApi: false, mvuApi: { modelId: 'test-mvu', apiKey: 'example-key' } };
    await useSettings.persist.rehydrate();
    expect(useSettings.getState()).toMatchObject(current);
    const clean = buildGlobalConfig(false);
    expect(clean.stores[key]).toMatchObject({ ...current, mvuApi: { apiKey: '', baseUrl: 'https://example.test/v1' } });
    expect(buildGlobalConfig(true).stores[key]).toMatchObject(current);
    expect(importGlobalConfig(JSON.stringify({ ...clean, stores: { [key]: { textStream: false } } })).ok).toBe(true);
    expect(useSettings.getState()).toMatchObject(current);
  });

  it('搜索和原入口直达调度页，MVU 专属设置初始收起，生成时禁止编辑', () => {
    const schedule = { page: 'general', tab: 'schedule' };
    for (const query of ['mvu', 'MVU API', 'MVU 接口', 'MVU 设置与接口', 'MVU 同步更新']) {
      expect(searchSettings(query)).toEqual([expect.objectContaining(schedule)]);
    }
    expect(resolveRoute('mvu')).toEqual(schedule);
    const page = (busy: boolean) => renderToStaticMarkup(createElement(MvuSettings, { busy, forNewGame: false }));
    const props = { busy: false, forNewGame: false };
    const initialPage = renderToStaticMarkup(createElement(VariableModeSettings, props, createElement(MvuSettings, props)));
    expect(initialPage).toMatch(/变量模式.*aria-expanded="false"/s);
    expect(initialPage).not.toMatch(/MVU API 接口|MVU 破限方案/);
    expect(page(false)).toMatch(/MVU API 接口.*MVU 破限方案/s);
    expect(page(false)).not.toContain('MVU 设置与接口 →');
    expect(page(false)).toContain('跟随正文接口');
    expect(page(false)).toContain('正文后单独更新');
    expect(page(false)).toContain('重 Roll MVU');
    expect(page(false)).not.toMatch(/<fieldset[^>]+disabled/);
    expect(page(true)).toMatch(/<fieldset[^>]+disabled/);
  });
});
