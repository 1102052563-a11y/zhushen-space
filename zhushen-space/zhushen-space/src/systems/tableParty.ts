import { saveMechanics } from './diceMechanics';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { npcCombatStats } from './combatStats';
import { lvFromRealm } from './derivedStats';
import { previewStory } from './storyEngine';
import type { ChatMessage } from './chatMessage';
import type { StoryActor, StoryIntent } from './storyTypes';
import type { TablePlan } from './tableDesk';
import { previewTable, tableSkill, TABLE_SKILLS } from './tableRules';

export function inspired(rows:readonly ChatMessage[],human:boolean,gift:boolean){
  if(!human&&!gift)return false;
  for(let i=rows.length-1;i>=0;i--){
    const row=rows[i];
    if(row.narrativeDraft)continue;
    if(row.role==='user'&&row.dice?.some(c=>c.table?.inspiration))return false;
    if(row.role==='assistant'){
      const story=row.content.replace(/<[^>]*>/g,'').replace(/“[^”]*”|「[^」]*」/g,'');
      if(/(?:^|[。！\n，])\s*(?:你|主角|全队|你们|玩家)?(?:已|获得了?|得到)\s*英雄激励/.test(story))return true;
      if(human&&/(?:^|[。！\n，])\s*(?:你们|你|全队|主角|玩家)?(?:已经|顺利|成功|已)?(?:完成了?(?:一次|这次|本次)?长休|(?:一次|这次|本次)?长休(?:完成|结束))/.test(story))return true;
    }
  }
  return true;
}

