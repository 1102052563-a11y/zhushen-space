import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { defaultStoryConfig, emptyStory, type StorySummary } from '../systems/storyMemory/types';
import { buildNavigation, navTarget } from '../systems/panelNavigation';
import { menuLinks, resolveRoute } from './settingsCatalog';
import SummaryPanel from './SummaryPanel';
import StoryArchive, { matchingSummaries } from './StoryArchive';
import StoryThreads from './StoryThreads';
import StoryMemorySettings from './StoryMemorySettings';

// SSR 会读取 Zustand 初始快照，测试将其切换到当前用例的存档状态。
vi.mock('../store/miscStore', async importOriginal => {
  const mod = await importOriginal<typeof import('../store/miscStore')>();
  const state = mod.useMisc;
  return { ...mod, useMisc: Object.assign((pick: (s: ReturnType<typeof state.getState>) => unknown) => pick(state.getState()), state) };
});
vi.mock('../store/settingsStore', async importOriginal => {
  const mod = await importOriginal<typeof import('../store/settingsStore')>();
  const state = mod.useSettings;
  return { ...mod, useSettings: Object.assign((pick: (s: ReturnType<typeof state.getState>) => unknown) => pick(state.getState()), state) };
});

const small: StorySummary = { id: 'S0001', from: 1, to: 5, title: '旧约', text: '离港前答应归还信物',
  world: '雾港', characters: ['沈棠'], items: ['铜铃'], threadIds: ['F0001'], rowIds: [2, 4, 6, 8, 10] };
const large: StorySummary = { ...small, id: 'L0001', title: '远航', text: '在港口登船',
  children: [small.id], characters: [], items: [], stale: true };
const memory = { ...emptyStory(), turn: 11, small: [small, { ...small, id: 'S0002', from: 6, to: 10, title: '闸门', items: [] }],
  large: [large], threads: [{ id: 'F0001', source: small.id, text: '归还信物', status: 'open' as const }] };

beforeEach(() => {
  useSettings.setState({ storyConfig: defaultStoryConfig });
  useMisc.setState({ storyMemory: memory, truths: ['铃声会暴露行踪'], archivedNotes: ['旧城'], storyThreads: [] });
});

it('菜单与设置页统一使用剧情记忆，旧设置不再占用入口', () => {
  expect(navTarget('剧情记忆')).toBe('summary');
  expect(buildNavigation(true, false).palette.filter(x => x.panel === 'summary')).toHaveLength(1);
  expect(resolveRoute('story-memory').page).toBe('story-memory');
  expect(menuLinks.filter(x => x.page.endsWith('-memory')).map(x => x.name)).toEqual(['剧情记忆']);
  const html = render(createElement(SummaryPanel, { onClose: vi.fn() }));
  for (const label of ['剧情档案', '剧情伏笔', '记忆设置', 'L0001', 'S0002', '待更新', '已确认事实', '旧档笔记']) expect(html).toContain(label);
  expect(html).not.toContain('S0001');
  expect(html).toMatch(/aria-label="待归档" value="1" max="20"/);
});

it('离线查找可以直接定位归档内小总结和旧档关键词，不虚构旧档回合范围', () => {
  expect(matchingSummaries(memory, '沈棠 铜铃').map(s => s.id)).toEqual(['S0001']);
  expect(matchingSummaries(memory, 'l0001 雾港')).toEqual([large]);
  const imported = { ...small, id: 'S0999', from: 0, to: 0, legacy: true, rowIds: [],
    legacyFact: { id: 'F_3', addedAt: 1, keywords: ['戒指'] } };
  const html = render(createElement(StoryArchive, { memory: { ...memory, small: [imported] },
    query: 'F_3 戒指', busy: false, generate: vi.fn(), search: vi.fn() }));
  expect(html).toContain('S0999');
  expect(html).toContain('旧档事实');
  expect(html).not.toContain('第 0 回合');
});

it('记忆小项平铺归档内外的小总结，保留旧笔记和待总结原文', () => {
  useMisc.setState({ storyMemory: { ...memory, pending: [
    { rowId: 22, turn: 11, input: '再问一次', text: '闸门终于打开了', world: '雾港' },
  ] } });
  const html = render(createElement(SummaryPanel, { onClose: vi.fn(), initialTab: 'items' }));
  for (const label of ['S0001', '已归档 · L0001', 'S0002', '旧档笔记', '闸门终于打开了']) expect(html).toContain(label);
  expect(html).not.toContain('远航');
});

it('伏笔设置直达跟踪、信息条和跟进开关，搜索与手工添加都可用', () => {
  const html = render(createElement(SummaryPanel, { onClose: vi.fn(), initialTab: 'threads' }));
  for (const label of ['伏笔设置', '小总结自动跟踪伏笔', '正文下方显示伏笔', '提醒 AI 跟进', '新建伏笔', '归还信物', '搜索伏笔']) expect(html).toContain(label);
});

it('自动伏笔和存档线索都可以找回，用户输入只作为纯文本展示', () => {
  useMisc.setState({ storyThreads: [{ id: 'old-1', title: '<script>旧线索</script>', state: '已回收' }] });
  const html = render(createElement(StoryThreads, { threads: memory.threads, query: '', search: vi.fn() }));
  expect(html).toContain('归还信物');
  expect(html).toContain('已回收');
  expect(html).toContain('&lt;script&gt;旧线索');
});

it('记忆设置从持久化配置读取五个独立上限，零值允许保留', () => {
  useSettings.getState().setStoryConfig({ maxLarge: 0, maxNpcs: 0, mode: 'local', smallEvery: 4 });
  const html = render(createElement(StoryMemorySettings));
  for (const label of ['大总结','小总结','人物','物品','主角资料']) expect(html).toContain('增加' + label);
  expect(html).toContain('每 4 个已结算回合');
  expect(html).toContain('索引不调用 AI');
  expect(html.match(/value="0"/g)).toHaveLength(2);
});

it('系统提示词开关独立于长档连续性和索引模式，切换后保留人物与伏笔设置', () => {
  const set = useSettings.getState().setStoryConfig;
  const toggle = () => render(createElement(StoryMemorySettings)).match(/系统提示词按需加载<\/span><input[^>]*>/)?.[0];
  set({ continuity: false, mode: 'off', maxNpcs: 4, trackThreads: true });
  expect(toggle()).toContain('checked=""');
  expect(render(createElement(StoryMemorySettings))).toContain('关闭后恢复原有提示词');
  set({ lazySystemPrompt: false });
  expect(toggle()).toContain('role="switch"');
  expect(toggle()).not.toContain('checked');
  expect(useSettings.getState().storyConfig).toMatchObject({
    continuity: false, mode: 'off', maxNpcs: 4, trackThreads: true, lazySystemPrompt: false,
  });
  set({ continuity: true, mode: 'auto' });
  expect(toggle()).not.toContain('checked');
});
