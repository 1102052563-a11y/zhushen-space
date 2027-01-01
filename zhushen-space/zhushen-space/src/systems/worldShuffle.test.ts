import { describe, expect, it, vi } from 'vitest';
import { TIER_LEVEL_RANGE } from './derivedStats';
import { upperShelves, upperTiers } from './upperWorlds';
import { selectionLibrary, type WorldPoolBook } from './worldLib';
import { drawWorldIds, planWorldBatch, rollWorldBatch, worldSeries } from './worldShuffle';
import { normalizeSelectionTier, prepareWorldSelection } from './worldSelectionPrompt';
import { readWorldCards } from './worldSelectionReply';
import { snapshotWorldCard } from './worldCardSnapshot';
import { worldEntryText } from './worldEntry';

const builtin: WorldPoolBook = { enabled: true, builtinKey: 'wb-worldsel', entries: [] };
const local = (names: string[]) => selectionLibrary([{ enabled: true, entries: [{
  key: ['选择一阶世界'], enabled: true, content: names.map((n, i) => (i + 1) + '|' + n).join('\n'),
}] }], '一', false);
const ctx = { systemPrompt: '', home: '轮回乐园', books: [], leisure: false, tier: '一' };
const standard = { tier: '一阶', type: '衍生世界', desc: '渡口', entryPoint: '下雨了', identity: '旅人',
  dangerLevel: 'LV.3', mainMission: '核对渡船名单', contractorDist: '天启乐园 7 人，轮回乐园 2 人' };

