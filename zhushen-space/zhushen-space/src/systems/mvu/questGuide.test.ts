import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { seedMainRoute } from './questGuide';
import { inspectMvuData } from './snapshotGuard';

const misc = useMisc.getState(), records = useWorldRecord.getState();
const world = '回潮港';
const task: MiscTask = { id: 'T_1', name: '失落的航线', desc: '找到安全航路', kind: '主线', status: '进行中',
  reward: '银币三枚', penalty: '', startTime: '', endTime: '第7日 18:00', addedAt: 5 };
const stages = ['第一环：抢救航海图', '按海图寻找旧灯塔，发现了守塔人的秘密', '点亮灯塔并接回渔船'];
let id: string;
beforeEach(() => {
  useMisc.setState({ worldName: world, settings: { ...misc.settings, questInjectEnabled: true } });
  useWorldRecord.setState({ records: [], activeId: null });
  id = records.activateWorld({ name: world });
  records.setWorldview(id, { 世界名: world, 任务预埋: [{ 类型: '主线', 名称: task.name }],
    剧情走向: { 主线阶段: stages, 隐藏线: ['私下调查守塔人'] } });
});
afterEach(() => {
  useMisc.setState(misc, true);
  useWorldRecord.setState(records, true);
});

it('模型只发首环时按同名世界主线补齐路线，保留首环原文，避免剧透和分摊总奖励', () => {
  const first = { idx: 1, status: 'active' as const, goal: '从舱底捞出两张航海图', hint: '先排水' };
  const seeded = seedMainRoute({ ...task, rings: [first] }, world);
  expect(seeded.rings).toEqual([first, { idx: 2, status: 'planned', goal: '按海图寻找旧灯塔' },
    { idx: 3, status: 'planned', goal: stages[2] }]);
  expect(seeded).toMatchObject({ ...task, mvuChain: true, currentRing: 1 });
  expect(seedMainRoute(task, world).rings?.[0].goal).toBe('抢救航海图');
  expect(seedMainRoute(seeded, world)).toBe(seeded);
  const later = { ...task, rings: [{ ...first, goal: stages[2] }] };
  expect(seedMainRoute(later, world)).toBe(later);
});

it('主线资料不适用时不填充，尊重手改、锁定、世界边界和任务注入开关', () => {
  for (const variation of [{ name: '另一条船' }, { locked: true }, { kind: '支线' as const }, { status: '已完成' }]) {
    const candidate = { ...task, ...variation };
    expect(seedMainRoute(candidate, world)).toBe(candidate);
  }
  expect(seedMainRoute(task, '其他海港')).toBe(task);
  records.updateRecord(id, { worldviewText: '另拟路线' });
  expect(seedMainRoute(task, world)).toBe(task);
  records.updateRecord(id, { worldviewText: undefined, entryChanges: ['mainMission'] });
  expect(seedMainRoute(task, world)).toBe(task);
  records.updateRecord(id, { entryChanges: [] });
  useMisc.setState({ settings: { ...misc.settings, questInjectEnabled: false } });
  expect(seedMainRoute(task, world)).toBe(task);
});

it('只放行旧楼主线缺失的空交接字段，实际路线被改时继续拦截过期回复', () => {
  const snapshot = (extra: object) => ({ 任务: { T_1: { 名称: task.name, 当前环: 1, ...extra } } });
  const older = snapshot({});
  expect(inspectMvuData(older, snapshot({ 下一环: null })).changes).toEqual([]);
  expect(inspectMvuData(older, snapshot({ 下一环: { 目标: '改写' } })).changes).toHaveLength(1);
  expect(inspectMvuData(older, snapshot({ 下一环: null, 当前环: 2 })).changes).toHaveLength(1);
});
