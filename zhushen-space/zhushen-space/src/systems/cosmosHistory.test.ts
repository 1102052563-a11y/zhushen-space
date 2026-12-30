import { expect, it } from 'vitest';
import type { CosmosEntity, CosmosNews } from '../store/cosmosStore';
import type { CosmosEvent } from './cosmosEvents';
import { buildCosmosHistory } from './cosmosHistory';

function entity(name: string, extra: Partial<CosmosEntity> = {}): CosmosEntity {
  return {
    name, id: name, category: '种族', priority: 1, power: '', status: '稳固', territory: '', resources: '',
    goal: '', towardParadise: '', relations: [], extra: {}, deeds: [], era: '', isPlayerKnown: false,
    destroyed: false, lastEvolvedTurn: 0, ...extra,
  };
}
const entities = [
  entity('星族', { relations: [{ target: '「羽族」', relation: '资助' }], deeds: [{ desc: '开辟航线', time: '冬月' }] }),
  entity('羽族'), entity('羽族分支'), entity('雾港', { category: '原生世界' }), entity('雾港旧址', { category: '原生世界' }),
];
const event: CosmosEvent = {
  id: 'flow', name: '航道争端', factions: ['羽族', '星族'], worlds: ['雾港'], origin: '冰原',
  stage: '临界', danger: '高', progress: 60, summary: '封锁即将升级', createdTurn: 9, lastTurn: 15, lead: 1,
  paths: [{ title: '支援', goal: '送回领航员', outcome: '未定走向甲' },
    { title: '拦截', goal: '干扰通行', outcome: '未定走向乙' }],
  taskState: '已完成', selected: 0, acceptedTurn: 11, finishedTurn: 13, influence: true, evidence: '领航员已送回。',
  timeline: [
    { turn: 9, world: '冰原', text: '封锁即将升级' },
    { turn: 11, world: '冰原', text: '已接取委托「支援」', personal: true },
    { turn: 13, world: '雾港', text: '委托已完成', personal: true },
  ],
};
const issue: CosmosNews = {
  id: 'n01', turn: 6, date: '冬月', world: '冰原', digest: '船队首航', eras: [],
  items: [{ name: '星族', text: '开辟航线', change: '稳固 → 扩张', relevant: false }],
};

it('关系有方向，名称只做完整匹配，事件记录位置不会成为受影响的世界', () => {
  const { first, nodes, rows } = buildCosmosHistory({ entities, events: [event] });
  expect(first?.name).toBe('航道争端');
  expect([...first!.links.keys()]).toEqual(['entity:羽族', 'entity:星族', 'entity:雾港']);
  expect(nodes.get('entity:星族')!.links.get('entity:羽族')).toBe('对其 · 资助');
  expect(nodes.get('entity:羽族')!.links.get('entity:星族')).toBe('对方 · 资助');
  expect(nodes.get('entity:羽族分支')!.links.size).toBe(0);
  expect(nodes.get('entity:雾港旧址')!.links.size).toBe(0);
  expect(rows.find(r => r.turn === 9)?.world).toBe('冰原');
  expect(nodes.has('world:冰原')).toBe(false);
});

it('只有已发生的事实进入时间线，个人委托完成不提前宣告结局，新闻与同一大事记不重复', () => {
  const result = buildCosmosHistory({ entities, events: [event], news: [issue] });
  expect(result.rows.filter(r => r.personal).map(r => r.turn)).toEqual([13, 11]);
  expect(result.rows[0].text).toContain('领航员已送回');
  expect(result.rows.filter(r => r.text.includes('开辟航线'))).toHaveLength(1);
  expect(result.rows.find(r => r.source === '宇宙快讯')?.text).toContain('稳固 → 扩张');
  expect(JSON.stringify(result.rows)).not.toContain('未定走向');
  expect(result.rows.some(r => r.source === '事件结局')).toBe(false);
});

it('以实际结局和跨世界后果为准，区分推动结局和只完成个人行动', () => {
  const ending: CosmosEvent = { ...event, stage: '已结束', lastTurn: 45, outcome: '航道恢复。', consequence: '雾港恢复贸易。',
    timeline: [...event.timeline, { turn: 45, world: '港口', text: '落幕 · 航道恢复。' }] };
  for (const influence of [true, false]) {
    const { rows } = buildCosmosHistory({ entities, events: [{ ...ending, influence }] });
    expect(rows.filter(r => r.turn === 45)).toHaveLength(1);
    expect(rows[0].text).toContain('雾港恢复贸易');
    expect(rows[0].text.includes('推动')).toBe(influence);
  }
});

it('同名时代的裁决不关联到没有直接证据的大事件，回退后清除未来节点', () => {
  const { rows, nodes } = buildCosmosHistory({ entities, events: [event], eraHistory: [
    { name: '航道争端', turn: 50, date: '春月', verdict: 'derive', criticalEvent: '雾港', summary: '僵持', net: 0 },
  ] });
  expect(rows[0]).toMatchObject({ source: '时代裁决', turn: 50, date: '春月' });
  expect(rows[0].text).toContain('派生后续');
  expect(nodes.get('era:航道争端')!.links.size).toBe(0);
  const earlier = buildCosmosHistory({ entities });
  expect(earlier.nodes.has('event:flow')).toBe(false);
  expect(earlier.rows.every(r => r.turn == null)).toBe(true);
  expect(buildCosmosHistory({ entities: [] }).first).toBeUndefined();
});

it('过滤被照搬到快讯的候选结局，保留已结算的正文接触、旧档时间和时代变动', () => {
  const { rows } = buildCosmosHistory({
    entities: [...entities, entity('雪族', { deeds: [{ time: '第 4 回合', desc: '封山' }] })],
    events: [event],
    news: [{ ...issue, mentions: [{ name: '星族', text: '你与星族会面了' }],
      items: [{ name: '星族', text: '据传未定走向乙。', change: '', relevant: true }],
      eras: ['「灵潮复苏」萌芽，出现第一条裂缝'] }],
  });
  expect(rows.find(r => r.source === '正文接触')?.text).toBe('你与星族会面了');
  expect(rows.some(r => r.text.includes('未定走向乙'))).toBe(false);
  expect(rows.some(r => r.text.includes('第一条裂缝'))).toBe(true);
  expect(rows.find(r => r.text === '封山')?.turn).toBe(4);
});

it('近期亲历和档案按势力与回合去重，旧档的接触不算个人委托', () => {
  const contact = { world: '冰原', turn: 6, text: '你与星族会面了' };
  const board = [entity('星族', { contact }), entity('羽族', { contact: { ...contact, text: '你遇到了羽族使者' } })];
  const { rows } = buildCosmosHistory({ entities: board, news: [{ ...issue,
    mentions: [{ name: '星族', text: contact.text }] }] });
  const visits = rows.filter(r => r.source === '正文接触');
  expect(visits).toHaveLength(2);
  expect(visits[0]).toMatchObject({ date: '冬月', title: '星族' });
  expect(visits[1]).toMatchObject({ turn: 6, world: '冰原', title: '羽族' });
  expect(visits.some(r => r.personal)).toBe(false);
  expect(buildCosmosHistory({ entities: board }).rows).toHaveLength(2);
});
