import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskCard } from '../../components/MiscPanel';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { settlementTasks } from '../presetSettlement';
import { applyNativeWorld } from './nativeWorld';
import { parseMvuReply } from './protocol';
import { buildQuests, planQuests } from './quests';
import { withRelaxedMvu } from './relaxed';

const original = useMisc.getState();
const world = '潮汐城';
const main = { 类型: '主线', 名称: '失踪的巡船', 描述: '找到巡船并带回船员', 终局: '全员归港',
  分环: [{ 目标: '获取出港登记' }, { 目标: '按航线找到巡船' }, { 目标: '带回船员' }, { 目标: '追回货物', 可选: true }] };
const flat: MiscTask = { id: 'T_1', worldName: world, kind: '主线', name: main.名称, desc: main.描述,
  startTime: '', endTime: '', reward: '银币三枚', penalty: '', status: '进行中', addedAt: 11 };
const first: MiscTask = { ...flat, currentRing: 1, rings: [{ idx: 1, status: 'active', goal: '找回登记簿' }] };
const state = useMisc.getState;
const snapshot = () => buildQuests('').data;
const current = () => state().tasks[0];
type Row = Record<string, unknown>;
beforeEach(() => useMisc.setState({ worldName: world, worldTime: '第1日 09:00', lastWorldSettleAt: 10,
  tasks: [], archivedTasks: [], frozenTasks: [] }));
afterEach(() => useMisc.setState(original, true));

