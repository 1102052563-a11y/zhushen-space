import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildQuests, planQuests } from './quests';
import { replayRules } from './replayRules';

type Row = Record<string, unknown>;
type Snapshot = { 任务: Record<string, Row>; 新增任务: Row[] };
const initial = useMisc.getState();
const task: MiscTask = {
  id: 'T_1', name: '取回徽章', desc: '取回铜质徽章', reward: '乐园币+500', penalty: '扣除乐园币100',
  status: '进行中', startTime: '第1天 10:00', endTime: '', addedAt: 100, kind: '支线', worldName: '雪山',
};
const chain: MiscTask = {
  ...task, kind: '主线', currentRing: 1, finale: '守住关隘',
  rings: [
    { idx: 1, goal: '取回铜质徽章', status: 'active' },
    { idx: 2, goal: '守住关隘', status: 'planned', reward: '技能点+2' },
  ],
};
const announcement = '公会委托你取回铜质徽章。';
const request = { 名称: task.name, 描述: task.desc, 证据: announcement };
const entry = { worldName: '雪原', worldTime: '雪原·霜羽月12日 08:35' };
const phase = {
  名称: '主线·第一环：霜羽印记', 描述: '领取巡逻徽章并交付冰晶', 类型: '主线', 终局: '上交冰晶开启下一环',
  证据: '前往冰雪营地领取巡逻徽章，并向守卫交付 3 枚冰晶', 进度: '已到营地', 奖励: '乐园币+100',
  开始时间: entry.worldTime, 截止时间: '雪原·霜羽月19日 08:35', 分环: [
    { 目标: '领取巡逻徽章', 开始时间: entry.worldTime, 截止时间: '雪原·霜羽月19日 08:35' },
    { 目标: '交付冰晶' },
  ],
};
const bulletin = '> 任务目标：【' + phase.名称 + '】' + phase.证据;
const progress = { 进度: '找到了徽章的线索', 证据: '你找到了徽章的线索。' };
const win = { 状态: '已完成', 评级: 'B', 证据: '你已成功取回铜质徽章。' };
const ring = { 完成本环: true, 本环评级: 'B', 进度: '取回了徽章', 证据: win.证据 };

function plan(edit: (state: Snapshot) => void, story: string) {
  const before = buildQuests('').data as Snapshot;
  const after = structuredClone(before);
  edit(after);
  return planQuests(before, after, story);
}
function change(row: Row, story = String(row.证据)) {
  return plan(s => Object.assign(s.任务.T_1, row), story);
}
function add(row: Row, story = String(row.证据)) {
  return plan(s => s.新增任务.push(row), story);
}

beforeEach(() => {
  useMisc.setState({
    worldName: '雪山', worldTier: '一阶', worldTime: '第1天 10:00', lastWorldSettleAt: 50,
    tasks: [], archivedTasks: [], frozenTasks: [],
    settings: { ...initial.settings, questSideMax: 4, questNewPerRound: 1 },
  });
});
afterEach(() => useMisc.setState(initial, true));

