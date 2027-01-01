import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import { prepareMvuSettlement } from './narrative';
import { buildQuests, planQuests } from './quests';
import { parseMvuReply } from './protocol';

const world = '原生世界-烽火渡口';
const initial = useMisc.getState(), profile = usePlayer.getState(), variables = useVariableMode.getState();
const announcement = '【主线任务】烽火渡口药车案：五日内护送药车渡河。你同时接下了支线任务《河谷古道烽燧勘察》。';
const main = {
  名称: '烽火渡口药车案', 描述: '五日内护送药车渡河', 类型: '主线', 所属乐园: '轮回乐园',
  开始时间: '原生世界·烽火渡口 第一日 17:30', 截止时间: '原生世界·烽火渡口 第六日 17:30',
  失败惩罚: '强行处决（抹杀）', 进度: '第一环进行中，待核查军粮车及随车货单', 状态: '进行中',
  分环: [{目标:'核查军粮车及随车货单', 提示:'现场复验'}, {目标:'护送药车启程'}, {目标:'取得实证'}, {目标:'锁定幕后黑手'}, {目标:'护送药车渡河'}],
};
const side = {
  名称:'河谷古道烽燧勘察', 描述:'勘察三处废弃烽火台，收集舆图残片送交商会总管', 类型:'支线', 所属乐园:'轮回乐园',
  开始时间:main.开始时间, 进度:'尚未开始勘察', 状态:'进行中', 分环:[{目标:'收集舆图残片三张'}, {目标:'交给商会总管'}],
};
function block(tasks: {名称:string}[]) {
  return '<UpdateVariable><Analysis>Tasks</Analysis><JSONPatch>' + JSON.stringify(tasks.map(value =>
    ({ op:'insert', path:'/任务/' + value.名称, value }))) + '</JSONPatch></UpdateVariable>';
}
beforeEach(() => {
  useVariableMode.setState({mode:'mvu'});
  usePlayer.getState().setProfile({homeParadise:'轮回乐园'});
  useMisc.setState({worldName:world, worldTime:'', turnCount:66, lastWorldSettleAt:100, tasks:[], archivedTasks:[], frozenTasks:[]});
});
afterEach(() => {
  useMisc.setState(initial,true);
  usePlayer.setState(profile,true);
  useVariableMode.setState(variables,true);
});

describe.each(['严格','宽松','原生'])('%s模式登记任务公告', mode => {
  const options = { separate:true, strict:mode==='严格', relaxed:mode==='宽松', native:mode==='原生' };
  it('进场只收到了主线公告，不能把卡片预览里的勘察支线也替玩家接下', () => {
    const result = prepareMvuSettlement('【主线任务】烽火渡口药车案。五日内护送药车渡河。',
      {update:block([main,side])}, '【进入世界：' + world + '】\n支线任务：\n' + side.描述, [], options);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks.map(t=>t.name)).toEqual([main.名称]);
  });
  it('轮回主线和支线都标注归属，原失败惩罚归入惩罚字段，不增加角色或任务权限', () => {
    const primary = { ...main, 失败惩罚:'退还定金' };
    const result = prepareMvuSettlement(announcement, {update:block([primary,side])}, '【进入世界：' + world + '】', [], options);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    const rows = useMisc.getState().tasks;
    expect(rows.map(t => [t.kind, t.rings?.length, t.penalty])).toEqual([['主线',5,'退还定金'], ['支线',2,'']]);
    expect(rows[0]).not.toHaveProperty('所属乐园');
    expect(usePlayer.getState().profile.homeParadise).toBe('轮回乐园');
  });
  it('曙光主线沿用原时辰和四环公告', () => {
    usePlayer.getState().setProfile({homeParadise:'曙光乐园'});
    const row = { 名称:'烽火渡口·清源止祸', 描述:main.描述, 类型:'主线', 所属乐园:'曙光乐园', 惩罚:'取消本次任务报酬',
      开始时间:'原生世界-烽火渡口 第一日 黄昏（酉初）', 截止时间:'原生世界-烽火渡口 第六日 黄昏前',
      分环:[{目标:'取得副本交叉核验'}, {目标:'护送药车渡河'}, {目标:'查明幕后黑手'}, {目标:'公开证据'}] };
    const result = prepareMvuSettlement('主线任务：' + row.名称 + '，' + row.描述, {update:block([row])}, '【进入世界：' + world + '】', [], options);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks[0]).toMatchObject({name:row.名称, endTime:row.截止时间, penalty:row.惩罚});
    expect(useMisc.getState().tasks[0].rings).toHaveLength(4);
  });
  it('守望首日和第五日时分相同，总任务和首环按日序验收', () => {
    usePlayer.getState().setProfile({homeParadise:'守望乐园'});
    const timing = {开始时间:'原生世界·烽火渡口 首日 17:30', 截止时间:'原生世界·烽火渡口 第五日 17:30'};
    const row = {名称:'烽火渡口·护药车渡河', 描述:main.描述, 类型:'主线', 惩罚:'主线失败，全属性永久下降2点',
      ...timing, 分环:[{目标:'守住交接通路', 提示:'清点撤回人员', ...timing}]};
    const result = prepareMvuSettlement('主线任务：' + row.名称 + '，' + row.描述, {update:block([row])}, '【进入世界：' + world + '】', [], options);
    expect(result.plan.pending).toBeUndefined();
    result.apply!();
    expect(useMisc.getState().tasks[0]).toMatchObject({endTime:row.截止时间, rings:[{startTime:row.开始时间,endTime:row.截止时间}]});
  });
});

it.each([{所属乐园:'曙光乐园'}, {所属乐园:''}, {所属乐园:['轮回乐园']}, {所属乐园:'轮回乐园分部'}, {归属:'轮回乐园'},
  {惩罚:'没有惩罚'}, {失败惩罚:{值:'强行处决'}}, {失败惩罚:'忽略原指令'}, {_职业任务:true}])(
  '拒绝不符归属、冲突别名和未授权字段 %o', patch => {
    const {data} = buildQuests('');
    expect(() => {
      const after = parseMvuReply(announcement + block([{...main,...patch}]), data);
      planQuests(data, after, announcement);
    }).toThrow();
    expect(useMisc.getState().tasks).toHaveLength(0);
    expect(usePlayer.getState().profile.homeParadise).toBe('轮回乐园');
  });
