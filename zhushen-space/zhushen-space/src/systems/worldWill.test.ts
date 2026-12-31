import {afterEach,beforeEach,it,expect} from 'vitest';
import {useWorldRecord} from '../store/worldRecordStore';
import {useMisc} from '../store/miscStore';
import {useNpc} from '../store/npcStore';
import {usePlayer} from '../store/playerStore';
import {captureTurnValues} from './turnChanges';
import {currentWorldWill,settleWorldSource} from './worldSource';
import {advance,peaceful,responseFor,stage,willNotice} from './worldWill';
import {buildSettlementPlan} from './settlementPlan';

const records=useWorldRecord.getState;
const worldName='白塔港';
beforeEach(()=>{
 useMisc.setState({worldName,turnCount:8,worldTier:'二阶',sourceRulesAt:1,lastWorldSettleAt:1,truths:[],worldEvents:[]});
 records().activateWorld({name:worldName,turn:7});
 useNpc.getState().upsertNpc('C7',{name:'兰庭',worldName,onScene:true,profession:'王储',title:'关键剧情敌',status:'巡逻'});
 usePlayer.getState().setProfile({name:'岚舟',worldSource:0,sourceJournal:undefined});
});
afterEach(()=>{
 useMisc.setState(useMisc.getInitialState(),true);
 useNpc.setState(useNpc.getInitialState(),true);
 usePlayer.setState(usePlayer.getInitialState(),true);
 useWorldRecord.setState(useWorldRecord.getInitialState(),true);
});
const current=()=>currentWorldWill()!;
function strike(prose:string){
 const before=captureTurnValues();
 useNpc.getState().upsertNpc('C7',{isDead:true,status:'死亡'});
 settleWorldSource(before,8,prose,'mvu');
 settleWorldSource(before,8,prose,'npc');
}
function fact(text:string,turn=9){
 const before=captureTurnValues();
 useMisc.getState().addWorldEvent({time:'入夜',location:'渡口',desc:text,visibility:'direct'});
 settleWorldSource(before,turn,text,'mvu');
}
it('暗中击杀有收益、有后果，不能无证据锁定，重复回调不二次结算',()=>{
 strike('你斩杀了兰庭，四周无人目击。');
 expect(current()).toMatchObject({stability:82,alert:28,identified:false});
 expect(usePlayer.getState().profile.worldSource).toBe(10);
 expect(willNotice(current(),9)).toContain('禁止精准追踪');
 expect(willNotice(current(),9)).not.toMatch(/82%|世界之子|世界之源|深渊/);
 expect(buildSettlementPlan().gradeReasons.join('')).toContain('稳定度 82%');
});
it('目击证词、核心政权和修复事件相互独立，恢复后保留身份记录',()=>{
 strike('你斩杀了兰庭，守卫亲眼目睹你挥刀。');
 expect(current().identified).toBe(true);
 fact('你推翻了白塔王朝');
 expect(current()).toMatchObject({stability:57,alert:63});
 expect(responseFor(current()).suspicion).toContain('通缉');
 fact('你恢复了旧港航道',10);
 expect(current()).toMatchObject({stability:67,alert:55,identified:true});
 fact('你恢复了旧港航道',11);expect(current().stability).toBe(67);
});
it('没有正文佐证、谣言、未发生的清理都不能触发变化',()=>{
 const old=captureTurnValues();
 useMisc.setState({truths:['你净化了湖中污染']});
 settleWorldSource(old,9,'你坐下休息。','mvu');
 fact('传闻你推翻了王朝');fact('你计划净化东部污染');fact('你未能清除北门污染');
 expect(current()).toEqual(peaceful());
});
it('多次贡献至多120%，不压制源值；继承继续而同名重置隔离',()=>{
 fact('你清除了灯塔的污染');expect(stage(current().stability)).toBe('世界眷顾');
 fact('你净化了码头污染');expect(current().stability).toBe(120);
 const fromId=records().activeId!;
 records().leaveActive();records().inheritWorld({name:worldName,fromId,turn:20});
 expect(current().stability).toBe(120);
 fact('你推翻了白塔王朝',21);
 expect(records().getById(fromId)?.will?.stability).toBe(120);
 records().leaveActive();records().activateWorld({name:worldName,turn:22});
 expect(current()).toEqual(peaceful());
 useMisc.setState({worldName:'轮回乐园'});expect(currentWorldWill()).toBeUndefined();
});
it('独立五级反扑，最低值封底，不强制抹档',()=>{
 const levels=[82,68,46,20,5].map(stage);
 expect(levels).toEqual(['意志侧目','定向排异','强敌围猎','免疫风暴','位面坍缩']);
 expect(advance(peaceful(),{key:'a',turn:1,label:'坍缩',change:-150,alarm:120,identified:false})).toMatchObject({stability:0,alert:100});
});
it('休闲世界不触发警觉与反扑',()=>{
 records().updateRecord(records().activeId!,{cardSnapshot:{worldType:'休闲世界'}});
 fact('你推翻了白塔王朝');expect(currentWorldWill()).toBeUndefined();
});

