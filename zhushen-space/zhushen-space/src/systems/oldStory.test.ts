import { describe, expect, it } from 'vitest';
import type { SaveSlot } from './saveManager';
import { compressWithMark, decompressMaybe, isCompressed } from './compressedStorage';
import { migrateOldStory, oldStoryChanges, obsoleteStoryKeys } from './oldStory';
import { portableSlot } from './portableSecrets';
import { checkManualUndo, markTurnPoint, readTurnPoint } from './turnRecovery';
import { migrateStoryMemory } from './storyMemory/migration';

const pack = (state: object) => JSON.stringify({ state, version: 0 });
const read = (s: string) => JSON.parse(decompressMaybe(s)!).state;
const progress = (turn: number): Record<string, string> => ({
  'drpg-misc': pack({ turnCount: turn, settings: { enabled: false }, smallSummaries: ['旧约', '新消息'], largeSummaries: ['甲'] }),
  'drpg-tables': compressWithMark(pack({ tables: {
    big_summary: { content: [[], [1, '甲'], [2, '乙']] },
    chronicle: { content: [[], [1, '', '', '旧约'], [2, '月夜', '水城', turn === 14 ? '承诺赠剑' : '已交付']] },
    foreshadowing: { content: [[], [7, '铁匠', '今天', '竹青', '发展中', '明天', '渡口']] },
    pacts: { content: [['', '对象', '内容'], [2, '竹青', '赠剑']] },
    inventory: { content: [[], [1, '重复物品']] },
    'custom:me': { name: '私记', content: [['', '想法'], [1, '酒庄']] },
  } })),
  'drpg-row-scope': pack({ scopes: { 'foreshadowing:7': { world: '水城', turn: 3 } } }),
  'drpg-table-journal': pack({ entries: [turn, 4].map(t => ({ uid: 'foreshadowing', rowId: 7, turn: t })) }),
  'drpg-dbadvance': pack({ enabled: true }),
  'drpg-advisor': pack({ msgs: [{ id: 1, role: 'assistant', ts: 100, content: '不写入剧情的草稿', applied: turn === 14 ? [] : [0] }] }),
  'drpg-entry-judge': pack({ enabled: true, entries: [{ content: '旧场景规则' }] }),
});

describe('旧档记忆迁移', () => {
  it.each([true, false])('兼容压缩与普通进度，迁移一次且不覆盖设备设置，压缩为 %s', compressed => {
    const input = progress(14);
    if (compressed) input['drpg-misc'] = compressWithMark(input['drpg-misc']);
    const output = migrateOldStory(input);
    expect(Object.keys(output)).toEqual(['drpg-misc', 'drpg-advisor']);
    expect(output['drpg-advisor']).toBe(input['drpg-advisor']);
    expect(isCompressed(output['drpg-misc'])).toBe(compressed);
    expect(read(output['drpg-misc'])).toMatchObject({
      turnCount: 14, settings: { enabled: false }, largeSummaries: ['乙', '甲'],
      smallSummaries: ['月夜 · 水城 · 承诺赠剑', '【历史记录 · 约定】对象 竹青 · 内容 赠剑', '旧约', '新消息'],
      archivedNotes: ['【私记】想法 酒庄'],
      storyThreads: [{ id: '7', title: '铁匠', world: '水城', touched: 14, subject: '竹青' }],
    });
    expect(migrateOldStory(output)).toBe(output);
    expect(migrateOldStory({ ...input, ...output })).toEqual(output);
    expect(oldStoryChanges(output)).toEqual({});
    expect(oldStoryChanges(input)).toEqual({ 'drpg-misc': output['drpg-misc'], ...Object.fromEntries(obsoleteStoryKeys.map(k => [k, null])) });
  });

  it('同一导出包的正档与回退点独立转换，不重写旧槽或改变回退点身份', () => {
    const saved = progress(15), before = progress(14);
    markTurnPoint(before, { id: '独立', before: 14 });
    const raw = { data: { stores: saved, undo: { stores: before } } } as SaveSlot;
    const result = portableSlot(raw, new Set(['drpg-misc', 'drpg-advisor'])).data;
    expect(read(result.stores['drpg-misc']).smallSummaries[0]).toContain('已交付');
    const rollback = result.undo!.stores;
    expect(read(result.stores['drpg-advisor']).msgs[0].applied).toEqual([0]);
    expect(read(rollback['drpg-advisor']).msgs[0].applied).toEqual([]);
    expect(read(rollback['drpg-misc']).smallSummaries[0]).toContain('承诺赠剑');
    expect(readTurnPoint(rollback)).toMatchObject({ id: '独立', before: 14 });
    expect(raw.data.stores['drpg-tables']).toBeTruthy();
    expect(raw.data.undo!.stores['drpg-tables']).toBeTruthy();
  });

  it('缺旧快照时不继承当前档记忆或未来回合，仍保留本机配置', () => {
    const current = pack({ settings: { enabled: true }, turnCount: 15, storyThreads: [1], narrativeFacts: [2], truths: [3], archivedNotes: [4], smallSummaries: [5] });
    expect(read(checkManualUndo({ turn: 15 }, {}, current)!)).toEqual({ settings: { enabled: true }, turnCount: 14 });
  });

  it('辅助索引损坏时保留剧情，不推测回合', () => {
    const old = progress(14);
    old['drpg-row-scope'] = old['drpg-table-journal'] = '{';
    const t = read(migrateOldStory(old)['drpg-misc']).storyThreads[0];
    expect(t.title).toBe('铁匠');
    expect(t.touched).toBeUndefined();
    expect(t.world).toBe('');
  });

  it('损坏的剧情记录不能被当作空记录删除', () => {
    for (const value of [{}, { tables: { chronicle: { content: 'bad' } } }]) {
      expect(() => oldStoryChanges({ 'drpg-tables': pack(value) })).toThrow(/原记录保留/);
    }
  });

  it('旧参谋会话单独保留，不迁入剧情或改写已有线索和任务', () => {
    const misc = pack({ storyThreads: [{ id: '7', title: '旧线索' }], tasks: [{ id: 'T_1', name: '旧任务' }] });
    const input = { 'drpg-misc': misc, 'drpg-advisor': pack({ msgs: [{ content: '草稿' }] }) };
    expect(migrateOldStory(input)).toBe(input);
    expect(oldStoryChanges(input)).toEqual({});
  });

  it('旧规划只保留只读笔记，未发生的事件不能变成事实', () => {
    const data = migrateOldStory({ 'drpg-dbadvance': pack({ lastTabletop: '可能有埋伏', lastStage: '旧提示' }) });
    const misc = read(data['drpg-misc']);
    expect(misc.archivedNotes).toEqual(['【旧档规划 · 未核实】可能有埋伏']);
    expect(misc.smallSummaries).toEqual([]);
  });

  it('旧档事实带关键词迁移，原存档保持不变', () => {
    const misc = read(migrateOldStory(progress(14))['drpg-misc']);
    const records = migrateStoryMemory({ ...misc, truths: ['水城禁飞'], narrativeFacts: [
      { id: 'F_1', title: '城门', text: '暗号', keywords: ['ABC'] },
    ] });
    expect(records.small.at(-1)).toMatchObject({title:'城门',text:'暗号',legacyFact:{keywords:['ABC']}});
    expect(records.small.every(s=>s.legacy)).toBe(true);
    expect(misc.smallSummaries.at(-1)).toBe('新消息');
  });
});
