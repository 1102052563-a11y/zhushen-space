/** 魔镰行动只处理 settleAction 的当前战斗副本，结算前不提交任何永久记录。 */
import type { BattleState, Combatant, CombatActionKind } from '../store/combatStore';
import { recoverLife } from './combatSpecial';
import {
  addWill, alive, byName, clearMLPlan, haltML, isBoss, isLocked,
  noBlood, notifyML, planFor, recordML, releaseML, secure, tagged, ults, verdict, loanIsE, loanIsF,
  type MolianFight,type MolianHit,type MolianMove
} from './molianCombat';

export function preserve(m:MolianFight) {
  if(m.main)m.hooksUntil=m.steps+2;
  if(m.breach)m.exposedUntil=m.steps+2;
}
export function expose(m:MolianFight,id:string) {
  m.breach=id;m.exposedUntil=m.steps+2;
  if(m.main===id)m.hooksUntil=m.steps+2;
}
export function healML(b:BattleState,a:Combatant,t:Combatant,amount:number,log:string[]) {
  if(!alive(a)||!alive(t)||amount<1)return;
  const hp=t.curHp,m=a.molian!;
  recoverLife(b,t,Math.floor(amount),b.initialState[t.id].maxHp);
  const hpGain=Math.max(0,t.curHp-hp);
  if(!hpGain)return;
  m.report.healed+=hpGain;
  (a.stats??={dealt:0,taken:0,healed:0}).healed+=hpGain;
  notifyML(m,log,byName(b,t.id)+' 实得治疗 '+hpGain+' HP。');
}
export function closeEyes(m:MolianFight,log:string[]) {
  m.eyes=0;m.spentEye=true;
  delete m.awakened;delete m.extend;delete m.doubleBreak;delete m.originOpen;delete m.sharp;
  recordML(m,'闭眼');notifyML(m,log,'罪目已收回，当前战斗不再睁眼。');
}
export function cleanseMolian(b:BattleState,t:Combatant,log:string[]) {
  const m=b.participants.B1?.molian;
  if(!m)return;
  if(t.id===m.echoTarget){delete m.echoTarget;delete m.prediction;m.echo=0;notifyML(m,log,'净化清除了即死值。');}
  if(t.id===m.drain){haltML(m);notifyML(m,log,'血印被净化，汲血中止。');}
  if(t.id===m.sample)delete m.sample;
  if(t.id===m.breach)delete m.breach;
  if(t.id===m.frozen)delete m.frozen;
  delete t.molianHealBlock;delete t.molianSkillLock;
}
function addSeen(b:BattleState,m:MolianFight,t:Combatant,log:string[],strip=false) {
  const label=byName(b,t.id),id=t.id;
  if(tagged(b,t,'幻象','替身')&&!strip) {
    notifyML(m,log,label+' 显出伪装痕迹，仍须查清本体。');return;
  }
  if(strip)t.status=t.status.filter(v=>!['幻象','替身','伪装'].includes(v.name));
  if(tagged(b,t,'幻象','替身')){notifyML(m,log,label+' 是替身，不能确认原身身份。');return;}
  if(!m.seen.includes(id))m.seen.push(id);
  recordML(m,'辨迹');
  notifyML(m,log,label+' 已查明。'+(b.initialState[id].molianTags?.join('、')|| (noBlood(b,t)?'无有效血样':'未发现其他可核实的特殊性质'))+'。');
}
export function interceptMolian(b:BattleState,a:Combatant,what:'hit'|'protect'|'flee',log:string[],fiveLock=false) {
  const user=b.participants.B1,m=user?.molian;
  if(!m||!alive(user))return false;
  if(what==='hit'){
    if(a!==user)return false;
    if(m.clone&&!fiveLock) {
      const cost=Math.min(a.curHp-1,Math.floor(a.curHp*.10));
      a.curHp-=cost;haltML(m);delete m.clone;
      recordML(m,'替身');notifyML(m,log,'替身代受，支付 '+cost+' HP，停止汲血。');return true;
    }
    if(m.dodge&&!isLocked(b,a)&&!fiveLock){
      delete m.dodge;notifyML(m,log,'魔镰穿空，避开这次直击。');return true;
    }
    return false;
  }
  if(a.side===user.side || m.intercept!==a.id)return false;
  delete m.intercept;
  if(what==='flee'){m.trapped=a.id;preserve(m);}
  notifyML(m,log,byName(b,a.id)+(what==='flee'?' 的撤离被截断。':' 未能施展护卫。'));return true;
}
function payForFire(m:MolianFight,log:string[]) {
  m.will--;recordML(m,'附火');notifyML(m,log,'黑焰已附击。');
}
export function castMolian(b:BattleState,a:Combatant,t:Combatant,move:MolianMove,log:string[]) {
  const m=a.molian!,s=m.s,r=m.report,id=t.id,n=move.name,max=b.initialState[a.id].maxHp;
  const p=planFor(b,a,n);m.plan=p;
  if(s.practice?.startsWith('loan.')){
    if(loanIsE(n,p))m.loanE=true;
    if(loanIsF(n))m.loanF=true;
  }
  a.curEp-=move.cost;m.usedMove=n;
  if(!r.used.includes(n))r.used.push(n);
  notifyML(m,log,'魔镰 · '+n+' · '+byName(b,id)+(move.cost?'（'+move.cost+' EP）':'')+'。');
  if(p.eye==='提前闭眼'||m.awakened&&!n.startsWith('五眼·'))closeEyes(m,log);
  if(p.spare==='留手'){m.spareNow=true;haltML(m);delete m.prediction;}
  if(p.heat==='附火'){payForFire(m,log);m.firePending=true;}
  if(p.drain==='取样开启'&&m.sample) {
    m.drain=m.sample;delete m.sample;m.portions=2;
    m.givenTo=b.order.find(k=>byName(b,k)+' · '+k===p.share);
    recordML(m,'汲血');if(s.origin)recordML(m,'暴露本源');
  }
  if(p.drain==='立即停汲'){haltML(m);r.stop=true;recordML(m,'收镰');}
  if(p.drain==='续第三口'){m.will--;m.continued=true;m.portions++;}
  if(p.read!=='不押'){
    if(m.echoTarget!==id){m.echo=0;m.echoTarget=id;}
    m.prediction=p.read;notifyML(m,log,'预判 '+byName(b,id)+' 将'+p.read+'。');
  }
  if(n!=='魔镰·命陨')delete m.locked;
  if(n!=='处刑之舞·星辰震颤')delete m.arrow;
  if(p.lock==='五重锁定'){
    m.locked=id;preserve(m);recordML(m,'锁定');
    notifyML(m,log,'五重锁定蓄势。下次可免费落镰，受控或改招时锁定解除。');return;
  }
  if(ults.includes(n))m.ultAfter=m.steps+3;
  if(n==='魔镰·命陨'){haltML(m);delete m.sample;}
  if(p.mark==='焚迹'){m.will--;recordML(m,'焚迹');}
  if(p.mark==='烙痕'){m.will--;m.branded=id;m.markedUntil=m.steps+3;}
  const protect=()=>{m.ward=id;if(n==='止焰'){m.report.rescued=byName(b,id);recordML(m,'救援');}};
  const separate=(key:string)=>{if(!m.separated.includes(key))m.separated.push(key);};
  switch(n){
    case '守钩':case '汲血·守势':case '回响·候招':preserve(m);a.defending=true;break;
    case '钩援':protect();releaseML(m);break;
    case '副钩救援':protect();m.sub=id;preserve(m);break;
    case '收镰':
      if(m.main&&alive(b.participants[m.main])&& !secure(b,b.participants[m.main])){
        if(m.breach===m.main)recordML(m,'避免斩杀');
        addWill(m,log);recordML(m,'主动收势');
      }
      r.stop=true;recordML(m,'收镰');haltML(m);releaseML(m);break;
    case '黑焰自疗':case '分焰':
      m.will--;healML(b,a,t,max*.06,log);recordML(m,n==='分焰'?'分焰':'自疗');break;
    case '黑焰替身':m.will--;m.clone=true;preserve(m);break;
    case '魔镰·瞬时':expose(m,id);break;
    case '灵魂武器·魔镰':m.will--;expose(m,id);m.soulForm='镰';break;
    case '穿空避击':m.will--;m.dodge=true;m.soulForm='镰';preserve(m);break;
    case '灵魂武器·刃':m.soulForm='刃';break;
    case '灵魂武器·锤':m.soulForm='锤';break;
    case '处刑之舞·星辰震颤':m.soulForm='弓';break;
    case '回响·禁疗':m.lifeBan=true;break;
    case '改判':m.reshaped=true;preserve(m);break;
    case '辨迹':addSeen(b,m,t,log,p.mark==='焚迹');preserve(m);break;
    case '循源追踪':case '猎迹回溯':case '逆寻':
      addSeen(b,m,t,log,n==='逆寻');preserve(m);
      if(m.seen.includes(id)){
        r.tracked=byName(b,id);recordML(m,'追踪');
        if(n==='猎迹回溯'&&!b.initialState[id].isTransient&&!id.startsWith('MP_'))
          r.pursue={id,name:r.tracked};
      }
      if(n==='逆寻'){separate(id);expose(m,id);}
      break;
    case '交叉回钩':
      if(m.sub!==id){delete t.guardedBy;delete m.sub;preserve(m);notifyML(m,log,'消耗副链，拆除护卫。');}break;
    case '两端截路':m.intercept=id;preserve(m);break;
    case '灵魂狩猎':
      if(isBoss(b,t)){if(!tagged(b,t,'不可打断'))delete t.charging;}
      else {
        m.frozen=id;m.frozenUntil=m.steps+3;
        t.status.push({id:'ml/freeze',tone:'debuff',name:'灵魂狩猎',source:a.id,addedAt:b.round,startTurn:b.round,combat:{cannotAct:true}});
      }
      break;
    case '临阵收回':r.stop=true;recordML(m,'避免斩杀');recordML(m,'收镰');
      if(p.cancel==='归鞘保钩')preserve(m);else releaseML(m);
      if(p.cancel==='转为意志')addWill(m,log);
      haltML(m);break;
    case '分辨宿主':
      separate(id);
      if(tagged(b,t,'宿主'))for(const v of Object.values(b.participants)){
        if(v.side===t.side&&tagged(b,v,'寄生体')&&m.seen.includes(v.id))separate(v.id);
      }
      recordML(m,'分辨宿主');preserve(m);break;
    case '辨锁':{
      const list=[isLocked(b,a,t)?'空间受限':'空间可达',t.guardedBy?'护卫中':'肉体未见护卫',
        b.initialState[id].soulStrength!=null?'灵魂强度 '+b.initialState[id].soulStrength:'灵魂未知',
        tagged(b,t,'替身')?'命定替身':'命定未知',tagged(b,t,'可切断联系')?'联系可断':'因果未知'];
      if(p.mark==='照见'){
        m.will--;
        const owner=t.guardedBy||t.status.find(st=>/锁定|封锁|束缚/.test(st.name))?.source;
        list.push(owner?'锁定来源 · '+byName(b,owner):'锁定来源未知');
      }
      notifyML(m,log,list.join(' · ')+'。');preserve(m);break;
    }
    case '罪业·净化':{
      const others=Object.values(b.participants).filter(x=>alive(x)&&x.side===a.side&&x.id!==id);
      const host=Object.values(b.participants).some(x=>tagged(b,x,'宿主')&&!m.separated.includes(x.id));
      for(const q of [t,...(!host?others.slice(0,2):[])])q.status=q.status.filter(v=>!['侵蚀','污染','深渊侵蚀','毒素'].includes(v.name));
      m.will=0;recordML(m,'净化');break;
    }
    case '封源':m.will-=2;t.molianSealed=true;r.sealed=byName(b,id);recordML(m,'封源');break;
    case '存在斩杀':m.will=0;m.s.noHeal=true;haltML(m);break;
    case '向光':
      m.will=0;s.noHeal=true;s.lightSpent=true;haltML(m);releaseML(m);r.severed=byName(b,id);recordML(m,'向光');
      if(s.route==='dance'){m.echo=0;t.molianSkillLock=true;}
      if(s.route==='hunt')s.retreat=false;
      t.molianSealed=true;t.left=true;break;
    case '止焰':m.burning=true;m.will=0;haltML(m);if(m.eyes)closeEyes(m,log);t.left=true;protect();break;
    case '归途':case '归火·同行撤离':
      r.retreated=true;b.retreat=true;recordML(m,'撤离');
      a.left=true;
      if(n==='归火·同行撤离'){t.left=true;r.rescued=byName(b,id);recordML(m,'救援');}

      break;
    case '主动闭眼':case '五眼·收回':closeEyes(m,log);a.defending=true;preserve(m);break;
    case '五眼·强取':
      a.curHp-=Math.min(Math.floor(a.curHp*.15),a.curHp-1);m.will=0;m.burning=true;m.intercept=id;
      r.refusal=!!s.overdrawn;r.overdraw=true;recordML(m,'反噬');closeEyes(m,log);haltML(m);
      notifyML(m,log,r.refusal?'罪目拒绝响应，转用普通持镰方式。':'强取反噬，黑焰已熄。');break;
  }
  if(move.cancel){
    interceptMolian(b,t,'hit',log);
    notifyML(m,log,move.note);releaseML(m);return;
  }
  if(!move.power)return;
  const targets=[id];
  if(n==='魔镰·罪恕'&&tagged(b,t,'同源')){
    targets.push(...b.order.filter(k=>{const v=b.participants[k];return k!==id&&alive(v)&&v.side===t.side&&tagged(b,v,'同源')&&!secure(b,v);}).slice(0,2));
  }
  return {power:move.power,targets};
}

