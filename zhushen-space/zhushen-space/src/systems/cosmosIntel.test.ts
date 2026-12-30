import { expect, it } from 'vitest';
import { useCosmos, type CosmosEntity, type CosmosNews } from '../store/cosmosStore';
import type { CosmosEvent } from './cosmosEvents';
import { buildCosmosIntel, intelContext, intelDraft, intelMentions, INTEL_WINDOW } from './cosmosIntel';

const entity = (name: string, extra: Partial<CosmosEntity> = {}): CosmosEntity => ({
  id: name, name, category: '种族', priority: 1, power: '', status: '稳固', territory: '', resources: '',
  goal: '秘密动向', towardParadise: '', relations: [], extra: {}, deeds: [], era: '', isPlayerKnown: true,
  destroyed: false, lastEvolvedTurn: 17, ...extra,
});
const entities = [entity('地精'), entity('地精商会'), entity('羽族')];
const item = { name: '地精商会', text: '北线悬赏翻倍。', relevant: true, change: '首次接触' };
const issue: CosmosNews = { id: 'A', turn: 16, date: '六月', world: '雾港', digest: '未经核实的标题', items: [item], eras: [] };
const event: CosmosEvent = {
  id: 'sailing', name: '北境航线', factions: ['地精商会', '羽族'], worlds: ['雾港'], origin: '孤岛',
  stage: '升级', danger: '高', progress: 40, summary: '多艘商船推迟离港', createdTurn: 9, lastTurn: 17, lead: 1,
  paths: [{ title: '护送首航', goal: '护送商船抵达北境港', outcome: '商会赢得贸易战', effect: '开放北线交易' },
    { title: '截断航道', goal: '封锁北境港航道', outcome: '羽族接管航线', effect: '北线交易中断' }],
  taskState: '进行中', selected: 0, timeline: [
    { turn: 15, world: '孤岛', text: '商船集结，等待离港' },
    { turn: 16, world: '孤岛', text: '玩家已接取委托', personal: true },
    { turn: 17, world: '孤岛', text: '局势升级' },
  ],
};
const base = useCosmos.getState();
const board = { ...base, settings: { ...base.settings, enabled: true, frequency: 3 }, entities, news: [issue], events: [event], tracked: ['地精商会'] };
const meet = '你会见了地精商会的使者';

it('亲历仅保留本楼的简短接触事实，不保留姓名、私事和重复句', () => {
  const text = '【前1回合正文】\n你会见了羽族。\n【本回合正文】\n林远会见了「地精商会」的使者，留下私人住址。' + meet + '。';
  expect(intelMentions(entities, text, '林远')).toEqual([{ name: '地精商会', text: meet }]);
  expect(intelMentions(entities, '你与羽族使者进行了会谈。随后，地精商会开始撤离。')).toEqual([{ name: '羽族', text: '你与羽族使者进行了会谈' }]);
  expect(intelMentions(entities, '你和羽族的使者当面交谈。')).toEqual([{ name: '羽族', text: '你和羽族的使者当面交谈' }]);
});

it.each([
  '据说' + meet, '听说：\n' + meet, '你还没会见地精商会的使者', '你打算会见地精商会的使者',
  '你遇到了地精商会的传闻。', '商人' + meet.slice(1), '你会见了地精商会分部的使者',
  '“' + meet + '。”', '船员说：「\n' + meet + '。\n」', '【前2回合正文】\n' + meet, '> ' + meet,
  meet + '？', meet + '，但那是冒充者。', meet + '。\n然而这只是误报。', '<think>\n' + meet + '\n</think>',
  '<UpdateVariable>\n' + meet + '\n</UpdateVariable>', '<选项>\n' + meet + '\n</选项>',
])('传闻、假设、非本人、引语与模型内部文字不生成亲历 %#', s => {
  expect(intelMentions(entities, s)).toEqual([]);
});

it('快讯与事迹同源只计一次，相关标识和档案知晓均不算本人接触', () => {
  const known = entity(item.name, { deeds: [{ desc: item.text, time: '第16回合' }, { desc: '一次旧事', time: '冬月' }] });
  const issue2 = { ...issue, items: [item, { ...item, text: '' }] };
  const rows = buildCosmosIntel({ ...board, entities: [known], news: [issue2, issue2], events: [] }, 18);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ source: '宇宙快讯', text: item.text, confidence: '传闻', followed: true, personal: false });
  expect(rows[1]).toMatchObject({ source: '大事记', text: '一次旧事', date: '冬月', archived: true });
  expect(JSON.stringify(rows)).not.toMatch(/首次接触|未经核实的标题|秘密动向/);
});

