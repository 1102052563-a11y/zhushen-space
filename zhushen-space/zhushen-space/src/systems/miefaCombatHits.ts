import type { BattleState, Combatant } from '../store/combatStore';
import type { Skill } from '../store/characterStore';
import {
  bladeLine, crowd, debuff, enemies, executeMiefa, form, genuine, has, internal, lifeRate, maxStage, miefaBurn,
  noSpirit, noteMiefaKill, numb, price, remember, route, soulPower, tell, used,
  type MiefaFight, type MiefaHit, type MiefaStrike,
} from './miefaCombat';

export function placeBlock(b:BattleState,a:Combatant,t:Combatant,log:string[]) {
  debuff(b,a,t,'能量阻断',{},2);
  remember(a.miefa!,'能量阻断',true);
  tell(a.miefa!,log,'能量阻断附着于 '+b.initialState[t.id].name+'，持续两次行动。');
}
export function interruptEnergy(a:Combatant, magic:boolean, rng:()=>number, log:string[]) {
  const index=a.status.findIndex(v=>v.name==='能量阻断');
  if(index<0)return false;
  a.status.splice(index,1);
  const stopped=rng()<(magic?.5:.06);
  log.push('能量阻断触发，'+(stopped?'本次供能被截断。':'本次供能未被打断。'));
  return stopped;
}
function soulCut(b:BattleState,a:Combatant,strike:MiefaStrike,log:string[]) {
  const m=a.miefa!, {target:t,body}=strike;
  if(!body || !route(m,'duanhun'))return;
  const part=m.plan.part, key=t.id+'/'+part;
  if(m.report.soul==='青钢' && has(m,'R3'))m.scars[key]=m.steps+2;
  if(m.report.soul!=='斩魂' && m.issued!=='断魂一刃')return;
  const foe=b.initialState[t.id].soulStrength ?? b.initialState[t.id].attrs.int;
  const own=b.initialState[a.id].soulStrength ?? b.initialState[a.id].attrs.int;
  if(foe>=own*soulPower(m) || t.curShield>0 || strike.guarded) {
    tell(m,log,'斩魂未穿过该部位的保护，或灵魂强度不占优。');return;
  }
  const cut=m.issued==='断魂一刃'||m.scars[key]>=m.steps;
  if(cut) {
    delete m.scars[key];
    const limit=m.s.choice.limit;
    const attached=t.status.find(v=>/寄生|附体|再生|共生|魂壳/.test(v.name));
    if(attached)t.status=t.status.filter(v=>v!==attached);
    if(limit==='魂噬' && attached?.name.includes('魂壳'))a.curEp=Math.min(b.initialState[a.id].maxEp,a.curEp+price(m.maxEp,8));
    if(limit==='魂裂')t.status=t.status.filter(v=>!v.name.includes('共生'));
    if(limit==='魂灭')t.ruleMarks=[...(t.ruleMarks??[]),{kind:'antiRevive',name:'魂灭',source:a.id,left:2}];
    debuff(b,a,t,'断魂·'+part,{healingReduction:1},2);
    tell(m,log,(limit||'断魂')+'切断 '+part+' 的再生两次行动'+(attached?'，剥离 '+attached.name:'')+'。');
    remember(m,'断魂',true);
  }else {debuff(b,a,t,'斩魂·'+part,{weak:true});tell(m,log,'斩魂伤及 '+part+'，削弱其下一击。');}
}
function bonus(m:MiefaFight,name:string) {return 1+(m.bonus[name]||0)/100;}
export function resolveMiefaHits(b:BattleState,a:Combatant,hits:MiefaStrike[],log:string[],rng:()=>number,hit:MiefaHit) {
  const m=a.miefa!,{report:r,s,plan:p}=m;
  const alive=hits.filter(h=>!h.target.left && h.target.side!==a.side);
  let shocked=false,cast=false,attempted=false,finished=false;
  for(const strike of alive) {
    const {target:t,body,open,channeling}=strike;
    const tb=b.initialState[t.id];
    if(body)m.touched[t.id]=m.steps;
    const {burn,damage,empty,base,unknown}=miefaBurn(m,tb,t.curEp,alive.length,!!b.raid && t.id==='BOSS');
    if(unknown)tell(m,log,tb.name+' 能量未知，本击不推算燃能。');
    if(burn || empty) {
      t.curEp=Math.max(0,t.curEp-burn);
      r.burned+=burn;
      const lost=t.curHp>0?hit(a,t,damage,'青钢影'):0;
      r.damage+=lost;
      tell(m,log,tb.name+(empty?' 已空能，剧烈燃烧':' 实燃 '+burn)+'，青钢影实际真伤 '+lost+'。');
      if (!m.landed) {
        m.landed=true;
        if(s.ultimate==='疾影')m.blades=Math.min(5,m.blades+1);
        if(s.qStage===1 && p.mode==='峰值' && ++m.peak>=3 && !used(m,'法力爆燃')) {
          remember(m,'法力爆燃');hit(a,t,Math.min(price(tb.maxHp,5),Math.floor((tb.maxEp-t.curEp)*.6)),'法力爆燃');
        }
      }
      if(s.core==='吞噬' && m.lastRefund!==b.round && burn>0 && !(m.daomo && maxStage(m))) {
        const back=Math.min(Math.floor(burn*.2),Math.floor(m.burnFee/2));
        a.curEp=Math.min(b.initialState[a.id].maxEp,a.curEp+back);
        m.lastRefund=b.round;
        if(back)tell(m,log,'吞噬返还 '+back+' EP。');
      }
      if(s.core==='掌控者' && p.share) {m.barrier+=base;m.shape='分流';}
      if(t.curHp>0 && s.qStage>=3 && burn && !shocked) {
        shocked=true;
        const enhanced=has(m,'灵魂感电强化');
        if(rng()<(enhanced?.15:.12)){
          const kind=enhanced?0:Math.floor(rng()*3);
          const name=kind===0?'麻痹':kind===1?'定身':t.controlWard?'麻痹':'眩晕';
          debuff(b,a,t,'灵魂感电·'+name,{cannotAct:name==='眩晕'});
          if(name==='麻痹')delete t.stance;
          tell(m,log,'灵魂感电使 '+tb.name+' '+name+'一次行动。');remember(m,'灵魂感电',true);
        }
      }
      if(form(m)==='致命绽放' && !has(m,'D3') && burn && t.curHp>0) {
        m.bloom[t.id]=(m.bloom[t.id]||0)+1;
        if(m.bloom[t.id]>=5) {
          m.bloom[t.id]=0;
          const phase=tb.bossPhases?.find(x=>!t.phasesFired?.includes(x.hpPct));
          if(phase) {t.phasesFired=[...(t.phasesFired??[]),phase.hpPct];tell(m,log,'致命绽放破除 '+Math.round(phase.hpPct*100)+'% 阶段保护。');}
          else if(lifeRate(b,t)<.3)executeMiefa(b,a,t,log,hit,'致命绽放',30);
          else hit(a,t,price(tb.maxHp,30),'致命绽放');
          remember(m,'致命绽放',true);
        }
      }
    }
    if(t.curHp<=0)continue;
    if (m.issued==='远程' && channeling)placeBlock(b,a,t,log);
    else if(s.qStage>=5 && !cast && p.interrupt && m.active && burn>0 && m.issued!=='远程' &&
      !(m.daomo && (m.issued==='斩压' || t.status.some(v=>v.name==='震爆')))) {
      cast=true;
      const cost=price(m.maxEp,5);
      if (a.curEp>=cost) {a.curEp-=cost;placeBlock(b,a,t,log);}
      else tell(m,log,'无法支付额外阻断消耗 '+cost+' EP。');
    }
    if(s.qStage===4 && t.charging)tell(m,log,'预感阻断发现供能点「'+t.charging.name+'」，当前仅可观察。');
    soulCut(b,a,strike,log);
    if(open && has(m,'时·支配者') && !used(m,'时·支配者')) {
      remember(m,'时·支配者');
      if(p.time==='补刀')hit(a,t,Math.min(price(tb.maxHp,4),Math.floor(b.initialState[a.id].patk*.5)),'时·支配者补刀');
      else if(p.time==='格挡')a.defending=true;
      else a.stance='dodge';
      tell(m,log,'时·支配者抓住破绽，追加'+p.time+'。');
    }
    if(!finished && (m.heartFinisher || m.issued==='凝兵')) {
      finished=true;
      const saved=Math.max(0,tb.maxEp-t.curEp);
      const net=m.heartFinisher?maxStage(m)?1.8:1.5:1;
      const n=Math.min(price(tb.maxHp,m.heartFinisher?16:8),Math.floor(saved*net*bonus(m,'青影王')));
      if(n>0 && !tb.lifeCores && tb.energyKind!=='unknown')hit(a,t,n,m.heartFinisher?'绝灭影':'战魂影·凝兵');
    }
    if(m.issued==='近战' && t.curHp>0) {
      hit(a,t,Math.max(1,Math.floor(b.initialState[a.id].patk*.4*bonus(m,'青影王'))),'雷链回跳');
    }
    if(t.curHp<=0 || attempted || noSpirit(m))continue;
    const bite=route(m,'shimo','R5') && internal(m) && ['魔灵重击','界斩'].includes(m.issued||'');
    const blade=body && !m.daomo?.casting && has(m,'D3') && p.blade && (s.vessel==='blade' && r.spirit==='刃内' || m.open && s.vessel==='sealed');
    if(blade || bite) {
      attempted=true;
      if(blade && m.chain.length && (!genuine(b,a,t) || m.chain.includes(t.id))) {
        tell(m,log,'连续魔刃只可追斩另一名同阶以上真实敌人。');continue;
      }
      const line=bite?s.vessel==='full'?15:10:bladeLine(m,b.initialState[a.id]);
      const done=executeMiefa(b,a,t,log,hit,bite?'百噬归身':'魔刃',line);
      if(bite && !used(m,'余烬')) {
        if(!done)ember(m,b,a,log);
        else if(s.vessel==='full' && has(m,'灰烬蔓延') && p.spread && !used(m,'灰烬蔓延')) {
          const victims=enemies(b,a).filter(v=>genuine(b,a,v));
          const near=victims.find(v=>lifeRate(b,v)<=.15 && (victims.indexOf(v)===0 || has(m,'余烬精通')));
          if(near) {
            remember(m,'余烬');remember(m,'灰烬蔓延');
            if(near!==victims[0])remember(m,'余烬精通');
            executeMiefa(b,a,near,log,hit,'灰烬蔓延',15);
          }
        }
      }
    }
  }
}
function ember(m:MiefaFight,b:BattleState,a:Combatant,log:string[]) {
  if(used(m,'余烬') || !route(m,'shimo','R5'))return;
  remember(m,'余烬');m.shape='余烬';m.barrier=price(b.initialState[a.id].maxHp,8);
  tell(m,log,'余烬转为 '+m.barrier+' 点临时护盾。');
}
export function miefaCounter(b:BattleState,a:Combatant,t:Combatant,log:string[],hit:MiefaHit) {
  const m=a.miefa!;
  if(!route(m,'shimo') || !internal(m) || used(m,'反咬') || noSpirit(m) || numb(a) || a.curHp<=0 || t.curHp<=0)return;
  const cost=price(m.maxEp,5);
  if(a.curEp<cost)return;
  a.curEp-=cost;remember(m,'反咬');
  hit(a,t,Math.max(1,Math.floor(b.initialState[a.id].patk*.4*bonus(m,'噬魔影'))),'近身反咬');
  if(t.curHp>0 && !executeMiefa(b,a,t,log,hit,'反咬',m.s.vessel==='full'?15:10))ember(m,b,a,log);
  if(t.curHp<=0 && genuine(b,a,t))noteMiefaKill(m,b,t);
}
export function miefaDefense(b:BattleState,t:Combatant,magic:boolean,text:string,dmg:number,log:string[],guard=0) {
  const m=t.miefa!;
  const tb=b.initialState[t.id], s=m.s;
  let reduce=m.armor*.03;
  if(has(m,'单体逼位') && m.returnAt && m.returnAt>=m.steps && enemies(b,t).length===1 && !magic && !used(m,'单体逼位')) {
    m.forcedReturn=true;remember(m,'单体逼位');tell(m,log,'单体逼位，对手越过留隙，可以免费折返一次。');
  }
  if(has(m,'封禁精通') && !used(m,'封禁精通') && /魔灵反噬/.test(text)){
    remember(m,'封禁精通');tell(m,log,'封禁精通隔绝魔灵反噬，本世界次数已用。');return 0;
  }
  if(magic) {
    reduce+=.4+m.resistance;
    if(form(m)==='灭法' || s.traits['界雷分离'])m.resistance=Math.min(.15,m.resistance+.03);
    remember(m,'绝魔体质',true);
  }
  if(/界雷/.test(text) && has(m,'天雷怒') || /暗雷/.test(text) && has(m,'暗渊闪') || /魂雷/.test(text) && has(m,'雷霆之魂'))reduce+=.2;
  if(/雷/.test(text) && m.report.soul==='落雷')reduce+=.25*soulPower(m);
  if(/黑暗|侵蚀|深渊/.test(text) && m.report.soul==='黑暗')reduce+=.7;
  if(m.report.soul==='噬暗')reduce+=.3*soulPower(m);
  if(has(m,'不灭体质') && t.curHp<=tb.maxHp*.25)reduce+=Math.min(.3,.1+tb.attrs.con/5000);
  if(crowd(m,enemies(b,t).filter(v=>genuine(b,t,v)).length,4))reduce+=.15;
  if(has(m,'适应之力')) {
    const kind=magic?'法术':'物理';
    if(m.adapted===kind)reduce+=.1;
    if(dmg>(m.adaptedPower||0)){m.adaptedPower=dmg;m.adapted=kind;}
  }
  if(reduce>0) {
    const before=dmg;dmg=Math.max(1,Math.round(dmg*(1-Math.min(.85,reduce))));
    tell(m,log,'灭法防护抵消 '+(before-dmg)+' 点'+(magic?'法术':'物理')+'伤害。');
  }
  if(m.barrier>0) {
    const stop=Math.min(m.barrier,dmg);m.barrier-=stop;dmg-=stop;
    tell(m,log,'傲歌护盾吸收 '+stop+'，余 '+m.barrier+'。');
  } else if(guard<.3 && m.plan.crystal && has(m,'C1') && !m.crystalOut && t.curEp>=price(m.maxEp,5)) {
    t.curEp-=price(m.maxEp,5);m.plan.crystal=false;dmg=Math.floor(.7*dmg);remember(m,'晶体层');
    tell(m,log,'晶体层消耗 5% 法力，格挡本次打击的 30%。');
  } else if(guard)dmg=Math.floor(dmg*(1-guard));
  if(dmg>=t.curHp+t.curShield && !noSpirit(m)) {
    const save=internal(m)?'要害重构':s.vessel==='sealed'?'开牢换位':'';
    if(save && has(m,save) && !used(m,save)) {
      remember(m,save);dmg=Math.max(0,t.curHp-1);
      tell(m,log,save+'避开一次致命伤。');
    }
  }
  return dmg;
}
export function miefaAttack(b:BattleState,a:Combatant,t:Combatant,skill:Skill|undefined,log:string[]) {
  const m=a.miefa!;
  const focus=route(m,'jizhi') && (skill?.name===m.s.choice.focus || !skill && /刀术|近战|剑术|普攻/.test(m.s.choice.focus||''));
  const defense=t.stance==='parry'?'被格挡':t.stance==='dodge'?'被避开':t.defending||t.stance==='counter'?'被卸力':'';
  let ratio=(has(m,'A1') && !m.s.traits['高阶刀术']?1.1:1)*(1+m.rage*.05);
  if(route(m,'pokong') && (m.chain.length || m.issued==='龙影闪'))ratio*=bonus(m,'破空影');
  if(m.report.soul==='黑暗')ratio*=.07;
  if(m.report.soul==='疾速')ratio*=1+.05*soulPower(m);
  if(crowd(m,enemies(b,a).filter(v=>genuine(b,a,v)).length,2))ratio*=1.1;
  if(m.fullSpeed)ratio*=1.2;
  if(!m.daomo && defense && m.repeated===defense && (m.repeatCount??0)>=2 && has(m,'错拍回刀') && !used(m,'错拍回刀')) {
    debuff(b,a,t,'错拍回刀·缴械',{weak:true});delete t.stance;
    remember(m,'错拍回刀');tell(m,log,'错拍回刀破开相同防御，缴械一轮。');
  }
  if(defense && focus && m.learnedDefense===defense && !used(m,'定式·'+defense)){
    ratio*=1.25*bonus(m,'极之影');remember(m,'定式·'+defense);remember(m,'修正·'+defense,true);
    tell(m,log,'定式改换攻击角度，仍须通过闪避判定。');
  }
  if(focus && has(m,'极之影合招'))ratio*=1.12;
  return {ratio,focus,defense};
}
export function failedStrike(m:MiefaFight,defense:string,focus:boolean) {
  if(!defense)return;
  m.repeatCount=defense===m.repeated?(m.repeatCount||0)+1:1;m.repeated=defense;
  if(!focus)return;
  m.learnedDefense=defense;
  if(!m.report.failures.includes(defense))m.report.failures.push(defense);
}