export function echoML(b:BattleState,user:Combatant,t:Combatant,amount:number,log:string[],hit:MolianHit) {
  const m=user.molian!;
  if(m.echoTarget!==t.id||!alive(t)||m.checkOnce||secure(b,t)||m.spareNow)return;
  m.echo=Math.min(m.echo+amount,100);
  notifyML(m,log,byName(b,t.id)+' 即死值 '+m.echo+'/100。');
  if(m.echo<100)return;
  if(m.s.stage>=14&&!m.s.lightSpent&&tagged(b,t,'可切断联系')&&m.separated.includes(t.id)&&m.brokenCore.includes(t.id)){
    notifyML(m,log,'此目标的回响已满，保留至向光裁定。');return;
  }
  m.echo=0;m.checkOnce=true;recordML(m,'即死');
  if(m.reshaped){delete m.reshaped;t.molianSkillLock=true;notifyML(m,log,'改判封技，放弃斩杀。');return;}
  const rule=verdict(b,user,t,'死之回响');
  notifyML(m,log,'回响 · '+rule.note+'。');
  if(rule.cancel)return;
  if(rule.execute){
    hit(user,t,t.curHp,'死之回响',true);
    if(t.curHp<=0){m.report.executions++;recordML(m,'斩杀');}
  } else {
    const n=Math.round(b.initialState[user.id].patk*rule.power);
    hit(user,t,Math.min(rule.cap??n,n),'回响·破防');
    if(tagged(b,t,'精英')&&!m.broken.includes(t.id))m.broken.push(t.id);
  }
}
export function beginMolianAction(b:BattleState,a:Combatant,controlled:boolean,log:string[]) {
  const user=b.participants.B1,m=user.molian!;
  m.health=a.curHp;m.counter=false;m.reflection=false;m.checkOnce=false;
  if(a!==user)return;
  // 只记录实际进入的本人行动，预览与撤回跟随战斗副本。
  if(!controlled&&!m.report.review&&m.s.route&&m.s.nodes.includes(m.s.route+'.G')){
    const name=byName(b,m.main),target=m.main&&b.participants[m.main];
    const at='第 '+(m.steps+1)+' 手';
    if(m.s.route==='blood'&&m.drain)m.report.review=at+'可主动收镰，停止汲血'+(m.originOpen?'并保护本源':'')+'。';
    if(m.s.route==='dance'&&target&&alive(target)&&m.breach===target.id){
      const high=target.curHp*5>b.initialState[target.id].maxHp*4;
      m.report.review=at+'「'+name+'」已露要害，'+(high?'在刃吻高血线内。':'生命未高于八成，刃吻转为魂伤。');
    }
    if(m.s.route==='hunt'&&m.brokenChain)m.report.review=at+'「'+byName(b,m.brokenChain)+'」已断链，需重新核实身份。';
  }
  delete m.ignored;delete m.usedMove;delete m.spareNow;delete m.firePending;
  delete m.ward;delete m.partial;delete m.clone;delete m.dodge;delete m.intercept;
  if(controlled&&m.locked){delete m.locked;notifyML(m,log,'五锁被硬控打断。');}
  if(controlled&&m.awakened)closeEyes(m,log);
}
export function afterMolianAction(b:BattleState,a:Combatant,kind:CombatActionKind,log:string[],skipped:boolean,defeated:string[],hit:MolianHit) {
  const user=b.participants.B1,m=user.molian!;
  if(m.frozen && (!alive(user)||m.frozen===a.id||!alive(b.participants[m.frozen]))) {
    const v=b.participants[m.frozen];if(v)v.status=v.status.filter(st=>st.id!=='ml/freeze');
    delete m.frozen;
  }
  if(!alive(user))return;
  if(a!==user){
    if(m.prediction&&a.id===m.echoTarget){
      const correct=m.prediction==='直接攻击'?m.counter:m.prediction==='治疗'?a.curHp>(m.health??a.curHp)||m.response==='治疗':kind==='flee';
      if(!skipped&&correct){recordML(m,'预判');echoML(b,user,a,m.lifeBan?60:40,log,hit);}
      else notifyML(m,log,'回响未命中预判。');
      delete m.prediction;
    }
    delete m.response;
    if(m.main===a.id && (a.left || a.curHp<=0))releaseML(m);
    if(m.main===a.id&&tagged(b,a,'断链')&&m.s.route==='hunt'&&!skipped) {
      m.brokenChain=a.id;
      if(m.s.stage>=8&&!m.sub&&m.heldChain!==a.id){
        m.heldChain=a.id;m.sub=a.id;preserve(m);notifyML(m,log,'副钩留链，延续一轮。');
      }else{releaseML(m);recordML(m,'断链');notifyML(m,log,'对方切断镰链。');}
    }
    return;
  }
  if(m.locked&&m.usedMove!=='魔镰·命陨')delete m.locked;
  if(m.usedMove!=='处刑之舞·星辰震颤')delete m.arrow;
  if(m.awakened&&m.usedMove==null)closeEyes(m,log);
  if(m.drain){
    const victim=b.participants[m.drain];
    if(alive(victim)&&!secure(b,victim)&&!noBlood(b,victim)&&!m.spareNow){
      const n=Math.floor(Math.min(b.initialState[victim.id].maxHp*.02,b.initialState[user.id].maxHp*.03,victim.curHp-1));
      if(n>0){
        const lost=hit(user,victim,n,'魔镰·汲血');
        const recipient=m.givenTo?b.participants[m.givenTo]:user;
        if(recipient)healML(b,user,recipient,lost,log);
      }
      if(--m.portions<=0)haltML(m);
    } else haltML(m);
  }
  if(m.main&&(!alive(b.participants[m.main])||defeated.includes(m.main)))releaseML(m);
  if(m.sub&&!alive(b.participants[m.sub]))delete m.sub;
  m.previous=m.usedMove;m.steps++;
  if(m.hooksUntil<=m.steps)releaseML(m);
  if(m.exposedUntil<=m.steps)delete m.breach;
  if(m.freshUntil<=m.steps||m.sample&&!alive(b.participants[m.sample]))delete m.sample;
  if(m.markedUntil&&m.markedUntil<=m.steps){delete m.markedUntil;delete m.branded;}
  clearMLPlan(m);
}