it('间隔内的正文接触优先于同回合快讯，其他回合保留独立证据', () => {
  const e = entity(item.name, { contact: { turn: 16, world: '雾港', text: meet } });
  const news = { ...issue, items: [{ ...item, text: meet }], mentions: [{ name: item.name, text: '你与地精商会见了面' }] };
  const rows = buildCosmosIntel({ ...board, entities: [e], events: [], news: [news, { ...news, turn: 14 }] });
  expect(rows.map(r => r.turn)).toEqual([16, 14]);
  expect(rows[0]).toMatchObject({ text: meet, source: '正文接触', personal: true, confidence: '已确认' });
  expect(buildCosmosIntel({ ...board, entities: [e], events: [], news: [] })).toEqual(rows.slice(0, 1));
});

it('只保留最近有效公开进展，不透露个人选择、未定结局或污染的转述', () => {
  const falseNews = { ...issue, items: event.paths.flatMap(path => [path.outcome, path.effect!]).map(text => ({ ...item, text })) };
  const rows = buildCosmosIntel({ ...board, news: [falseNews] }, 18);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ turn: 15, text: event.timeline[0].text, confidence: '佐证', source: '公开进展' });
  expect(JSON.stringify(rows)).not.toMatch(/接取|局势升级|赢得|接管|交易|护送首航|截断航道/);
  const rumor = { ...event, timeline: [{ ...event.timeline[0], text: '据传有人阻止北线商船出海' }] };
  expect(buildCosmosIntel({ ...board, events: [rumor], news: [] })[0].confidence).toBe('传闻');
});

it('已结束只确认实际结局，快讯和双方事迹里的副本不重复，个人完成与全局结果分开', () => {
  const outcome = event.paths[1].outcome;
  const done = { ...event, stage: '已结束' as const, outcome, taskState: '已完成' as const, finishedTurn: 16, evidence: '正文已核实' };
  const desc = '「' + done.name + '」' + outcome;
  const actors = done.factions.map(name => entity(name, { deeds: [{ eventId: done.id, desc }] }));
  const news = [{ ...issue, items: actors.map(e => ({ ...item, name: e.name, text: desc })) }];
  const rows = buildCosmosIntel({ ...board, entities: actors, events: [done], news }, 18);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ text: outcome, source: '事件结局', confidence: '已确认', personal: false });
  expect(rows[1]).toMatchObject({ source: '委托实录', confidence: '已确认', personal: true });
  expect(JSON.stringify(rows)).not.toContain(event.paths[0].outcome);
});

it('情报上下文只取当前世界近期已关注的新进展，保留不确定性和时间', () => {
  const context = intelContext(board, '雾 港', 18);
  expect(context).toContain('第16回合 · 宇宙快讯 · 传闻');
  expect(context).toContain('第15回合 · 公开进展 · 佐证');
  expect(context).toContain('北境航线（地精商会）');
  expect(context).not.toMatch(/接取|局势升级|赢得|接管|交易/);
  for (const world of ['雾港旧址', '孤岛', '']) expect(intelContext(board, world, 18)).toBe('');
  expect(intelContext({ ...board, tracked: ['地精'] }, '雾港', 18)).toBe('');
  expect(intelContext({ ...board, settings: { ...board.settings, enabled: false } }, '雾港', 18)).toBe('');
  expect(intelContext(board, '雾港', 21)).toBe('');
  expect(intelContext(board, '雾港', 12)).toBe('');
});

it('旧闻不注入，调查只询问最新情况，不假定历史仍属实', () => {
  const now = 17 + INTEL_WINDOW;
  const old = buildCosmosIntel(board, now);
  expect(old.every(row => row.archived)).toBe(true);
  expect(intelContext(board, '雾港', now)).toBe('');
  expect(intelDraft(old[0])).toContain('旧闻');
  expect(intelDraft(old[0])).toContain('核实现在的情况');
});
