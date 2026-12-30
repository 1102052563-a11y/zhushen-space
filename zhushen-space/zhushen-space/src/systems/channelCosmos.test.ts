import { afterEach, expect, it, vi } from 'vitest';
import { channelBriefs, channelEventContext, showsCosmosBrief } from './channelCosmos';
import type { CosmosEvent } from './cosmosEvents';
import { useChannel } from '../store/channelStore';
import { useCosmos } from '../store/cosmosStore';
import { useVariableMode } from '../store/variableMode';
import { refreshChannel, replyToChannelPost, moreChannelReplies } from './socialChannel';
import * as api from './apiChat';
import * as social from './socialRequest';
import { cancelBackground } from './backgroundTasks';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));
vi.mock('./npcEvolution', () => ({ refreshNpcPreferredOwners: vi.fn() }));

const event: CosmosEvent = {
  id: 'event-1', name: '灰港封锁', summary: '灰港暂停跨界运输', factions: ['星族', '地精商会'],
  worlds: ['风暴海'], stage: '升级', danger: '高', progress: 55, createdTurn: 1, lastTurn: 8,
  timeline: [{ turn: 6, text: '私人行动记录', world: '风暴海' }],
  paths: [{ title: '私人选择', goal: '私人目标', outcome: '隐秘后果' }], selected: 0, lead: 1,
  taskState: '进行中', acceptedTurn: 5, evidence: '隐秘证据', outcome: '船队恢复通行',
  consequence: '隐秘连锁', origin: '隐秘来源',
};
const initial = useChannel.getState();
const cosmos = useCosmos.getState();
const mode = useVariableMode.getState();
const apiConfig = { ...initial.channelApi, baseUrl: 'https://example.invalid', apiKey: 'test', model: 'test' };

afterEach(() => {
  cancelBackground();
  vi.restoreAllMocks();
  useChannel.setState(initial, true);
  useCosmos.setState(cosmos, true);
  useVariableMode.setState(mode, true);
});

it('简报按更新回合选取三件不同的事，不写回原记录，不泄露个人行动和未决后果', () => {
  const events: CosmosEvent[] = [
    { ...event, lastTurn: 7, summary: '过时的摘要' }, event,
    { ...event, id: 'second', name: '商路断绝', lastTurn: 6 },
    { ...event, id: 'third', name: '海怪袭扰', lastTurn: 10 },
    { ...event, id: 'fourth', name: '最早的事', lastTurn: 3 },
    { ...event, id: 'fifth', name: '「灰港封锁」', lastTurn: 6 },
  ];
  const original = structuredClone(events);
  const briefs = channelBriefs(events);
  expect(briefs.map(b => b.name)).toEqual(['海怪袭扰', '灰港封锁', '商路断绝']);
  expect(JSON.stringify(briefs)).not.toMatch(/隐秘|私人|过时|船队恢复通行|taskState|selected|acceptedTurn/);
  expect(events).toEqual(original);
  expect(channelBriefs([])).toEqual([]);
  expect(channelBriefs([{ ...event, stage: '已结束' }])[0].text).toBe('船队恢复通行');
});

it('只给综合、世界、情报补充动态，近期已讨论的话题和无关追问不强行带入', () => {
  expect(['trade', 'team', 'battle', 'system', 'worldnews', 'search'].some(showsCosmosBrief)).toBe(false);
  expect(['world', 'general', 'intel'].every(showsCosmosBrief)).toBe(true);
  expect(channelEventContext([event], ['system', 'trade'], '')).toBe('');
  expect(channelEventContext([event], ['general'], '刚聊到灰港封锁')).toBe('');
  expect(channelEventContext([event], ['intel'], '', '哪里买恢复品？')).toBe('');
  expect(channelEventContext([event], ['world'], '', '地精商会的船能开吗')).toContain(event.summary);
  const context = channelEventContext([event], ['general'], '');
  expect(context).toContain('星族');
  expect(context).toContain('地精商会');
  expect(context).not.toMatch(/隐秘|私人|船队恢复通行|event-1/);
});

