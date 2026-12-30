import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCosmos, type CosmosNews } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { useComposer } from '../store/composerStore';
import { buildCosmosIntel } from '../systems/cosmosIntel';
import CosmosIntel, { followCosmosEntity, investigateCosmosClue } from './CosmosIntel';

// 让服务端渲染和按钮回调读取同一份临时存档。
function live<T>(store: { getState(): T }) {
  return Object.assign((pick: (s: T) => unknown) => pick(store.getState()), store);
}
vi.mock('../store/cosmosStore', async original => {
  const m = await original<typeof import('../store/cosmosStore')>();
  return { ...m, useCosmos: live(m.useCosmos) };
});
vi.mock('../store/miscStore', async original => {
  const m = await original<typeof import('../store/miscStore')>();
  return { ...m, useMisc: live(m.useMisc) };
});

const initial = useCosmos.getState(), misc = useMisc.getState(), composer = useComposer.getState();
const item = { name: '星族', text: '星族船队推迟启航', change: '首次记录', relevant: true };
const issue: CosmosNews = { id: 'A', turn: 5, date: '三月', world: '冰原', digest: '摘要', items: [item], eras: [] };
const panel = () => renderToStaticMarkup(createElement(CosmosIntel, { showEntity: vi.fn(), showEvent: vi.fn(), onClose: vi.fn() }));

beforeEach(() => {
  initial.seedEntities([{ name: '星族' }, { name: '羽族' }]);
  useCosmos.setState({ news: [issue], tracked: [] });
  useMisc.setState({ turnCount: 6 });
});
afterEach(() => {
  useCosmos.setState(initial, true);
  useMisc.setState(misc, true);
  useComposer.setState(composer, true);
  localStorage.clear();
});

it('面板提供关注与取消、筛选、时间、来源及档案入口，同名不重复关注', () => {
  expect(followCosmosEntity('虚构势力', true)).toBe(false);
  expect(followCosmosEntity(item.name, true)).toBe(true);
  expect(followCosmosEntity(item.name, true)).toBe(true);
  expect(useCosmos.getState().tracked).toEqual([item.name]);
  const html = panel();
  for (const label of ['取消关注「星族」', '查看「星族」档案', '亲历', '旧闻', '宇宙快讯', '传闻', '第 5 回合', '收到快讯', '填入调查'])
    expect(html).toContain(label);
  expect(html).not.toContain('已确认');
  expect(followCosmosEntity('星族', false)).toBe(true);
  expect(panel()).not.toContain('取消关注「星族」');
});

it('没有新情报时仍可选择势力，历史快讯不冒充新线索', () => {
  useMisc.setState({ turnCount: 80 });
  const html = panel();
  expect(html).toContain('选择关注势力');
  expect(html).toContain('暂无近期情报');
  expect(html).not.toContain(item.text);
});

it('调查追加可编辑草稿并关闭面板，保护原输入，不重复添加或改变棋盘', () => {
  const state = useCosmos.getState();
  const row = buildCosmosIntel(state, 6)[0];
  const close = vi.fn();
  composer.setValue('我先返回旅店。');
  investigateCosmosClue(row, close);
  const text = useComposer.getState().value;
  expect(text).toContain('我先返回旅店。\n');
  expect(text).toContain(item.text);
  expect(text).toContain('核实');
  expect(close).toHaveBeenCalledOnce();
  investigateCosmosClue(row, close);
  expect(useComposer.getState().value).toBe(text);
  expect(useCosmos.getState()).toBe(state);
});
