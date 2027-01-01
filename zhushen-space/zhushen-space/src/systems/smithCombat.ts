import type { BattleState, Combatant, CombatStatBlock } from '../store/combatStore';
import { isBrokenDurability } from './mvu/itemLifecycle';
import { statusChance } from './combatStatus';

// 工艺只随入场时真实穿戴的单件走。普通词条、显示名和战报文案都不是授权。
const signs = [
  '精铁长剑', '铁甲胸铠', '寒锋利刃', '玄铁重铠', '屠龙巨刃', '不灭战甲',
  '巡桥短剑', '折沿护肩', '回钩短槊', '分片胸甲', '叩盾锤', '驻潮臂铠', '余温环',
  '折光仪剑', '沉钟内甲', '静海断锋', '守夜活铠',
] as const;
type Sign = typeof signs[number];
export const SMITH_SKILL = '@smith/';
type Piece = { itemId: string; blueprintId: string; revision: number; effect: Sign };
type Fact = Piece & { detail: string };
type Gear = { id?: string; equipped?: boolean; durability?: string; category?: string;
  smith?: { blueprintId: string; revision: number; effect: string } };
export type SmithFight = {
  pieces: Piece[];
  facts: Fact[];
  used: Partial<Record<Sign, number>>;
  layers: { effect: Sign; amount: number }[];
  guard?: boolean;
  returnBlow?: boolean;
  heat?: boolean;
  escort?: string;
  split?: '近' | '远';
  pending?: '分片胸甲' | '守夜活铠';
  yieldAttack?: boolean;
  reflect?: number;
};

export function smithKit(gear: Gear[]) {
  const pieces: Piece[] = [];
  for (const g of gear) {
    const m=g.smith;
    if (!g.id || !g.equipped || !m?.blueprintId || !Number.isSafeInteger(m.revision) ||
        !['武器','防具','饰品'].includes(g.category??'') || isBrokenDurability(g.durability)) continue;
    const effect=signs.find(v=>v===m.effect);
    if(effect && !pieces.some(p=>p.itemId===g.id || p.effect===effect)) {
      pieces.push({ itemId:g.id, effect, blueprintId:m.blueprintId, revision:m.revision });
    }
  }
  return pieces.length ? {smithKit:pieces} : {};
}
const knownTags=['龙类','龙族','巨型','巨型生物','霸体','不可打断','寒冷免疫','冰冻免疫','不可斩断','剧情封印','灵魂契约'];
export function smithTags(values:{name?:string; tags?:string[]}[]) {
  const tags = [...new Set(values.flatMap(v=>[v.name||'',...(Array.isArray(v.tags)?v.tags:[])]).filter(t=>knownTags.includes(t)))];
  return tags.length ? { smithTags:tags } : {};
}
function tagged(state:BattleState,c:Combatant,...keys:string[]){
  const b=state.initialState[c.id];
  return keys.some(k=>b?.smithTags?.includes(k)||b?.molianTags?.includes(k)||c.status.some(s=>s.name===k));
}
export function smithStart(b:CombatStatBlock,id:string) {
  if(!b.smithKit?.length)return {};
  const smith:SmithFight={pieces:b.smithKit,used:{},facts:[],layers:[]};
  if(b.smithKit.some(p=>p.effect==='分片胸甲')){
    if(id==='B1')smith.pending='分片胸甲';
    else smith.split='近';
  }
  return {smith};
}
const alive=(c?:Combatant)=>!!c && !c.left && c.curHp>0;
const has=(c:Combatant,name:Sign)=>c.smith?.pieces.some(p=>p.effect===name);
const ready=(c:Combatant,name:Sign,limit=1)=>has(c,name) && (c.smith?.used[name]??0)<limit;
function spend(c:Combatant,name:Sign) {
  if(c.smith)c.smith.used[name]=(c.smith.used[name]??0)+1;
}
function report(c:Combatant,effect:Sign,detail:string,log:string[]){
  const item=c.smith?.pieces.find(p=>p.effect===effect);
  if(!item || !c.smith)return;
  log.push('【'+effect+'】'+detail+'。');
  if(c.smith.facts.length<64)c.smith.facts.push({...item,detail});
}
export function smithBattleFacts(state:BattleState,gear:Gear[]){
  if(state.training)return [];
  const items=smithKit(gear).smithKit??[];
  return (state.participants.B1?.smith?.facts??[]).filter(f=>items.some(p=>p.itemId===f.itemId&&
    p.effect===f.effect&&p.revision===f.revision&&p.blueprintId===f.blueprintId))
    .map(({itemId,effect,detail})=>({itemId,effect,detail}));
}
export function smithPrompt(b:BattleState) {
  const a=b.participants.B1;
  return b.active && !b.retreat && b.stage!=='ended' && alive(a) ? a.smith?.pending : undefined;
}
function gainShield(b:BattleState,a:Combatant,effect:Sign,percent:number,log:string[]) {
  const s=a.smith;
  if(!s)return;
  const max=b.initialState[a.id].maxHp;
  const active=s.layers.reduce((v,l)=>v+l.amount,0);
  const amount=Math.min(Math.floor(max*percent/100),Math.floor(max/10)-active);
  if(amount<=0)return;
  s.layers.push({effect,amount});
  a.curShield+=amount;
  a.maxShield=Math.max(a.maxShield,a.curShield);
  log.push('【'+effect+'】临时护盾 +'+amount+'。');
}
// 战前定向及濒危选择本身不占手次。守夜收回的是下一手进攻机会，不回溯刚刚的伤害。
export function chooseSmith(b:BattleState,accept:boolean,log:string[]) {
  const mode=smithPrompt(b), a=b.participants.B1,s=a?.smith;
  if(!mode||!s)return;
  delete s.pending;
  if(mode==='分片胸甲') {
    s.split=accept?'近':'远';
    log.push('分片胸甲装配为'+s.split+'防。');
  }else{
    if(accept){
      s.yieldAttack=true;
      gainShield(b,a,'守夜活铠',8,log);
      report(a,'守夜活铠','切为掩护，下一手停止进攻',log);
    }else log.push('守夜活铠保持进攻辅助，本场不再切换。');
  }
}

