import { useResource, type CustomResource } from '../store/resourceStore';
import { usePlayer } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useCombat } from '../store/combatStore';
import { playerMaxHp, playerMaxEp, playerResourceMax, syncPlayerVitalsMax } from './playerVitals';
import { runStateTransaction } from './stateTransaction';
import { ratioOf } from './derivedStats';
import { emptyPower, blankBars, powerError, type PowerDraft, type PowerForm, type PowerState, type Link } from './powerRules';

export function onlinePowerBlocked() {
  const status=useMp.getState().status;
  return status==='connected' || status==='connecting';
}
const limit = (r:CustomResource) => Math.min(playerResourceMax(r), Math.max(0,r.cur));
const info = (s:string,n:number) => String(s??'').replace(/[\p{C}<>|{}"\\]/gu,' ').trim().slice(0,n);
const formsNow = (power?:PowerState) => power?.enabled ? power.forms : [];
const activeOf = (p?: PowerState) => formsNow(p).find(f=>f.id===p?.activeId);
const hands = () => useCharacters.getState().characters.B1?.skills ?? [];

export function powerEditorDraft(): PowerDraft {
  const {resources,power}=useResource.getState();
  const profile=usePlayer.getState().profile;
  const ratio=ratioOf(profile);
  const links:Link[]=hands().flatMap(sk=>{
    const cost=sk.numeric?.resCost,gate=sk.numeric?.resGate;
    const fuel=cost?.id || gate?.id;
    return fuel && resources.some(r=>r.id===fuel) ? [{ skill:sk.id, fuel, cost:cost?.amount??0, gate:gate?.amount??0 }] : [];
  });
  const {hpLabel,epLabel,barStyle}=profile;
  const parked=power?.parked;
  const bars = parked?.bars ?? { hpLabel, epLabel, barStyle, hpRatio:ratio?.hp, epRatio:ratio?.ep };
  const skills=new Set(hands().map(s=>s.id));
  return structuredClone({
    enabled:power?.enabled ?? !!(resources.length || hpLabel || epLabel || ratio || (barStyle && barStyle!=='classic')),
    name:power?.name, forms:power?.forms ?? [], styleId:power?.styleId, bars,
    resources:(parked?.resources ?? resources).map(r=>({...r,cur:limit(r)})),
    links:(parked?.links ?? links).filter(l=>skills.has(l.skill)),
  });
}

function record(p:PowerState, message:string): PowerState {
  return {...p, log:[message,...(p.log??[])].slice(0,12)};
}

/** 编辑器仅提交快照，旧局的技能、当前值或形态已变时不能用旧草稿覆盖。 */
export function savePowerDraft(next:PowerDraft, original:PowerDraft) {
  if (onlinePowerBlocked() || useCombat.getState().battle?.active) return '联机和战斗期间不能修改体系。';
  if (JSON.stringify(powerEditorDraft())!==JSON.stringify(original)) return '角色资料已变化，请关闭后重新打开。';
  const d=structuredClone(next);
  const store=useResource.getState();
  const old=store.power ?? emptyPower();
  if (old.activeId && d.enabled && (JSON.stringify(d.forms)!==JSON.stringify(original.forms) ||
    JSON.stringify(d.resources)!==JSON.stringify(original.resources) || JSON.stringify(d.links)!==JSON.stringify(original.links)))
    return '请先解除当前形态，再修改能量、技能或形态规则。';
  if (d.enabled) {
    const problem=powerError(d,playerResourceMax,{hp:playerMaxHp(d.bars),ep:playerMaxEp(d.bars)});
    if(problem) return problem;
  }
  d.bars.hpLabel=d.bars.hpLabel?.trim() || '';
  d.bars.epLabel=d.bars.epLabel?.trim() || '';
  for(const r of d.resources) r.name=r.name.trim();
  for(const f of d.forms) f.name=f.name.trim();
  // 切回默认只停用已保存的自定义方案，未保存的新空行不能把旧配置挤掉。
  const plan=d.enabled ? d : original;
  const kept = new Set(plan.forms.map(f=>f.id));
  const power:PowerState={
    ...old,enabled:d.enabled, name:plan.name?.trim()||undefined, styleId:d.styleId, forms:plan.forms,
    activeId:d.enabled?old.activeId:'', elapsed:d.enabled?old.elapsed:0,
    cooldowns:Object.fromEntries(Object.entries(old.cooldowns).filter(([key])=>kept.has(key))),
    parked:d.enabled?undefined:{bars:plan.bars,links:plan.links,resources:plan.resources},
  };
  const ended=activeOf(old);
  if (!d.enabled && ended) power.cooldowns[ended.id]=ended.cooldown;
  const available=d.enabled?d.links:[];
  const formerlyBound=new Set(original.links.map(l=>l.skill));
  return runStateTransaction('保存力量体系',()=>{
    const bars=d.enabled?d.bars:blankBars();
    usePlayer.getState().setProfile({...blankBars(),...bars,...{hpPerCon:undefined,hpPerInt:undefined,epPerInt:undefined,epPerCon:undefined}});
    for(const sk of hands()) {
      const binding=available.find(l=>l.skill===sk.id);
      if(!binding&&!formerlyBound.has(sk.id)) continue;
      const numeric={...sk.numeric,kind:'skill' as const};
      if (binding?.cost) numeric.resCost={id:binding.fuel,amount:binding.cost}; else delete numeric.resCost;
      if (binding?.gate) numeric.resGate={id:binding.fuel,amount:binding.gate}; else delete numeric.resGate;
      useCharacters.getState().updateSkill('B1',sk.id,{numeric});
    }
    useResource.setState({resources:d.enabled?d.resources:[],power:record(power,d.enabled?'已保存自定义体系':'已切换默认体系，自定义配置保留')});
    syncPlayerVitalsMax();
    return '';
  });
}

export type PowerVitals = {hp:number;maxHp:number;mp?:number;maxMp?:number};
const builtIn = (id:string) => id==='@hp'||id==='@ep';
// 血蓝只在规则计算时作为来源，不进入额外能量列表，也不写入战斗外的旧血蓝。
function sources(forms:PowerForm[],rows:CustomResource[],v:PowerVitals=useGame.getState().player):CustomResource[]{
  if(!forms.some(f=>builtIn(f.fuel)))return rows;
  const {hpLabel,epLabel}=usePlayer.getState().profile;
  return [...rows,
    {id:'@hp',name:hpLabel||'生命 HP',cur:v.hp,max:v.maxHp},
    {id:'@ep',name:epLabel||'蓝量 EP',cur:v.mp??0,max:v.maxMp??1}];
}
function commitPower(next:{power:PowerState;resources:CustomResource[]},v?:PowerVitals){
  const prior=useResource.getState().resources;
  const rows=next.resources.filter(row=>{
    if(!builtIn(row.id))return true;
    const field=row.id==='@hp'?'hp':'mp';
    const game=useGame.getState();
    if(v) {
      if(v[field]!==undefined && v[field]!==row.cur) v[field]=row.cur;
    } else if(game.player[field]!==row.cur) game.setPlayerField(field,row.cur);
    return false;
  });
  useResource.setState({power:next.power,resources:rows.length===prior.length && rows.every((r,i)=>r===prior[i])?prior:rows});
}

export function formReason(f:PowerForm,p:PowerState,rows:CustomResource[]) {
  if (!p.enabled || onlinePowerBlocked()) return '仅限单机自定义模式';
  if (p.activeId) return p.activeId===f.id ? '已开启' : '先解除当前形态';
  const cd=p.cooldowns[f.id]??0;
  if (cd>0) return '冷却剩余 '+cd+' 次';
  const r=rows.find(b=>b.id===f.fuel);
  if(!r) return '未绑定能量';
  const value=limit(r),max=playerResourceMax(r);
  if(f.mode==='heat') return value+f.cost>=max ? '剩余容量不足' : '';
  const need=Math.max(f.gate, f.cost+(f.fuel==='@hp'?1:0)+(f.upkeep>0?1:0));
  return value<need ? r.name+' 还差 '+(need-value) : '';
}

function shift(p:PowerState,rows:CustomResource[],id:string,reason:string) {
  const f=p.forms.find(o=>o.id===(id||p.activeId))!;
  if (!id) {
    const next={...p, activeId:'', elapsed:0, cooldowns:{...p.cooldowns,[f.id]:f.cooldown}};
    return {power:record(next,f.name+' · '+reason),resources:rows};
  }
  const r=rows.find(b=>b.id===f.fuel)!;
  const cur=limit(r)+(f.mode==='heat'?f.cost:-f.cost);
  const next={...p,activeId:id,elapsed:0};
  const note=f.name+' · '+reason+(f.cost?' · '+r.name+' '+limit(r)+'→'+cur:'');
  return {power:record(next,note),resources:rows.map(b=>b===r?{...b,cur}:b)};
}

export function changePowerForm(id:string,vitals?:PowerVitals):string {
  const {power:p,resources}=useResource.getState();
  if(!p?.enabled || onlinePowerBlocked()) return '仅限单机自定义模式';
  const f=p.forms.find(o=>o.id===(id||p.activeId));
  if(!f) return '形态已变化';
  if(id && (vitals??useGame.getState().player).hp<=0)return '生命耗尽';
  const rows=sources([f],resources,vitals);
  const reason=id?formReason(f,p,rows):'';
  if(reason) return reason;
  commitPower(shift(p,rows,id,id?'手动开启':'主动解除'),vitals);
  return '';
}

export function powerCombat(vitals?:PowerVitals){
  const {power:p,resources}=useResource.getState();
  const forms=onlinePowerBlocked()?[]:formsNow(p);
  const rows=sources(forms,resources,vitals);
  const active=forms.find(f=>f.id===p?.activeId);
  return {
    activeId:active?.id??'', attackPct:active?.attackPct??0, defensePct:active?.defensePct??0,
    locked:(skillId:string)=>!!skillId && !active?.skills.includes(skillId) && forms.some(f=>f.skills.includes(skillId)),
    forms:forms.map(f=>({id:f.id,name:f.name,reason:formReason(f,p!,rows)})),
  };
}

/** 普通/MVU、自动/手动战斗都从同一份快照计算。check 仅检查阈值，不推进计时。 */
export function finishPowerAction(event:'combat'|'story'|'check', vitals?:PowerVitals): string {
  const state=useResource.getState(), old=state.power;
  if (!old?.enabled || onlinePowerBlocked()) return '';
  const turn=useMisc.getState().turnCount;
  const story=event==='story';
  if(story && (turn===old.lastStory || useCombat.getState().battle?.active)) return '';
  const tick=(f:PowerForm)=>event!=='check' && (f.clock==='both'||f.clock===event);
  const {hp,maxHp}=vitals??useGame.getState().player;
  let p:PowerState={...old,cooldowns:{...old.cooldowns},...(story?{lastStory:turn}:{})};
  const notes:string[]=[];
  const f=activeOf(p);
  let rows=sources(p.forms,state.resources,vitals);
  if(story) rows=rows.map(r=>{
    if(!r.perStory)return r;
    const cur=Math.min(playerResourceMax(r),Math.max(0,limit(r)+r.perStory));
    if(cur===r.cur)return r;
    notes.push(r.name+' '+r.cur+'→'+cur);
    return {...r,cur};
  });
  for(const entry of p.forms)if(tick(entry)&&(p.cooldowns[entry.id]??0)>0)p.cooldowns[entry.id]--;
  if(f){
    const r=rows.find(b=>b.id===f.fuel);
    let end=r?'':'能量条失效';
    if(tick(f)) p.elapsed++;
    if(r){
      const max=playerResourceMax(r),before=limit(r);
      const delta=tick(f)?f.upkeep*(f.mode==='heat'?1:-1):0;
      const floor=f.fuel==='@hp' && before>0?1:0;
      const cur=Math.max(floor,Math.min(max,before+delta));
      if(cur!==r.cur){
        rows=rows.map(b=>b===r?{...b,cur}:b);
        notes.push(f.name+' · '+r.name+' '+before+'→'+cur);
      }
      if(f.mode==='heat' && cur>=max) end='达到上限，自动解除';
      if(f.mode==='spend' && cur===floor && f.upkeep>0) end=floor?'保留最后 1 点生命，自动解除':'能量耗尽，自动解除';
    }
    if(f.duration>0 && p.elapsed>=f.duration) end='持续结束';
    if(hp<=0)end='生命耗尽，自动解除';
    if(end){
      const exit=shift(p,rows,'',end);
      p={...exit.power,log:p.log};notes.push(exit.power.log[0]);
    }
  }else if(hp>0){
    const ready=p.forms.find(v=> v.trigger!=='manual' && (event==='check'?v.clock!=='story':tick(v)) &&
      (v.trigger==='ready'||(maxHp>0 && hp*100<=maxHp*v.hpBelow)) && !formReason(v,p,rows));
    if(ready){
      const auto=shift(p,rows,ready.id,'自动开启');
      rows=auto.resources;p={...auto.power,log:p.log};notes.push(auto.power.log[0]);
    }
  }
  const message=notes.join(' · ');
  commitPower({power:message?record(p,message):p,resources:rows},vitals);
  return message;
}

export function powerProtectedResource(id:string) {
  const {resources,power}=useResource.getState();
  const row=resources.find(r=>r.id===id);
  return !!(row?.localOnly || row?.perStory) || activeOf(power)?.fuel===id;
}

export function powerContext():string {
  const {resources, power:p}=useResource.getState();
  if(!p?.enabled || onlinePowerBlocked())return '';
  const f=activeOf(p);
  const visible=resources.filter(r=>r.inject!==false);
  const usesVitals=p.forms.some(o=>builtIn(o.fuel));
  if(!visible.length && !f && !p.name && !usesVitals)return '';
  const lines=['【力量体系·前端结算】仅叙述已生效效果。禁止再次扣费、重复加成、创设或切换形态。'];
  if(p.name)lines.push('体系 '+info(p.name,24)+'。');
  if(usesVitals)lines.push('形态启动与维持费由前端处理。正文及变量只报独立伤害、恢复和技能结算后的血蓝，不含本轮形态费用。');
  if(f && builtIn(f.fuel) && f.clock!=='combat' && f.upkeep)lines.push('前端另扣 '+(f.fuel==='@hp'?'HP':'EP')+' '+f.upkeep+'。');
  const owned=visible.filter(r=>powerProtectedResource(r.id)).map(r=>info(r.name,24));
  if(f) {
    lines.push('当前形态 '+info(f.name,24)+'，战斗攻击+'+f.attackPct+'%，防御+'+f.defensePct+'%'+
      (f.duration?'，剩余 '+(f.duration-p.elapsed)+' 次':'')+(f.appearance?'。临时外观 '+info(f.appearance,120)+'，不改永久外貌':''));
  }else if(p.forms.length) lines.push('当前未变身。');
  if(owned.length)lines.push('只读能量 '+owned.join('、')+'。');
  const combat=powerCombat();
  const unavailable=hands().filter(s=>combat.locked(s.id)).map(s=>info(s.name,24));
  if(unavailable.length)lines.push('当前不可用的形态技能 '+unavailable.join('、')+'。');
  if(visible.length===resources.length && p.log.length)lines.push('已结算 '+info(p.log[0],120));
  return lines.join(' ').slice(0,500);
}
