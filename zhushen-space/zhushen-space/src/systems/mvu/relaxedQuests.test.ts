import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useFaction } from '../../store/factionStore';
import { useItems } from '../../store/itemStore';
import { lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { runStateTransaction } from '../stateTransaction';
import { buildFactions, planFactions } from './factions';
import { prepareMvuSettlement } from './narrative';
import { buildQuests, planQuests } from './quests';
import { withRelaxedMvu } from './relaxed';

const reset = [useFaction, useItems, useLocks, useMisc, useNpc, usePlayer, useWorldRecord].map(store => {
  const old = store.getState();
  return () => store.setState(old as never, true);
});
const task: MiscTask = {
  id:'T_1', name:'守桥', desc:'守住城桥', status:'进行中', kind:'主线', locked:true, reward:'乐园币+100', penalty:'',
  addedAt:12, startTime:'第1日 07:00', endTime:'', worldName:'白城', currentRing:2,
  rings:[
    {idx:1, goal:'抵达北桥', status:'done', summary:'与守卫会合'},
    {idx:2, goal:'检查桥梁', status:'active'},
    {idx:3, goal:'击退敌人', status:'planned'},
    {idx:4, goal:'救援商队', status:'planned', optional:true},
  ],
};
const nextMain = {名称:'追击', 描述:'追击撤退的敌人', 类型:'主线'};
type Row = Record<string, unknown>;
function quest(relaxed: boolean, patch: Row, additions: Row[] = [], story = '') {
  const before = buildQuests('').data;
  const after = structuredClone(before);
  Object.assign((after.任务 as Record<string,Row>).T_1 ?? {}, patch);
  after.新增任务 = additions;
  return withRelaxedMvu(relaxed, () => planQuests(before, after, story));
}
function faction(relaxed: boolean, add: Row[], patch?: Row, targetWorld?: string) {
  const before = buildFactions().data;
  const after = structuredClone(before);
  if (patch) Object.assign((after.势力 as Record<string,Row>).F1, patch);
  after.新增势力 = add;
  return withRelaxedMvu(relaxed, () => planFactions(before, after, '酒馆只剩几位客人。', targetWorld));
}
beforeEach(() => {
  useMisc.setState({worldName:'白城', worldTime:'第1日 07:00', lastWorldSettleAt:10, tasks:[task], archivedTasks:[], frozenTasks:[]});
  useLocks.getState().clearLocks();
  useFaction.getState().clearAll();
});
afterEach(() => reset.forEach(fn => fn()));

describe('原生宽松的任务、入场和势力', () => {
  it('新任务可回显首环编号，但不可指定跳环、空路线、终态或覆盖其他只读字段', () => {
    useMisc.setState({ tasks: [] });
    const row = { ...nextMain, 当前环:1, 分环:[{目标:'跟踪'}, {目标:'报告'}] };
    expect(() => quest(false,{},[row])).toThrow();
    for (const variant of [{当前环:2},{分环:[]},{状态:'已完成'},{编号:4},{分环:[{目标:'报告',状态:'done'}]}]) {
      expect(() => quest(true,{},[{...row,...variant}])).toThrow();
    }
    quest(true,{},[row])();
    expect(useMisc.getState().tasks).toMatchObject([{rings:[{status:'active'},{status:'planned'}]}]);
  });

  it('仅在当环完成进度、总结和达成标记一致时承接，只推进一环', () => {
    useMisc.setState({ tasks:[{...task,locked:false}] });
    const view = structuredClone((buildQuests('').data.任务 as Record<string,Row>).T_1.分环) as Row[];
    Object.assign(view[1], {状态:'done',总结:'守卫已逐项检查桥梁并签字通过'});
    const patch = { 进度:'第一环已完成；第二环走访查证完成——检查已签字。', 分环:view };
    expect(() => quest(false,patch)).toThrow();
    for (const 进度 of ['第三环完成','第二环未完成','假设第二环完成','第二环只完成一半']) {
      expect(() => quest(true,{...patch,进度})).toThrow();
    }
    expect(() => quest(true,{...patch,分环:view.map((r,i) => i === 1 ? {...r,目标:'改目标'} : r)})).toThrow();
    quest(true,patch)();
    expect(useMisc.getState().tasks[0]).toMatchObject({ currentRing:3,rings:[task.rings![0],
      {status:'done',summary:view[1].总结},{status:'active'},{status:'planned'}] });
  });

  it('明确完成按终态关闭剩余必选环，保留历史与锁定结构，不重复归档或发奖', () => {
    const wallet = useItems.getState().currency, items = useItems.getState().items;
    const patch = {状态:'已完成', 进度:'已交接', 评级:'A', 奖励:'乐园币+500', 后续达成:[{序号:1,总结:'重写旧环'}, {序号:3,总结:'已守住'}]};
    expect(() => quest(false,patch)).toThrow('必选环');
    expect(() => quest(false,patch,[],'你尚未完成守桥。')).toThrow('正文明确未完成');
    const apply = quest(true,patch,[],'你尚未完成守桥。');
    expect(useMisc.getState().archivedTasks).toHaveLength(0);
    apply();
    expect(useMisc.getState().tasks).toHaveLength(0);
    expect(useMisc.getState().archivedTasks).toMatchObject([{
      id:task.id, status:'已完成', reward:task.reward, progress:'已交接', rating:'A', locked:true,
      rings:[task.rings![0], {status:'done'}, {status:'done',summary:'已守住'}, {status:'skipped'}],
    }]);
    expect(apply).toThrow('已变化');
    expect(() => quest(true,{},[{名称:task.name,描述:task.desc}])).toThrow('重复');
    expect(useItems.getState().currency).toBe(wallet);
    expect(useItems.getState().items).toBe(items);
  });

  it('独立达成指定环不推断其他环，普通进度和未完成状态不自动结案', () => {
    const patch = {后续达成:[{序号:3,评级:'B'}], 进度:'守桥已完成，待交接', 状态:'未完成'};
    expect(() => quest(false,patch)).toThrow('不可跨过');
    quest(true,patch)();
    expect(useMisc.getState().tasks).toMatchObject([{currentRing:2,status:'未完成',
      rings:[task.rings![0], {status:'active'}, {status:'done',rating:'B'}, {status:'planned'}]}]);
    expect(useMisc.getState().archivedTasks).toHaveLength(0);
    expect(() => quest(true,{完成本环:'是'})).toThrow('布尔值');
    expect(() => quest(true,{分环:[]})).toThrow();
  });

  it('按明确变量登记多条主线，跳过公告判定，编号和名称仍唯一', () => {
    const extra = {...nextMain,名称:'护送',描述:'护送伤员'};
    expect(() => quest(false,{},[nextMain])).toThrow('只能有一条主线');
    expect(() => quest(false,{},[extra],'你听说护送任务已撤销。')).toThrow('撤销');
    quest(true,{},[nextMain,extra],'你听说护送任务已撤销。')();
    expect(useMisc.getState().tasks).toMatchObject([task,{id:'T_2',name:'追击',kind:'主线'},{id:'T_3',name:'护送',kind:'主线'}]);
    expect(() => quest(true,{},[extra])).toThrow('重复');
    expect(() => quest(true,{},[{名称:'调查'}])).toThrow('字段');
  });

  it('同一世界自定义月份按原文保留，明确跨世界或倒挂的时限仍拒绝', () => {
    const timed = {名称:'送信',描述:'把信交给守军',开始时间:'白城·霜月12日 06:00',截止时间:'白城·寒月3日 04:00'};
    expect(() => quest(false,{},[timed])).toThrow('命名月份');
    quest(true,{},[timed])();
    expect(useMisc.getState().tasks[1].endTime).toBe(timed.截止时间);
    for (const end of ['海岛·霜月13日 08:00','白城·霜月11日 08:00'])
      expect(() => quest(true,{},[{...timed,名称:'再送信',截止时间:end}])).toThrow('截止时间');
  });

  it('无需正文复述势力名或解散声明，保留字段锁、跨世界限制和归档查重', () => {
    const row = {名称:'巡夜队',目标:'留守东门',资产:'两辆马车',首领:'未知'};
    expect(() => faction(false,[row])).toThrow('未点名');
    faction(true,[row])();
    const updates = {状态:'已解散'};
    expect(() => faction(false,[],updates)).toThrow('未明确覆灭');
    expect(() => faction(true,[],updates,'海岛')).toThrow('原世界');
    const apply = faction(true,[],updates);
    useLocks.getState().lock(lkFactionField('F1','status'));
    expect(apply).toThrow('锁定');
    useLocks.getState().clearLocks();
    faction(true,[],updates)();
    expect(useFaction.getState().factions.F1).toMatchObject({inCurrentWorld:false,isDestroyed:true,assets:row.资产,worldName:'白城'});
    expect(() => faction(true,[row])).toThrow('同名');
    expect(() => faction(true,[{名称:'未知'}])).toThrow('占位词');
    expect(() => faction(true,[{名称:'西城会',首领:'C123'}])).toThrow('当前世界');
  });

  it('按结构化时地和任务入场，正文与输入不参与判定，时地冲突不切换世界', () => {
    useMisc.setState({worldName:'轮回乐园', worldTime:'12:00', tasks:[]});
    usePlayer.getState().setProfile({location:'轮回乐园·广场'});
    useNpc.getState().upsertNpc('C1',{name:'余霜',npcTag:'契约者',onScene:true});
    const enter = (relaxed: boolean, place = '白城·北桥', explicit = false) => {
      const ops = [
        ...(explicit ? [{op:'replace',path:'/世界/名称',value:'白城'}] : []),
        {op:'replace',path:'/世界/时间',value:'白城·第1日 07:00'},
        {op:'replace',path:'/世界/地点',value:place},
        {op:'insert',path:'/任务/追击',value:nextMain},
      ];
      const update = '<UpdateVariable><Analysis>Arrival</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
      return prepareMvuSettlement('余霜提起先前传送失败。任务区域：海岛·北岸。', {update}, '看看能否进入白城世界', [], {relaxed,lenient:relaxed});
    };
    expect(enter(false).plan.pending).toContain('入场失败');
    for (const explicit of [false,true]) {
      const conflict = enter(true,'海岛·北岸',explicit);
      expect(conflict.issues?.some(i=>i.reason.includes('世界名不一致'))).toBe(true);
      expect(conflict.apply).toBeUndefined();
    }
    expect(useMisc.getState().worldName).toBe('轮回乐园');
    const accepted = enter(true);
    expect(accepted.issues ?? []).toEqual([]);
    runStateTransaction('入场',accepted.apply!);
    expect(useMisc.getState()).toMatchObject({worldName:'白城',tasks:[{name:nextMain.名称,worldName:'白城'}]});
    expect(useWorldRecord.getState().getActive()?.name).toBe('白城');
    expect(useNpc.getState().npcs.C1.onScene).toBe(false);
  });
});
