import { afterEach,expect,it } from 'vitest';
import { useNpc,defaultNpcRecord } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useTeam } from '../store/adventureTeamStore';
import { captureTurnValues } from './turnChanges';
import { companionAmounts, prepareSettlementAccount } from './settlementAccounting';
import { settlementView } from './settlementView';
import { settlementPool } from './partyRoster';
import { isCandidateCompanion, isSettlingCompanion, selectSettlingCompanions } from './companionSettlement';
import { clearSettlementWhitelist, setSettlementWhitelist } from './settlementSelection';

const state=[useNpc,useMisc,useTeam].map(s=>{
  const value=s.getState();return ()=>s.setState(value as never,true);
});
afterEach(()=>{state.forEach(reset=>reset());clearSettlementWhitelist();});

const ally={...defaultNpcRecord('C1'),name:'陆小满',onScene:true,npcTag:'契约者',isFriend:true};
const second={...defaultNpcRecord('C2'),name:'方晴',partyMember:true};
const card='<世界结算>\n随从/契约者队友结算：契约者队友·陆小满——一路记账。他的属性点与技能点由系统按本次档位自动折算入账、记入档案。\n【系统提示】：伤势恢复已启动…扣除乐园币…恢复完成。｜通关记录+1。\n</世界结算>';
it('按第54回合的真实数值拆出升级附加，明确显示旧伤与漏记人名，不伪造治疗费',()=>{
  useNpc.setState({npcs:{C1:ally}});
  useMisc.setState({worldName:'云苔荒原'});
  const start=captureTurnValues();
  const before={...start,profile:{...start.profile,level:1,attrPoints:1,status:'左臂旧伤'},player:{...start.player,hp:232,maxHp:240,mp:120,maxMp:210}};
  const after={...before,profile:{...before.profile,level:2,attrPoints:8},currency:{...before.currency,乐园币:before.currency.乐园币+1120,技能点:before.currency.技能点+5}};
  const receipt=prepareSettlementAccount(card,[],before).receipt(after);
  expect(receipt).toMatchObject({careNeeded:true,recoveryUnconfirmed:true,companionUnconfirmed:true});
  const real=receipt.actual.join('\n');
  for(const part of ['232/240','120/210','左臂旧伤','属性点 +4、技能点 +4'])expect(real).toContain(part);
  expect(receipt.notes.join('')).toContain('陆小满 · 不在本次结算名单');
  expect(settlementView(card,receipt)).not.toMatch(/自动折算入账|扣除乐园币|恢复完成/);
  expect(settlementView(card)).toContain('恢复完成');
});
it('未正式组队的契约者好友可由玩家选定，不自动算入，派遣去外地后不可选',()=>{
  useNpc.setState({npcs:{C1:ally,C2:second}});
  useMisc.setState({worldName:'云苔荒原'});
  const pool=settlementPool().filter(isCandidateCompanion);
  expect(pool.map(n=>n.id)).toEqual(['C1','C2']);
  expect(pool.filter(isSettlingCompanion).map(n=>n.id)).toEqual(['C2']);
  expect(selectSettlingCompanions(pool,['C1']).map(n=>n.id)).toEqual(['C1']);
  expect(selectSettlingCompanions(pool,[])).toEqual([]);
  useTeam.setState({dispatchActive:{memberIds:['C1']} as NonNullable<ReturnType<typeof useTeam.getState>['dispatchActive']>});
  expect(settlementPool().map(n=>n.id)).toEqual(['C2']);
});
it('同伴分别记账，一人发点无法掩盖另一人遗漏',()=>{
  const a={C1:ally,C2:second};
  const b={...a,C2:{...second,attrPoints:(second.attrPoints??0)+2,skillPoints:(second.skillPoints??0)+2}};
  const report=companionAmounts(a,b,['C1','C2'],card);
  expect(report.actual).toEqual(['陆小满　属性点 0、技能点 0','方晴　属性点 +2、技能点 +2']);
  expect(report.unconfirmed).toBe(true);
});
it('已勾选的人实际入账，点数与正常的满血状态无需提示未处理',()=>{
  useNpc.setState({npcs:{C1:ally}});
  useMisc.setState({worldName:'云苔荒原'});
  setSettlementWhitelist(['C1']);
  const start=captureTurnValues();
  const before={...start,profile:{...start.profile,status:'正常'},player:{...start.player,hp:240,maxHp:240,mp:210,maxMp:210}};
  const account=prepareSettlementAccount('<世界结算>随从/契约者队友结算：陆小满掌握了技巧。</世界结算>',[],before);
  clearSettlementWhitelist();
  const after={...before,npcs:{C1:{...ally,attrPoints:(ally.attrPoints??0)+2,skillPoints:(ally.skillPoints??0)+2}}};
  const report=account.receipt(after);
  expect(report.actual.join('')).toContain('陆小满　属性点 +2、技能点 +2');
  expect(report).toMatchObject({recoveryUnconfirmed:false,careNeeded:false,companionUnconfirmed:false});
});
