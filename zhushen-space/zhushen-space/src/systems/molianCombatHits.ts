/** 仅在真实命中目标上执行。护卫、替身、格挡和伤害免疫均先于取样和斩杀。 */
import type { BattleState, Combatant } from '../store/combatStore';
import type { Skill } from '../store/characterStore';
import {
  addWill, alive, byName, canExpose, edgeAction, equippedRelic, hasML, isBoss,
  isCore, maxEyes, noBlood, notifyML, recordML, releaseML, secure, tagged, ults,
  type MolianFight, type MolianHit, type MolianMove
} from './molianCombat';
import { echoML, expose, healML } from './molianCombatActions';

const elementNames=new Set(['fire','water','earth','ice','wind','lightning','thunder','火','水','土','冰','风','雷','火元素','水元素','土元素','冰元素','风元素','雷元素']);
function directElement(skill?:Skill) {
  const type=skill?.numeric?.element?.trim().toLowerCase();
  if(type)return elementNames.has(type);
  return skill?.tags?.some(t=>elementNames.has(t)) && !skill.tags.some(t=>/混合|复合|毒/.test(t));
}
function takeSource(b:BattleState,opponent:Combatant,log:string[]) {
  const m=b.participants.B1.molian!;
  if(!(m.drain||m.originOpen)||!m.s.origin||m.report.sourceLost||opponent.id==='B1')return;
  const blade=opponent.miefa?.plan.blade&&opponent.miefa.report.spirit==='刃内';
  if(!blade&&!tagged(b,opponent,'魔灵附刃'))return;
  m.report.sourceLost=Math.min(10,m.s.origin);
  recordML(m,'本源被夺');notifyML(m,log,'外放期间与魔灵对刃，失去 '+m.report.sourceLost+' 份本源。');
}
export function defendMolian(b:BattleState,a:Combatant,t:Combatant,skill:Skill|undefined,raw:number,melee:boolean,log:string[],hit:MolianHit) {
  const user=b.participants.B1,m=user.molian!;
  if(!alive(user))return raw;
  if(a.side!==user.side)m.counter=true;
  let n=raw;
  if(a.side!==user.side&&t.id===m.ward&&n>0){
    delete m.ward;n=Math.round(n*.65);addWill(m,log);notifyML(m,log,'钩援挡下 35% 的直击。');
    m.report.rescued=byName(b,t.id);recordML(m,'救援');
  }
  if(t===user && a.side!==user.side&&n>0) {
    if(melee)takeSource(b,a,log);
    if(m.partial){n=Math.round(n*.75);delete m.partial;}
    if(hasML(m,'E1')&&directElement(skill)){
      const saved=Math.floor(n*.20);n-=saved;
      if(saved>0)notifyML(m,log,'守望者抵御 '+saved+' 点自然元素伤害。');
      if(t.defending && saved>0 && !m.reflection){
        m.reflection=true;
        const back=Math.floor(Math.min(saved*.5,b.initialState[t.id].maxHp*.03));
        if(back>0&&!secure(b,a)){hit(t,a,back,'元素反噬');recordML(m,'元素反噬');}
      }
    }
  }
  if(m.frozen===t.id && n-t.curShield>=b.initialState[t.id].maxHp*.10) {
    t.status=t.status.filter(st=>st.id!=='ml/freeze');delete m.frozen;notifyML(m,log,'重创解除灵魂狩猎。');
  }
  return n;
}
function validExecution(move?:MolianMove) {
  return !!move && (ults.includes(move.name)||move.name==='断生'||move.name==='存在斩杀'||move.name==='处刑之舞·星辰震颤'&&(move.execute||move.cap!=null||move.power!==.8));
}
export function beforeMolianHit(b:BattleState,a:Combatant,t:Combatant,original:string,move:MolianMove|undefined,raw:number,stance:string|undefined,log:string[]) {
  const m=a.molian!,edge=!move||edgeAction(move.name);
  let n=raw;
  if(secure(b,t)||tagged(b,t,'免疫伤害')){
    m.ignored=true;notifyML(m,log,'实际目标受保护，魔镰收手。');return 0;
  }
  if(move&&validExecution(move)){
    m.checkOnce=true;
    if(original!==t.id || stance==='parry'){
      m.ignored=true;notifyML(m,log,'目标变化或镰刃被挑开，试斩失效。');return 0;
    }
    if(move.execute)n=t.curHp;
    if(move.cap!=null)n=Math.min(n,move.cap);
  }else if(edge&&!(m.s.weaponReady===false)){
    if(hasML(m,'A1'))n=Math.round(n*1.08);
    if(equippedRelic(m)&&(m.s.adapt??0)===0)n=Math.round(n*.9);
    if(m.sharp){n=Math.round(n*1.1);delete m.sharp;}
  }
  if(m.spareNow)n=Math.min(n,Math.max(0,t.curHp-1)+t.curShield);
  if(edge&&move&&n>0)takeSource(b,t,log);
  return n;
}
function openEye(m:MolianFight,t:Combatant,log:string[]){
  if(!equippedRelic(m)||m.spentEye||m.eyes>=maxEyes(m))return;
  m.eyes++;
  if(m.eyes>=3)m.will=Math.max(0,m.will-1);
  if(m.eyes===2)m.sharp=true;
  if(m.eyes===3)m.extend=true;
  if(m.eyes===4){m.doubleBreak=true;m.originOpen=true;}
  if(m.eyes===5){m.intercept=t.id;m.awakened=true;}
  m.report.opened=m.eyes;recordML(m,'开眼');
  notifyML(m,log,'罪目 · 第 '+m.eyes+' 眼，'+['','实刃辨血','下次直击增强','下一次挂镰延长','再生保护可多破一层，本源外放','武器苏醒，下一手须选择是否收回'][m.eyes]+'。');
}
function severRegen(b:BattleState,m:MolianFight,t:Combatant,log:string[]){
  if(isCore(b,t)) {
    if(!m.brokenCore.includes(t.id))m.brokenCore.push(t.id);
    const cores=b.initialState[t.id].lifeCores;
    if(cores&&cores.current>1)cores.current=Math.max(1,cores.current-(m.doubleBreak?2:1));
    notifyML(m,log,'再生来源已显形，尚未根除。');recordML(m,'复起');
  } else t.molianHealBlock=m.doubleBreak?2:1;
  delete m.doubleBreak;
}
export function afterMolianHit(b:BattleState,a:Combatant,t:Combatant,original:string,move:MolianMove|undefined,
  lost:number,absorbed:number,later:boolean,atk:number,log:string[],hit:MolianHit) {
  const m=a.molian!,r=m.report,n=move?.name||'',id=t.id;
  if(m.ignored||m.s.weaponReady===false||!alive(a))return;
  if(!alive(t)&&isCore(b,t)&&!t.molianSealed&&!m.returned.includes(id)&&n!=='存在斩杀'){
    t.curHp=Math.max(1,Math.ceil(b.initialState[id].maxHp*.25));m.returned.push(id);
    recordML(m,'复起');notifyML(m,log,byName(b,id)+' 从再生来源复起，出现新的实体。');
  }
  const edge=!move||edgeAction(n),valid=lost>0&&t.raidArmorDamage===undefined&&!noBlood(b,t);
  if(validExecution(move)){
    if(move?.execute){
      if(t.curHp<=0){
        r.executions++;recordML(m,'斩杀');
        if(n==='存在斩杀'){r.eradicated=byName(b,id);recordML(m,'根除');}
        notifyML(m,log,n+' 斩杀成立。');
      }else notifyML(m,log,'斩杀受免死、复活或防护抵消。');
    }
    if(move?.soul&&alive(t))hit(a,t,atk*move.soul,'刃吻·灵魂真伤');
    if(!move?.execute&&tagged(b,t,'精英')&&!m.broken.includes(id)&&!absorbed && lost>0 && !move?.soul)m.broken.push(id);
    if(move?.cap!=null)recordML(m,'破部位');
    if(isCore(b,t)&&n!=='存在斩杀')recordML(m,'复起');
    if(n==='处刑之舞·星辰震颤')delete m.arrow;
    delete m.locked;releaseML(m);return;
  }
  if(!lost&&!absorbed)return;
  if(original!==id&&move&&['回割','交叉回钩','截势','切断再生','原罪·镰吻'].includes(n)){
    releaseML(m);notifyML(m,log,'护卫改变了目标，原钩失效。');return;
  }
  if(n==='挂镰'||n==='能量镰影'){
    releaseML(m);delete m.heldChain;m.main=id;m.hooksUntil=m.steps+(m.extend?3:2);delete m.extend;
  }
  if(n==='副镰'){m.sub=id;m.hooksUntil=m.steps+2;recordML(m,'双挂');}
  if(n==='回割'){releaseML(m);recordML(m,'回割');}
  if(n==='交叉回钩'){delete m.sub;if(canExpose(b,t))expose(m,id);}
  if(n==='处刑之舞·星辰震颤')m.arrow=id;
  if(n==='原罪·镰吻'&&!m.separated.includes(id))m.separated.push(id);
  if(n==='切断再生')severRegen(b,m,t,log);
  if(n==='截势'||n==='灵魂武器·刃'||n==='灵魂武器·锤'){
    if(t.charging&&!tagged(b,t,'不可打断')){
      delete t.charging;
      if(n==='截势'){
        if(canExpose(b,t))expose(m,id);
        recordML(m,'截势');addWill(m,log);
      }
      notifyML(m,log,'蓄力被打断。');
    }else if(n==='截势')m.partial=true;
    if(n==='灵魂武器·锤'&&!isBoss(b,t))t.molianSkillLock=true;
  }
  if(edge&&!later&&valid){
    if(m.plan.eye==='以血开眼'&&move)openEye(m,t,log);
    else if(m.sample===id&&n==='回割'&&hasML(m,'B3')&&!m.drain){
      delete m.sample;healML(b,a,a,Math.min(lost*.2,b.initialState[a.id].maxHp*.04),log);
    }else if(hasML(m,'A3')&&alive(t)){
      m.sample=id;m.freshUntil=m.steps+3;recordML(m,'取样');
    }
  }
  if(!later&&m.firePending&&!m.spareNow&&alive(t)){
    delete m.firePending;t.molianHealBlock=1;
    const ratio=Math.max(.1,1-(b.initialState[id].soulStrength??0)/Math.max(atk*20,1));
    hit(a,t,atk*.30*ratio,'黑焰·魂伤');
  }
  if(!later&&move&&!m.spareNow&&edge&&alive(t))echoML(b,a,t,20,log,hit);
}
