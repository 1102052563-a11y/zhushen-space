import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { directRealm } from './realmDirection';
import { prepareRealmMessages } from './narrativePipeline';
import { findMvuPrompt, originalMvuBase } from './mvu/narrative';
import { splitMvuRequest } from './mvu/request';
import { realmIdentity } from './realmIdentity';
import { buildSettlementPlan } from './settlementPlan';
import { settlementQuote } from './settlementQuote';

const worldName = '原生世界-烽火渡口';
const input = '【进入世界：' + worldName + '】\n主线任务：五日内交付药品。';
const complete: MiscTask = { id:'T_13', name:'交付药品', kind:'主线', status:'已完成', desc:'', reward:'', penalty:'',
  worldName, startTime:'', endTime:'', addedAt:10, rings:[
    {idx:1,status:'done',goal:'交付药车',summary:'三车药材签押交接，验收单已入册',reward:''},
  ] };
const original = [useMisc,usePlayer,useWorldRecord].map(st => {
  const state = st.getState(); return () => st.setState(state as never,true);
});
const source = [{role:'system',content:'过去的世界卡与旧档示例'}, {role:'user',content:input}, {role:'assistant',content:''}];
beforeEach(() => {
  useMisc.setState({worldName, worldTier:'一阶', lastWorldSettleAt:1, tasks:[], archivedTasks:[], turnCount:70});
  usePlayer.getState().setProfile({name:'江渡', homeParadise:'曙光乐园', tier:'一阶', worldSource:30, level:2});
});
afterEach(() => original.forEach(f=>f()));

it.each([true,false])('七园入场与行动前快照共存，独立变量=%s',separate=>{
  const world = '现场核对 {{format_message_variable::stat_data.主角.名称}}';
  const sent = prepareRealmMessages(source,input,{separate,world,recent:'现场'});
  const prompt = findMvuPrompt(sent)!;
  expect(originalMvuBase(sent,prompt,input).macro?.input).toBe(input);
  const {story,mvuWorld}=splitMvuRequest(sent,input,separate ? [] : undefined,'现场');
  const at=story.findIndex(m=>m.role==='user' && m.content===input);
  expect(story[at-3].content).toContain('曙光密讯');
  expect(story[at-2].content).toContain('<status_current_variable>');
  expect(story[at-1].content).toContain('【MVU · 剧情边界】');
  expect(mvuWorld).toContain('现场核对');
  expect(source).toHaveLength(3);
});

it.each(['轮回','圣光','天启','死亡','圣域','守望','曙光'])('%s 的新主线与回归事实位于最后一次行动之前，预填、玩家输入和库存不变', id=>{
  const home = id+'乐园', r = realmIdentity(home);
  usePlayer.getState().setProfile({homeParadise:home});
  const entry=directRealm(source,input);
  expect(entry.at(-3)?.content).toContain(r.notice);
  expect(entry.at(-3)?.content).toContain(home);
  expect(entry.at(-3)?.content).toContain('首日就是第一日');
  expect(entry.at(-2)).toBe(source[1]);
  expect(entry.at(-1)).toBe(source[2]);
  expect(source.length).toBe(3);
  useMisc.setState({archivedTasks:[{...complete,settledAt:50,rating:'A'}]});
  const request = [{role:'user',content:'【结算任务】'}];
  const plan=buildSettlementPlan();
  const quote=settlementQuote(plan,usePlayer.getState().profile);
  const text=directRealm(request,'【结算任务】')[0].content;
  expect(request[0].content).toBe('【结算任务】');
  expect(text).toContain('获得货币：'+quote.amounts[plan.currency]+' '+plan.currency);
  for (const fact of [r.name+'·'+r.room,r.notice,'综合评价 '+plan.grade, '世界之源 '+plan.worldSource+'%',
    plan.currency+' +'+quote.amounts[plan.currency], r.specialty, '三车药材签押交接']) expect(text).toContain(fact);
  expect(useWorldRecord.getState().exchanges).toEqual([]);
  expect(usePlayer.getState().profile.worldSource).toBe(30);
  expect(directRealm(source,input)).toBe(source);
});

it('五环结算保留首环接应者和末环成果，不把无回执的目标写成战果',()=>{
  const rings = ['帮工已脱险，由医馆照看','三车复验','驿道交接','追回单据','渡口验收完毕',''].map((summary,i)=>
    ({idx:i+1,status:'done' as const,summary,goal:'追踪疑犯的原计划',reward:''}));
  useMisc.setState({archivedTasks:[{...complete,rings,settledAt:50,rating:'A'}]});
  const input='【结算任务】';
  const prompt=directRealm([{role:'user',content:input}],input)[0].content;
  expect(prompt).toContain('帮工已脱险，由医馆照看');
  expect(prompt).toContain('渡口验收完毕');
  expect(prompt).not.toContain('追踪疑犯的原计划');
});

it('续写的提示不重发契约、覆盖输入或提前发放收益',()=>{
  useMisc.setState({tasks:[{...complete,status:'进行中',rings:undefined}]});
  const player = {role:'user',content:'继续尝试'};
  const request = directRealm([source[0],player,source[2]],player.content);
  expect(request.at(-3)?.content).toContain('曙光乐园');
  expect(request.at(-3)?.content).toContain('未实际兑现的列为待结');
  expect(request.at(-3)?.content).not.toMatch(/首环委托|本轮归属|本次回归|获得货币/);
  expect(request.at(-2)).toBe(player);
  for(const action of ['【结算任务】','【进入世界：休闲世界-小镇】',input])
    expect(directRealm(source,action)).toBe(source);
});
