import { createPool, type TableDraw } from './tablePool';
import { previewTable, resolveTable, type TableOptions, type TableResult } from './tableRules';
import type { StoryActor, StoryIntent } from './storyTypes';

export type TablePlan = {
  intent:StoryIntent;
  actor:StoryActor;
  name:string;
  options:TableOptions;
  source:'ai'|'fallback'|'local'|'choice';
  actorKey:string;
  helper?:string;
  guide?:string;
  inspiration:boolean;
  talkId?:string;
  point?:string;
};
export type Support = {help?:boolean;guidance?:boolean};
export type Receipt = {
  result:TableResult; draws:TableDraw[]; name:string; talkId?:string; point?:string;
  helper?:string; guide?:string; inspiration?:{old:number;next:number;index:number};
};
export const configFor=(p:TablePlan,s:Support):TableOptions=>({
  ...p.options,help:!!(p.helper&&s.help),guidance:!!(p.guide&&s.guidance&&(!s.help||p.helper!==p.guide))
});
export const seePlan=(p:TablePlan,s:Support={})=>previewTable(p.intent,p.actor,configFor(p,s));
export function throwPlan(p:TablePlan,s:Support={},previous:TableDraw[]=[],random?:(n:number)=>number):Receipt{
  const options=configFor(p,s);
  const pool=createPool(random,previous);
  const side=p.intent.pool??'P';
  let rolls = 0;
  const result=resolveTable(p.intent,p.actor,{...options,roll:n=>pool.take(side,n,
    n===4?'神导术':++rolls>2?'幸运重掷':p.intent.kind==='save'?'豁免':'检定').value});
  return {result,name:p.name,draws:pool.draws.slice(previous.length),talkId:p.talkId,point:p.point,
    helper:options.help?p.helper:undefined,guide:options.guidance?p.guide:undefined};
}
export function inspire(p:TablePlan, prior:Receipt,index:number,all:TableDraw[],random?:(n:number)=>number):Receipt{
  if(!p.inspiration||prior.inspiration||prior.result.passive||!Number.isInteger(index)||!prior.result.dice[index])
    throw new Error('没有可用的英雄激励或骰子');
  const pool=createPool(random,all);
  const next=pool.take(p.intent.pool??'P',20,'英雄激励');
  const dice=prior.result.dice.slice(),old=dice[index];
  dice[index]=next.value;
  let i=0;
  const result=resolveTable(p.intent,p.actor,{...configFor(p,{help:!!prior.helper,guidance:!!prior.guide}),
    luckyPair:false, roll:n=>n===4?prior.result.guidanceRoll!:dice[i++]});
  if (prior.result.luckyPair) Object.assign(result,{luckyPair:true,rerolledPair:prior.result.rerolledPair,chance:prior.result.chance,cleanChance:prior.result.cleanChance});
  return {...prior,result,draws:[...prior.draws,next],inspiration:{old,next:next.value,index}};
}

export function detail(r:TableResult){
  if(r.passive)return '被动 '+r.total+' / DC '+r.dc;
  if(!r.dice.length)return '免掷';
  return 'D20 '+(r.dice.length===1?r.chosen:r.dice.join('、')+' 取 '+r.chosen)
    +(r.guidanceRoll?'，神导 +'+r.guidanceRoll:'')+'，总计 '+r.total+' / DC '+r.dc;
}
export function talkDetail(r:TableResult){
  const x=r.social;
  if(!x)return '';
  return [x.grade,x.after?'兴趣 '+x.after.interest+'/5 · 耐心 '+x.after.patience+'/3':'',x.ending].filter(Boolean).join(' · ');
}
export function supportLabel(c:Receipt){
  return [c.result.rerolledPair&&'幸运护佑 · 双一已重掷',c.helper&&c.helper+'协助',c.guide&&c.guide+'施放神导术',c.inspiration&&'已消耗英雄激励 '+c.inspiration.old+' → '+c.inspiration.next].filter(Boolean).join(' · ');
}
const plain=(s?:string)=>String(s||'').replace(/[<>\n\r]/g,' ').slice(0,220);
export function lockedVerdict(receipts:Receipt[]){
  return receipts.map(c=>{
    const r=c.result;
    return ['<检定结果>','【系统盲骰仲裁最终裁决】'+plain(c.name)+' · '+plain(r.intent.action),
      [r.dice.length||r.passive?r.skill:'',r.intent.target,detail(r),r.outcome].map(plain).filter(Boolean).join(' · '),
      c.draws.map(d=>d.label+'='+d.value).join(' '),plain(supportLabel(c)),plain(talkDetail(r)),
      [r.reason&&r.reason!==r.consequence?plain(r.reason):'',r.breakdown.map(x=>plain(x.label)+(x.value>=0?'+':'')+x.value).join(' ')].filter(Boolean).join(' · '),
      plain(r.consequence),'</检定结果>'].filter(Boolean).join('\n');
  }).join('\n')+'\n按上面的裁决叙述本轮行动，不重复投骰、不改难度、不另输出判定卡。失败时不给折中收益。长交涉未收场只推进当前论点，收场按最终兴趣度执行。不要替玩家决定后续行动。';
}
