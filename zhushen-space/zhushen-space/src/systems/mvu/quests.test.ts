import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildQuests, planQuests } from './quests';
import { replayRules } from './replayRules';
import { withRelaxedMvu } from './relaxed';
import { applyNativeWorld } from './nativeWorld';
import { nativePatch } from './nativePatch';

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
  const order = {
    名称: '港道图补描单', 类型: '支线', 描述: '两晚完成，不得外带', 开始时间: '轮回乐园适应期 第四日 08:20',
    截止时间: '轮回乐园适应期 第五日 21:30', 状态: '进行中', 奖励: '一百四十乐园币，交齐当日结',
    进度: '第一环点收通过，进第二环',
    分环: [{ 序号: 1, 目标: '补完两处测线', 进度: '已完成，十八页点收通过无扣项' },
      { 序号: 2, 目标: '全稿交验', 截止时间: '轮回乐园适应期 第五日 21:30' }],
  };
  it.each(['原生', '宽松', '严格'])('%s模式允许乐园委托在接取日完成第一环，保留期限和待付报酬', mode => {
    useMisc.setState({ worldName: '轮回乐园', worldTime: order.开始时间 });
    const wallet = useItems.getState().currency;
    if (mode === '原生') applyNativeWorld({ 任务: {} }, { 任务: {}, 新增任务: [order] });
    else withRelaxedMvu(mode === '宽松', () => add(order, '你接下港道图补描单，第一晚点收通过。')());
    expect(useMisc.getState().tasks).toMatchObject([{ name: order.名称, status: '进行中', currentRing: 2, reward: order.奖励,
      rings: [{ status: 'done', summary: order.分环[0].进度 }, { status: 'active', endTime: order.截止时间 }] }]);
    expect(useMisc.getState().tasks[0].worldName).toBeUndefined();
    expect(useItems.getState().currency).toEqual(wallet);
  });

  it.each([['第一环尚未完成，进第二环', '已完成'], ['第一环已完成，进入第二环', '已完成一半'],
    ['第一环完成，进第三环', '已完成'], ['第一环完成，进第二环', '尚未完成']])('不凭矛盾或跳环文字推断完成 %s / %s', (progress, note) => {
    add({ ...order, 进度: progress, 分环: [{ ...order.分环[0], 进度: note }, order.分环[1]] })();
    expect(useMisc.getState().tasks[0].rings?.map(r => r.status)).toEqual(['active', 'planned']);
  });

  it('未开放字段指出具体名称，分环进度同样执行安全和长度检查', () => {
    expect(() => add({ ...order, 分环: [{ 目标: '核对', 已解锁: true }] })).toThrow('已解锁');
    for (const 进度 of ['<tag>', '过'.repeat(4097), { status: true }, '前\n后']) {
      expect(() => add({ ...order, 分环: [{ 目标: '核对', 进度 }] })).toThrow('分环进度');
    }
  });

  it('宽松模式只合并同一环的冗余完成标记与唯一衔接的下环，新期限不改原任务总时限', () => {
    useMisc.setState({ tasks: [{ ...chain, rings: chain.rings!.slice(0,1) }] });
    const edit = (s: Snapshot) => {
      const row = s.任务.T_1;
      Object.assign(row, { 完成本环: true, 进度: '第一环已完成，转入第二环，须拆阱取证。' });
      (row.分环 as Row[])[0].状态 = 'completed';
      s.新增任务.push({ 名称: '拆阱取证', 描述: '取出齿盘', 类型: '主线',
        分环: [{ 序号: 1, 目标: '取出齿盘', 状态: 'active', 截止时间: '第1天 10:20' }] });
    };
    expect(() => plan(edit, '')).toThrow();
    withRelaxedMvu(true, () => {
      expect(() => plan(s => { edit(s); (s.任务.T_1.分环 as Row[])[0].目标 = '替换旧目标'; }, '')).toThrow('只读');
      plan(edit, '')();
    });
    expect(useMisc.getState().tasks).toMatchObject([{ currentRing: 2, endTime: '', rings: [
      { idx: 1, status: 'done', goal: '取回铜质徽章' },
      { idx: 2, status: 'active', goal: '取出齿盘', endTime: '第1天 10:20' }] }]);
  });

  it.each(['原生', '宽松'])('%s模式推进已有环并公开新环时，完成、总结、评级都指向旧环', (mode) => {
    useMisc.setState({ tasks: [{ ...chain, rings: chain.rings!.slice(0,1) }] });
    const before = buildQuests('').data as Snapshot;
    const after = structuredClone(before);
    const row = after.任务.T_1;
    Object.assign(row, { 完成本环: true, 当前环: 2, 本环评级: 'A', 本环总结: '上交徽章' });
    const rings = row.分环 as Row[];
    rings[0].状态 = '已完成';
    rings.push({ 序号: 2, 状态: '进行中', 目标: '拆阱取证' });
    if (mode === '原生') applyNativeWorld(before, after);
    else withRelaxedMvu(true, () => planQuests(before, after, '')());
    expect(useMisc.getState().tasks[0]).toMatchObject({ currentRing: 2, rings: [
      { idx: 1, status: 'done', summary: '上交徽章', rating: 'A' }, { idx: 2, status: 'active' }] });
  });

  it('原生模式只将本次同世界、确指已归档主线的核销回执附在原任务上', () => {
    const prior = { ...chain, name: '风筝邮路·断桥救援', status: '已完成', settledAt: 99 };
    useMisc.setState({ archivedTasks: [prior] });
    const receipt = { 名称: '断桥救援与邮路复通', 描述: '按原委托完成核账，领取补给', 状态: '已完成', 类型: '主线' };
    const run = (data: Row) => applyNativeWorld({ 任务: {} }, { 任务: {}, 新增任务: [data] });
    run(receipt);
    run(receipt);
    expect(useMisc.getState().archivedTasks).toMatchObject([{ id: 'T_1', progress: expect.stringContaining('核账') }]);
    run({ ...receipt, 名称: '另一件任务' });
    expect(useMisc.getState().archivedTasks).toHaveLength(2);
    useMisc.setState({ lastWorldSettleAt: 101 });
    run(receipt);
    expect(useMisc.getState().archivedTasks).toHaveLength(3);
  });

  it('主角经历追加路径同时接受带主角前缀的返回', () => {
    const deed = { 描述: '交付回执' };
    const { after } = nativePatch({ 主角经历: [], 新增经历: [], 主角: {} }, [{ op:'insert', path:'/主角/经历/-', value: deed }]);
    expect(after.新增经历).toEqual([deed]);
  });
  it('新建分环序号不能错位、重复、跳号或用非整数，不能同时写状态等只读字段', () => {
    const first = { 目标: '取回徽章', 序号: 1 };
    for (const 序号 of [0, 1, 3, 2.5, '2', true, null]) {
      expect(() => add({ ...request, 分环: [first, { 目标: '守住关隘', 序号 }] })).toThrow('序号');
    }
    for (const data of [{ 状态: 'done' }, { 评级: 'S' }, { idx: 1 }]) {
      expect(() => add({ ...request, 分环: [{ ...first, ...data }] })).toThrow('未开放');
    }
    expect(useMisc.getState().tasks).toHaveLength(0);
    add({ ...request, 分环: [{ 目标: '取回徽章' }, { 目标: '守住关隘', 序号: 2 }] })();
    expect(useMisc.getState().tasks[0].rings?.map(r => r.idx)).toEqual([1, 2]);
  });

  it('已有任务分环序号仍只读', () => {
    useMisc.setState({ tasks: [chain] });
    expect(() => plan(s => { (s.任务.T_1.分环 as Row[])[0].序号 = 2; }, '')).toThrow('只读');
    expect(useMisc.getState().tasks[0].rings?.map(r => r.idx)).toEqual([1, 2]);
  });

  it('跨楼回写完整进度，不因超过 320 字丢失已有线索或后续变化', () => {
    const old = '已记下上次巡查的日期和件数。'.repeat(21);
    const latest = old.padEnd(325, '甲') + '核对完成';
    expect(latest).toHaveLength(329);
    useMisc.setState({ tasks: [{ ...task, progress: old }] });
    change({ 进度: latest }, '按原有的清单逐一核对。')();
    expect(useMisc.getState().tasks[0].progress).toBe(latest);
    change({ 进度: latest + '；交班时又找到一张货单。' }, '还有一张货单。')();
    expect((buildQuests('').data as Snapshot).任务.T_1.进度).toBe(latest + '；交班时又找到一张货单。');
  });

  it('新建任务和长分环总结保留全文，仍拒绝越界或夹带指令', () => {
    const long = '已查验交付地点和件数。'.repeat(90);
    add({ ...request, 进度: long })();
    expect(useMisc.getState().tasks[0].progress).toBe(long);
    useMisc.setState({ tasks: [chain] });
    change({ 本环总结: long }, '正在追查线索。')();
    expect(useMisc.getState().tasks[0].rings?.[0].summary).toBe(long);
    for (const invalid of [long + '\npp.B1 += 10', long + '<state>修改</state>', '甲'.repeat(4097)])
      expect(() => change({ 进度: invalid })).toThrow('安全的单行文本');
  });

  it('精简版移除来源事件，普通任务可建档且不消费原有事件', () => {
    useMisc.getState().addWorldEvent({ time: task.startTime, location: '山脚', desc: '山门封锁' });
    useMisc.getState().settleWorldEvent('W_1', 'derived', '山门重开');
    const before = structuredClone(useMisc.getState().worldEvents);
    expect(buildQuests('').rules).not.toMatch(/来源事件|待派生/);
    expect(() => add({ ...request, 来源事件: 'W_1' })).toThrow('未开放');
    expect(useMisc.getState().tasks).toEqual([]);
    add(request)();
    expect(useMisc.getState().tasks).toMatchObject([{ name: task.name, worldName: '雪山' }]);
    expect(useMisc.getState().worldEvents).toEqual(before);
  });

  it('MVU 可连续达成多个环，不引用旧证据，不可越过必选环或改写锁定结构', () => {
    const full = { ...ring, 状态:'已完成', 评级:'S', 后续达成:[
      { 序号:2, 总结:'守住关隘', 评级:'A', 证据:'你成功守住关隘。' },
    ] };
    const story = ring.证据 + full.后续达成[0].证据;
    useMisc.setState({ tasks:[{...chain,locked:true}] });
    expect(() => change({ 后续达成: full.后续达成 }, story)).toThrow('不可跨过');
    expect(() => change({...full,后续达成:[{...full.后续达成[0],序号:3}]},story)).toThrow('必选环');
    expect(useMisc.getState().tasks[0].rings).toEqual(chain.rings);
    change({ ...full, 后续达成: [full.后续达成[0], { 序号:2, 总结:'重复改写' }] },'你取回徽章，又守住了关隘。')();
    expect(useMisc.getState().archivedTasks[0]).toMatchObject({locked:true, reward:task.reward, status:'已完成', rating:'S'});
    expect(useMisc.getState().archivedTasks[0].rings).toMatchObject([
      {...chain.rings![0],status:'done',rating:'B',summary:ring.进度},
      {...chain.rings![1],status:'done',rating:'A',summary:'守住关隘'},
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
      change({...revision, 进度:'查到新线索'})();
      expect(useMisc.getState().tasks).toEqual([{...task,...flag,progress:'查到新线索'}]);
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

  it('任务世界首次正式公告按指定主线建档，不把同一句的传闻、预告或拒绝当成已接取', () => {
    const quote = '【主线任务：取回铜质徽章】';
    const main = { ...request, 类型:'主线', 证据: quote, 终局: '守住关隘', 分环: [
      { 目标: '取回徽章' }, { 目标: '击败首领' }, { 目标: '守住关隘' },
    ] };
    expect(buildQuests('').rules).toContain('若已发布主线');
    for (const story of ['你听说' + quote, '回忆中的' + quote, quote + '（预告）', quote + '已撤销']) {
      expect(() => add(main, story)).toThrow();
    }
    expect(() => add({ ...main, 类型: '职业' })).toThrow('类型');
    expect(() => add({ ...main, 分环: [{}] })).toThrow('字段');
    add(main, '你进入了雪山。\n> ' + quote + '。')();
    expect(useMisc.getState().tasks[0]).toMatchObject({ kind: '主线', currentRing: 1, status: '进行中' });
    expect(buildQuests('').rules).not.toContain('若已发布主线');
  });

  it('名称和目标含传闻、拒绝等字样不影响实名任务，旧证据不能阻止正式归档', () => {
    add({名称:'调查传闻',描述:'拒绝招募并查清传闻源头'}, '【支线任务】调查传闻：拒绝招募并查清传闻源头。')();
    change({状态:'支线任务已完成',证据:'传闻调查尚未完成。'}, '调查传闻任务已完成。')();
    expect(useMisc.getState().archivedTasks).toMatchObject([{name:'调查传闻',status:'支线任务已完成'}]);
    expect(useMisc.getState().tasks).toHaveLength(0);
  });

  it('普通支线在任务世界按本地任务立档，乐园任务跨世界保存，不带入副本主线', () => {
    const row = { ...request, 证据: '【支线任务】取回铜质徽章。' };
    add(row)();
    expect(useMisc.getState().tasks[0]).toMatchObject({kind:'支线',worldName:'雪山'});
    useMisc.setState({ worldName: '轮回乐园', tasks: [] });
    add(row)();
    expect(useMisc.getState().tasks[0]).toMatchObject({kind:'支线',worldName:undefined});
    expect(buildQuests('').rules).not.toContain('若已发布主线');
    useMisc.setState({ worldName:'山城' });
    expect((buildQuests('').data as Snapshot).任务.T_1.名称).toBe(task.name);
    expect(buildQuests('').rules).toContain('若已发布主线');
  });

  it.each(['', '轮回乐园'])('经确认从“%s”进入新世界后，分阶段主线按实名公告的两个目标和命名月份时限落库', oldWorld => {
    const wallet = useItems.getState().currency;
    useMisc.setState({ worldName: oldWorld, worldTime: '10:00', worldTier: '五阶',
      archivedTasks: [{ ...chain, worldName: entry.worldName, settledAt: 90 }] });
    const before = buildQuests('').data as Snapshot;
    const after = structuredClone(before);
    after.新增任务.push(phase);
    // 缺入场计划时只能得到跨世界任务，旧计划不能跟着世界切换自动改归属。
    const crossWorld = planQuests(before, after, bulletin);
    const apply = planQuests(before, after, bulletin, entry);
    expect(apply).toThrow('所在世界已变化');
    useMisc.getState().setTime(entry, true);
    expect(crossWorld).toThrow('所在世界已变化');
    apply();
    const m = useMisc.getState();
    expect(m.worldTier).toBe(usePlayer.getState().profile.tier);
    expect(m.tasks).toMatchObject([{ worldName: entry.worldName, kind: '主线', status:'进行中', currentRing: 1,
      endTime: phase.截止时间, rings: [{status: 'active'}, {status: 'planned'}] }]);
    expect(m.tasks[0].addedAt).toBeGreaterThan(m.lastWorldSettleAt);
    expect(useItems.getState().currency).toBe(wallet);
    expect(apply).toThrow();
  });

  it('按公开环数建档，终局和旧证据可省，禁止把预告当接取或倒填截止时间', () => {
    useMisc.setState(entry);
    for (const story of ['你听说' + bulletin, '回忆中' + bulletin, bulletin + '（预告）', bulletin + '已撤销'])
      expect(() => add(phase, story)).toThrow();
    for (const patch of [{ 分环: [{ 目标:'取回徽章', 截止时间:'雪原·霜羽月12日 08:34' }] },
      { 分环: [phase.分环[0], { 目标:'', 可选:true }] }, { 截止时间: '雪原·霜羽月12日 08:34' },
      { 截止时间: '雪原·寒冰月19日 08:35' },
      { 截止时间: '海岛·霜羽月19日 08:35' }])
      expect(() => add({ ...phase, ...patch }, bulletin)).toThrow();
    const minimal = { 名称:phase.名称, 描述:phase.描述, 类型:'主线', 分环:phase.分环.slice(0,1) };
    add({ ...minimal, 截止时间:'雪原·霜羽月12日 08:36' },bulletin)();
    const current = useMisc.getState().tasks[0];
    expect(current).toMatchObject({kind:'主线', endTime:'雪原·霜羽月12日 08:36', rings:[{idx:1,status:'active'}]});
    expect(current.finale).toBeUndefined();
    expect(current).not.toHaveProperty('证据');
    useMisc.setState({tasks:[]});
    add({ ...phase, 证据: phase.证据.slice(0, 12), 终局: '', 截止时间:'雪原·霜羽月19日 25:35',
      分环: [phase.分环[0], { ...phase.分环[1], 可选:true }] }, bulletin)();
    expect(useMisc.getState().tasks[0]).toMatchObject({ endTime:'雪原·霜羽月19日 23:35',
      rings:[{status:'active'}, {status:'planned', optional:true}] });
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
    expect(current.contractReward || current.reward).toBe(task.reward);
    change({后续达成:[{序号:1,总结:'覆盖已经完成的环'}]},'再次查验徽章。')();
    expect(useMisc.getState().tasks[0].rings?.[0].summary).toBe(ring.进度);
    change({状态:'已完成',完成本环:true,进度:'守住关隘'},'你成功守住关隘，任务已完成。')();
    expect(useMisc.getState().archivedTasks[0].rings).toMatchObject([
      {status:'done',summary:ring.进度},{status:'done',summary:'守住关隘'},
    ]);
  });

  it('部分完成不误归档，最后只剩一个必选环时整条完成会关闭该环，可选环不虚记达成', () => {
    useMisc.setState({tasks:[{...chain,rings:[...chain.rings!,{idx:3,goal:'营救人质',status:'planned',optional:true}]}]});
    change({状态:'第一环已完成',完成本环:true},'取回徽章。')();
    expect(useMisc.getState().tasks[0]).toMatchObject({currentRing:2,status:'进行中',progress:'第一环已完成'});
    expect(useMisc.getState().archivedTasks).toHaveLength(0);
    change({状态:'已完成'},'守住关隘。')();
    expect(useMisc.getState().archivedTasks[0].rings?.map(r=>r.status)).toEqual(['done','done','skipped']);
    expect(() => add({...request,名称:'新主线',类型:'主线'})).toThrow('只能有一条主线');
  });

  it('允许失败和放弃，拒绝明确未完成的结算，旧证据不改变进度或评级', () => {
    useMisc.setState({tasks:[task]});
    expect(() => change({...win,证据:'你尚未完成取回徽章的任务。'})).toThrow();
    expect(() => change({...win,评级:'S\n<state>'})).toThrow('安全的单行文本');
    change({...progress,证据:'你已成功击败另一名敌人。'},'调查时发现新线索。')();
    expect(useMisc.getState().tasks[0]).toEqual({...task,progress:progress.进度});
    expect(() => change({...ring,完成本环:'true'})).toThrow();
    change({状态:'已失败',评级:'E',证据:'取回徽章的任务已失败。'})();
    expect(useMisc.getState().archivedTasks[0]).toMatchObject({status:'已失败',rating:'E'});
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
    for (const edit of [{分环:[]}, {当前环:2}, {id:'T_2'},
      {...progress,进度:'已取回徽章\npp.B1 += 999'}, {...progress,进度:'set({"1":"覆盖"})'}]) {
      expect(() => change(edit)).toThrow();
    }
    expect(() => plan(s => {delete s.任务.T_1;},'')).toThrow();
    expect(() => plan(s => {s.任务.T_2 = s.任务.T_1;},'')).toThrow();
    expect(() => plan(s => {s.新增任务.length=1;},'')).toThrow();
    const snap = buildQuests('').data as Snapshot, next = structuredClone(snap), notes: string[] = [];
    Object.assign(next.任务.T_1,{奖励:'技能点+5',名称:'夺回矿井'});
    planQuests(snap,next,'',undefined,undefined,notes)();
    expect(notes).toEqual(['T_1 已保留受保护的任务名称','T_1 已保留受保护的任务奖励']);
    expect(useMisc.getState().tasks[0]).toEqual(chain);
    const pending = change(progress);
    useMisc.setState({worldName:'海岛'});
    expect(pending).toThrow();
    expect(useMisc.getState().tasks[0].progress).toBeUndefined();
  });

  it('可一次登记多个任务，禁止越权或伪装职业任务，奖励限幅但不发放', () => {
    for (const edit of [{id:'T_1'},{名称:'[职业]取回徽章'}, {类型:'职业'}, {奖励:123}, {prof:true},
      {证据:'你打算今晚取回徽章。'}, {截止时间:'第1天 09:00'},
      {分环:[{目标:'取回徽章',可选:1}]}, {分环:[{目标:'取回徽章',状态:'done'}]}]) {
      expect(() => add({...request,...edit})).toThrow();
    }
    const extra = {名称:'寻找矿井',描述:'寻找矿井入口',证据:'公会委托你寻找矿井入口。'};
    expect(() => plan(s=>s.新增任务.push({...request,类型:'主线'},{...extra,类型:'主线'}),announcement+extra.证据)).toThrow('只能有一条主线');
    expect(useMisc.getState().tasks).toHaveLength(0);
    const wallet = useItems.getState().currency;
    plan(s=>s.新增任务.push({...request,类型:'主线',奖励:'潜能点+5'},{...extra,奖励:'灵魂钱币+2'},
      {名称:'报到',描述:'完成报到',状态:'已完成',评级:'SSS',分环:[{目标:'登记'}]}),announcement+extra.证据+'登记报到完成。')();
    expect(useMisc.getState().tasks).toMatchObject([{kind:'主线',reward:'潜能点+4'},{kind:'支线',reward:'灵魂钱币+2'}]);
    expect(useMisc.getState().archivedTasks).toMatchObject([{name:'报到',status:'已完成',rating:'SSS',rings:[{status:'done'}]}]);
    expect(useItems.getState().currency).toBe(wallet);
  });

  it.each([
    ['初3 23:50', '初4 00:20', '初4 00:20'],
    ['初三 08:00', '初四 08:00', '初四 08:00'],
    ['雪山·霜月初三日 23:50', '雪山·霜月初４日 00:20', '雪山·霜月初4日 00:20'],
    ['雪山·霜月初三 18:00', '霜月初四 08:00', '霜月初四 08:00'],
    ['正月初三·戌时', '正月初四·卯时', '正月初四·卯时'],
    ['雪山·正月初三 10:00', '初四 08:00', '初四 08:00'],
    ['初三 10:00', '初3 10:01', '初3 10:01'],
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

  it.each([true, false])('月初日期按日序校验，不能倒填、同刻截止或跨世界，宽松=%s', relaxed => {
    useMisc.setState({worldTime:'雪山·正月初四 08:00'});
    withRelaxedMvu(relaxed, () => {
      expect(() => add({...request, 截止时间:'雪山·正月初三 23:00'}))
        .toThrow('T_1截止时间必须晚于开始时间（开始「雪山·正月初四 08:00」，截止「雪山·正月初三 23:00」）');
      for (const end of ['初3 23:00', '初4 08:00', '初四 07:59', '海岛·正月初五 10:00']) {
        expect(() => add({...request, 截止时间:end})).toThrow(/T_1截止时间/);
      }
      expect(() => add({...request, 开始时间:'初三村·初三 08:00', 截止时间:'初四村·初四 10:00'})).toThrow('不能跨世界');
      expect(() => add({...request, 分环:[{目标:task.desc, 截止时间:'初三 23:00'}]})).toThrow(/第1环截止时间/);
    });
    expect(useMisc.getState().tasks).toHaveLength(0);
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

  it('拒绝零时长、跨世界或提前结束，日期时分按上限校正后再核对，改约也检查时限', () => {
    for (const end of ['0分钟','-30分钟','第1天 10:00','第1天 09:61']) {
      expect(() => add({...request,截止时间:end})).toThrow();
    }
    for (const [end,expected] of [['第2天 24:00','第2天 23:00'],['第2天 09:61','第2天 09:59'],['第2天 99:99','第2天 23:59']]) {
      add({...request,截止时间:end})();
      expect(useMisc.getState().tasks[0].endTime).toBe(expected);
      useMisc.setState({tasks:[]});
    }
    useMisc.setState({worldTime:'2024-02-28 08:00'});
    add({...request,截止时间:'2024-02-31 12:00'})();
    expect(useMisc.getState().tasks[0].endTime).toBe('2024-02-29 12:00');
    useMisc.setState({worldTime:'雪山·第1天 10:00',tasks:[]});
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