export function smithDefend(state:BattleState,a:Combatant,log:string[]){
  const s=a.smith;
  if(!s)return;
  if(ready(a,'铁甲胸铠')){
    spend(a,'铁甲胸铠');
    gainShield(state,a,'铁甲胸铠',4,log);
  }
  if(s.heat){
    delete s.heat;
    gainShield(state,a,'余温环',3,log);
  }
  if(ready(a,'巡桥短剑'))s.returnBlow=true;
}
export function smithAbsorb(a:Combatant,absorbed:number,log:string[]){
  const s=a.smith;
  if(!s?.layers.length || absorbed<=0)return;
  for(const layer of s.layers){
    const n=Math.min(layer.amount,absorbed);
    if(n>0){
      layer.amount-=n;absorbed-=n;
      report(a,layer.effect,'短盾实际吸收 '+n,log);
    }
  }
  s.layers=s.layers.filter(l=>l.amount>0);
}
// 旧制跨轮只保留锻造短盾，不能把普通格挡延期。
export function smithLayerTotal(c:Combatant) {
  return Math.min(c.curShield,c.smith?.layers.reduce((n,l)=>n+l.amount,0)??0);
}
export function smithBeginTurn(c:Combatant) {
  const s=c.smith;
  if(!s)return;
  delete s.guard;
  delete s.escort;
  if(s.yieldAttack)return;
  c.curShield-=smithLayerTotal(c);
  s.layers=[];
}
export function smithEndTurn(c:Combatant) {
  delete c.smithChill;
  if(c.smith?.yieldAttack){
    delete c.smith.yieldAttack;
    smithBeginTurn(c);
  }
}

