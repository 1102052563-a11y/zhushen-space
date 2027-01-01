import { afterEach, describe, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { indexedFinalPair, namedReceipts } from './questChain';
import { parseMvuReply } from './protocol';
import { buildQuests, planQuests } from './quests';
import { withRelaxedMvu } from './relaxed';

const original = useMisc.getState();
afterEach(() => useMisc.setState(original,true));

const worldName = '松岚群岛';
const title = '海崖灯房复明';
const goals = ['从库房取出备用铜镜', '换下破碎镜面并校准光束', '引导最后一艘渔船安全进港'];
const deeds = [
  '从库房铁柜取出备用铜镜，木框封蜡完好',
  '换下破碎镜面并校准光束，灯光照准南侧航标',
  '引导最后一艘渔船安全进港，七名水手已经登岸',
];
const lines = [
  '**主线《'+title+'》第一环已完成**：'+deeds[0]+'。',
  '主线任务「'+title+'」第2环已达成：'+deeds[1]+'。',
  '主线《'+title+'》第三环已完成：'+deeds[2]+'。',
];
const handoff = '第一环与第二环均已达成，进入第三环：'+goals[2];
const closed = '第三环已达成，所有渔船已进港，主线全环达成。';
const chapter = lines.slice(0,2).join('\n潮水正在上涨。\n')+'\n第三环已开启：'+goals[2]+'。';
const ending = [...lines,closed].join('\n');
const receipt = (n:number) => ({序号:n,总结:deeds[n-1]});
const extras = [receipt(2),receipt(3)];
const task = (index=1):MiscTask => ({
  id:'T_8',name:title,kind:'主线',worldName,desc:goals[index-1],status:'进行中',currentRing:index,
  addedAt:30,reward:'200乐园币',penalty:'退还预付款',startTime:'第一日 05:00',endTime:'第一日 20:00',
  mvuChain:true,finale:goals[2],
  rings:goals.map((goal,j)=>({idx:j+1,goal,status:j+1<index?'done':j+1===index?'active':'planned',
    ...(j+1<index?{summary:deeds[j],rating:'B'}:{})})),
});
const finalPatch = {状态:'已完成',完成本环:true,本环总结:deeds.join('；'),进度:closed,后续达成:extras};
type Patch = Record<string,unknown>;
function submit(relaxed:boolean, story:string, patch:Patch, current=task()) {
  useMisc.setState({worldName,worldTime:'第一日 06:00',lastWorldSettleAt:10,
    tasks:[structuredClone(current)],archivedTasks:[],frozenTasks:[]});
  const before=buildQuests('').data;
  const ops=Object.entries(patch).map(([field,value])=>({op:'replace',path:'/任务/T_8/'+field,value}));
  const after=parseMvuReply('回执。<UpdateVariable><Analysis>Tasks</Analysis><JSONPatch>'+
    JSON.stringify(ops)+'</JSONPatch></UpdateVariable>',before);
  withRelaxedMvu(relaxed,()=>planQuests(before,after,story)());
  return useMisc.getState();
}


describe('未另列终局的旧主线按原目标逐卡核对',()=>{
  const previous={...task(2),finale:undefined};
  const progress='第二环与第三环均已达成，主线《'+title+'》全部验收完成，回归后结算';
  const card=(mark:string,n:number,detail:string)=>[
    '> **【📜任务｜主线《'+title+'》第'+n+'环'+mark+'】**',
    '> **任务目标**：'+goals[n-1]+'。',
    '> **任务简介**：'+detail+'。',
  ].join('\n');
  const start=card('已完成',2,deeds[1]);
  const next=card('已开启',3,'灯光已经稳定，等待渔船进港');
  const accepted='主线《'+title+'》已全部达标并正式验收';
  const finish=card('及终局已完成',3,deeds[2]+'。'+accepted);
  const story=[start,next,finish].join('\n');
  const patch={状态:'已完成',完成本环:true,本环总结:deeds[1],进度:progress,后续达成:[receipt(3)],
    '分环/1/状态':'已完成','分环/1/总结':deeds[1],'分环/2/状态':'已完成','分环/2/总结':deeds[2]};
  it.each([false,true])('同名公告、独立实绩及连续回执一致才验收一次，宽松=%s',relaxed=>{
    const state=submit(relaxed,story,patch,previous);
    expect(state.tasks).toHaveLength(0);
    expect(state.archivedTasks).toHaveLength(1);
    const result=state.archivedTasks[0];
    expect(result.rings?.map(r=>r.summary)).toEqual(deeds);
    expect(result.rings?.map(r=>r.goal)).toEqual(goals);
    expect(result.rings?.[0]).toEqual(previous.rings?.[0]);
    expect(result).toMatchObject({reward:previous.reward,penalty:previous.penalty,endTime:previous.endTime});
    expect(result.finale).toBeFalsy();
  });
  it('不能从复述目标、顺序错误、同名预告、其他任务的回执或旧环推断成功',()=>{
    const check=(s:string,p=progress,claims=[receipt(3)])=>namedReceipts(previous,s,p,deeds[1],claims,true);
    expect(check(story)).toEqual(deeds.slice(1));
    for(const text of [next+'\n'+finish,story.replace(next,''),story.replace(next,next+'\n'+next),
      finish+'\n'+next+'\n'+start,story.replace('第2环','第1环'),story.replace('第3环及','第4环及'),
      story.replace(accepted,'主线《另一份合同》已全部达标并正式验收'),story.replace(accepted,''),
      story.replace(deeds[2],goals[2]),story.replace(deeds[1],goals[1]),story.replace(deeds[2],deeds[1]),
      story.replace(goals[1],'另行修理仓库'),story.replace('及终局已完成','及终局尚未完成'),
      story.replace(finish,'【候选行动】\n'+finish),story.replace(finish,'<details>'+finish+'</details>'),
      '<tucao>\n'+story+'\n</tucao>','\x60\x60\x60\n'+story+'\n\x60\x60\x60',story+'\n回执作废。',
      story+'\n主线仍需二次核实。','这是模拟演示。\n'+story]){
      expect(check(text)).toBeUndefined();
    }
    expect(check(story,progress.replace('第二环','第一环'))).toBeUndefined();
    expect(check(story,progress,[receipt(2)])).toBeUndefined();
    expect(check(story,progress,[])).toBeUndefined();
    expect(namedReceipts(previous,story,progress,deeds[1],[receipt(3)],true,'临时换约')).toBeUndefined();
  });
  it('重复写入仍校验旧环、奖励、目标与时限，不接受篡改、锁定或可选环',()=>{
    for(const change of [{'分环/0/总结':'取代旧记录'},{'分环/1/目标':'新约定'},
      {'分环/2/截止时间':'第一日 21:30'},{'分环/2/奖励':'额外宝箱'},{'分环/2/序号':4},
      {'分环/2/总结':'完全无关的另一笔任务成果'}]){
      expect(()=>submit(true,story,{...patch,...change},previous)).toThrow();
    }
    for(const current of [{...previous,locked:true},{...previous,prof:true},
      {...previous,rings:previous.rings!.map((r,i)=>i===2?{...r,optional:true}:r)}]){
      expect(namedReceipts(current,story,progress,deeds[1],[receipt(3)],true)).toBeUndefined();
    }
  });
});

it('清点式总结只用本环紧邻的明确成果核对，旁白和别环数据不能替代',()=>{
  const summary='校准后实测南侧航标白光稳定，三艘近海小艇先后回应';
  const result=goals[1]+'，'+summary;
  const note=lines[0]+'\n主线《'+title+'》第二环已完成。\n';
  const match=(text:string)=>namedReceipts(task(),text,handoff,deeds[0],[{序号:2,总结:summary}],false);
  expect(match(note+'> 具体成果：'+result)).toEqual([deeds[0],summary]);
  expect(match(note+result)).toBeUndefined();
  expect(match(note+'举例。\n> 具体成果：'+result)).toBeUndefined();
  expect(match(note+'主线《别的事》第二环已完成。\n> 具体成果：'+result)).toBeUndefined();
  expect(match(note+'> 具体成果：'+summary)).toBeUndefined();
  expect(match(note+'> 具体成果：'+goals[1]+'。\n'+summary)).toBeUndefined();
});

it('散落在正文中的同名公告按任务原序核验，重复播报不重复记账',()=>{
  expect(namedReceipts(task(),chapter,handoff,deeds[0],[receipt(2)],false)).toEqual(deeds.slice(0,2));
  expect(namedReceipts(task(),lines[0]+'\n'+ending,closed,deeds.join('；'),extras,true)).toEqual(deeds);
  expect(namedReceipts(task(2),lines.slice(1).join('\n')+'\n'+closed,closed,deeds[1],[receipt(3)],true))
    .toEqual(deeds.slice(1));
});

it('非终局交接不能跳过原定第三环，错序、缺环、异名、计划与候选行动均不作已验收公告',()=>{
  for (const narrative of [
    chapter.replace(title,'河谷灯站'), chapter.replace(lines[1],''), lines[1]+'\n'+lines[0],
    chapter.replace('第2环','第3环'),chapter.replace(lines[0],'计划明早'+lines[0]),
    chapter.replace('第2环已达成','第2环尚未完成'),chapter.replace(deeds[1],'已经处理'),
    lines[0]+'\n【候选行动】\n'+lines[1], chapter+'\n第二环尚缺最后一项确认。',
  ]) expect(namedReceipts(task(),narrative,handoff,deeds[0],[receipt(2)],false),narrative).toBeUndefined();
  for (const progress of ['', '明天计划'+handoff, '第一环与第二环均已达成，进入第四环', '第二环未完成']) {
    expect(namedReceipts(task(),chapter,progress,deeds[0],[receipt(2)],false)).toBeUndefined();
  }
});

it('缺少终局、已有缺环、可选环、职业、待续或锁定的路线不按连续主线验收',()=>{
  const gap=task(2);
  gap.rings![0].status='planned';
  expect(namedReceipts(gap,lines.slice(1).join('\n')+'\n'+closed,closed,deeds[1],[receipt(3)],true)).toBeUndefined();
  const optional=task(), wrong=task();
  optional.rings![2].optional=true;
  wrong.rings![1].idx=7;
  for (const q of [optional,wrong,{...task(),locked:true},{...task(),awaitingNextRing:true},
    {...task(),prof:true},{...task(),finale:''},{...task(),finale:'运送矿石到山谷'},{...task(),mvuChain:false}]) {
    expect(namedReceipts(q,ending,closed,deeds[0],extras,true)).toBeUndefined();
  }
});

describe.each([false,true])('主线公告和变量联动，宽松=%s', relaxed=>{
  it.each(['第一环至第三环','第一环、第二环与第三环'])('连续跨三环进入第四环 %s，只推进到原定终局', span=>{
    const q=task(), goal='交班并封存铜镜余料';
    q.rings!.push({idx:4,goal,status:'planned'});
    q.finale=goal;
    const progress=span+'均已达成，进入第四环：'+goal;
    const state=submit(relaxed,lines.join('\n')+'\n第四环已开启：'+goal,{
      完成本环:true,本环总结:deeds[0],后续达成:extras,进度:progress,
      '分环/0/状态':'已完成','分环/1/状态':'已完成','分环/1/总结':deeds[1],
      '分环/2/状态':'done','分环/2/总结':deeds[2],
    },q);
    expect(state.tasks[0].currentRing).toBe(4);
    expect(state.tasks[0].rings?.map(r=>r.status)).toEqual(['done','done','done','active']);
    expect(state.archivedTasks).toHaveLength(0);
    for(const claim of ['第一环、第三环','第一环与第二环','第一环、第四环与第三环','第二环至第三环']){
      expect(namedReceipts(q,lines.join('\n'),progress.replace(span,claim),deeds[0],extras,false)).toBeUndefined();
    }
  });
  it('未另列终局时必须核对末环原目标，不接受无关的临时改约',()=>{
    const q={...task(),finale:undefined};
    expect(namedReceipts(q,ending,closed,deeds[0],extras,true,goals[2])).toEqual(deeds);
    expect(namedReceipts(q,ending,closed,deeds[0],extras,true,'领取矿石')).toBeUndefined();
  });
  it('末两环原下标的双回写必须有连续进度、两份独立实绩及同名终局公告',()=>{
    const original=task(2), current={...original,finale:undefined};
    const final='主线《'+title+'》终局达成。';
    const body=[lines[1],lines[2],final].join('\n');
    const progress='第二环与第三环均已完成：'+deeds.slice(1).join('，')+'，主线终局达成。';
    const pair=(s:string,p=progress)=>indexedFinalPair(current,s,p,deeds[1],deeds[2],deeds[2]);
    expect(pair(body)).toEqual(deeds.slice(1));
    expect(pair(body.replace(lines[1],''))).toBeUndefined();
    expect(pair(body.replace(final,'主线《别处》终局达成。'))).toBeUndefined();
    expect(pair(body,progress.replace('第二环','第一环'))).toBeUndefined();
    expect(pair(body,progress.replace(deeds[2],'仅有计划'))).toBeUndefined();
    const state=submit(relaxed,body,{状态:'已完成',进度:progress,完成本环:true,本环总结:deeds[2],
      '分环/1/状态':'已完成','分环/1/总结':deeds[1],'分环/2/状态':'已完成','分环/2/总结':deeds[2]},current);
    expect(state.archivedTasks).toHaveLength(1);
    expect(state.archivedTasks[0].rings?.map(r=>r.summary)).toEqual(deeds);
  });
  it('一轮完成两环后第三环才开启，各总结归回原环，不拆任务',()=>{
    const state=submit(relaxed,chapter,{完成本环:true,本环总结:'第一环：'+deeds[0]+'；第二环：'+deeds[1],
      进度:handoff,后续达成:[receipt(2)]});
    expect(state.tasks).toHaveLength(1);
    expect(state.archivedTasks).toHaveLength(0);
    expect(state.tasks[0]).toMatchObject({id:'T_8',name:title,desc:goals[2],currentRing:3,rings:[
      {status:'done',summary:deeds[0]},{status:'done',summary:deeds[1]},{status:'active',goal:goals[2]},
    ]});
    expect(state.tasks[0].rings?.[2].summary).toBeUndefined();
  });

  it('逐项实绩和同名终局都成立才归档，无下标回显也能完成',()=>{
    const state=submit(relaxed,ending,finalPatch);
    expect(state.tasks).toHaveLength(0);
    expect(state.archivedTasks).toHaveLength(1);
    const q=state.archivedTasks[0];
    expect(q).toMatchObject({name:title,status:'已完成',reward:'200乐园币',penalty:'退还预付款'});
    expect(q.rings?.map(r=>r.goal)).toEqual(goals);
    expect(q.rings?.map(r=>r.summary)).toEqual(deeds);
    expect(q.rings?.map(r=>r.status)).toEqual(['done','done','done']);
  });

  it.each(['done','已完成','completed'])('重复回显分环状态 %s 时只归档一次，完成过的旧环保留原实绩和评级',status=>{
    const current=task(2);
    const state=submit(relaxed,[lines[1],lines[2],closed].join('\n'),{
      ...finalPatch,本环总结:deeds.slice(1).join('；'),后续达成:[receipt(3)],
      '分环/1/状态':status,'分环/1/总结':deeds[1],'分环/2/状态':status,'分环/2/总结':deeds[2],
    },current);
    expect(state.tasks).toHaveLength(0);
    expect(state.archivedTasks).toHaveLength(1);
    const q=state.archivedTasks[0];
    expect(q.rings?.[0]).toEqual(current.rings?.[0]);
    expect(q.rings?.map(r=>r.summary)).toEqual(deeds);
    expect(q.rings?.map(r=>r.status)).toEqual(['done','done','done']);
  });

  it('缺实绩、错序、跳环或缺确认时保留已确认进度，不越过未验收环',()=>{
    for(const changes of [
      {后续达成:[]},{后续达成:[receipt(3)]},{后续达成:[receipt(3),receipt(2)]},
      {后续达成:[receipt(2),{序号:3}]},{后续达成:[receipt(2),{序号:3,总结:deeds[1]}]},
      {后续达成:[receipt(2),{序号:3,总结:'计划'+deeds[2]}]},{进度:'尚缺末环验收'},
    ]){
      const s=submit(relaxed,ending,{...finalPatch,...changes});
      expect(s.archivedTasks).toHaveLength(0);
      expect(s.tasks[0].rings?.map(r=>r.status)).toEqual(['done','active','planned']);
    }
    const unconfirmed=submit(relaxed,ending,{...finalPatch,完成本环:false});
    expect(unconfirmed.archivedTasks).toHaveLength(0);
    expect(unconfirmed.tasks[0].currentRing).toBe(1);
  });

  it('不能借重复状态改目标、旧环、时限、奖惩、评级或注入无关结论',()=>{
    const current=task(2);
    const echo={...finalPatch,本环总结:deeds[1],后续达成:[receipt(3)],
      '分环/1/状态':'已完成','分环/2/状态':'done','分环/2/总结':deeds[2]};
    for(const patch of [
      {'分环/2/目标':'改成前往新海岛'},{'分环/2/奖励':'翻倍'},{'分环/2/惩罚':'没收船只'},
      {'分环/2/截止时间':'第一日 10:00'},{'分环/2/评级':'S'},{'分环/0/总结':'改写旧记录'},
      {'分环/2/总结':'在沙漠山谷运输石料完成'}, {'分环/2/状态':'skipped'},
    ]) {
      expect(()=>submit(relaxed,[lines[1],lines[2],closed].join('\n'),{...echo,...patch},current)).toThrow('只读');
      expect(useMisc.getState().tasks[0]).toEqual(current);
      expect(useMisc.getState().archivedTasks).toHaveLength(0);
    }
  });
});