describe('五维选世界', () => {
  it('补卡沿用本批生态、目标与真实归属，休闲世界不注入本园惩罚', () => {
    const names = ['青柳巷'];
    const draws = planWorldBatch(names,'一',false,()=>0.46);
    const mode = {...ctx,home:'天启',draws};
    const text = prepareWorldSelection(mode,names,[],true).messages[1].content;
    for (const field of Object.values(draws.get(names[0])!)) expect(text).toContain(field);
    expect(text).toContain('【主角所属乐园】天启乐园');
    expect(text).toContain('【天启乐园·委托方向】');
    expect(text).toContain('强制无偿采矿');
    const leisure = prepareWorldSelection({...mode,leisure:true,draws:planWorldBatch(names,'一',true)},names,[]).messages[1].content;
    expect(leisure).not.toMatch(/委托方向|强制无偿采矿/);
    expect(leisure).toContain('【本批安排】');
  });

  it.each(upperTiers)('%s 独立目录、原生现场、阶位与任务等级范围一致', tier => {
    const lib = selectionLibrary([builtin], tier, false);
    expect(lib.count).toBe(24);
    expect(selectionLibrary([{ ...builtin, enabled: false }], tier, false).count).toBe(0);
    const names = drawWorldIds(lib, [], () => 0.5).map(id => lib.nameById.get(id)!);
    expect(new Set(names.map(worldSeries)).size).toBe(10);
    const name = names.find(n => Object.hasOwn(upperShelves[tier].native, n))!;
    const draws = planWorldBatch(names, tier, false, () => 0.4);
    const mode = { ...ctx, tier, draws };
    const { messages, fixedEntries } = prepareWorldSelection(mode, [name], []);
    const [min, max] = TIER_LEVEL_RANGE[tier];
    const fixed = upperShelves[tier].native[name];
    expect(fixedEntries.get(name)).toBe(fixed);
    expect(messages[1].content).toContain(fixed);
    expect(messages[1].content).toContain('LV.' + min + '–' + max);
    const read = (level: number) => readWorldCards(JSON.stringify([{ ...standard, name, tier, dangerLevel: 'LV.' + level }]),
      [name], { ...mode, fixedEntries });
    expect(read(min)[0]).toMatchObject({ ...draws.get(name), tier, worldType: '原生世界', entryPoint: fixed });
    expect(read(max)).toHaveLength(1);
    expect(read(min - 1)).toHaveLength(0);
    expect(read(max + 1)).toHaveLength(0);
  });

  it('接受高阶别名与自定义编号，绝强不命中巅峰绝强，旧编号优先', () => {
    expect(normalizeSelectionTier('至强巅峰')).toBe('巅峰至强');
    expect(normalizeSelectionTier('绝强巅峰阶世界')).toBe('巅峰绝强');
    const custom = { enabled: true, entries: [
      { enabled: true, key: ['选择绝强世界'], content: '20001|自建港口' },
      { enabled: true, key: ['选择绝强巅峰阶世界'], content: '2|另一阶的商船' },
    ] };
    const lib = selectionLibrary([builtin, custom], '绝强', false);
    expect(lib.nameById.get(20001)).toBe('自建港口');
    expect([...lib.nameById.values()]).toContain('流火天幕');
    expect([...lib.nameById.values()]).not.toContain('另一阶的商船');
    expect(selectionLibrary([custom], '巅峰绝强', false).nameById.get(2)).toBe('另一阶的商船');
  });

  it('同系列先让位，手选不同篇章仍保留。小池放宽系列限制，不重复同一条目', () => {
    const names = ['生化危机1', '生化危机2：启示录', '生化危机3', '北塔', '北塔2', '北塔：外传', '商路'];
    const lib = local(names);
    const picks = drawWorldIds(lib, [], () => 0.01);
    expect(new Set(picks).size).toBe(names.length);
    expect(new Set(picks.slice(0, 3).map(i => worldSeries(lib.nameById.get(i)!))).size).toBe(3);
    expect(lib.nameById.get(2)).toBe('生化危机2：启示录');
    expect([...planWorldBatch(names, '七', false).keys()]).toEqual(names);
    expect(worldSeries('约会大作战II')).toBe(worldSeries('约会大作战（动画S1）'));
    expect(worldSeries('原生世界 - 风暴')).not.toBe(worldSeries('原生世界 - 迷途'));
  });

  it('同一随机序列对最近三批逐级降权，对第四批不降权', () => {
    const lib = local(['北塔', '渡口']);
    const first = (x: number, history: string[][]) => drawWorldIds(lib, history, () => x)[0];
    const now = ['北塔：续作'];
    expect(first(0.06, [now])).toBe(2);
    expect(first(0.06, [[], now])).toBe(1);
    expect(first(0.15, [[], now])).toBe(2);
    expect(first(0.15, [[], [], now])).toBe(1);
    expect(first(0.4, [[], [], now])).toBe(2);
    expect(first(0.4, [[], [], [], now])).toBe(1);
    const hot = local(['鬼灭之刃', '渡口']);
    expect(drawWorldIds(hot, [], () => 0.18)[0]).toBe(1);
    expect(drawWorldIds(hot, [], () => 0.21)[0]).toBe(2);
  });

  it('仅记录三批随机点名，休闲和战斗互不覆盖，存储不可用时仍可抽取', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v) });
    try {
      for (const name of ['第一座港口', '第二座港口', '第三座港口', '第四座港口']) rollWorldBatch(local([name]), '一', false);
      rollWorldBatch(local(['咖啡屋']), '一', true);
      expect([...data.values()].map(s => JSON.parse(s))).toEqual([[['第四座港口'], ['第三座港口'], ['第二座港口']], [['咖啡屋']]]);
      vi.stubGlobal('localStorage', undefined);
      expect(rollWorldBatch(local(['日落']), '一', false)).toEqual([1]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('低阶不抽原罪物、争核，单人休闲只给日常活动，完整高阶批次覆盖各生态', () => {
    const names = Array.from({ length: 10 }, (_, i) => '客栈' + i);
    const full = [...planWorldBatch(names, '九', false).values()];
    expect(new Set(full.map(d => d.ecology)).size).toBe(8);
    expect(new Set(full.map(d => d.objective)).size).toBe(10);
    expect(JSON.stringify([...planWorldBatch(names, '一', false).values()])).not.toMatch(/霸主|原罪物|时空之核/);
    const draws = planWorldBatch(names, '巅峰至强', true);
    const leisure = { ...ctx, tier: '巅峰至强', leisure: true, draws };
    const prompt = prepareWorldSelection(leisure, names, []).messages[1].content;
    expect(prompt).not.toMatch(/争夺|原罪物|猎杀|深渊|霸主|时空之核/);
    const [card] = readWorldCards(JSON.stringify([{ ...standard, name: names[0] }]), names, leisure);
    expect(card).toMatchObject({ worldType: '休闲世界', tier: '一阶', contractorDist: '仅主角 1 人（轮回乐园）' });
    expect(worldEntryText(card)).not.toMatch(/天启乐园|其他契约者|约定同行/);
  });

  it('仅按命名传入本批安排，分批、补卡和回包均不能重新抽，入场与存档使用玩家编辑值', () => {
    const names = ['我欲封天', '南港旅店', '北风之塔'];
    const draws = planWorldBatch(names, '二', false);
    const mode = { ...ctx, tier: '二', draws };
    const name = names[1];
    const draw = draws.get(name)!;
    const scene = prepareWorldSelection(mode, [name], [], true).messages[1].content;
    for (const field of Object.values(draw)) expect(scene).toContain(field);
    expect(scene).not.toContain(names[0]);
    const [card] = readWorldCards(JSON.stringify([{ ...standard, name, tier: '二阶', dangerLevel: 'LV.15',
      type: '错改类型', ecology: '替换', objective: '替换' }]), [name], mode);
    expect(card).toMatchObject(draw);
    const edited = { ...card, objective: '交换船票' };
    expect(snapshotWorldCard(edited)).toMatchObject({ ...draw, objective: '交换船票' });
    for (const field of [draw.ecology, draw.atmosphere, '交换船票']) expect(worldEntryText(edited)).toContain(field);
    expect(worldEntryText(edited)).not.toContain(draw.objective);
  });
});