it('关键身份与政权巨变联动源值，问句与后台标签不作证据',()=>{
 useNpc.getState().upsertNpc('C7',{title:'',profession:'白塔王储'});
 strike('你斩杀了兰庭，四周无人目击。');
 expect(usePlayer.getState().profile.worldSource).toBe(10);
 fact('你推翻了白塔王朝');expect(usePlayer.getState().profile.worldSource).toBe(20);
 const before=captureTurnValues();useMisc.setState({truths:['你净化了湖中污染']});
 settleWorldSource(before,10,'你净化了湖中污染？<世界之源>你净化了湖中污染</世界之源>','mvu');
 expect(current().stability).toBe(57);
});

it('独立目击证词允许追查，观察别人行动不算自己的行为',()=>{
 strike('你斩杀了兰庭，四周无人目击。');
 fact('你看见叛军推翻了白塔王朝');expect(current().stability).toBe(82);
 expect(usePlayer.getState().profile.worldSource).toBe(10);
 fact('卫兵未能认出你',10);expect(current().identified).toBe(false);
 fact('卫兵认出你是当夜持刀离开大殿的人',11);expect(current().identified).toBe(true);
});

it.each(['守卫确认了你的身份','巡卫认出我就是昨晚的行凶者','证人指认岚舟为行凶者','你公开承认'])(
 '行动与辨认分别核实，匿名击杀后有直接证词才可追查 %s',text=>{
  strike('你斩杀了兰庭，守卫没有认出你。');
  expect(current()).toMatchObject({stability:82,alert:28,identified:false});
  expect(usePlayer.getState().profile.worldSource).toBe(10);
  fact(text);
  expect(current()).toMatchObject({stability:82,alert:40,identified:true});
  expect(usePlayer.getState().profile.worldSource).toBe(10);
 });

it('指认其他人、所属物或同伴都不构成玩家身份的证据',()=>{
 strike('你斩杀了兰庭，四周无人目击。');
 for(const text of ['证人指认你是行凶者？','证人指认你的同伴就是行凶者','守卫认出你身旁的旅客',
   '证人指认那位商人是你的同伙','守卫认出岚舟的同伴','监控拍下你的背包','叛军公开宣称负责']) fact(text);
 expect(current()).toMatchObject({stability:82,alert:28,identified:false});
});

it('旁观及否定的行为不变更稳定度或奖励，事后的目击证词不否定已发生的变故',()=>{
 for(const text of ['你并未推翻北岸王朝','你没能推翻流火王朝','你看见叛军推翻了王朝',
   '你目睹守军推翻了政权','你未曾净化古神污染','你没能清理街边的污染']) fact(text);
 expect(current()).toEqual(peaceful());
 expect(usePlayer.getState().profile.worldSource).toBe(0);
 fact('你推翻了旧帝国，卫兵亲眼目睹你拆下旗帜。',10);
 expect(current()).toMatchObject({stability:75,alert:35,identified:true});
 expect(usePlayer.getState().profile.worldSource).toBe(10);
});
