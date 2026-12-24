import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useVariableMode } from '../../store/variableMode';
import { useItems } from '../../store/itemStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { usePlayer } from '../../store/playerStore';
import { useCharacters } from '../../store/characterStore';
import { runStateTransaction } from '../stateTransaction';
import { previewLocalRepair } from './localRepair';
import { prepareMvuSettlement } from './narrative';

const restores = [useMisc, useNpc, useVariableMode, useItems, useWorldRecord, usePlayer, useCharacters].map(api => {
  const old = api.getState();
  return () => api.setState(old as never, true);
});
beforeEach(() => {
  useMisc.setState({ turnCount: 2, worldTime: '22:15', paradiseTime: '22:15', worldName: '轮回乐园' });
  useVariableMode.setState({ mode: 'mvu' });
  usePlayer.getState().setProfile({ tier: '一阶', location: '轮回乐园·广场' });
  useNpc.getState().upsertNpc('C1', { name: '余霜', npcTag: '契约者', onScene: true });
  useNpc.getState().upsertNpc('C2', { name: '李树', npcTag: '契约者', onScene: true, partyMember: true });
});
afterEach(() => restores.forEach(restore => restore()));

const input = '进入雾海世界';
const time = '雾海世界·苍月14日 07:48';
const proof = '领取巡逻徽章并交付冰晶';
const story = '衍生世界锚定完毕。叶青走进大厅。\n> 任务区域：雾海世界·城镇\n> 任务目标：【主线·第一环：霜羽印记】' + proof;
const ops = [
  { op: 'replace', path: '/世界/时间', value: time },
  { op: 'replace', path: '/世界/地点', value: '雾海世界·大厅' },
  { op: 'replace', path: '/杂项/轮回历', value: time },
  { op: 'insert', path: '/新增任务/-', value: {
    名称: '主线·第一环：霜羽印记', 描述: proof, 类型: '主线', 终局: '上交冰晶开启下一环', 证据: proof,
    奖励: '100乐园币', 开始时间: time, 截止时间: '雾海世界·苍月21日 07:48',
    分环: [{ 目标: '领取巡逻徽章' }, { 目标: '交付冰晶' }],
  } },
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '叶青', 身份: '守卫' } },
];
const code = (list: object[]) => '<UpdateVariable><Analysis>Arrival</Analysis><JSONPatch>' + JSON.stringify(list) +
  '</JSONPatch></UpdateVariable>';
const row = { id: 6, role: 'assistant' as const, content: story,
  mvu: { pending: 'MVU 任务更新失败：乐园或无世界时不可新建任务', code: code(ops), separate: true } };
const attempt = { row, turn: 2, input };
const plan = (prose = story, action = input, list: object[] = ops) => prepareMvuSettlement(prose, { update: code(list) }, action);

it.each(['', '轮回乐园'])('从「%s」直接入场的旧失败楼层可本地预览，主线和土著归属同一世界', worldName => {
  useMisc.setState({ worldName });
  const wallet = useItems.getState().currency;
  expect(prepareMvuSettlement(story + code(ops), {}, input).plan.pending).toBeUndefined();
  const action = previewLocalRepair(attempt);
  expect(action.preview.updates[0]).toContain('雾海世界');
  expect(useWorldRecord.getState().getActive()).toBeUndefined();
  expect(useMisc.getState().tasks).toHaveLength(0);
  const { record } = action.commit(row);
  expect(record.pending).toBeUndefined();
  expect(record.code).toBe(row.mvu.code);
  expect(useMisc.getState()).toMatchObject({ worldName: '雾海世界', worldTier: '一阶', worldTime: time,
    paradiseTime: '22:15', tasks: [{ worldName: '雾海世界', status: '进行中', rings: [{ status: 'active' }, { status: 'planned' }] }] });
  expect(useWorldRecord.getState().getActive()?.name).toBe('雾海世界');
  expect(useNpc.getState().npcs).toMatchObject({ C1: { onScene: false }, C2: { onScene: true },
    C3: { name: '叶青', worldName: '雾海世界', onScene: true } });
  expect(useItems.getState().currency).toEqual(wallet);
  expect(() => previewLocalRepair(attempt)).toThrow('重复');
});
it('传闻、预告、普通行动和不匹配的时间、地点及任务区域不能切换世界', () => {
  useMisc.setState({ worldTime: '00:12', paradiseTime: '00:12' });
  for (const s of [story.replace('锚定完毕', '即将锚定完毕'), story.replace('锚定完毕', '传送失败'),
    story.replace('衍生世界锚定完毕', '「衍生世界锚定完毕」'), story.replace('雾海世界', '异界')])
    expect(plan(s).plan.pending).toContain('不可新建任务');
  expect(plan(story, '看看能否进入雾海世界').plan.pending).toContain('不可新建任务');
  expect(plan(story, input, [ops[0], { ...ops[1], value: '异界·大厅' }, ...ops.slice(2)]).plan.pending).toContain('不可新建任务');
  expect(useMisc.getState().tasks).toHaveLength(0);
});
it('不重放无快照收支，预览过期或后续失败时不能留下半个新世界', () => {
  const paid = { ...row, mvu: { ...row.mvu, code: code([...ops, { op: 'delta', path: '/主角/乐园币', value: 100 }]) } };
  expect(() => previewLocalRepair({ ...attempt, row: paid })).toThrow(/超出档案修复范围/);
  const prepared = plan();
  expect(() => runStateTransaction('模拟事务失败', () => { prepared.apply!(); throw Error('中断'); })).toThrow('中断');
  expect(useWorldRecord.getState().getActive()).toBeUndefined();
  expect(useMisc.getState()).toMatchObject({ worldName: '轮回乐园', tasks: [], worldTime: '22:15' });
  expect(useNpc.getState().npcs.C1.onScene).toBe(true);
  expect(useNpc.getState().npcs.C3).toBeUndefined();
  const action = previewLocalRepair(attempt);
  useMisc.setState({ worldName: '另一处' });
  expect(() => action.commit(row)).toThrow();
  expect(useMisc.getState().tasks).toHaveLength(0);
});
