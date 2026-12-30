import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANON_STATIONS } from '../data/canonRoute';
import { defaultNpcRecord } from '../store/npcStore';
import { defaultFaction } from '../store/factionStore';
import type { InventoryItem } from '../store/itemStore';
import type { MiscTask, WorldEvent } from '../store/miscStore';
import type { WorldRecord } from '../store/worldRecordStore';
import { cancelBackground } from './backgroundTasks';
import { focusCodexTarget, observeCodexTarget } from './codexFocus';
import { codexVisit, readCodexLibrary } from './worldCodexContext';
import { searchCodex } from './codexReader';
import { codexLibraryEntries, matchCodexWork, personTags } from './worldCodexContextEntries';
import { buildCodexRun, type CodexRun } from './worldCodexContextRun';

const libraryText = [
  '**【世界剧情线】**', '① 船长起航：触发条件：风停。', '② 海雾来袭：钟声响起。',
  '**【主要人物】**', '- **罗蒂·船长（灰鸥）**｜立场：主角团｜身份：船长｜阵营：北船社｜真实身份：甲。',
  '**【势力图谱】**', '- **北船社**：守灯人。',
  '**【贵重物品】**', '- **潮汐针**：类型：凭证｜持有后可入港。',
  '**【世界观 · 力量体系】**', '学徒、守灯人。', '**【隐藏剧情 · 伏笔】**', '结局是星落。',
  '**【乐园侧执行】**', '不应读取的后台指令。',
].join('\n');
const library = codexLibraryEntries(libraryText, '海港');
const record: WorldRecord = { id: 'a', name: '海港', instanceId: 1, status: 'active', tier: '一阶',
  entryTimestamp: 10, enteredAt: { turn: 5 }, entryMessageId: 44, createdAt: 10, updatedAt: 10 };
function makeRun(patch: Partial<CodexRun> = {}): CodexRun {
  return { current: true, record, name: '海港', repeated: false, npcs: {}, factions: {}, locations: [], items: [],
    events: [], tasks: [], archived: [], frozen: [], ...patch };
}

