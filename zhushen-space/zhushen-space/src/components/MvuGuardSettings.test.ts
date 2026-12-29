import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { useSettings } from '../store/settingsStore';
import MvuGuardSettings, { MvuGuardControls } from './MvuGuardSettings';
import { searchSettings } from './settingsCatalog';

afterEach(() => {
  useSettings.setState({ mvuGuardMode: useSettings.getInitialState().mvuGuardMode });
});

it('演化调度可切换四套本地校验模式，忙时禁用，设置搜索可直达', () => {
  expect(useSettings.getInitialState().mvuGuardMode).toBe('relaxed');
  useSettings.getState().setMvuGuardMode('relaxed');
  const relaxed = renderToStaticMarkup(createElement(MvuGuardSettings, { disabled: false }));
  expect(relaxed).toMatch(/<button[^>]*aria-pressed="true"[^>]*data-mvu-guard="relaxed"/);
  expect(relaxed).toContain('无须正文逐项佐证');
  const renderCurrent = () => renderToStaticMarkup(createElement(MvuGuardControls, {
    disabled: false, mode: useSettings.getState().mvuGuardMode, update: useSettings.getState().setMvuGuardMode,
  }));
  useSettings.getState().setMvuGuardMode('native');
  expect(renderCurrent()).toMatch(/<button[^>]*aria-pressed="true"[^>]*data-mvu-guard="native"/);
  expect(renderCurrent()).toContain('除首轮建档完整性检查外');
  useSettings.setState({ mvuGuardMode: 'lenient' });
  const lenient = renderCurrent();
  expect(lenient).toContain('MVU 本地校验模式');
  expect(lenient).toContain('自动放行');
  expect(lenient).toContain('保留拦截 · 人工修正');
  expect(lenient).toContain('data-mvu-guard="lenient"');
  expect(lenient).toMatch(/<button[^>]*aria-pressed="true"[^>]*data-mvu-guard="lenient"/);
  expect(lenient).not.toMatch(/<fieldset[^>]+disabled/);
  expect(renderToStaticMarkup(createElement(MvuGuardSettings, { disabled: true }))).toMatch(/<fieldset[^>]+disabled/);

  useSettings.getState().setMvuGuardMode('manual');
  expect(useSettings.getState().mvuGuardMode).toBe('manual');
  expect(renderCurrent())
    .toMatch(/<button[^>]*aria-pressed="true"[^>]*data-mvu-guard="manual"/);
  useSettings.getState().setMvuGuardMode('lenient');
  expect(useSettings.getState().mvuGuardMode).toBe('lenient');

  for (const query of ['MVU 本地校验模式', '原生模式', '无本地审核', '原生宽松', '自动放行', '人工修正', '错误定位']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
});
