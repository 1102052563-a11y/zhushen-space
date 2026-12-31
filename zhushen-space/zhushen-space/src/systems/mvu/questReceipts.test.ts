import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { useItems } from '../../store/itemStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import { prepareMvuSettlement } from './narrative';
import { filterQuestReceipts, normalizeRingReceipt } from './questReceipts';

it('仅将有明确相邻验收的剩余分环序号还原，禁止改写已完成的第一环', () => {
  const t = { 类型:'主线', 当前环:2, 分环:['done','active','planned'].map((状态,i)=>({状态,序号:i+1})) };
  const data = {任务:{T_1:t}};
  const ops = Object.entries({进度:'第二环已完成，进入第三环：核验契约', 当前环:3, 完成本环:false, 本环总结:'封存证物已离站',
    '分环/0/状态':'done', '分环/0/总结':'完成封存', '分环/1/状态':'active'}).map(([key,value])=>({op:'replace',path:'/任务/T_1/'+key,value}));
  const fixed = normalizeRingReceipt(ops,data,[]);
  expect(fixed[2]).toMatchObject({value:true});
  expect(fixed[5]).toMatchObject({path:'/任务/T_1/分环/1/总结'});
  expect(fixed[6]).toMatchObject({path:'/任务/T_1/分环/2/状态'});
  for (const bad of ['准备第二环已完成，进入第三环','第二环已完成，进入第四环','第二环尚未完成','等待下一环']) {
    const test = [{...ops[0],value:bad},...ops.slice(1)];
    expect(normalizeRingReceipt(test,data,[])).toEqual(test);
  }
  expect(normalizeRingReceipt(ops,{任务:{T_1:{...t,_锁定:true}}},[])).toEqual(ops);
});

const worldName = '霜钟港';
const main: MiscTask = { id: 'T_1', name: '退潮', worldName, kind: '主线', desc: '找到旧闸',
  status: '进行中', reward: '', penalty: '', startTime: '', endTime: '', addedAt: 101, currentRing: 1, mvuChain: true,
  rings: [{ idx: 1, goal: '找到旧闸', status: 'active' }, { idx: 2, goal: '修复旧闸', status: 'planned' }] };
const hidden = { 名称: '遗失的船铃', 类型: '隐藏', 描述: '交还船铃' };
const side = { 名称: '救助水手', 类型: '支线', 描述: '送去急救箱' };
const restore = [useMisc, useItems, usePlayer, useVariableMode].map(store => {
  const saved = store.getState();
  return () => store.setState(saved as never, true);
});
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ worldName, worldTime: '第1天 08:00', lastWorldSettleAt: 100, turnCount: 4,
    tasks: [main], archivedTasks: [], frozenTasks: [] });
});
afterEach(() => restore.forEach(fn => fn()));

describe('全部分环均可选的支线', () => {
  const task: MiscTask = { ...main, id: 'T_2', kind: '支线', mvuChain: false, name: '信物与换防记录',
    desc: '两条线索独立结算', rings: [
      { idx: 1, optional: true, status: 'active', goal: '收集三份信物', summary: '掌握了线索' },
      { idx: 2, optional: true, status: 'planned', goal: '记录换岗并交给联络人' },
      { idx: 3, optional: true, status: 'planned', goal: '找到联络点' },
    ] };
  const progress = '已亲见换岗，尚未交予联络人，三份信物未得';
  const select = { 进度: progress, '分环/1/状态': 'active' };
  function submit(fields: Record<string, unknown>, relaxed = true) {
    const ops = [{ op: 'replace', path: '/任务/T_1/进度', value: '已经取得通行证' },
      ...Object.entries(fields).map(([key, value]) => ({ op: 'replace', path: '/任务/T_2/' + key, value }))];
    const update = '<UpdateVariable><Analysis>Tasks</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    return prepareMvuSettlement('你记录了换防时间。', { update }, '观察换岗', [], { separate: true, relaxed });
  }
  it('支线切换当前线索时保留主线进度、旧摘要和未完成状态，重复提交不会推进', () => {
    useMisc.setState({ tasks: [main, task] });
    const result = submit(select);
    expect(result.issues).toBeUndefined();
    expect(result.plan.pending).toBeUndefined();
    expect(useMisc.getState().tasks).toEqual([main, task]);
    result.apply!();
    expect(useMisc.getState().tasks).toMatchObject([{ progress: '已经取得通行证', currentRing: 1 },
      { currentRing: 2, progress, desc: task.desc, rings: [
        { status: 'planned', summary: '掌握了线索' }, { status: 'active' }, { status: 'planned' }] }]);
    const saved = structuredClone(useMisc.getState().tasks);
    submit(select).apply!();
    expect(useMisc.getState().tasks).toEqual(saved);
    expect(useMisc.getState().archivedTasks).toEqual([]);
  });
  it('明确验收本环时仍走原交接流程', () => {
    useMisc.setState({ tasks: [main, task] });
    const result = submit({ ...select, 进度: '已收齐信物，开始记录换岗', 完成本环: true });
    result.apply!();
    expect(useMisc.getState().tasks[1].rings?.map(r => r.status)).toEqual(['done', 'active', 'planned']);
  });
  it('没有进度、越权改目标、跨必选环、重开已完环、同时激活多环和严格校验仍受保护', () => {
    const invalid: [MiscTask, Record<string, unknown>, boolean][] = [
      [task, { '分环/1/状态': 'active' }, true],
      [task, { ...select, '分环/1/目标': '换目标' }, true],
      [task, { ...select, '分环/2/状态': 'active' }, true],
      [task, select, false],
      [{ ...task, locked: true }, select, true],
      [{ ...task, prof: true }, select, true],
      [{ ...task, kind: '主线' }, select, true],
      [{ ...task, rings: task.rings!.map(r => ({ ...r, optional: r.idx !== 1 })) }, select, true],
      [{ ...task, rings: task.rings!.map(r => r.idx === 2 ? { ...r, status: 'done' } : r) }, select, true],
    ];
    for (const [before, fields, relaxed] of invalid) {
      useMisc.setState({ tasks: [main, before] });
      const result = submit(fields, relaxed);
      expect(result.issues?.[0]?.code).toBe('MVU-500');
      expect(useMisc.getState().tasks).toEqual([main, before]);
    }
  });
});

