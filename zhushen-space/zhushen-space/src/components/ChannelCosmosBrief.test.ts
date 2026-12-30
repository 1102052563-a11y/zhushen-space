import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useCosmos } from '../store/cosmosStore';
import { useChannel } from '../store/channelStore';
import type { CosmosEvent } from '../systems/cosmosEvents';
import ChannelCosmosBrief from './ChannelCosmosBrief';

vi.mock('../store/cosmosStore', async original => {
  const m = await original<typeof import('../store/cosmosStore')>();
  return { ...m, useCosmos: Object.assign((read: (state: ReturnType<typeof m.useCosmos.getState>) => unknown) =>
    read(m.useCosmos.getState()), m.useCosmos) };
});

const cosmos = useCosmos.getState();
const render = () => renderToStaticMarkup(createElement(ChannelCosmosBrief, { onOpen: vi.fn() }));
const event: CosmosEvent = {
  id: 'gate', name: '星门停运', summary: '两地居民滞留渡口', factions: ['星族', '地精商会'], worlds: ['火星'],
  stage: '临界', danger: '高', progress: 60, createdTurn: 5, lastTurn: 9, timeline: [],
  paths: [{ title: '未公开委托', goal: '待验证目标', outcome: '未发生的后果' }],
  selected: 0, lead: 0, taskState: '进行中', origin: '私人经历',
};

afterEach(() => useCosmos.setState(cosmos, true));

it('停用或无数据时不占位。重复打开后仅有一张简报，最新事件可定位，没有写入任何帖子', () => {
  const before = useChannel.getState();
  expect(render()).toBe('');
  useCosmos.setState({ events: [event, event, { ...event, id: 'old', name: '旧事件', lastTurn: 1 }] });
  expect(render()).toBe('');
  cosmos.setSettings({ enabled: true });
  const html = render();
  expect(html).toContain('aria-label="查看虚空事件「星门停运」详情"');
  expect(html).toContain('两地居民滞留渡口');
  expect(html).toContain('另有 1 条');
  expect(html).not.toMatch(/未公开委托|未发生的后果|私人经历|旧事件/);
  expect(render()).toBe(html);
  expect(useChannel.getState()).toBe(before);
});
