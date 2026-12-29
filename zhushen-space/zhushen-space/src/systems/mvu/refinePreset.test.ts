import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import MvuSettings from '../../components/MvuSettings';
import { searchSettings } from '../../components/settingsCatalog';
import { useSettings } from '../../store/settingsStore';
import { flushPersistWrites } from '../compressedStorage';
import { buildGlobalConfig, importGlobalConfig, preparePortableConfig } from '../configExport';
import { DEFAULT_MVU_REFINE_PROMPT, mvuRefineOverride, readMvuRefinePrompt } from './refinePreset';

vi.mock('../wbDb', () => ({ saveWb: vi.fn() }));

const key = 'drpg-settings';
const initial = useSettings.getState();
afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it('细化预设逐项补充已有描述，空白和旧配置使用内置预设', () => {
  expect(initial.mvuRefinePrompt).toBe(DEFAULT_MVU_REFINE_PROMPT);
  for (const word of ['逐项', '早先回合', '技能', '天赋', '装备', '人物', '不复述', '不要增加数字', '不要续写剧情']) {
    expect(DEFAULT_MVU_REFINE_PROMPT).toContain(word);
  }
  for (const value of [undefined, null, ' \n ', {}, 1]) {
    expect(readMvuRefinePrompt(value)).toBe(DEFAULT_MVU_REFINE_PROMPT);
  }
  expect(mvuRefineOverride(DEFAULT_MVU_REFINE_PROMPT)).toBe('');
  expect(mvuRefineOverride('  ')).toBe('');
});

it('演化调度可直接搜索并修改独立预设，忙时禁用编辑', () => {
  for (const query of ['MVU 细化', '细化预设', '细化提示词', '变量细化']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
  const render = (busy: boolean) => renderToStaticMarkup(createElement(MvuSettings, { busy, forNewGame: false }));
  const page = render(false);
  expect(page).toMatch(/MVU API 接口.*MVU 细化预设.*MVU 破限方案/s);
  expect(page).toMatch(/共用 MVU API.*分批请求.*aria-label="MVU 细化提示词".*你是 MVU 档案编辑.*恢复默认/s);
  expect(page).not.toMatch(/<fieldset[^>]*disabled[^>]*><h3>MVU 细化预设/);
  expect(render(true)).toMatch(/<fieldset[^>]*disabled[^>]*><h3>MVU 细化预设/);
});

it('自定义预设可跨重启和全局配置迁移，独立于正文、接口与破限方案', async () => {
  const custom = '优先说明招式衔接。\n语气精练。';
  const current = () => useSettings.getState().mvuRefinePrompt;
  initial.setMvuRefinePrompt(custom);
  flushPersistWrites();
  const saved = localStorage.getItem(key)!;
  expect(saved).toContain('优先说明招式衔接');
  initial.setMvuRefinePrompt(DEFAULT_MVU_REFINE_PROMPT);
  flushPersistWrites();
  expect(localStorage.getItem(key)).not.toContain('你是 MVU 档案编辑');
  localStorage.setItem(key, saved);
  await useSettings.persist.rehydrate();
  expect(current()).toBe(custom);
  const data = buildGlobalConfig(false);
  expect(data.stores[key].mvuRefinePrompt).toBe(custom);
  const pack = (fields: object) => ({ ...data, stores: { [key]: fields } });
  const load = (fields: object) => expect(importGlobalConfig(JSON.stringify(pack(fields))).ok).toBe(true);
  load({ textStream: false });
  expect(current()).toBe(custom);
  load({ mvuRefinePrompt: ' \t ' });
  expect(current()).toBe(DEFAULT_MVU_REFINE_PROMPT);
  const apply = preparePortableConfig(pack({ mvuRefinePrompt: custom }));
  await apply();
  expect(current()).toBe(custom);
  expect(useSettings.getState()).toMatchObject({
    mvuApi: initial.mvuApi, mvuBreak: initial.mvuBreak, systemPrompt: initial.systemPrompt,
    mvuUseSharedApi: initial.mvuUseSharedApi, mvuSeparate: initial.mvuSeparate,
  });
});
