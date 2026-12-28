import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useFaction } from '../../store/factionStore';
import { lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { buildFactions } from './factions';
import { nativePatch } from './nativePatch';
import { applyNativeWorld } from './nativeWorld';
import { buildQuests } from './quests';
import { buildWorld } from './world';

const reset = [useMisc, useFaction, useLocks, useWorldRecord].map(store => {
  const saved = store.getState();
  return () => store.setState(saved as never, true);
});
const task: MiscTask = {
  id: 'T_1', name: '守桥', desc: '守住城桥', status: '进行中', kind: '主线', locked: true,
  reward: '旧奖励', penalty: '', addedAt: 12, startTime: '第1日 07:00', endTime: '', worldName: '白城',
  rings: [{ idx: 1, goal: '守哨', status: 'active' }, { idx: 2, goal: '撤退', status: 'planned' }],
};
type Data = Record<string, unknown>;
function setup() {
  const m = useMisc.getState();
  const before = { 世界: { 名称: m.worldName, 时间: m.worldTime }, ...buildWorld().data,
    ...buildQuests('').data, ...buildFactions().data };
  const after = structuredClone(before) as Data;
  return { after, quests: after.任务 as Record<string, Data>, factions: after.势力 as Record<string, Data>,
    misc: after.杂项 as Data, apply: () => applyNativeWorld(before, after) };
}
beforeEach(() => {
  useMisc.setState({ worldName: '白城', worldTime: '第1日 07:00', tasks: [task], archivedTasks: [], frozenTasks: [] });
  useLocks.getState().clearLocks();
  useFaction.getState().clearAll();
  useWorldRecord.getState().clearAll();
});
afterEach(() => reset.forEach(fn => fn()));

describe('原生模式直接写入任务、势力和世界', () => {
  it('按公开路径连续写入原任务、势力大事及新增条目', () => {
    useFaction.getState().upsertFaction('F1', { name: '青旗' });
    const { after: before } = setup();
    const { after, errors } = nativePatch(before, [
      { op: 'replace', path: '/任务/守桥/进度', value: '已接洽客商' },
      { op: 'insert', path: '/势力/F1/大事/-', value: { 描述: '投奔' } },
      { op: 'insert', path: '/任务/商路', value: { 类型: '主线' } },
      { op: 'insert', path: '/势力/西营', value: { 首领: 'C22' } },
      { op: 'delta', path: '/杂项/契约者人数', value: -8 },
    ]);
    expect(errors).toEqual([]);
    applyNativeWorld(before, after);
    expect(useMisc.getState().tasks).toMatchObject([{ progress: '已接洽客商' }, { name: '商路' }]);
    expect(useFaction.getState().factions).toMatchObject({ F1: { deeds: [{ description: '投奔' }] },
      F2: { name: '西营', leader: 'C22' } });
    expect(useMisc.getState().contractors.count).toBe(-8);
  });

  it('允许修改锁定任务、倒退的期限、无上限的奖励和分环，不要求正文佐证', () => {
    const { quests, apply } = setup();
    Object.assign(quests.T_1, { 名称: '弃桥', 描述: '撤退', 奖励: '潜能点+20', 截止时间: '昨日',
      完成本环: true, 本环评级: 'S', 本环总结: '撤离' });
    (quests.T_1.分环 as Data[])[0].目标 = '离开';
    apply();
    expect(useMisc.getState().tasks[0]).toMatchObject({ name: '弃桥', desc: '撤退', locked: true, reward: '潜能点+20',
      endTime: '昨日', currentRing: 2, rings: [{ goal: '离开', status: 'done', rating: 'S', summary: '撤离' }, { status: 'active' }] });
    expect(task.rings?.[0].status).toBe('active');
  });

  it('同名主线同时写入，完成入档和删除分开处理，隐藏任务不受影响', () => {
    const other = { ...task, id: 'T_8', worldName: '蓝湾' };
    useMisc.setState({ tasks: [task, other] });
    const { after, quests, apply } = setup();
    quests.T_1.状态 = '已完成';
    after.新增任务 = [{ 名称: '守桥', 类型: '主线' }, { 名称: '守桥', 类型: '主线', 分环: [{ 目标: '巡逻' }] }];
    apply();
    expect(useMisc.getState().archivedTasks[0]).toMatchObject({ id: 'T_1', status: '已完成' });
    expect(useMisc.getState().tasks).toMatchObject([other, { id: 'T_9', kind: '主线' },
      { id: 'T_10', kind: '主线', rings: [{ goal: '巡逻', status: 'active' }] }]);
    const erase = setup();
    delete erase.quests.T_9;
    erase.apply();
    expect(useMisc.getState().tasks.map(t => t.id)).toEqual(['T_8', 'T_10']);
    expect(useMisc.getState().archivedTasks).toHaveLength(1);
  });

  it('势力可重名、改名、越界、删除或解散，保留原有未修改的额外属性', () => {
    useFaction.getState().upsertFaction('F3', { name: '守桥军', extra: { 称谓: '青旗' } });
    useLocks.getState().lock(lkFactionField('F3', 'leader'));
    const { factions, after, apply } = setup();
    Object.assign(factions.F3, { 名称: '巡夜队', 首领: 'C999', 对主角态度: 154, 新增大事: [{ 描述: '接管城门' }] });
    after.新增势力 = [{ 名称: '巡夜队', 状态: '已解散' }];
    apply();
    expect(useFaction.getState().factions).toMatchObject({
      F3: { name: '巡夜队', leader: 'C999', favorToPlayer: 154, extra: { 称谓: '青旗' }, deeds: [{ description: '接管城门' }] },
      F4: { name: '巡夜队', isDestroyed: true, inCurrentWorld: false },
    });
    const erase = setup();
    delete erase.factions.F3;
    erase.apply();
    expect(Object.keys(useFaction.getState().factions)).toEqual(['F4']);
  });

  it('原生世界先写天气，再将子层动画绑到新天气，下次只改天气则清除旧代码', () => {
    const css = '.wfx-ai>span:nth-child(3){background:linear-gradient(#234,#678)}';
    const first = setup();
    useMisc.setState({ weather: '流星雨' });
    first.misc.天气特效 = css;
    first.apply();
    expect(useMisc.getState()).toMatchObject({ weatherFxKey: '流星雨', weatherFxCss: css });
    const next = setup();
    useMisc.setState({ weather: '雷暴' });
    next.apply();
    expect(useMisc.getState()).toMatchObject({ weather: '雷暴', weatherFxKey: '', weatherFxCss: '' });
  });

  it('杂项只写变动列，保留负数及超过 12 条的真相，不让天气样式加载外部资源', () => {
    useMisc.setState({ contractors: { count: 2, note: '旧\n消息' } });
    const { misc, apply } = setup();
    Object.assign(misc, { 契约者人数: -3, 轮回历: '倒流', 真相: Array(15).fill('重复'), 天气特效: '.a{background:url(https://example.org)}' });
    apply();
    const state = useMisc.getState();
    expect(state.contractors).toEqual({ count: -3, note: '旧\n消息' });
    expect(state.truths).toHaveLength(15);
    expect(state.paradiseTime).toBe('倒流');
    expect(state.weatherFxCss).not.toContain('example.org');
  });

  it('换世界不重复清空已在本轮写入的新币，按目的地登记世界档案、任务、势力', () => {
    const { after, apply } = setup();
    const entry = { worldName: '雾门', worldTime: '昨日' };
    useMisc.getState().setTime(entry, true);
    useMisc.setState({ localCurrency: 55, localCurrencyName: '纹银' });
    after.世界 = { 名称: entry.worldName, 时间: entry.worldTime };
    after.新增任务 = [{ 名称: '寻人' }];
    after.新增势力 = [{ 名称: '驿站' }];
    apply();
    expect(useWorldRecord.getState().getActive()?.name).toBe('雾门');
    expect(useMisc.getState().tasks.at(-1)?.worldName).toBe('雾门');
    expect(useFaction.getState().factions.F1.worldName).toBe('雾门');
    expect(useMisc.getState().localCurrency).toBe(55);
    const home = setup();
    home.after.世界 = { 名称: '轮回乐园' };
    useMisc.getState().setTime({ worldName: '轮回乐园' });
    home.apply();
    expect(useWorldRecord.getState().getActive()).toBeUndefined();
  });
});