type Move = '架稳'|'破盾重击'|'钩断蓄力'|'替身承冲'|'切断守护'|'斩鳞'|'折光';
export type SmithAction = { move: Move; id: string; source: Sign; target: string; desc: string; attack?: boolean };
export function smithActions(b:BattleState,a:Combatant) {
  const options:SmithAction[]=[];
  if(!a.smith||!alive(a)||a.charging||a.smith.pending||a.smith.yieldAttack||a.miefa?.reseal||a.miefa?.darkAt||
     a.molianSkillLock||a.status.some(s=>s.combat?.cannotAct||s.combat?.silenced))return options;
  function add(move:Move,source:Sign,target:string,desc:string,attack=false){
    options.push({move,source,target,desc,attack,id:SMITH_SKILL+move});
  }
  if(ready(a,'玄铁重铠',2))add('架稳','玄铁重铠',a.id,'防御，下次直伤另减 15%，剩 '+(2-(a.smith.used['玄铁重铠']??0))+' 次');
  for(const t of Object.values(b.participants)){
    if(!alive(t)||a===t||!b.initialState[t.id])continue;
    if(t.side===a.side){
      if(ready(a,'沉钟内甲'))add('替身承冲','沉钟内甲',t.id,'保护队友，代挡的首击再减 15%');
      continue;
    }
    const guard=t.guardedBy&&b.participants[t.guardedBy];
    const covered=!!guard&&guard!==t&&guard.side===t.side&&alive(guard);
    if(ready(a,'静海断锋')&&covered&&!tagged(b,t,'不可斩断','剧情封印','灵魂契约'))
      add('切断守护','静海断锋',t.id,'耗一手切断可斩断的普通保护，不造成伤害');
    if(covered)continue;
    if(ready(a,'叩盾锤')&&t.curShield>0)add('破盾重击','叩盾锤',t.id,'对盾 +25%，穿盾后的生命伤害 −15%',true);
    if(ready(a,'回钩短槊')&&t.charging&&!t.controlWard&&!tagged(b,t,'霸体','不可打断')){
      const chance=hookChance(b,a,t);
      add('钩断蓄力','回钩短槊',t.id,'放弃本击伤害，'+Math.round(chance*100)+'% 概率打断蓄力');
    }
    if(ready(a,'屠龙巨刃')&&dragon(b,t))add('斩鳞','屠龙巨刃',t.id,'对龙类或巨型目标重击，忽略 15% 可穿透护甲',true);
    const mark=prismMark(b,a,t);
    if(ready(a,'折光仪剑')&&mark)add('折光','折光仪剑',t.id,'消耗友方施加的'+mark.name+'，本击转为'+markElement(mark)+'属性',true);
  }
  return options;
}
function hookChance(b:BattleState,a:Combatant,t:Combatant) {
  const chance=statusChance({tag:'stun',resistType:'physical',chance:.85},b.initialState[a.id],b.initialState[t.id]).chance;
  return chance*(t.status.some(s=>s.id==='alchemy:龙之力')?.8:1);
}
function dragon(b:BattleState,t:Combatant){
  return b.initialState[t.id]?.pdef>0 && tagged(b,t,'龙类','龙族','巨型','巨型生物');
}
function markElement(s:Combatant['status'][number]){
  return s.combat?.tag==='burn'?'火':s.combat?.tag==='poison'?'毒':undefined;
}
function prismMark(b:BattleState,a:Combatant,t:Combatant) {
  return t.status.find(s=>s.source && s.source!==a.id && b.participants[s.source]?.side===a.side &&
    s.tone==='debuff' && s.combat?.removable!==false && markElement(s));
}
export function smithAction(b:BattleState,a:Combatant,id:string,ids:string[]){
  return ids.length===1?smithActions(b,a).find(m=>m.id===id && m.target===ids[0]):undefined;
}
export function castSmith(b:BattleState,a:Combatant,m:SmithAction,rand:()=>number,log:string[]) {
  const t=b.participants[m.target];
  const targetName=b.initialState[m.target].name;
  if(m.move!=='斩鳞')spend(a,m.source);
  switch(m.move){
    case '架稳':
      a.defending=true;a.smith!.guard=true;
      log.push('玄铁重铠架稳，放弃进攻。');break;
    case '替身承冲':
      a.defending=true;delete a.stance;t.guardedBy=a.id;a.smith!.escort=t.id;
      log.push('沉钟内甲护住'+targetName+'，放弃反击。');break;
    case '钩断蓄力':
      if(rand()<hookChance(b,a,t)){
        report(a,m.source,'打断'+targetName+'的「'+t.charging!.name+'」',log);
        delete t.charging;
      }else log.push(targetName+'抵抗了钩断，本次不造成伤害。');
      break;
    case '切断守护':
      delete t.guardedBy;
      report(a,m.source,'切断'+targetName+'的普通守护连接',log);
      break;
    case '折光': {
      const mark=prismMark(b,a,t)!;
      t.status=t.status.filter(s=>s!==mark);
      const elem=markElement(mark);
      report(a,m.source,'消耗'+mark.name+'，本击改为'+elem+'属性',log);
      return elem;
    }
  }
}

export function smithPierce(b:BattleState,a:Combatant,t:Combatant,heavy:boolean,pierce:number){
  return heavy && ready(a,'屠龙巨刃') && dragon(b,t) ? pierce+(1-pierce)*.15 : pierce;
}
export function smithPierced(a:Combatant,delta:number,log:string[]) {
  spend(a,'屠龙巨刃');
  if(delta>0)report(a,'屠龙巨刃','斩鳞忽略 15% 剩余装甲，护甲结算增加 '+delta+' 点',log);
}
export function smithRiposte(a:Combatant,n:number,log:string[]){
  if(!a.smith?.returnBlow || !ready(a,'巡桥短剑') || n<=0)return n;
  spend(a,'巡桥短剑');delete a.smith.returnBlow;
  const extra=Math.floor(n*6/100);
  if(extra>0)report(a,'巡桥短剑','守势还击增加 '+extra+' 点',log);
  return n+extra;
}

