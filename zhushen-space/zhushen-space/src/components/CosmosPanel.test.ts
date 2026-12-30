import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useCosmos, type CosmosNews } from '../store/cosmosStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import type { CosmosEvent } from '../systems/cosmosEvents';
import CosmosPanel from './CosmosPanel';

// React 服务端渲染时 Zustand 固定读初始值。测试中让选择器读取同一存储的实时状态。
function live<T>(store: { getState(): T }) {
  return Object.assign((select: (s: T) => unknown) => select(store.getState()), store);
}
vi.mock('../store/cosmosStore', async original => {
  const m = await original<typeof import('../store/cosmosStore')>();
  return { ...m, useCosmos: live(m.useCosmos) };
});
vi.mock('../store/playerStore', async original => {
  const m = await original<typeof import('../store/playerStore')>();
  return { ...m, usePlayer: live(m.usePlayer) };
});
vi.mock('../store/variableMode', async original => {
  const m = await original<typeof import('../store/variableMode')>();
  return { ...m, useVariableMode: live(m.useVariableMode) };
});

const cosmos = useCosmos.getState();
const player = usePlayer.getState();
const mode = useVariableMode.getState();
const render = () => renderToStaticMarkup(createElement(CosmosPanel, { onClose: vi.fn() }));

afterEach(() => {
  useCosmos.setState(cosmos, true);
  usePlayer.setState(player, true);
  useVariableMode.setState(mode, true);
});

it('区分关闭、MVU 未开启、随机未生成、空白起步四种空态', () => {
  expect(render()).toContain('万族演化未启用');
  mode.setMode('mvu');
  cosmos.setSettings({ enabled: true });
  expect(render()).toContain('MVU 模式独立推演未启用');
  cosmos.setSettings({ mvuEnabled: true, seedMode: 'random' });
  expect(render()).toContain('尚未生成随机棋盘');
  cosmos.setSettings({ seedMode: 'blank' });
  expect(render()).toContain('从正文中出现的势力逐步建档');
});

it('无快讯的存档直接展示档案，按当前母园标记并兼容旧版战力描述', () => {
  player.setProfile({ homeParadise: '天启乐园' });
  cosmos.seedEntities([
    { name: '天启乐园', category: '乐园', rank: 4 },
    { name: '轮回乐园', category: '乐园', rank: 1, power: '七乐园最强（主角所属母园）' },
  ]);
  const html = render();
  expect(html).toContain('aria-pressed="true">势力档案');
  expect(html).toContain('天启乐园<span> · 母园');
  expect(html).not.toContain('主角所属母园');
  expect(html.indexOf('轮回乐园')).toBeLessThan(html.indexOf('天启乐园'));
});

it('没有乐园条目时默认展示第一个非空分类', () => {
  cosmos.seedEntities([{ name: '星族', category: '种族' }]);
  expect(render()).toContain('<strong>星族</strong>');
});

it('首屏展开最新一期，保留往期摘要，只有现存档案显示跳转按钮', () => {
  cosmos.seedEntities([{ name: '星族', category: '种族' }]);
  const issue: CosmosNews = {
    turn: 36, id: 'current', world: '白雾峡湾', date: '雾历三年', digest: '星门重开', eras: ['灵潮初现'],
    items: [
      { name: '「星族」', text: '恢复对外贸易', change: '沉寂 → 复苏', relevant: true },
      { name: '未知部落', text: '迁往北境', change: '', relevant: false },
    ],
  };
  useCosmos.setState({ news: [issue, { ...issue, turn: 33, id: 'prior', digest: '商路中断' }] });
  const html = render();
  expect(html).toContain('aria-pressed="true">宇宙快讯');
  for (const s of ['第 36 回合', '白雾峡湾', '星门重开', '灵潮初现', '沉寂 → 复苏', '与你有关', '商路中断', '迁往北境']) {
    expect(html).toContain(s);
  }
  expect(html.match(/title="查看势力档案"/g)).toHaveLength(1);
  expect(html.indexOf('星门重开')).toBeLessThan(html.indexOf('商路中断'));
});