describe('任务变量', () => {
  it('连续跨环遵守原任务演化限幅，各环有独立证据，锁定结构不受影响', () => {
    const full = { ...ring, 状态:'已完成', 评级:'S', 后续达成:[
      { 序号:2, 总结:'守住关隘', 评级:'A', 证据:'你成功守住关隘。' },
    ] };
    const story = ring.证据 + full.后续达成[0].证据;
    useMisc.setState({ tasks:[{...chain,locked:true}] });
    expect(() => change(full,story)).toThrow('跨环上限');
    useMisc.getState().setSettings({questRingJumpMax:2});
    expect(() => change(full,ring.证据)).toThrow();
    expect(() => change({...full,后续达成:[{...full.后续达成[0],序号:3}]},story)).toThrow();
    change(full,story)();
    expect(useMisc.getState().archivedTasks[0].rings).toMatchObject([
      {status:'done',rating:'B',summary:ring.进度}, {status:'done',rating:'A',summary:'守住关隘'},
    ]);
  });

  it('全部进行中任务与分环信息不裁剪，保留长目标、提示、时间、评级和总结', () => {
    const label = '寻找线索'.repeat(140);
    const tasks = Array.from({ length: 23 }, (_, i) => ({
      ...chain, id: 'T_' + (i + 1), name: '雪山' + i, desc: label, locked: true,
      rings: Array.from({ length: 16 }, (_, ix) => ({ idx: ix + 1, goal: label, hint: '看向东方',
        status: 'done' as const, reward: '铜币', penalty: '扣除银币', optional: true, startTime: '第1天 10:00',
        endTime: '第2天 10:00', rating: 'S', summary: label })),
    }));
    useMisc.setState({tasks});
    const snap = buildQuests('').data as Snapshot;
    expect(Object.keys(snap.任务)).toHaveLength(23);
    expect(snap.任务.T_23).toMatchObject({描述:label,_锁定:true,开始时间:task.startTime});
    expect((snap.任务.T_23.分环 as Row[])[15]).toMatchObject({ 目标:label,提示:'看向东方',奖励:'铜币',惩罚:'扣除银币',
      可选:true,总结:label,评级:'S',开始时间:'第1天 10:00',截止时间:'第2天 10:00' });
    planQuests(snap,structuredClone(snap),'')();
  });

  it('新任务可写时限、提示和分环总结，进度与总结可分别保存', () => {
    add({...request, 进度:'已接下任务',分环:[{目标:'取回铜质徽章',提示:'去山门寻找',开始时间:'第1天 10:00',
      截止时间:'第2天 10:00',惩罚:'扣除银币'}, {目标:'送回山门'}]})();
    expect(useMisc.getState().tasks[0].rings?.[0]).toMatchObject({hint:'去山门寻找',startTime:'第1天 10:00',endTime:'第2天 10:00'});
    change({...ring,本环总结:'在山门重获铜质徽章'})();
    const current = useMisc.getState().tasks[0];
    expect(current.rings?.[0].summary).toBe('在山门重获铜质徽章');
    expect(current.progress).toBe(ring.进度);
  });

  it('关闭结构锁可按正文改约，玩家单独锁定和职业任务继续只允许推进', () => {
    useMisc.setState({tasks:[task],settings:{...initial.settings,questGuardLock:false}});
    const revision = {奖励:'乐园币+800',惩罚:'扣除乐园币50',截止时间:'第9天 10:00',证据:'公会调整取回徽章委托的期限和酬金。'};
    change(revision)();
    expect(useMisc.getState().tasks[0]).toMatchObject({reward:'乐园币+800',penalty:'扣除乐园币50',endTime:'第9天 10:00'});
    for (const flag of [{locked:true},{prof:true}]) {
      useMisc.setState({tasks:[{...task,...flag}]});
      expect(() => change(revision)).toThrow();
    }
  });

  it('通过实际 JSONPatch 创建任务，前端分配不与封存、历史任务冲突的编号', () => {
    useMisc.setState({ frozenTasks: [{...task,id:'T_7',worldName:'海岛',frozenAt:3}],
      archivedTasks:[{...task,id:'T_5',worldName:'海岛',settledAt:12}] });
    const {data,rules} = buildQuests('');
    expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.任务');
    expect(rules).toContain('insert /任务/任务名');
    expect(rules).not.toContain('新增任务');
    const patch = [{op:'insert',path:'/任务/取回徽章',value:{...request,奖励:'乐园币+500',截止时间:'第8天 10:00'}}];
    const after = parseMvuReply(announcement+'<UpdateVariable><Analysis>New task</Analysis><JSONPatch>'+
      JSON.stringify(patch)+'</JSONPatch></UpdateVariable>',data);
    const apply = planQuests(data,after,announcement);
    expect(useMisc.getState().tasks).toHaveLength(0);
    runStateTransaction('任务',apply);
    expect(useMisc.getState().tasks[0]).toMatchObject({
      id:'T_8', name:task.name, worldName:'雪山', status:'进行中', reward:'乐园币+500', endTime:'第8天 10:00',
    });
    expect(apply).toThrow();
    expect(() => add(request)).toThrow();
    expect(useMisc.getState().tasks).toHaveLength(1);
  });

  it('推进和结算原任务，只归档一次，不自动结算预设奖励', () => {
    useMisc.setState({tasks:[{...task,prof:true,locked:true}]});
    const wallet = useItems.getState().currency, bag = useItems.getState().items;
    const source = usePlayer.getState().profile.worldSource;
    change(progress)();
    expect(useMisc.getState().tasks[0]).toMatchObject({progress:progress.进度,reward:task.reward});
    const finish = change(win);
    finish();
    expect(finish).toThrow();
    expect(useMisc.getState().tasks).toEqual([]);
    expect(useMisc.getState().archivedTasks).toHaveLength(1);
    expect(useMisc.getState().archivedTasks[0]).toMatchObject({id:'T_1',status:'已完成',rating:'B',worldName:'雪山'});
    expect(() => add(request)).toThrow();
    expect(useItems.getState().currency).toBe(wallet);
    expect(useItems.getState().items).toBe(bag);
    expect(usePlayer.getState().profile.worldSource).toBe(source);
  });

  it('主线创建固定路线及首环，同世界不再接第二条主线', () => {
    const main = {...request, 类型:'主线', 终局:'守住关隘', 分环:[
      {目标:'取回徽章',奖励:'乐园币+500'}, {目标:'击败首领'}, {目标:'守住关隘'}, {目标:'解救人质',可选:true},
    ]};
    add(main)();
    expect(useMisc.getState().tasks[0].rings?.map(r=>r.status)).toEqual(['active','planned','planned','planned']);
    expect(() => add({...main,名称:'夺回矿井',描述:'夺回矿井入口',证据:'公会委托你夺回矿井入口。'})).toThrow();
  });

  it('任务世界首次正式公告按主线建档，不把同一句的传闻、预告或拒绝当成已接取', () => {
    const quote = '【主线任务：取回铜质徽章】';
    const main = { ...request, 证据: quote, 终局: '守住关隘', 分环: [
      { 目标: '取回徽章' }, { 目标: '击败首领' }, { 目标: '守住关隘' },
    ] };
    expect(buildQuests('').rules).toContain('目前没有主线');
    for (const story of ['你听说' + quote, '回忆中的' + quote, quote + '（预告）', quote + '已撤销']) {
      expect(() => add(main, story)).toThrow();
    }
    expect(() => add({ ...main, 类型: '支线' })).toThrow();
    expect(() => add({ ...main, 分环: [] })).toThrow();
    add(main, '你进入了雪山。\n> ' + quote + '。')();
    expect(useMisc.getState().tasks[0]).toMatchObject({ kind: '主线', currentRing: 1, status: '进行中' });
    expect(buildQuests('').rules).not.toContain('目前没有主线');
  });

  it('支线公告允许在任务世界立档，仍不允许在乐园开局生成', () => {
    const row = { ...request, 证据: '【支线任务】取回铜质徽章。' };
    expect(() => add(row)).not.toThrow();
    useMisc.setState({ worldName: '轮回乐园' });
    expect(() => add(row)).toThrow('不可新建');
    expect(buildQuests('').rules).not.toContain('目前没有主线');
  });

  it.each(['', '轮回乐园'])('经确认从“%s”进入新世界后，分阶段主线按实名公告的两个目标和命名月份时限落库', oldWorld => {
    const wallet = useItems.getState().currency;
    useMisc.setState({ worldName: oldWorld, worldTime: '10:00', worldTier: '五阶',
      archivedTasks: [{ ...chain, worldName: entry.worldName, settledAt: 90 }] });
    const before = buildQuests('').data as Snapshot;
    const after = structuredClone(before);
    after.新增任务.push(phase);
    expect(() => planQuests(before, after, bulletin)).toThrow('不可新建');
    const apply = planQuests(before, after, bulletin, entry);
    expect(apply).toThrow('所在世界已变化');
    useMisc.getState().setTime(entry, true);
    apply();
    const m = useMisc.getState();
    expect(m.worldTier).toBe(usePlayer.getState().profile.tier);
    expect(m.tasks).toMatchObject([{ worldName: entry.worldName, kind: '主线', status:'进行中', currentRing: 1,
      endTime: phase.截止时间, rings: [{status: 'active'}, {status: 'planned'}] }]);
    expect(m.tasks[0].addedAt).toBeGreaterThan(m.lastWorldSettleAt);
    expect(useItems.getState().currency).toBe(wallet);
    expect(apply).toThrow();
  });

  it('二目标例外仅限本人本轮正式公告，不能错引任务、编造目标、缺终局或倒填截止时间', () => {
    useMisc.setState(entry);
    for (const story of ['你听说' + bulletin, '回忆中' + bulletin, bulletin + '（预告）', bulletin + '已撤销',
      bulletin.replace(phase.名称, '主线·第一环：幽谷来客'), bulletin.replace('第一环', '第二环')])
      expect(() => add(phase, story)).toThrow();
    for (const patch of [{ 证据: phase.证据.slice(0, 12) }, { 类型: '支线' }, { 终局: '' },
      { 分环: phase.分环.slice(0, 1) }, { 分环: [phase.分环[0], { 目标: '找到猫咪' }] },
      { 分环: [phase.分环[0], { ...phase.分环[1], 可选:true }] }, { 截止时间: '雪原·霜羽月12日 08:34' },
      { 截止时间: '雪原·霜羽月19日 25:35' }, { 截止时间: '雪原·寒冰月19日 08:35' },
      { 截止时间: '海岛·霜羽月19日 08:35' }])
      expect(() => add({ ...phase, ...patch }, bulletin)).toThrow();
    expect(() => add({ ...phase, 证据: '公会委托你领取巡逻徽章并交付冰晶。' })).toThrow('3 至 12 环');
    expect(() => add(phase, bulletin + '。')).not.toThrow();
    expect(() => add({ ...phase, 证据: bulletin.slice(2) }, bulletin)).not.toThrow();
    expect(() => add({ ...phase, 截止时间:'雪原·霜羽月12日 08:36' }, bulletin)).not.toThrow();
  });

  it('入场时仍核对现役主线、世界切换和实际落库时刻', () => {
    useMisc.setState({worldName:'', tasks:[{...chain, worldName: entry.worldName}]});
    const before = buildQuests('').data as Snapshot;
    const after = structuredClone(before);
    after.新增任务.push(phase);
    expect(() => planQuests(before, after, bulletin, entry)).toThrow('只能有一条主线');
    useMisc.setState({tasks:[]});
    const apply = planQuests(before, after, bulletin, entry);
    useMisc.getState().setTime({ ...entry, worldTime: '10:00' }, true);
    expect(apply).toThrow('所在世界已变化');
    expect(useMisc.getState().tasks).toHaveLength(0);
    const current = buildQuests('').data;
    expect(() => planQuests(current, structuredClone(current), '', { ...entry, worldName:'山城' })).toThrow('入场世界不合法');
  });

  it.each([true,false])('逐环推进并同轮完成最后一环与归档，锁定=%s', locked => {
    useMisc.setState({tasks:[{...chain,locked}]});
    expect(() => change(win)).toThrow();
    expect(() => change({...win,...ring})).toThrow();
    change(ring)();
    const current = useMisc.getState().tasks[0];
    expect(current.currentRing).toBe(2);
    expect(current.rings?.[0]).toMatchObject({status:'done',summary:ring.进度,rating:'B'});
    expect(current.rings?.[1].status).toBe('active');
    expect(current.reward).toBe(locked ? task.reward : '技能点+2');
    expect(() => change({...win,...ring,进度:'又完成了一个环'})).toThrow();
    change({...win,...ring,进度:'守住关隘',证据:'你成功守住关隘，任务已完成。'})();
    expect(useMisc.getState().archivedTasks[0].rings?.map(r=>r.status)).toEqual(['done','done']);
  });

  it('允许真实失败和放弃，不能伪造评级或借用无关证据', () => {
    useMisc.setState({tasks:[task]});
    expect(() => change({...win,证据:'你尚未完成取回徽章的任务。'})).toThrow();
    expect(() => change({...win,证据:'你已成功击败另一名敌人。'})).toThrow();
    expect(() => change({...win,评级:'SSS'})).toThrow();
    expect(() => change({...win,状态:'已失败',评级:'E'})).toThrow();
    expect(() => change(progress,'<state>'+progress.证据+'</state>')).toThrow();
    expect(() => change(progress,'这只是一个无关场景。')).toThrow();
    expect(() => change({...ring,完成本环:'true'})).toThrow();
    change({状态:'已失败',评级:'E',证据:'取回徽章的任务已失败。'})();
    expect(useMisc.getState().archivedTasks[0].status).toBe('已失败');
    useMisc.setState({tasks:[{...task,id:'T_2',name:'守住关隘',desc:'守住山口的关隘'}]});
    plan(s=>Object.assign(s.任务.T_2,{状态:'已放弃',评级:'E',证据:'你已放弃守住关隘的任务。'}),'你已放弃守住关隘的任务。')();
    expect(useMisc.getState().archivedTasks[0].status).toBe('已放弃');
  });

  it('空任务表也要核对生成时的世界，离开后再进入同名世界不可沿用', () => {
    const before = buildQuests('').data as Snapshot;
    const next = structuredClone(before);
    next.新增任务.push(request);
    useMisc.setState({worldName:'海岛'});
    expect(() => planQuests(before,next,announcement)).toThrow();
    useMisc.setState({worldName:'雪山',lastWorldSettleAt:90});
    expect(() => planQuests(before,next,announcement)).toThrow();
    expect(useMisc.getState().tasks).toHaveLength(0);
  });

  it('拒绝覆盖结构、恶意文本、稀疏数组、越权字段，以及跨世界或封存任务', () => {
    useMisc.setState({tasks:[chain,{...task,id:'T_2',worldName:'海岛'},{...task,id:'T_3',frozenAt:3}]});
    expect(Object.keys((buildQuests('').data as Snapshot).任务)).toEqual(['T_1']);
    for (const edit of [{奖励:'技能点+5'}, {分环:[]}, {当前环:2}, {名称:'夺回矿井'}, {id:'T_2'},
      {...progress,进度:'已取回徽章\npp.B1 += 999'}, {...progress,进度:'set({"1":"覆盖"})'}]) {
      expect(() => change(edit)).toThrow();
    }
    expect(() => plan(s => {delete s.任务.T_1;},'')).toThrow();
    expect(() => plan(s => {s.任务.T_2 = s.任务.T_1;},'')).toThrow();
    expect(() => plan(s => {s.新增任务.length=1;},'')).toThrow();
    const pending = change(progress);
    useMisc.setState({worldName:'海岛'});
    expect(pending).toThrow();
    expect(useMisc.getState().tasks[0].progress).toBeUndefined();
  });

  it('新建受数量、主线、期限和等级限制，禁止以玩家计划或伪装职业任务绕过规则', () => {
    for (const edit of [{id:'T_1'},{状态:'已完成'},{名称:'[职业]取回徽章'}, {类型:'主线'}, {奖励:'潜能点+5'},
      {奖励:'灵魂钱币+2'},{证据:'你打算今晚取回徽章。'}, {截止时间:'第1天 09:00'},
      {分环:[{目标:'取回徽章',可选:true}]}, {分环:[{目标:'取回徽章',状态:'done'}]}]) {
      expect(() => add({...request,...edit})).toThrow();
    }
    const extra = {名称:'寻找矿井',描述:'寻找矿井入口',证据:'公会委托你寻找矿井入口。'};
    expect(() => plan(s=>s.新增任务.push(request,extra),announcement+extra.证据)).toThrow();
    expect(useMisc.getState().tasks).toHaveLength(0);
    useMisc.setState({worldName:'轮回乐园'});
    expect(() => add(request)).toThrow();
  });

  it.each([
    ['第1天 10:00', '第1天 10:01', '第1天 10:01'],
    ['第1天 10:00', '第2天 09:00', '第2天 09:00'],
    ['第1天 10:00', '10:20', '第1天 10:20'],
    ['第1天 10:00', '半小时', '第1天 10:30'],
    ['第1天 10:00', '限时三小时内', '第1天 13:00'],
    ['世界·第十日 23:58', '5分钟', '世界·第11日 00:03'],
    ['轮回历0001年12月31日 22:00', '两天', '轮回历0002年01月02日 22:00'],
    ['2024-02-28 23:45', '1小时15分钟', '2024-02-29 01:00'],
    ['2024-02-28 23:45', '2024-03-01 13:00', '2024-03-01 13:00'],
    ['14:00', '14:10', '14:10'],
    [entry.worldTime, '30分钟', '雪原·霜羽月12日 09:05'],
    [entry.worldTime, '2天', '开始后2天'],
  ])('允许短时、跨日和跨年期限 %s 加 %s', (worldTime, end, expected) => {
    useMisc.setState({worldTime});
    add({...request,截止时间:end})();
    expect(useMisc.getState().tasks[0]).toMatchObject({startTime:worldTime, endTime:expected});
  });

  it('紧急任务按正式公告接取，分环与任务使用各自开始时间，快照与预设支持短时限', () => {
    const goal = '三小时内抵达王都，阻止暗杀。';
    const story = '【紧急任务】\n' + goal;
    const data = {名称:'王都危机', 描述:'抵达王都，阻止暗杀', 类型:'紧急任务', 截止时间:'3小时', 证据:goal,
      分环:[{目标:'抵达王都',截止时间:'30分钟'}, {目标:'阻止暗杀',开始时间:'第1天 11:00',截止时间:'1小时'},
        {目标:'护送目标',截止时间:'30分钟'}]};
    for (const prefix of ['你听说', '预告', '回忆中']) expect(() => add(data, prefix + story)).toThrow();
    expect(() => add(request, '你拒绝了' + announcement)).toThrow();
    const before = buildQuests('').data as Snapshot;
    const after = structuredClone(before);
    after.新增任务.push(data);
    const repairs: string[] = [];
    planQuests(before,after,story,undefined,'第1天 10:15',repairs)();
    expect(useMisc.getState().tasks[0]).toMatchObject({
      kind:'支线',startTime:'第1天 10:15',endTime:'第1天 13:15',
      rings:[{endTime:'第1天 10:45'},{endTime:'第1天 12:00'},{endTime:'开始后30分钟'}],
    });
    expect(repairs).toHaveLength(4);
    expect(buildQuests('').rules).not.toContain('七天');
    expect(replayRules('若给截止时间，须为至少七天后的绝对世界时间。')).toContain('30分钟');
  });

  it('不可用零时长、伪造日期、跨世界或提前结束，改约也检查时限', () => {
    for (const end of ['0分钟','-30分钟','第1天 10:00','第2天 24:00','第2天 09:61','第2天 99:99']) {
      expect(() => add({...request,截止时间:end})).toThrow();
    }
    useMisc.setState({worldTime:'2024-02-28 08:00'});
    expect(() => add({...request,截止时间:'2024-02-31 12:00'})).toThrow();
    useMisc.setState({worldTime:'雪山·第1天 10:00'});
    expect(() => add({...request,截止时间:'海岛·第2天 08:00'})).toThrow();
    useMisc.setState({tasks:[task],settings:{...initial.settings,questGuardLock:false}});
    const revision = {证据:'公会调整取回徽章委托的期限。'};
    expect(() => change({...revision,截止时间:'第1天 09:00'})).toThrow();
    change({...revision,截止时间:'2小时'})();
    expect(useMisc.getState().tasks[0].endTime).toEqual('第1天 12:00');
  });

  it('整批验证通过前不落档，外层事务失败可回滚', () => {
    useMisc.setState({tasks:[task]});
    expect(() => plan(s=>{
      Object.assign(s.任务.T_1,win);
      s.新增任务.push(request);
    }, win.证据 + announcement)).toThrow();
    expect(useMisc.getState().tasks).toEqual([task]);
    expect(() => runStateTransaction('失败回滚',()=>{
      change(win)();
      throw Error('后续步骤失败');
    })).toThrow('后续步骤失败');
    expect(useMisc.getState().tasks).toEqual([task]);
    expect(useMisc.getState().archivedTasks).toHaveLength(0);
  });
});
