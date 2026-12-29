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
