import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { useSettings } from '../store/settingsStore';
import MvuGuardSettings from './MvuGuardSettings';
import { searchSettings } from './settingsCatalog';

afterEach(() => useSettings.setState({ mvuGuardMode: 'lenient' }));

it('演化调度可切换两套本地校验模式，忙时禁用，设置搜索可直达', () => {
  useSettings.setState({ mvuGuardMode: 'lenient' });
  const lenient = renderToStaticMarkup(createElement(MvuGuardSettings, { disabled: false }));
  expect(lenient).toContain('MVU 本地校验模式');
  expect(lenient).toContain('自动放行');
  expect(lenient).toContain('保留拦截 · 人工修正');
  expect(lenient).toContain('data-mvu-guard="lenient"');
  expect(lenient).toMatch(/<button[^>]*aria-pressed="true"[^>]*data-mvu-guard="lenient"/);
  expect(lenient).not.toMatch(/<fieldset[^>]+disabled/);
  expect(renderToStaticMarkup(createElement(MvuGuardSettings, { disabled: true }))).toMatch(/<fieldset[^>]+disabled/);

  useSettings.getState().setMvuGuardMode('manual');
  expect(useSettings.getState().mvuGuardMode).toBe('manual');
  useSettings.getState().setMvuGuardMode('lenient');
  expect(useSettings.getState().mvuGuardMode).toBe('lenient');

  for (const query of ['MVU 本地校验模式', '自动放行', '人工修正', '错误定位']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
});
