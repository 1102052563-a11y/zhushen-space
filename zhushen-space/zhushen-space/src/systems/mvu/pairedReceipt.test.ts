import { afterEach, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { buildQuests, planQuests } from './quests';
import { withRelaxedMvu } from './relaxed';

const initial = useMisc.getState();
afterEach(() => useMisc.setState(initial, true));
const task: MiscTask = {
  id: 'T_13', kind:'主线', name:'渡口核查', desc:'核对船号', worldName:'夜港', status:'进行中',
  penalty:'取消报酬', reward:'300', startTime:'', endTime:'', addedAt:1, mvuChain:true, currentRing:1,
  rings:[
    {idx:1, status:'active',goal:'核对驳船底册并抄录副本'},
    {idx:2, status:'planned',goal:'交予船长并核实真伪'},
    {idx:3, status:'planned',goal:'护送驳船通过外港'},
  ],
};
const story = [
  '「现在怎么办？」','---','> **【📌主线进展｜渡口核查】**','> ',
  '> - **第一环（已完成）：** 已核对驳船底册，在第三页发现错记并抄录副本。',
  '> - **第二环（已完成）：** 已将副本交予船长并用旧船票核实真伪。',
  '> - **当前转向第三环：** 护送驳船通过外港。',
].join('\n');
const progress = '第一环与第二环均已达成，进入第三环：护送驳船通过外港';
const summary = '核对驳船底册并抄录副本，将副本交予船长并以旧船票核实真伪';
function apply(narrative = story, data: Record<string, unknown> = {}, t = task, relaxed = false) {
  useMisc.setState({worldName:'夜港',tasks:[structuredClone(t)], archivedTasks:[]});
  const before = buildQuests('').data, after = structuredClone(before);
  Object.assign((after.任务 as Record<string, object>).T_13, {完成本环:true,进度:progress,本环总结:summary,...data});
  withRelaxedMvu(relaxed, () => planQuests(before, after, narrative)());
  const state = useMisc.getState();
  return state.tasks[0] ?? state.archivedTasks[0];
}
it.each([true,false])('连续验收分别记录证据，保留第三环原文，宽松=%s', relaxed => {
  const result = apply(story,relaxed ? {后续达成:[{序号:2,总结:'原文第二环'}]} : {},task,relaxed);
  expect(result).toMatchObject({currentRing:3,desc:task.rings![2].goal,penalty:task.penalty,status:'进行中'});
  expect(result.rings?.map(r=>r.status)).toEqual(['done','done','active']);
  expect(result.rings?.[0].summary).toContain('第三页');
  expect(result.rings?.[0].summary).not.toContain('船长');
  expect(result.rings?.[1].summary).toContain('旧船票');
});
it('不根据含糊总进度、异名、预告、缺证、跳序、可选环或撤回确认补过第二环', () => {
  for (const no of ['', story.replace('渡口核查','河岸暗线'), story.replace('---','假设'), story.replace('第二环（已完成）','第二环（未完成）'),
    story.replace('第二环（已完成）','第三环（已完成）'), story.replace('当前转向第三环','当前转向第四环'),
    story.replace('已将副本交予船长并用旧船票核实真伪','已完成'), story.replace('已将副本','尚未将副本')]) {
    expect(apply(no).currentRing).toBe(2);
  }
  for (const data of [{进度:'已进入第三环'}, {进度:progress.replace('第三环','第四环')}, {本环总结:'只有第一环相关实绩'},
    {后续达成:[{序号:3}]}, {进度:'如果' + progress}]) expect(apply(story,data).currentRing).toBe(2);
  expect(apply(story,{完成本环:false}).currentRing).toBe(1);
  const optional = structuredClone(task);
  optional.rings![1].optional = true;
  expect(apply(story,{},optional).rings?.[1].status).not.toBe('done');
});

const finalTask: MiscTask = { ...task, currentRing:3, finale:'公开证据洗清北岸船行嫌疑', rings:[
  {idx:1,status:'done',goal:'护送驳船',summary:'护送驳船抵达码头'},
  {idx:2,status:'done',goal:'清点人货',summary:'船长核对舱单无误'},
  {idx:3,status:'active',goal:'锁定调包嫌疑人并封锁码头退路'},
  {idx:4,status:'planned',goal:'核实管事身份并取得收押凭证'},
  {idx:5,status:'planned',goal:'公开证据洗清北岸船行嫌疑'},
] };
const closing = ['沿着驳船尾迹锁定调包嫌疑人，封锁码头退路并抓获铜印管事。',
  '持旧船籍核实管事身份，港卫交出加盖红印的收押凭证。',
  '当众公开证据洗清北岸船行嫌疑，官署宣读清白结案告示。'];
const closure = {完成本环:true, 本环总结:closing[0], 后续达成:[{序号:4,总结:closing[1]}, {序号:5,总结:closing[2]}],
  状态:'已完成',进度:'第三、四、五环均已达成：管事收押，北岸船行嫌疑洗清。'};

it.each([false,true])('连续末环须有明确结案、逐环证据和原终局，保留既有总结和奖励，宽松=%s',relaxed=>{
  const q = apply(closing.join('\n')+'\n候选行动：继续追查上家。',closure,finalTask,relaxed);
  expect(q.status).toBe('已完成');
  expect(q.rings?.map(r=>r.status)).toEqual(Array(5).fill('done'));
  expect(q.rings?.map(r=>r.summary)).toEqual(['护送驳船抵达码头','船长核对舱单无误',...closing]);
  expect(q.penalty).toBe(finalTask.penalty);
  expect(useMisc.getState().archivedTasks).toHaveLength(1);
});
it('后续达成不能替代完整的逐环记录，预告、候选、否定、缺证、跳环、仅宣称终局均不结案',()=>{
  const real = closing.join('\n');
  for (const s of ['',closing.slice(0,2).join(''), closing[0]+closing[2], real.replace(closing[2],'候选行动：'+closing[2]),
    real.replace(closing[2],'如果'+closing[2]),real+'主线尚未完成。']) {
    expect(apply(s,closure,finalTask,true).currentRing).toBe(4);
  }
  for (const patch of [{状态:'进行中'},{进度:'主线已结案'},{进度:'第三、五环均已达成：结案'},
    {后续达成:closure.后续达成.slice(1)}, {后续达成:closure.后续达成.slice().reverse()},
    {后续达成:[{序号:4,总结:closing[0]}, closure.后续达成[1]]}, {下一环:{目标:'继续护航'}}]) {
    expect(apply(real,{...closure,...patch},finalTask,true).currentRing).toBe(4);
  }
  expect(apply(real,closure,{ ...finalTask, finale:'洗清嫌疑后继续护航' }).currentRing).toBe(4);
});
it('原定第三环同时要求洗清嫌疑和交割，澄清后仍需运输，不把交割拆成新环',()=>{
  const t:MiscTask = { ...task, currentRing:2, finale:'洗清嫌疑，护送驳船渡河交割',rings:[
    {idx:1,status:'done',goal:'登记货物'}, {idx:2,status:'active',goal:'追查幕后黑手'},
    {idx:3,status:'planned',goal:'洗清嫌疑，护送驳船渡河交割'}]};
  const q = apply(closing.join(''), {完成本环:true,本环总结:closing[1],后续达成:[{序号:3,总结:closing[2]}],
    进度:'第二环与第三环均已达成，进入末环：护送驳船渡河交割',下一环:{目标:'护送驳船渡河交割'}},t,true);
  expect(q.status).toBe('进行中');
  expect(q.rings?.map(r=>r.status)).toEqual(['done','done','active']);
  expect(q.rings?.[2].goal).toBe(t.finale);
});

it.each([false,true])('终局公告合写两项，按两个原定下标分别记账，宽松=%s', relaxed=>{
  const q:MiscTask = { ...finalTask, currentRing:4, finale:'找到管事，公开证据洗清北岸船行嫌疑', rings:
    finalTask.rings!.map(r=>r.idx===3?{...r,status:'done',summary:closing[0]}:r.idx===4?{...r,status:'active'}:r) };
  const body = [
    closing[1], closing[2], '【公证 · 任务更新】', '- **主线任务：渡口核查（已全部完成 · 已验收）**',
    '  - **第一环（已完成 · 已验收）**：船只靠岸。',
    '  - **第二环（已完成 · 已验收）**：清点人员。',
    '  - **第三环（已完成 · 已验收）**：已锁定目标。',
    '  - **第四环（已完成 · 已验收）**：'+closing[1]+closing[2],
    '- **主线核实状态**：四环目标全部达标，整条主线完结入档。',
  ].join('\n');
  const commit=(story:string,index=4,patch:Record<string,unknown>={})=>{
    useMisc.setState({worldName:'夜港',tasks:[structuredClone(q)],archivedTasks:[]});
    const before=buildQuests('').data, after=structuredClone(before);
    const row=(after.任务 as Record<string,{分环:Record<string,unknown>[]}>).T_13;
    Object.assign(row,{状态:'已完成',完成本环:true,本环总结:closing[1],进度:'四环目标全部达标，主线完结入档；待结奖励未入账。'});
    Object.assign(row.分环[3],{状态:'done',总结:'已核实管事身份并取得凭证'});
    Object.assign(row.分环[4],{状态:'done',总结:closing[2]});
    Object.assign(row.分环[index],patch);
    withRelaxedMvu(relaxed,()=>planQuests(before,after,story)());
  };
  for (const wrong of [body.replace('渡口核查','其他任务'), body.replace('已全部完成','尚未完成'),
    body.replace('整条主线完结入档','仍需护航'),body.replace(closing[2],''),body.replace('第四环','第五环'),
    body.replace(closing[1]+closing[2],closing[1]),'候选行动：'+body]) {
    expect(()=>commit(wrong)).toThrow('只读');
    expect(useMisc.getState().archivedTasks).toHaveLength(0);
  }
  for (const patch of [{总结:closing[1]},{总结:''},{状态:'active'},{目标:'新目标'},{奖励:'点数'},{评级:'S'}]) {
    expect(()=>commit(body,4,patch)).toThrow('只读');
  }
  expect(()=>commit(body,1,{总结:'改写前环'})).toThrow('只读');
  commit(body);
  const state=useMisc.getState(), archived=state.archivedTasks[0];
  expect(state.tasks).toHaveLength(0);
  expect(state.archivedTasks).toHaveLength(1);
  expect(archived.status).toBe('已完成');
  expect(archived.rings?.map(r=>r.goal)).toEqual(q.rings?.map(r=>r.goal));
  expect(archived.rings?.map(r=>r.summary)).toEqual(['护送驳船抵达码头','船长核对舱单无误',...closing]);
});

it.each([true,false])('分项核清时只接受当前主线末两环一致的双重实绩，不按编号改写旧环，宽松=%s', relaxed=>{
  const q:MiscTask = { ...finalTask, currentRing:4, finale:'核实身份，公开证据洗清北岸船行嫌疑', rings:
    finalTask.rings!.map(r=>r.idx===3?{...r,status:'done',summary:closing[0]}:r.idx===4?{...r,status:'active'}:r) };
  const first = '持旧船籍核实管事身份，港卫交出加盖红印的收押凭证。';
  const last = '御史在码头公开证据洗清北岸船行嫌疑，官署宣读清白结案告示。';
  const body = [first,last,'> **【原约任务核清结算】**',
    '> 1. **查明管事身份**：'+first+'——已完成。','> 2. **公开证据洗清嫌疑**：'+last+'——已完成。',
    '> 3. **当前状态**：原约全部主线目标已核清达成。暂不回归。'].join('\n');
  const commit=(story:string,patch:Record<string,unknown>={},other=false)=>{
    useMisc.setState({ worldName:'夜港',tasks:[structuredClone(q),...(other?[{...q,id:'T_14'}]:[])],archivedTasks:[] });
    const before=buildQuests('').data, after=structuredClone(before);
    const row=(after.任务 as Record<string,{分环:Record<string,unknown>[]}>).T_13;
    Object.assign(row,{状态:'已完成',完成本环:true,本环总结:'第四环与第五环均已达成：'+first+last,
      进度:'原约全部主线目标已核清达成：查明管事身份、公开证据洗清嫌疑俱完成；暂留本地。',
      后续达成:[{序号:5,总结:last.slice(5)}],...patch});
    Object.assign(row.分环[3],{状态:'done',总结:first});
    Object.assign(row.分环[4],{状态:'done',总结:last});
    withRelaxedMvu(relaxed,()=>planQuests(before,after,story)());
  };
  for (const patch of [{完成本环:false},{本环总结:'第三环与第四环均已达成：'+first+last},
    {后续达成:[{序号:5,总结:first}]},{后续达成:[{序号:4,总结:last}]},{进度:'等待下一环'}]) {
    expect(()=>commit(body,patch)).toThrow('只读');
  }
  expect(()=>commit(body,{},true)).toThrow('只读');
  for (const bad of [body.replace('——已完成','——待验收'),body.replace(first,''),body.replace(last,''),'候选行动：'+body]) {
    expect(()=>commit(bad)).toThrow('只读');
  }
  commit(body);
  const state = useMisc.getState();
  expect(state.archivedTasks).toHaveLength(1);
  expect(state.archivedTasks[0].rings?.slice(-2)).toMatchObject([{status:'done',summary:first},{status:'done',summary:last}]);
  expect(state.worldName).toBe('夜港');
});
