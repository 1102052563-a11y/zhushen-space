import { afterEach, expect, it } from 'vitest';
import { TurnSettlement } from './turnSettlement';
import { applyNarrativeVitals } from './narrativeVitals';
import { prepareEvolution,finishEvolution } from './narrativeSettlement';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { blankForm, type PowerForm } from './powerRules';
import { changePowerForm, finishPowerAction, powerCombat, powerContext, powerEditorDraft, savePowerDraft } from './powerSystem';

afterEach(()=>{
  useGame.setState(useGame.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useResource.setState(useResource.getInitialState());
  localStorage.clear();
});
const live=()=>useGame.getState().player;
const state=()=>useResource.getState().power!;
function start(fuel:string,fields:Partial<PowerForm>={}){
  const orig=powerEditorDraft();
  const rule={...blankForm(fuel),id:'test',name:'形态甲',cost:4,upkeep:7,cooldown:2,...fields};
  const result=savePowerDraft({...orig,enabled:true,forms:[rule],name:'  自选  ',bars:{hpLabel:'血条甲',epLabel:'蓝条乙'}},orig);
  expect(result).toBe('');
}

it('纯蓝量变身不需要额外能量，每轮只扣一次，重选默认后保留玩家填写的名称和规则',()=>{
  expect(powerEditorDraft().name).toBeUndefined();
  expect(blankForm().name).toBe('');
  start('@ep');
  const before=live().mp;
  expect(changePowerForm('test')).toBe('');
  expect(live().mp).toBe(before-4);
  expect(powerContext()).toContain('前端处理');
  expect(finishPowerAction('story')).toContain('蓝条乙');
  expect(finishPowerAction('story')).toBe('');
  expect(live().mp).toBe(before-11);
  expect(useResource.getState().resources).toEqual([]);
  const v=powerEditorDraft();
  expect(savePowerDraft({...v,enabled:false},v)).toBe('');
  expect(powerContext()).toBe('');
  const off=powerEditorDraft();
  expect(off.name).toBe('自选');
  expect(savePowerDraft({...off,enabled:true},off)).toBe('');
  expect(powerEditorDraft()).toEqual(v);
  expect(live().mp).toBe(before-11);
});
it('低生命自动开启，维持费留下最后 1 点生命，不修改蓝量或生成重复的资源',()=>{
  start('@hp',{trigger:'injury',hpBelow:50});
  useGame.getState().setPlayerField('hp',8);
  const mp=live().mp;
  expect(finishPowerAction('story')).toContain('自动开启');
  expect(live().hp).toBe(4);
  useMisc.setState({turnCount:useMisc.getState().turnCount+1});
  expect(finishPowerAction('story')).toContain('最后 1');
  expect(live()).toMatchObject({hp:1,mp});
  expect(state()).toMatchObject({activeId:'',cooldowns:{test:2}});
  expect(powerCombat().forms[0].reason).toContain('冷却');
  expect(useResource.getState().resources).toHaveLength(0);
});
it('生命不足时拒绝启动，零生命不复活',()=>{
  start('@hp',{upkeep:0});
  useGame.getState().setPlayerField('hp',4);
  expect(changePowerForm('test')).toContain('还差 1');
  useGame.getState().setPlayerField('hp',0);
  expect(changePowerForm('test')).toContain('生命耗尽');
  expect(finishPowerAction('story')).toBe('');
  expect(live().hp).toBe(0);
});
it('常规正文先读血蓝，再触发形态，主角演化与两次正文对齐不能覆盖或重复减少维持费',()=>{
  start('@ep',{trigger:'injury',hpBelow:50});
  const book=new TurnSettlement(1);
  const narrative='主角 当前HP：20/100 当前EP：30/75';
  const ctx={book,narrative,combat:null,facilityGranted:[],onTerritoryNotice(){},onItemNotice(){}};
  book.apply(narrative,'narrative',{storyAction:true});
  expect(state().activeId).toBe('test');
  expect(book.powerVitals).toEqual(['mp']);
  expect(live()).toMatchObject({hp:20,mp:26});
  const prepared=prepareEvolution(ctx);
  expect(live().mp).toBe(26);
  book.apply('<state>\nmp.B1 -= 4\n</state>','player-phase');
  expect(live().mp).toBe(26);
  finishEvolution(ctx,prepared);
  expect(live()).toMatchObject({hp:20,mp:26});
  useMisc.setState({turnCount:2});
  const book2=new TurnSettlement(2);
  book2.apply('主角 当前HP：17/100 当前EP：24/75','narrative',{storyAction:true});
  applyNarrativeVitals('主角 当前HP：17/100 当前EP：24/75',book2.powerVitals);
  expect(live()).toMatchObject({hp:17,mp:17});
});

it('禁用血蓝累积和越界启动，错误的名称不保存',()=>{
  const orig=powerEditorDraft();
  const form={...blankForm('@hp'),name:'形态甲'};
  const d={...orig,enabled:true,forms:[form]};
  expect(savePowerDraft({...d,name:'<test>'},orig)).toContain('名称');
  expect(savePowerDraft({...d,forms:[{...form,mode:'heat'}]},orig)).toContain('累积');
  expect(savePowerDraft({...d,forms:[{...form,cost:9999999}]},orig)).toContain('保留');
  expect(powerEditorDraft()).toEqual(orig);
});