export function preparePlan(entry:StoryIntent,actor:StoryActor,name:string,actorKey:string,
  source:TablePlan['source'],history:readonly ChatMessage[],raw:string):TablePlan{
  const p=usePlayer.getState().profile;
  const visible=Object.values(useNpc.getState().npcs).filter(n=>n.onScene&&!n.isDead&&n.name)
    .sort((a,b)=>b.name.length-a.name.length);
  const allies=visible.filter(n=>n.partyMember||n.isBond||n.isFriend);
  const sheet=(n:typeof visible[number]):StoryActor=>{
    const c=useCharacters.getState().characters[n.id];
    const stats=npcCombatStats(n,c?.skills,c?.traits);
    return {attrs:stats.attrs,tier:n.realm||'',level:lvFromRealm(n.realm),features:[
      ...(c?.skills??[]).map(t=>({type:'skill' as const,name:t.name,effect:t.effect,level:t.level})),
      ...(c?.traits??[]).map(t=>({type:'talent' as const,name:t.name,effect:t.effect,rarity:t.rarity})),
      ...(n.items??[]).filter(t=>t.equipped).map(t=>({type:'equipment' as const,name:t.name,effect:t.effect})),
    ]};
  };
  const declared=entry.actorName;
  const assigned=declared?visible.find(n=>n.name===declared&&declared!==name):
    visible.find(n=>[entry.action,...(source==='ai'?[raw]:[])].some(value=>{
      const text=value.replace(/^我(?=让|请|派|指派)/,'');
      if(text.startsWith(n.name)&&/^[：:]/.test(text.slice(n.name.length)))return true;
      if(!allies.includes(n)&&entry.kind!=='save')return false;
      if(entry.attr==='cha'&&text.startsWith('请'+n.name)&&/放行|出兵|帮忙|通融|交出/.test(text))return false;
      return ['让','请','派','由','队友','指派'].some(prefix=>text.startsWith(prefix+n.name));
    }));
  const ally=assigned&&allies.includes(assigned);
  const persona=assigned?sheet(assigned):actor;
  const pool=assigned?(ally?'A':'E'):'P';
  const intent:StoryIntent={...entry,pool};
  const options:TablePlan['options']={};
  const plan:TablePlan={actor:persona,name:assigned?.name||name,actorKey,source,intent,options,inspiration:false};
  if((declared&&!assigned&&![name,'主角','你','我','玩家','B1'].includes(declared))||(assigned&&!ally&&entry.kind!=='save')){
    plan.name=assigned?.name||declared||name;
    intent.kind='blocked';intent.reason='未找到可操控的在场队友';intent.bad='无法代替该角色行动，请改用在场队员。';
    return plan;
  }
  if(assigned&&intent.target===assigned.name){
    intent.target=visible.find(n=>n!==assigned&&entry.action.includes(n.name))?.name;
    delete intent.targetTier;
    if(intent.advantage===assigned.name+'信任你')delete intent.advantage;
    if(intent.disadvantage===assigned.name+'对你抱有敌意')delete intent.disadvantage;
  }
  if(intent.physical){
    const fixed=previewStory(intent,persona,{strict:true});
    if(fixed.outcome==='直接成功'||fixed.outcome==='无法完成'){
      intent.kind=fixed.success?'pass':'blocked';intent.reason=fixed.reason;
      if(fixed.success)intent.good=fixed.consequence;
    }
  }
  if(intent.kind!=='check'&&intent.kind!=='save')return plan;
  const states=assigned?assigned.statusEffects:p.statusEffects;
  const safe = saveMechanics(intent, states ?? []);
  if (safe !== intent) { plan.intent = safe; return plan; }
  const status=[assigned?assigned.status:p.status,...(states??[]).map(t=>t.name)].join(' ');
  const exhaustion=status.match(/(?:力竭|疲乏)\s*([1-6])|([1-6])级力竭/);
  if(exhaustion){
    const n=Number(exhaustion[1]||exhaustion[2]);
    if(n===6){intent.kind='blocked';intent.bad=intent.reason='力竭达到六级，无法行动';return plan;}
    options.bonus=[{label:'力竭 '+n+' 级',value:-2*n}];
  }
  plan.inspiration=!assigned&&inspired(history,/^(?:人类|人族|Human)$/i.test((p.race??'').trim()),/英雄激励/.test(status));
  const {skill}=tableSkill(intent);
  if(intent.kind!=='check'||/^被动/.test(intent.skill))return plan;
  const friends=[{name,actor},...allies.map(n=>({name:n.name,actor:sheet(n)}))];
  if(skill in TABLE_SKILLS){
    plan.helper=friends.find(f=>f.name!==plan.name&&previewTable(intent,f.actor).proficiency>0)?.name;
    plan.guide=friends.filter(f=>f.actor.features.some(t=>t.type==='skill'&&/神导术|^Guidance$/i.test(t.name)))
      .sort((a,b)=>Number(a.name===plan.helper)-Number(b.name===plan.helper))[0]?.name;
  }
  if(!['游说','威吓','欺瞒'].includes(skill))return plan;
  const npc=visible.find(n=>n.name===intent.target);
  const who=npc?.id||intent.target||intent.action.match(/领主|城主|国王|女王|商人|俘虏|囚犯|守卫/)?.[0];
  const recent=history.slice(-24).reverse().flatMap(r=>r.role==='user'?r.dice?.map(c=>c.table)??[]:[]);
  const scene=JSON.stringify([p.location||'',p.name||''])+'|';
  const last=recent.find(x=>x?.talkId?.startsWith(scene)&&x?.result.social?.after);
  const key=who?scene+who:last?.talkId??scene+'当前谈判';
  const previous=recent.filter(x=>x?.talkId===key&&x.result.social?.after);
  const prior=previous[0]?.result.social?.after;
  if(prior)options.talk=prior;
  if(npc){
    options.attitude=npc.favor>=60?'友善':npc.favor<=-40?'敌对':'中立';
    options.motive=npc.personality?.match(/动机[：:]\s*([^，。；;、\n]{1,24})/)?.[1]?.trim();
    options.taboo=npc.personality?.match(/(?:雷区|底线)[：:]\s*([^，。；;、\n]{1,24})/)?.[1]?.trim();
  }
  if(previewTable(intent,persona,options).social?.kind!=='long')return plan;
  const point=intent.action.replace(/^(?:请|派|让|由|指派)?[^：:]{1,15}[：:]/,'').replace(/[，、。！？\s]/g,'');
  plan.talkId=key;plan.point=point;
  if(previous.some(c=>c?.point===point)){
    intent.kind='blocked';intent.reason='这个论点已经提出过';intent.bad='请提供新的理由，原论点不能再次结算。';
  }
  return plan;
}