describe.each(['严格','宽松','原生'])('MVU %s任务交接', mode => {
  function commit(patch: Row, additions: Row[] = [], before = snapshot()) {
    const ops = [...Object.entries(patch).map(([key, value]) => ({ op: 'replace', path: '/任务/T_1/' + key, value })),
      ...additions.map(value => ({ op: 'insert', path: '/任务/' + value.名称, value }))];
    const after = parseMvuReply('交接。<UpdateVariable><Analysis>Tasks</Analysis><JSONPatch>' +
      JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', before);
    if (mode === '原生') return applyNativeWorld(before, after);
    withRelaxedMvu(mode === '宽松', () => planQuests(before, after, '')());
  }
  it('已规划的中间环和末环同时回显完成摘要，各只验收一次并保留顶层总结', () => {
    commit({}, [{ ...main, 分环: main.分环.slice(0, 3) }]);
    commit({ 完成本环:true, 本环总结:'已拿到出港登记' });
    commit({ '分环/1/状态':'done', '分环/1/总结':'已找到巡船', 完成本环:true, 本环总结:'已按航线找到巡船和全体船员',
      进度:'第二环已完成，进入第三环：带回船员' });
    expect(current().currentRing).toBe(3);
    const 末环 = { 完成本环:true, 本环总结:'末环达成，三名船员已全部回到港口', 进度:'三环全部验收通过，主线终局达成',
      状态:'已完成', '分环/2/状态':'done', '分环/2/总结':'三名船员均已回港' };
    if (mode === '严格') {
      for (const override of [{ '分环/2/评级':'S' }, { '分环/1/总结':'事后改写' }, { '分环/2/奖励':'额外收益' },
        { '分环/2/目标':'新目标' }, { 完成本环:false }, { '分环/2/状态':'skipped' }]) {
        expect(() => commit({ ...末环, ...override })).toThrow('只读');
        expect(current().currentRing).toBe(3);
      }
    }
    commit(末环);
    expect(state().tasks).toHaveLength(0);
    expect(state().archivedTasks).toHaveLength(1);
    expect(state().archivedTasks[0]).toMatchObject({status:'已完成', rings:[
      {status:'done', summary:'已拿到出港登记'}, {status:'done', summary:'已按航线找到巡船和全体船员'},
      {status:'done', summary:末环.本环总结},
    ]});
  });
  it('交接中的时限只写入新环，重复的已完成和摘要只验收一次', () => {
    const worldName = '亚人世界', endTime = '亚人世界·第5日 17:30';
    useMisc.setState({ worldName, worldTime: '亚人世界·第2日 07:17', tasks: [{ ...first, worldName, endTime }] });
    const 下一环 = { 目标: '沿北侧排水渠核实逃亡路线', 提示: '北线检查站已开始拦截核查',
      奖励: '于世界结算时按评级统一核算发放', 惩罚: '超时则判定主线失败', 时限: '亚人世界·第3日 17:30' };
    const 本环总结 = '已抵达封锁区外围，核实警力联合布控和目标逃亡方向';
    const 进度 = '第一环已完成，进入第二环：追踪核实目标最新落脚区域';
    commit({ 完成本环: true, 本环总结, 进度, 下一环, '分环/0/状态': '已完成', '分环/0/总结': '确认逃亡方向' });
    expect(current()).toMatchObject({ currentRing: 2, progress: 进度, endTime, desc: 下一环.目标, rings: [
      { idx: 1, status: 'done', summary: 本环总结, goal: first.rings![0].goal },
      { idx: 2, status: 'active', goal: 下一环.目标, hint: 下一环.提示, reward: 下一环.奖励,
        penalty: 下一环.惩罚, endTime: 下一环.时限 },
    ] });
    expect((snapshot().任务 as Row).T_1).toMatchObject({ 当前环: 2, 下一环: null,
      分环: [{ 状态: 'done' }, { 状态: 'active', 截止时间: 下一环.时限 }] });
  });
  it('下一环的相对时限沿用原截止时间校验，冲突、倒挂、越权均不落库', () => {
    useMisc.setState({ worldTime: world + '·第1日 09:00', tasks: [first] });
    const handoff = (fields: Row) => commit({ 完成本环: true, 下一环: { 目标: '追索巡船', ...fields } });
    for (const invalid of [{ 时限: '3小时', 截止时间: '1小时' }, { 时限: '0分钟' }, { 时限: '第1日 08:00' },
      { 时限: '外港·第2日 09:00' }, { 时限: 90 }, { 时限: '45分钟', 强制完成: true }]) {
      expect(() => handoff(invalid)).toThrow();
      expect(current()).toEqual(first);
    }
    handoff({ 时限: '45分钟', 截止时间: '45分钟' });
    expect(current().rings?.[1].endTime).toBe(world + '·第1日 09:45');
  });
  if (mode !== '原生') it('重复验收不能顺手改写首环的目标或截止时间', () => {
    useMisc.setState({ tasks: [first] });
    for (const field of ['目标', '截止时间']) {
      expect(() => commit({ 完成本环: true, 下一环: { 目标: '追索巡船', 时限: '1小时' },
        '分环/0/状态': '已完成', ['分环/0/' + field]: '第2日 07:00' })).toThrow('只读');
      expect(current()).toEqual(first);
    }
  });
  if (mode !== '严格') it('同时追加分环和提交下一环时合并缺项，两个不同期限不得互相覆盖', () => {
    useMisc.setState({ tasks: [first] });
    const 目标 = '追索巡船', 下一环 = { 目标, 提示: '寻找引航员', 时限: '第2日 17:30' };
    const before = snapshot(), after = structuredClone(before);
    const row = (after.任务 as Record<string, Row>).T_1;
    Object.assign(row, { 完成本环: true, 下一环 });
    const extra: Row = { 目标, 奖励: '银币', 截止时间: '第2日 13:00' };
    (row.分环 as Row[]).push(extra);
    const apply = () => mode === '原生' ? applyNativeWorld(before, after) :
      withRelaxedMvu(true, () => planQuests(before, after, '')());
    expect(apply).toThrow('截止时间不一致');
    expect(current()).toEqual(first);
    delete extra.截止时间;
    apply();
    expect(current().rings).toMatchObject([{ status: 'done' },
      { status: 'active', goal: 目标, reward: extra.奖励, hint: 下一环.提示, endTime: 下一环.时限 }]);
  });
  it.each([false, true])('必选环全清后由玩家决定是否接受额外目标，继续=%s', accept => {
    commit({}, [{ ...main, 分环: [main.分环[0], main.分环[3]] }]);
    commit({ 完成本环: true });
    expect(current().currentRing).toBeUndefined();
    expect(current().rings?.map(r => r.status)).toEqual(['done', 'planned']);
    expect((snapshot().任务 as Row).T_1).toMatchObject({ 当前环: 0, 接取可选环: false });
    expect(renderToStaticMarkup(createElement(TaskCard, { t: current(), main: true }))).toContain('见好就收');
    expect(settlementTasks(state())?.summary).toContain('完成主线：1 条');
    commit({ 完成本环: true, 后续达成: [{ 序号: 2 }], 进度: '查看额外委托，尚未接取' });
    expect(current().rings?.[1].status).toBe('planned');
    if (accept) {
      commit({ 接取可选环: true, 完成本环: true, 进度: '已明确接受可选委托' });
      expect(current()).toMatchObject({ currentRing: 2, rings: [{ status: 'done' }, { status: 'active' }] });
      expect((snapshot().任务 as Row).T_1).not.toHaveProperty('接取可选环');
      commit({ 完成本环: true, 状态: '已完成' });
    } else commit({ 状态: '已完成' });
    expect(state().tasks).toHaveLength(0);
    expect(state().archivedTasks[0].rings?.map(r => r.status)).toEqual(['done', accept ? 'done' : 'skipped']);
  });
  it('旧档已有可选环进行中时可照常交接', () => {
    useMisc.setState({ tasks: [{ ...first, currentRing: 2, rings: [
      { idx: 1, goal: '登记', status: 'done' }, { idx: 2, goal: '追索', status: 'active', optional: true }] }] });
    commit({ 完成本环: true, 状态: '已完成' });
    expect(state().archivedTasks[0].rings?.map(r => r.status)).toEqual(['done', 'done']);
  });
  if (mode === '宽松') it.each([main.分环[1].目标, '沿登记簿航线追查失联巡船'])('同一交接重复写完成、激活、下一环和新支线提示：%s', 目标 => {
    commit({}, [main]);
    const handoff = { 完成本环: true, 本环总结: '船务员已签认登记簿', 进度: '第一环已完成，进入第二环',
      下一环: { 目标, 提示: '按新航线出发' }, '分环/0/状态': 'completed',
      '分环/0/总结': '已签认', '分环/1/状态': 'active' };
    expect(() => commit({ ...handoff, '分环/1/目标': '替换原定目标' })).toThrow('只读');
    expect(() => commit({ ...handoff, '分环/2/状态': 'active' })).toThrow('只读');
    const side = { 名称: '三夜日志', 类型: '支线', 描述: '抢救日志', 提示: '用副本比对时刻' };
    commit(handoff, [{ ...side, 分环: [{ 目标: '交付日志', 提示: '对照熄灯次序' }] },
      { ...side, 名称: '旧时钟', 分环: [{ 目标: '校时' }] }]);
    expect(state().tasks).toMatchObject([
      { currentRing: 2, rings: [{ status: 'done', summary: handoff.本环总结 },
        { status: 'active', goal: main.分环[1].目标 }, { status: 'planned' }, { status: 'planned' }] },
      { name: '三夜日志', rings: [{ hint: '对照熄灯次序' }] },
      { name: '旧时钟', rings: [{ hint: side.提示 }] },
    ]);
  });
  it('同一编号按验收结果推进，普通进度不换环，不能提前归档或跳必选环', () => {
    commit({}, [main]);
    expect(current()).toMatchObject({ id: 'T_1', mvuChain: true, currentRing: 1 });
    commit({ 进度: '只拿到半页出港登记' });
    expect(current().currentRing).toBe(1);
    commit({ 后续达成: [{ 序号: 3 }] });
    expect(current().rings?.[2].status).toBe('planned');
    commit({ 状态: '已完成', 完成本环: true, 本环总结: '登记齐全', 后续达成: [{ 序号: 3 }] });
    expect(state().archivedTasks).toHaveLength(0);
    expect(current()).toMatchObject({ id: 'T_1', status: '进行中', currentRing: 2, rings: [
      { status: 'done', summary: '登记齐全' }, { status: 'active' }, { status: 'planned' }, { status: 'planned' }] });
    commit({ 完成本环: true, 本环总结: '巡船停在北岸' });
    expect(current().currentRing).toBe(3);
    commit({ 状态: '已完成', 本环总结: '全员已到港' });
    expect(state().tasks).toHaveLength(0);
    expect(state().archivedTasks[0].rings?.map(r => r.status)).toEqual(['done','done','done','skipped']);
  });
  it('交接文字须有相邻环号和本轮成果，示例、预告、未通过均不能推进', () => {
    commit({}, [main]);
    for (const 进度 of ['第一环已完成，进入第二环', '示例：第一环验收通过，进入第二环', '第一环验收通过，进入第三环',
      '第一环尚未完成，进入第二环', '预计第一环验收通过，进入第二环']) {
      commit({ 进度 });
      expect(current().currentRing).toBe(1);
    }
    commit({ 进度: '第一环已完成，进入第二环', 本环总结: '已完成，出港登记已盖章' });
    expect(current().currentRing).toBe(2);
    commit({ 进度: '第二环验收通过，进入第三环' });
    expect(current().currentRing).toBe(3);
  });
  it('无环旧档仅公布目标时保留首环，验收后推进到第二环，读档重算不重复推进', () => {
    useMisc.setState({ tasks: [flat] });
    commit({ 下一环: { 目标: '清点登岸人数', 序号: 2 } });
    expect(current()).toMatchObject({ id: flat.id, currentRing: 1, rings: [
      { goal: flat.desc, status: 'active' }, { goal: '清点登岸人数', status: 'planned' }] });
    const before = snapshot();
    commit({ 完成本环: true });
    const replay = () => commit({ 完成本环: true }, [], before);
    if (mode === '原生') replay();
    else expect(replay).toThrow();
    expect(current()).toMatchObject({ currentRing: 2, rings: [{status:'done'}, {status:'active'}] });
  });
  it('公开末环明确待续时只计阶段成果，隔轮追加不划掉刚公开的目标', () => {
    useMisc.setState({ tasks: [first] });
    commit({ 完成本环: true, 进度: '登记簿已验收，等待下一环', 本环总结: '拿回登记簿', 状态: '已完成' });
    expect(current()).toMatchObject({ awaitingNextRing: true, status: '进行中' });
    expect(settlementTasks(state())?.summary).toContain('完成主线：0 条');
    expect((snapshot().任务 as Row).T_1).toMatchObject({ 下一环: null, _待续: true });
    commit({ 下一环: { 目标: '清点登岸人数' } });
    expect(current()).toMatchObject({ currentRing: 2, awaitingNextRing: false,
      rings: [{ status: 'done', summary: '拿回登记簿' }, { status: 'active', goal: '清点登岸人数' }] });
    commit({ 状态: '已完成' });
    expect(settlementTasks(state())?.summary).toContain('完成主线：1 条');
  });
  it('隐藏任务独立登记并按支线计数，同一旅程不重复触发', () => {
    const hidden = { 类型: '隐藏任务', 名称: '遗失的船铃', 描述: '交还船铃' };
    commit({}, [hidden]);
    expect(current()).toMatchObject({ kind: '支线', hiddenQuest: true });
    expect((snapshot().任务 as Row).T_1).toMatchObject({ 类型: '隐藏' });
    const duplicate = () => commit({}, [{ ...hidden, 类型: '隐藏' }]);
    if (mode === '严格') expect(duplicate).toThrow('重复');
    else duplicate();
    expect(state().tasks).toHaveLength(1);
    commit({ 状态: '隐藏任务已完成' });
    if (mode === '严格') expect(duplicate).toThrow('重复');
    else duplicate();
    expect(state().tasks).toHaveLength(0);
    expect(settlementTasks(state())?.summary).toContain('完成支线/隐藏：1 条');
    useMisc.setState({ lastWorldSettleAt: state().archivedTasks[0].settledAt + 1 });
    duplicate();
    expect(current()).toMatchObject({ kind: '支线', hiddenQuest: true });
  });
});

describe('一次终局验收覆盖尚未登记的连续必选环', () => {
  const task: MiscTask = { ...first, mvuChain: true, rings: [
    { idx: 1, status: 'active', goal: '找回登记簿原本' },
    { idx: 2, status: 'planned', goal: '顺流追查巡船' },
    { idx: 3, status: 'planned', goal: '护送船员回港' },
  ] };
  const story = '找回登记簿原本，顺流追查巡船，在东岸找到船体。护送船员回港，全体人员点名交接。主线任务（核心目标已完成并当众验讫）。';
  const reports = [{ 序号: 2, 总结: '在东岸找到船体，按登记核实' }, { 序号: 3, 总结: '全体人员点名交接，安全抵港' }];
  function submit(content = story, receipts = reports, edit?: (r: Row[]) => void) {
    useMisc.setState({ tasks: [structuredClone(task)], archivedTasks: [] });
    const before = snapshot(), after = structuredClone(before);
    const rec = (after.任务 as Record<string,Row>).T_1;
    Object.assign(rec, { 完成本环: true, 状态: '已完成', 本环总结: '已经找回登记簿原本', 后续达成: receipts });
    const list = rec.分环 as Row[];
    list.forEach((r,i) => Object.assign(r, { 状态: '已完成', 总结: ['找回登记簿原本','在东岸找到船体','全体人员点名交接'][i] }));
    edit?.(list);
    withRelaxedMvu(true, () => planQuests(before, after, content))?.();
  }
  it('按原目标归档一次，保留顶层每环总结和原奖励', () => {
    submit();
    expect(state().tasks).toHaveLength(0);
    expect(state().archivedTasks).toHaveLength(1);
    const done = state().archivedTasks[0];
    expect(done.reward).toBe(task.reward);
    expect(done.rings?.map(r => r.summary)).toEqual(['已经找回登记簿原本', ...reports.map(r=>r.总结)]);
    expect(done.rings?.map(r => r.goal)).toEqual(task.rings?.map(r=>r.goal));
  });
  it('目标、可选标志、奖励仍只读，少环、跳环、计划或否定不兑现终局', () => {
    for (const field of [{目标:'别的事'},{可选:true},{奖励:'1000'}]) {
      expect(()=>submit(story, reports, list => Object.assign(list[2],field))).toThrow();
    }
    for (const [body,list] of [[story, reports.slice(1)], [story, reports.slice().reverse()],
      [story.replace('已完成','尚未完成'), reports], ['示例：'+story, reports], ['',reports]] as const) {
      try { submit(body,list); } catch { /* 结构冲突允许拒绝整组 */ }
      expect(state().archivedTasks).toHaveLength(0);
    }
  });
});