it('仅有时代记录也能查看临界进展和历史结局', () => {
  useCosmos.setState({
    eras: [{ name: '灵潮复苏', phase: '临界', pct: 85.5, chain: [], desc: '', blockers: '', drivers: '',
      criticalEvent: '灵脉决战', criticalSteps: 1 }],
    eraHistory: [{ name: '风暴纪', turn: 48, date: '', net: -2, criticalEvent: '风暴消退', summary: '航路重开', verdict: 'void' }],
  });
  const html = render();
  for (const s of ['aria-valuenow="85.5"', '灵脉决战', '临界进展 1/3', '历史结局', '归墟', '净干预 -2', '航路重开']) {
    expect(html).toContain(s);
  }
});

const event: CosmosEvent = {
  id: 'route', name: '封锁航道', summary: '运输船队被困在港口。', factions: ['星族', '羽族'], worlds: ['白雾峡湾'],
  stage: '临界', danger: '高', progress: 60, createdTurn: 6, lastTurn: 15,
  timeline: [
    { turn: 6, text: '港口关闭', world: '白雾峡湾' },
    { turn: 15, text: '航线改道', world: '晨星' },
  ],
  paths: [
    { title: '开辟航路', goal: '将第一艘运粮船护送入港', outcome: '补给船恢复通行。' },
    { title: '维持封锁', goal: '在峡湾北岸摧毁引航灯塔', outcome: '封锁线得以保留。' },
  ],
  lead: 1, taskState: '可接取', origin: '晨星',
};

it('快讯可直达有记录的大事件，并提示临界事件只剩几次推进', () => {
  const news: CosmosNews = {
    id: 'route-15', turn: 15, date: '', world: '晨星', digest: '港口告急', items: [], eras: [],
    events: [
      { id: event.id, name: event.name, text: '海上封锁进入临界阶段' },
      { id: 'missing', name: '失落之城', text: '旧都陷落' },
    ],
  };
  useCosmos.setState({ news: [news], events: [event] });
  const html = render();
  expect(html).toContain('aria-pressed="true">宇宙快讯');
  expect(html.match(/title="查看虚空大事件"/g)).toHaveLength(1);
  expect(html).toContain('再推进 2 次');
  expect(html).toContain('失落之城');
  useCosmos.setState({ events: [{ ...event, progress: 80 }] });
  expect(render()).toContain('再推进 1 次');
});

it('事件页展示阶段、风险、档案入口、当前走向和按时间倒序排列的跨世界脉络', () => {
  cosmos.setSettings({ enabled: true });
  cosmos.seedEntities([{ name: '星族', category: '种族' }]);
  useCosmos.setState({ events: [event] });
  const html = render();
  for (const s of ['aria-pressed="true">虚空大事件', '临界', '危险度 · 高', 'aria-valuenow="60"', '当前走向',
    '维持封锁', '第 15 回合 · 晨星', '第 6 回合 · 白雾峡湾', '虚空委托']) {
    expect(html).toContain(s);
  }
  expect(html.match(/title="查看势力档案"/g)).toHaveLength(1);
  expect(html.indexOf('航线改道')).toBeLessThan(html.indexOf('港口关闭'));
});

it('落幕事件显示最终走向和跨世界后果，不再提醒限时接取', () => {
  useCosmos.setState({ events: [{ ...event, stage: '已结束', progress: 100, taskState: '已完成', influence: true,
    lead: 0, selected: 0, outcome: '补给船恢复通行。', consequence: '沿海世界可以重新订购粮食。' }] });
  const html = render();
  expect(html).toContain('事件结局 · 开辟航路');
  expect(html).toContain('跨世界后果');
  expect(html).toContain('沿海世界可以重新订购粮食。');
  expect(html).not.toContain('再推进');
  expect(html).not.toContain('接取委托');
});