// 攻守双方不同来源的同击减免只取一项最强的防具，寒滞与防具合计最多 20%。
export function smithMitigate(b:BattleState,a:Combatant,t:Combatant,n:number,melee:boolean,original:string,log:string[]){
  if(n<=0)return n;
  const s=t.smith;
  let less=0;
  if(a.smithChill){
    const source=b.participants[a.smithChill];
    delete a.smithChill;
    less=Math.floor(n/10);
    if(less && source)report(source,'寒锋利刃','寒滞使'+b.initialState[a.id].name+'实际少打 '+less,log);
  }
  if(s){
    let effect:Sign|undefined,pct=0;
    if(s.escort===original && t.id!==original){
      delete s.escort;effect='沉钟内甲';pct=15;
    }else if(s.guard){
      delete s.guard;effect='玄铁重铠';pct=15;
    }else if(ready(t,'分片胸甲')&&s.split===(melee?'近':'远')){
      effect='分片胸甲';pct=12;spend(t,effect);
    }else if(!melee&&ready(t,'折沿护肩')){
      effect='折沿护肩';pct=8;spend(t,effect);
    }
    if(effect){
      const saved=Math.min(Math.floor(n*pct/100),Math.floor(n/5)-less);
      if(saved)report(t,effect,(effect==='沉钟内甲'?'代挡减伤 ':'减免直伤 ')+saved,log);
      less+=saved;
    }
  }
  return n-less;
}
export function smithStrike(a:Combatant,t:Combatant,n:number,hammer:boolean,log:string[]) {
  if(n<=0)return n;
  const shield=t.curShield;
  if(hammer){
    // 按破盾倍率折算用于消耗护盾的伤害预算，只让剩余部分乘生命伤害系数。
    const toShield=Math.min(shield,Math.floor(n*5/4));
    const spent=Math.ceil(toShield*4/5);
    const toLife=Math.floor((n-spent)*85/100);
    report(a,'叩盾锤','破盾重击用 '+spent+' 点预算削盾 '+toShield+'，剩余生命伤害预算 '+toLife,log);
    return toShield+toLife;
  }
  if(shield>0 && ready(a,'精铁长剑')){
    spend(a,'精铁长剑');
    const extra=Math.min(Math.max(0,shield-n),Math.floor(n*12/100));
    if(extra)report(a,'精铁长剑','试刃额外削盾 '+extra,log);
    return n+extra;
  }
  return n;
}
export function smithAfterHit(b:BattleState,a:Combatant,t:Combatant,lost:number,absorbed:number,elem:string|null,log:string[]){
  if(lost>0&&alive(t)&&ready(a,'寒锋利刃')){
    spend(a,'寒锋利刃');
    if(tagged(b,t,'寒冷免疫','冰冻免疫'))log.push('寒锋利刃的寒滞被免疫。');
    else{
      t.smithChill=a.id;
      log.push('寒锋利刃施加寒滞，目标下次直击伤害 −10%，至其本手结束。');
    }
  }
  if(alive(t) && t.smith && lost+absorbed>0 && elem==='火' && ready(t,'余温环')){
    t.smith.heat=true;spend(t,'余温环');
    log.push('余温环储热，下次防御转为短盾。');
  }
  if(t.id==='B1'&&alive(t)&&lost>0&&t.smith && t.curHp*4<b.initialState[t.id].maxHp && ready(t,'守夜活铠')){
    spend(t,'守夜活铠');
    t.smith.pending='守夜活铠';
  }
}
export function smithStopPush(t:Combatant,impact:number,text:string,log:string[]){
  if(impact<=0 || !t.defending || !ready(t,'驻潮臂铠') ||
     !/推开|击退|击飞|冲撞|撞退|冲击/.test(text) || /强制|场景|剧情/.test(text))return false;
  spend(t,'驻潮臂铠');
  report(t,'驻潮臂铠','防御时稳住身形，抵消击退破韧 '+impact,log);
  return true;
}
export function smithCanWard(t:Combatant){
  return ready(t,'不灭战甲') && alive(t);
}
export function smithWard(t:Combatant,prevented:number,maxHp:number) {
  if(!t.smith)return;
  spend(t,'不灭战甲');
  t.smith.reflect=Math.min(prevented,Math.floor(maxHp*3/100));
}
export function smithReflect(t:Combatant,reflect:(n:number)=>number,log:string[]){
  if(t.smith?.reflect==null)return;
  const n=t.smith.reflect;
  delete t.smith.reflect;
  const hit=n>0?reflect(n):0;
  report(t,'不灭战甲','余烬拦下致命直击，保留 1 生命，反震命中 '+hit,log);
}