it('简报和聊天选用最新的公开进展，不读取整份快讯、个人接取记录或未来结果', () => {
  const news = [1, 7, 5, 8].map(turn => ({
    turn, digest: '隐秘摘要', events: [{ id: event.id, name: event.name, text: turn === 8 ? '局势升级' : '航道新增封锁线' + turn }],
  }));
  const brief = channelBriefs([event], news)[0];
  expect(brief).toMatchObject({ text: '航道新增封锁线7', lastTurn: 7 });
  const text = channelEventContext([event], ['general'], '', undefined, news);
  expect(text).toContain(brief.text);
  expect(text).not.toMatch(/隐秘|私人|船队恢复通行/);
  expect(channelBriefs([event], [{ turn: 8, events: [{ id: event.id, name: event.name, text: '已接取委托「隐秘计划」' }] }])[0].text).toBe(event.summary);
  expect(channelBriefs([{ ...event, stage: '已结束' }], news)[0].text).toBe(event.outcome);
});

it('一次刷新、一次提问、一次追评各仅请求一次，频道中只有实际发言，拒绝冒名，不改万族存档', async () => {
  cosmos.setSettings({ enabled: true });
  useCosmos.setState({ events: [event] });
  const snapshot = useCosmos.getState();
  useChannel.setState({ messages: [], channelUseSharedApi: false, channelApi: apiConfig, settings: { ...initial.settings, enabled: true } });
  vi.spyOn(social, 'waitForReply').mockResolvedValue();
  const answer = (data: unknown) => ({ content: JSON.stringify(data), api: apiConfig });
  const calls = vi.spyOn(api, 'apiChatFallback')
    .mockResolvedValueOnce(answer({ messages: [
      { channel: 'general', author: '南舟', content: '我那船还压在灰港' },
      { channel: 'general', author: '玩家', content: '代替本人认领' },
    ] }))
    .mockResolvedValueOnce(answer({ replies: [{ author: '南舟', content: '等卸货呢' }] }))
    .mockResolvedValueOnce(answer({ replies: [{ author: '玖哥', content: '空船也别过去' }] }));
  await refreshChannel({ current: 8 }, async () => {}, true);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(useChannel.getState().messages).toHaveLength(1);
  await replyToChannelPost('general', '灰港封锁，货出得去吗？');
  await moreChannelReplies(useChannel.getState().messages.find(m => m.byPlayer)!);
  expect(calls).toHaveBeenCalledTimes(3);
  for (const [, messages] of calls.mock.calls) {
    expect(messages[0].content).toContain(event.summary);
    expect(messages[0].content).not.toMatch(/隐秘|私人行动记录|船队恢复通行/);
  }
  expect(useChannel.getState().messages).toHaveLength(4);
  expect(useChannel.getState().messages.filter(m => m.byPlayer)).toHaveLength(1);
  expect(useCosmos.getState()).toBe(snapshot);
});

it('万族关闭或 MVU 独立演化未启用时，刷新不会读取历史事件', async () => {
  useCosmos.setState({ events: [event] });
  useChannel.setState({ messages: [], channelUseSharedApi: false, channelApi: apiConfig, settings: { ...initial.settings, enabled: true } });
  let count = 0;
  const call = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => ({
    content: JSON.stringify({ messages: [{ channel: 'general', author: '小林', content: '人在门口' + ++count }] }),
    api: apiConfig,
  }));
  await refreshChannel({ current: 8 }, async () => {}, true);
  mode.setMode('mvu');
  cosmos.setSettings({ enabled: true, mvuEnabled: false });
  await refreshChannel({ current: 9 }, async () => {}, true);
  expect(call).toHaveBeenCalledTimes(2);
  for (const [, messages] of call.mock.calls) expect(messages[0].content).not.toContain(event.summary);
});