describe('世界百科 · 作品及本局边界', () => {
  it('无需本局进度即可通过别名、后篇正文和结局检索全部作品资料', () => {
    const rows = buildCodexRun(makeRun(), library);
    expect(searchCodex(rows, '灰鸥')[0]?.title).toBe('罗蒂·船长');
    expect(searchCodex(rows, '钟声响起')[0]).toMatchObject({ title: '海雾来袭', phase: 2, change: '无法判断' });
    expect(searchCodex(rows, '星落')[0]).toMatchObject({ key: 'hidden_arc', body: '结局是星落。' });
    expect(searchCodex(rows, '后台指令')).toEqual([]);
  });
  it('禁止跨作子串复用。别名冲突仅给出候选', () => {
    expect(matchCodexWork(['最终幻想1'], '最终幻想10')).toEqual({ name: '', suggestions: ['最终幻想1'] });
    expect(matchCodexWork(['海·港', '海-港'], '海港').name).toBe('');
    expect(matchCodexWork(['海·港'], '海港').name).toBe('海·港');
    const old = { records: [{ ...record, name: '最终幻想1' }], activeId: record.id, world: '最终幻想10' };
    expect(codexVisit(old).record).toBeUndefined();
    expect(codexVisit({ ...old, world: '最终幻想1·港口' }).record?.id).toBe(record.id);
  });
  it('切档或回到乐园不粘连上次资料，记录列表排除草稿', () => {
    const old: WorldRecord = { ...record, status: 'left' };
    const args = { records: [old, { ...record, id: 'b', status: 'draft' as const }], activeId: null, world: '轮回乐园' };
    const visit = codexVisit(args);
    expect(visit).toMatchObject({ home: true, workName: '', current: false });
    expect(visit.records).toHaveLength(1);
    expect(codexVisit({ ...args, recordId: 'a' })).toMatchObject({ home: false, related: true, current: false, workName: '海港' });
    expect(codexVisit({ ...args, recordId: 'a', work: '海港2' }).related).toBe(false);
    expect(codexVisit({ ...args, recordId: 'missing' }).related).toBe(false);
  });
  it('活动站和原著基础名相连，自创、混沌以及近似名不沿用该站进度', () => {
    const liveStation = CANON_STATIONS[0];
    const args = { records: [], activeId: null, world: liveStation.name, liveStation };
    expect(codexVisit(args)).toMatchObject({ workName: '海贼王', live: liveStation });
    expect(codexVisit({ ...args, world: '海贼王2' }).live).toBeUndefined();
    for (const cardSnapshot of [{ worldType: '原生世界' }, { worldType: '混沌世界' }]) {
      expect(codexVisit({ ...args, activeId: record.id, records: [{ ...record, name: '海贼王', cardSnapshot }] }).live).toBeUndefined();
    }
  });
  it('对齐世界记录 ID，不混入同名另一局的人、任务和未公开事件', () => {
    const event = { id: 'z', worldName: '海港', name: '暗号', location: '未揭露地名', desc: '不可见内容', time: '' };
    const events: WorldEvent[] = [
      { ...event, visibility: 'hidden' }, { ...event, visibility: 'trace', publicTrace: '看见烟雾' },
      { ...event, knownBy: '仅甲知道' }, { ...event, visibility: 'known', reveal: { state: 'pending', attempts: 1 } },
    ];
    const run = makeRun({ events, npcs: {
      A: { ...defaultNpcRecord('A'), name: '本次人物', worldName: '海港', innerThought: '秘密想法' },
      B: { ...defaultNpcRecord('B'), name: '上一局人物', worldName: '海港', frozenByRecord: 'b' },
    }, tasks: [{ name: '守门', id: 't', worldName: '海港', rings: [{ status: 'planned', goal: '未发布任务' }] } as MiscTask] });
    const data = buildCodexRun(run, []);
    const dump = JSON.stringify(data);
    expect(dump).toContain('看见烟雾');
    expect(dump).toContain('本次人物');
    expect(dump).toContain('守门');
    expect(dump).not.toMatch(/暗号|秘密想法|不可见内容|未揭露地名|未发布任务|上一局人物/);
    expect(data[0]).toMatchObject({ turn: 5, messageId: 44, target: { panel: 'worldRecord', id: 'a' } });
    expect(data.find(e => e.key === 'world_summary')?.body).toContain('本次人物');
    expect(data.find(e => e.title === '守门')?.target).toMatchObject({ panel: 'misc', id: 'task:t' });
    expect(data.find(e => e.title === '可见迹象')?.target).toBeUndefined();
    expect(JSON.stringify(buildCodexRun({ ...run, repeated: true }, []))).not.toContain('看见烟雾');
  });
  it('保留离场资料、混沌偏移，绝不挪用当前背包', () => {
    const run = makeRun({ current: false, record: { ...record, status: 'left', departureMessageId: 99,
      cardSnapshot: { plotDrift: '东港消失', priorLegacy: '残留舵盘' }, summary: { 世界线偏转: '船已沉没' } },
      items: [{ id: 'i', name: '潮汐针', quantity: 1 } as InventoryItem] });
    const entries = buildCodexRun(run, []);
    expect(entries.some(e => e.body === '船已沉没' && e.messageId === 99)).toBe(true);
    expect(entries.some(e => e.body === '残留舵盘')).toBe(true);
    expect(entries.some(e => e.title === '潮汐针')).toBe(false);
    expect(searchCodex(entries, '东港消失')[0]?.title).toBe('入场时的剧情偏移');
    expect(searchCodex(entries, '船已沉没')[0]?.title).toBe('世界线偏转');
  });
  it('已探索地点只定位当前世界，历史地点避免跳错世界', () => {
    const loc = { path: '北岸-旅店', name: '旅店', world: '海港', note: '', visits: 2, lastTurn: 11, firstAt: 20 };
    const input = makeRun({ locations: [loc, { ...loc, name: '附近', visits: 0 }] });
    const current = buildCodexRun(input, []);
    expect(current.find(e => e.title === '旅店')?.target).toMatchObject({ panel: 'misc', id: 'place:北岸-旅店' });
    expect(current.some(e => e.title === '附近')).toBe(false);
    expect(buildCodexRun({ ...input, current: false }, []).find(e => e.title === '旅店')?.target).toBeUndefined();
  });
});