describe.each(['严格', '宽松', '原生'])('%s模式接取', mode => {
  it('仅进度漏写验收时，实名公告与下一环原定目标相符才补写', () => {
    const receipt = '**主线《退潮》第1环已完成**：潜水员从水底找到旧闸。**第2环已开启**：修复旧闸。';
    const submit = (story: string, progress = '找到了水下的旧闸') => prepareMvuSettlement(story, {
      update: '<UpdateVariable><Analysis>Progress</Analysis><JSONPatch>' + JSON.stringify([
        { op: 'replace', path: '/任务/T_1/进度', value: progress },
      ]) + '</JSONPatch></UpdateVariable>',
    }, '潜入水中寻找旧闸', [], { separate: true, native: mode === '原生', strict: mode === '严格', relaxed: mode === '宽松' });
    for (const line of ['示例：' + receipt, receipt.replace('退潮', '涨潮'), receipt.replace('第2', '第3'),
      receipt.replace('修复旧闸', '离开港口'), receipt.replace('潜水员', '未能验收，潜水员')]) {
      const rejected = submit(line);
      expect(rejected.plan.pending).toBeUndefined();
      rejected.apply!();
      expect(useMisc.getState().tasks[0].currentRing).toBe(1);
    }
    const result = submit(receipt, '已在桥下标定闸门');
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks[0].currentRing).toBe(2);
  });

  function prepare(input: string, story: string, tasks: {名称: string}[]) {
    const ops = [
      { op: 'replace', path: '/任务/T_1/完成本环', value: true },
      { op: 'replace', path: '/任务/T_1/本环总结', value: '旧闸就在水下' },
      ...tasks.map(value => ({ op: 'insert', path: '/任务/' + value.名称, value })),
    ];
    const update = '<UpdateVariable><Analysis>Quests</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    return prepareMvuSettlement('你在水下找到了旧闸。' + story, { update }, input, [],
      { separate: true, native: mode === '原生', strict: mode === '严格', relaxed: mode === '宽松' });
  }
  it('拒绝隐藏委托不挡主线与已接取的另一条支线', () => {
    const result = prepare('拒绝遗失的船铃，接下救助水手。', '你拒绝了隐藏任务《遗失的船铃》，接受了支线任务《救助水手》。', [hidden, side]);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks).toMatchObject([{ id: 'T_1', currentRing: 2 }, { name: side.名称 }]);
    expect([result.repairs, result.receipt?.checks].flat().join()).toContain('未接取');
  });
  it('同一任务后来明确接受，以最后的选择为准', () => {
    const result = prepare('先拒绝遗失的船铃，随后改口接下遗失的船铃。', '你拒绝了《遗失的船铃》。最终你正式接受了隐藏任务《遗失的船铃》。', [hidden]);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks[1]).toMatchObject({ name: hidden.名称, kind: '支线', hiddenQuest: true });
  });
  it('询问未同意接取依然由原行动边界拦截', () => {
    const result = prepare('我只问任务内容，不接取。', '水手提起了船铃。', [hidden]);
    expect([result.plan.pending, result.issues?.map(issue => issue.reason)].flat().join()).toContain('未同意接取');
    expect(useMisc.getState().tasks).toEqual([main]);
  });
});

it.each([
  ['我拒绝这份委托，转身离开。', '你离开了钟楼。', '进行中'],
  ['阅读告示。', '是否接受隐藏任务《遗失的船铃》？', '进行中'],
  ['阅读告示。', '隐藏任务《遗失的船铃》，尚未接取。', '进行中'],
  ['阅读告示。', '水手在找人帮忙。', '待接取'],
])('明确未接取时不新增，原任务与强制目标不动，%s %s %s', (input, story, status) => {
  const candidate = { ...hidden, 状态: status };
  const mandatory = { ...candidate, 类型: '主线' };
  const before = { 任务: { T_1: hidden } };
  const next = { 任务: { ...before.任务, T_2: candidate }, 新增任务: [candidate, mandatory] };
  const repairs: string[] = [];
  filterQuestReceipts(before, next, input, story, repairs);
  expect(next).toEqual({ 任务: before.任务, 新增任务: [mandatory] });
  if (!story.includes(hidden.名称)) expect(repairs.join()).not.toContain(hidden.名称);
});

it('标题中的拒绝及其他委托的决定不会阻止当前任务登记', () => {
  const next = { 新增任务: [hidden, { ...side, 名称: '拒绝招募' }] };
  filterQuestReceipts({}, next, '', '你拒绝了酒馆的生意。已接取《拒绝招募》。', []);
  expect(next.新增任务).toHaveLength(2);
});
