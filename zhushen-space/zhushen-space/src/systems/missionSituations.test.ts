import { afterEach, beforeEach, expect, it } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { worldEntryText } from './worldEntry';
import { directRealm } from './realmDirection';
import { newMissionBrief, missionApproach, ongoingMissionBrief, aftermathBrief, missionStyles } from './paradiseMission';
import { missionSituation } from './missionSituations';
import { buildQuestInjection } from './promptInjections';
import { mvuQuestGuide } from './mvu/questGuide';
import type { WorldOption } from '../components/WorldSelector';

const original = [usePlayer,useMisc,useWorldRecord].map(s=>{
  const old = s.getState();
  return ()=>s.setState(old as never,true);
});
const worldName='无名群岛';
const main:MiscTask = { id:'T_4', name:'复航', desc:'把船开离险地', kind:'主线', status:'进行中',
  worldName, penalty:'原约退还押金', reward:'', startTime:'', endTime:'第三日 18:00', addedAt:100 };
const homes = Object.keys(missionStyles);
const goals=['让备用浮标恢复信号','撤离峡谷内的三名旅人','保住两处农田的种源'];
beforeEach(()=>{
  usePlayer.getState().setProfile({ homeParadise:'死亡乐园',level:2,tier:'一阶',worldSource:18 });
  useMisc.setState({worldName,worldTier:'一阶',tasks:[],archivedTasks:[],lastWorldSettleAt:90,
    settings:{...useMisc.getState().settings,questInjectEnabled:true}});
  useWorldRecord.setState({activeId:null,records:[]});
});
afterEach(()=>original.forEach(restore=>restore()));

it('同一世界同一目标，七园有独立取舍和可观察的结果，换题材也更换验收方式',()=>{
  const routes=goals.flatMap(goal=>homes.map(home=>missionSituation(home,goal)!));
  expect(new Set(routes.map(x=>x.decision)).size).toBe(21);
  expect(new Set(routes.map(x=>x.outcome)).size).toBe(21);
  expect(missionSituation('自定乐园',goals[0])).toBeUndefined();
  expect(missionSituation('死亡乐园','查清抢修现场凶手身份')).toBeUndefined();
  expect(missionSituation('死亡乐园',goals[0])?.outcome).toContain('故障能否再次蔓延');
  expect(missionSituation('天启乐园',goals[1])?.outcome).toContain('运力');
  expect(missionSituation('圣域乐园',goals[2])?.decision).toContain('减产');
  expect(missionApproach('死亡乐园',goals[0])).not.toMatch(/猎杀|斩首|追兵|退路/);
});

it.each(homes)('%s 从入场到中后段、暂留和离场都只采纳原目标和真实结果',home=>{
  usePlayer.getState().setProfile({homeParadise:home});
  const goal=goals[0], local=missionSituation(home,goal)!;
  const entry=worldEntryText({name:worldName,mainMission:goal,worldType:'原生世界',tier:'一阶'} as WorldOption);
  for(const text of [entry,newMissionBrief(entry)]) {
    expect(text).toContain(local.decision);
    expect(text).toContain(local.outcome);
    expect(text).not.toContain('击败拦路的强敌');
  }
  const id=useWorldRecord.getState().activateWorld({name:worldName});
  useWorldRecord.getState().updateRecord(id,{entryTimestamp:95,cardSnapshot:{mainMission:goal,worldType:'原生世界'}});
  const t: MiscTask = {...main, finale:goal, currentRing:2, locked:true, rings:[
    {idx:1,goal:'取回支架',status:'done',summary:'取回旧支架，耗掉一条绳'},
    {idx:2,goal:'重启浮标',status:'active'},{idx:3,goal:'内部规划不得提前告知',status:'planned'}]};
  useMisc.setState({tasks:[t]});
  const before=structuredClone(t);
  const next=ongoingMissionBrief('先检查，再分批试用');
  for(const term of [local.decision,local.outcome,'已验收的第1环','剩余时间','原定末环不变']) expect(next).toContain(term);
  expect(next).not.toContain('内部规划不得提前告知');
  expect(ongoingMissionBrief('我撤回这项决定')).toContain('未做的步骤不视为执行');
  for(const mvu of [true,false]) {
    const text=buildQuestInjection(mvu,'先试用')[0].content;
    expect(text).toContain(local.outcome);
    expect(text).toContain('原约退还押金');
    expect(text).toContain('取回旧支架');
  }
  expect(mvuQuestGuide(false).join('')).toContain('未选方案');
  expect(t).toEqual(before);
  useMisc.setState({tasks:[], archivedTasks:[{...main,status:'已完成',finale:goal,settledAt:115,
    rings:[{idx:1,goal,status:'done',summary:'东岸接应点已看见闪光，西口仍不可用'}]}]});
  const remain=aftermathBrief('留在岛上看一下恢复情况');
  expect(remain).toContain(local.outcome);
  expect(remain).toContain('不默认接受');
  const action='【结算任务】';
  expect(aftermathBrief(action)).toBe('');
  const recall=directRealm([{role:'user',content:action}],action)[0].content;
  expect(recall).toContain('东岸接应点已看见闪光，西口仍不可用');
  expect(recall).toContain(local.outcome);
  expect(recall).toContain('无据就略过');
});

it.each(homes)('%s 同轮连续处理多环时依照公开总目标收尾，中途修理不改任务性质',home=>{
  usePlayer.getState().setProfile({homeParadise:home});
  const goal='在旱灾结束前留种，保住两处农田';
  const id=useWorldRecord.getState().activateWorld({name:worldName});
  useWorldRecord.getState().updateRecord(id,{entryTimestamp:95,cardSnapshot:{mainMission:goal,worldType:'原生世界'}});
  const t:MiscTask={...main,finale:goal,currentRing:1,locked:true,rings:[
    {idx:1,status:'active',goal:'修好灌水木轮'},
    {idx:2,status:'planned',goal:'未公开甲'},{idx:3,status:'planned',goal:'未公开乙'},
    {idx:4,status:'planned',goal:'未公开丙'}]};
  useMisc.setState({tasks:[t]});
  const next=ongoingMissionBrief('调好木轮，接着做完能做的事');
  const local=missionSituation(home,goal)!;
  expect(next).toContain(local.decision);
  expect(next).toContain(local.outcome);
  expect(next).toContain('若兑现终局');
  expect(next).not.toContain(missionSituation(home,'修好木轮')!.outcome);
  expect(next).not.toContain('未公开');
  expect(t.rings?.map(x=>x.status)).toEqual(['active','planned','planned','planned']);
});

it('独处、跨世界、旧旅程和任务注入开关不引出过期的离场后果',()=>{
  const done = {...main,status:'已完成',settledAt:101};
  for(const patch of [{settledAt:80},{worldName:'外地'}, {status:'已失败'}, {awaitingNextRing:true}, {prof:true}]) {
    useMisc.setState({archivedTasks:[{...done,...patch}]});
    expect(aftermathBrief('查看后果')).toBe('');
  }
  useMisc.setState({tasks:[{...main,desc:'独自在无人区生存'}]});
  expect(ongoingMissionBrief('继续')).toContain('不能凭空安排');
  useMisc.setState({tasks:[],archivedTasks:[done],settings:{...useMisc.getState().settings,questInjectEnabled:false}});
  expect(aftermathBrief('查看后果')).toBe('');
});