describe('世界百科 · 资料、检索与路线对照', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('解析人物与别名、物品、势力、力量体系、阶段和前置条件，并保留非结构化资料', () => {
    expect(library.find(e => e.title === '罗蒂·船长')).toMatchObject({ aliases: ['灰鸥', '船长'], faction: '北船社',
      tags: expect.arrayContaining(['主角团', '首领', '隐藏']) });
    expect(library.find(e => e.title === '潮汐针')?.category).toBe('凭证');
    expect(library.find(e => e.key === 'factions')?.title).toBe('北船社');
    expect(library.find(e => e.key === 'power_system')?.body).toContain('学徒');
    expect(library.filter(e => e.key === 'key_plot_points')).toHaveLength(2);
    expect(library.find(e => e.phase === 1)?.condition).toBe('风停');
    expect(JSON.stringify(library)).not.toContain('后台指令');
    expect(codexLibraryEntries('手写修订原文', '修订')[0].body).toBe('手写修订原文');
    expect(codexLibraryEntries('**【主要人物】**\n没有按表格写', '修订')[0].body).toBe('没有按表格写');
  });
  it('只读取本地资料和静态文件，无 AI、社区或检索请求', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      calls.push(path);
      if (path.endsWith('/manifest.json')) return Response.json({ worlds: { 海港: { s: 0, l: 'main' } } });
      if (path.endsWith('/s0.json')) return Response.json({ 海港: { p: libraryText } });
      throw Error('意外的请求');
    });
    expect((await readCodexLibrary('海港2')).workCandidates).toEqual(['海港']);
    expect((await readCodexLibrary('海港')).library).toEqual(library);
    expect((await readCodexLibrary('海港', '本机内容')).library[0]?.body).toBe('本机内容');
    expect(calls).toHaveLength(2);
  });
  it('只按同名可见证据联动，未接触不标为已遇见，零数量不标为持有', () => {
    const run = makeRun({ npcs: { A: { ...defaultNpcRecord('A'), name: '罗蒂·船长', worldName: '海港', onScene: false } },
      factions: { F: { ...defaultFaction('F'), name: '北船社', worldName: '海港' } },
      items: [{ id: 'i', name: '潮汐针', quantity: 0 } as InventoryItem] });
    const rows = buildCodexRun(run, library);
    expect(rows.find(e => e.title === '罗蒂·船长')?.tags).not.toContain('已接触');
    expect(rows.find(e => e.title === '潮汐针')?.target?.panel).toBe('worldLib');
    expect(rows.find(e => e.title === '北船社')?.target?.panel).toBe('faction');
    run.npcs.A.onScene = true;
    run.items[0].quantity = 1;
    const linked = buildCodexRun(run, library);
    expect(linked.find(e => e.title === '罗蒂·船长')?.tags).toContain('已接触');
    expect(linked.find(e => e.title === '潮汐针')?.tags).toContain('已持有');
  });
  it('不同路线进度均能读到未来与时点未知的篇章，不据此认定本局已发生', () => {
    const station = CANON_STATIONS[0];
    const run = makeRun({ route: { station, phase: 2, actor: { state: 'derailed' } } });
    const rows = buildCodexRun(run, library);
    expect(rows.find(e => e.stage === '当前阶段')?.change).toBe('条件变化');
    expect(rows.find(e => e.stage === '即将发生')?.phase).toBe(3);
    expect(rows.find(e => e.stage === '远期未来')?.phase).toBe(4);
    expect(rows.filter(e => e.key === 'key_plot_points')).toHaveLength(station.suxiao.track.length + 2);
    expect(rows.find(e => e.stage === '远期未来')).toMatchObject({ reached: false, change: '条件变化' });
    expect(rows.find(e => e.title === '船长起航')?.reached).toBeUndefined();
    expect(searchCodex(rows, '星落').some(e => e.key === 'hidden_arc')).toBe(true);
    const early = buildCodexRun(makeRun({ route: { station, phase: 1 } }), []);
    expect(searchCodex(early, station.suxiao.track[2].title)[0]).toMatchObject({ reached: false, change: '尚未发生' });
    const unknown = buildCodexRun(makeRun({ route: { station } }), []);
    const timeline = unknown.filter(e => e.key === 'key_plot_points');
    expect(timeline).toHaveLength(station.suxiao.track.length);
    expect(timeline.every(e => e.reached === undefined && e.change === '无法判断')).toBe(true);
  });
  it('只按公开事实和明确条件提示变化，不把同名事件或未出现视作结论', () => {
    const run = makeRun({ npcs: { A: { ...defaultNpcRecord('A'), name: '船长', worldName: '海港', isDead: true, deadTurn: 7 } } });
    const plot = codexLibraryEntries('**【世界剧情线】**\n① 鸣钟仪式：前提：船长存活。\n② 船长上岸：传来消息。', '海港');
    expect(buildCodexRun(run, plot).slice(0, 2).map(e => e.change)).toEqual(['条件变化', '无法判断']);
    run.events = [{ id: 'w', name: '鸣钟仪式', desc: '仪式终止', time: '', location: '', worldName: '海港' }];
    expect(buildCodexRun(run, plot)[0].change).toBe('无法判断');
  });
  it('作品资料重排不使收藏串行', () => {
    const before = codexLibraryEntries('**【主要人物】**\n- **甲**｜船长\n- **乙**｜收银员', '北港');
    const after = codexLibraryEntries('**【主要人物】**\n- **乙**｜会计\n- **甲**｜船长', '北港');
    expect(after[0].id).toBe(before[1].id);
  });
  it('人物标签区分阵营与行动对象', () => {
    expect(personTags('主角·航海士｜立场：主角团核心')).toContain('主角团');
    expect(personTags('立场：敌对主角团；目标：击杀船长。')).toEqual([]);
    expect(personTags('身份：最终 BOSS')).toEqual(['反派', '首领']);
  });
});

it('百科定位只消费一次，跨档和超时目标作废，正文监听未挂载时不遗留跳转', () => {
  const open = vi.fn();
  focusCodexTarget('worldRecord', 'id');
  observeCodexTarget('worldRecord', open)();
  observeCodexTarget('worldRecord', open)();
  expect(open).toHaveBeenCalledWith('id');
  focusCodexTarget('worldLib', 'name');
  cancelBackground();
  observeCodexTarget('worldLib', open)();
  vi.useFakeTimers();
  try {
    focusCodexTarget('faction', 'id3');
    vi.advanceTimersByTime(8100);
    observeCodexTarget('faction', open)();
  } finally { vi.useRealTimers(); }
  focusCodexTarget('story', '44');
  const stop = observeCodexTarget('story', open);
  expect(open).toHaveBeenCalledTimes(1);
  focusCodexTarget('story', '99');
  expect(open).toHaveBeenLastCalledWith('99');
  stop();
});
