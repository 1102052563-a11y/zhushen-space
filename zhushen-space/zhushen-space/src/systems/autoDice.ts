import { quietRoutine, saveMechanics } from './diceMechanics';
import { stripCheckTags } from './autoDiceDetect';
import { useCombat } from '../store/combatStore';
import type { ChatMessage } from './chatMessage';
import { selectedDndIntent } from './dndChoices';
import { preparePlan } from './tableParty';
import { detail, lockedVerdict, throwPlan, seePlan, type TablePlan, type Receipt } from './tableDesk';
import { usePlayer } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useDice, type DiceSettings } from '../store/diceStore';
import { playerCombatStats } from './combatStats';
import { normalizeTier, realmFromLevel } from './derivedStats';
import { ATTR_LABELS, type AttrKey, type OutcomeLevel, type DiceMode } from './diceEngine';
import { classifyStoryAI, storyIntentApiChain } from './storyIntentAI';
import { generationLog } from './generationDiagnostics';
import { detectStoryIntents, isStorySystemTurn } from './storyIntent';
import { resolveStory } from './storyEngine';
import type { StoryActor, StoryFeature, StoryIntent, StoryOptions, StoryResult } from './storyTypes';

export interface DiceCardData {
  story?: StoryResult;
  table?: Receipt;
  storyActorKey?: string;
  source?: TablePlan['source'];
  actorName:string; action:string; attrLabel:string;
  mode:DiceMode; chosen:number; modsTotal:number; dc:number; P:number;
  level:OutcomeLevel; success:boolean; multiplier:number; usedAI:boolean;
  reasoning?:string; consequences?:string[]; calcNote?:string; rerolls?:number; targetTier?:string;
}
export interface AutoDiceOut {plans?:TablePlan[]; block:string; cards:DiceCardData[]}
export const isDiceReviewOn = (): boolean => !!useDice.getState().settings.diceReview;
const clip = (s:unknown, limit=72) => String(s ?? '').replace(/[<>\r\n]+/g,' ').trim().slice(0,limit);

export function readStoryActor(): StoryActor {
  const p = usePlayer.getState().profile;
  const c = useCharacters.getState().characters.B1;
  const equipped = useItems.getState().items.filter(it=>it.equipped);
  const {attrs} = playerCombatStats(p, equipped, c?.skills, c?.traits);
  const features:StoryFeature[] = [
    ...(c?.skills ?? []).map(v=>({type:'skill' as const,name:v.name,level:v.level,effect:v.effect})),
    ...(c?.traits ?? []).map(v=>({type:'talent' as const,name:v.name,rarity:v.rarity,effect:v.effect})),
    ...equipped.map(v=>({type:'equipment' as const,name:v.name,effect:v.effect})),
  ];
  return {attrs, level:p.level, tier:p.tier || realmFromLevel(p.level),features};
}

// 只保存面板指纹，避免每张卡重复保存装备描述。
export function storyActorKey(actor=readStoryActor()): string {
  const value=JSON.stringify([actor,usePlayer.getState().profile.statusEffects,usePlayer.getState().profile.location]);
  let n=0;
  for(let i=0;i<value.length;i++) n=(Math.imul(n,31)+value.charCodeAt(i))|0;
  return value.length+'-'+(n>>>0).toString(36);
}
function sceneNpcs(text:string) {
  return Object.values(useNpc.getState().npcs).filter(n=>n.onScene && !n.isDead && n.name)
    .sort((a,b)=>Number(text.includes(b.name))-Number(text.includes(a.name))).slice(0,10);
}
function sheet(actor:StoryActor, text:string) {
  const p=usePlayer.getState().profile;
  return [
    [clip(p.name),actor.tier,Object.entries(actor.attrs).map(([k,v])=>ATTR_LABELS[k as AttrKey]+v).join(' ')].join(' '),
    '状态 '+clip(JSON.stringify(p.statusEffects ?? []),300),
    '能力与装备 '+actor.features.map(f=>clip(f.name,30)+' '+clip(f.level||f.rarity,16)+' '+clip(f.effect,55)).join(' / ').slice(0,2800),
    '在场 '+sceneNpcs(text).map(n=>[clip(n.name,30),clip(n.realm,32),clip(n.personality),clip(n.status),clip(n.relations), '好感'+n.favor].join(' ')).join(' / '),
  ].join('\n');
}
function applyFacts(intent:StoryIntent):StoryIntent {
  // 引语中的姓名是论据的一部分。优先识别“游说某人”等动词紧邻的受话人。
  const action=intent.action.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g,' ');
  const listed=sceneNpcs(action);
  const named=listed.filter(n=>action.includes(n.name)).sort((a,b)=>b.name.length-a.name.length);
  const directed=intent.attr==='cha'?named.find(n=>/(?:游说|说服|劝说|劝降|威胁|威吓|恐吓|欺骗|欺瞒|骗过|请求|告诉|问|向|对)\s*$/.test(action.slice(0,action.indexOf(n.name)))):undefined;
  const npc=directed ?? listed.find(n=>n.name===intent.target && (action.includes(n.name)||!intent.action.includes(n.name))) ??
    named.find(n=>!!intent.target && n.name.includes(intent.target)) ??
    (intent.target && intent.attr==='cha' && action.includes(intent.target) ? undefined :
      named.sort((a,b)=>action.indexOf(a.name)-action.indexOf(b.name))[0]);
  if(!npc) return intent;
  const out={...intent,target:npc.name,targetTier:normalizeTier(npc.realm) || intent.targetTier};
  if(out.attr==='cha' && out.kind==='check'){
    if(npc.favor>=60 && !out.advantage) out.advantage=npc.name+'信任你';
    if(npc.favor<=-40 && !out.disadvantage) out.disadvantage=npc.name+'对你抱有敌意';
  }
  return out;
}
function options(s:DiceSettings): StoryOptions {
  return {mode:s.mode,strict:!!s.strict,diffOverride:s.diffOverride};
}
function asLegacyLevel(r:StoryResult):OutcomeLevel {
  switch(r.outcome) {
    case '大失败': case '失败': case '大成功': case '成功': return r.outcome;
    default:return r.success?'成功':'失败';
  }
}
function calculation(r:StoryResult){
  if(!r.dice.length) return '免掷';
  const roll=r.dice.length>1?r.dice.join('、')+' 取 '+r.chosen:String(r.chosen);
  return r.mode==='d20' ? 'D20 '+roll+'，总计 '+r.total+' / DC '+r.dc : 'D100 '+roll+'，通过线 '+r.dc;
}
export function storyBlock(cards:DiceCardData[]){
  return cards.map(c=>{
    const r=c.story!;
    return ['<检定结果>',clip(c.actorName)+' · '+clip(c.action,120),
      [r.dice.length?c.attrLabel:undefined,r.intent.skill,r.intent.target,c.calcNote,r.outcome].filter(Boolean).map(x=>clip(x)).join(' · '),
      '本次后果为「'+clip(r.consequence,180)+'」','</检定结果>'].join('\n');
  }).join('\n')+'\n仅依据系统已定的成败与代价续写场景，不重掷、不改判，不额外结算战斗或掉落。有代价的成功须同时体现达成的目标和付出的代价。';
}

export function finishTable(plans:TablePlan[], receipts:Receipt[]):AutoDiceOut{
  const cards:DiceCardData[]=receipts.map((table,i)=>{
    const {result:r,name:actorName}=table;
    const {actorKey:storyActorKey,source}=plans[i];
    return {table,story:r,storyActorKey,actorName,action:r.intent.action,attrLabel:r.abilityLabel,
      mode:r.mode,chosen:r.chosen,modsTotal:r.modifier,dc:r.dc,P:r.chance,level:asLegacyLevel(r),
      success:r.success,multiplier:r.success?1:0,usedAI:source==='ai'||source==='choice',source,
      reasoning:r.reason,consequences:[r.consequence],calcNote:detail(r),targetTier:r.intent.targetTier};
  });
  return {cards,block:lockedVerdict(receipts)};
}

/** 建议选项与自由输入共用分类和数值路径，审核前不记历史。 */
export async function runAutoDice(text:string,current:()=>boolean=()=>true,context='',history?:readonly ChatMessage[],auto=false):Promise<AutoDiceOut|null>{
  const s=useDice.getState().settings;
  const raw=text.trim();
  if(!current() || !s.enabled || !s.autoMode || !raw || isStorySystemTurn(raw) ||
    /<检定结果>|【结算任务】|【进入世界|【结束世界|【回归乐园】|【战斗结果】|已结算并写入面板/.test(raw))return null;
  if(history&&s.tabletop&&s.mode==='d20'&&useCombat.getState().battle.active)return null;
  if(quietRoutine(raw, context))return null;
  const actor=readStoryActor();
  const actorName=usePlayer.getState().profile.name || '主角';
  const key=storyActorKey(actor);
  const useAI=s.judgeMode!=='frontend';
  const contextText=context.slice(-1600);
  const tabletop=s.tabletop&&s.mode==='d20';
  const picked=tabletop?selectedDndIntent(raw,history??[],actorName):undefined;
  const local=picked?[picked]:detectStoryIntents(tabletop?stripCheckTags(raw):raw,contextText);
  const plans:TablePlan[]=[];
  let ai:StoryIntent[]|null=null;
  const chain=useAI && !picked && !local.some(x=>/^被动/.test(x.skill)) && local.every(x=>x.kind==='check'||x.kind==='save')
    ? storyIntentApiChain() : [];
  const ask=chain.length>0;
  const localFallback:number[]=[];
  let applied=false;
  try {
    if(ask){
      try {ai=await classifyStoryAI(raw,contextText,sheet(actor,raw),localFallback,chain);}
      catch {ai=null;}
    }
    if(!current() || key!==storyActorKey())return null;
    const result=resolveIntents();
    // 本地规则也可能裁定无需掷骰。取消、角色切换或判定抛错都不能标记为已接管。
    applied=ai===null;
    return result;
  } finally {
    generationLog.settleLocal(localFallback,applied);
  }

  function resolveIntents():AutoDiceOut|null{
    const intents=ai??local;
    const cards:DiceCardData[]=[];
    const seen=new Set<string>();
    for (const entry of intents) {
      if(entry.kind==='external')continue;
      const id=entry.action.replace(/[\s，。！？、]/g,'');
      if(!id||seen.has(id))continue;
      seen.add(id);
      const intent=applyFacts(entry);
      if(tabletop){
        const plan=preparePlan(intent,actor,actorName,key,picked?'choice':ai?'ai':ask?'fallback':'local',history??[],raw);
        plan.options.luckyPair = !!s.luckyPair;
        if(!plan.talkId||!plans.some(item=>item.talkId===plan.talkId))plans.push(plan);
        if(plans.length===2)break;
        continue;
      }
      const safe = intent.actorName && intent.actorName !== actorName ? intent : saveMechanics(intent, usePlayer.getState().profile.statusEffects ?? []);
      const r=resolveStory(safe,actor,options(s));
      cards.push({
        story:r, storyActorKey:key, actorName, action:intent.action, attrLabel:ATTR_LABELS[intent.attr],
        mode:r.mode, chosen:r.chosen, modsTotal:r.modifier, dc:r.dc, P:r.chance,
        level:asLegacyLevel(r),success:r.success,multiplier:r.success?1:0,usedAI:ai!==null,
        reasoning:r.reason,consequences:[r.consequence],calcNote:calculation(r),targetTier:intent.targetTier,
        source:ai!==null?'ai':ask?'fallback':'local',
      });
      if(cards.length===2)break;
    }
    if(plans.length){
      if(history&&s.tableManual&&!auto&&plans.some(p=>seePlan(p).outcome==='pending'))return {block:'',cards:[],plans};
      const receipts:Receipt[]=[];
      for(const plan of plans)receipts.push(throwPlan(plan,{},receipts.flatMap(r=>r.draws)));
      return finishTable(plans,receipts);
    }
    return cards.length ? {cards,block:storyBlock(cards)}:null;
  }
}

export function commitStoryHistory(cards:DiceCardData[]) {
  for(const c of cards) {
    const r=c.story;
    if(!r)continue;
    useDice.getState().addHistory({
      story:r,table:c.table,actorName:c.actorName,actionText:c.action,attrLabel:c.attrLabel,difficulty:r.intent.difficulty,
      opposed:false,opponentName:r.intent.target,mode:c.mode,dice:r.dice,chosen:r.chosen,total:r.total,
      dc:c.dc,P:c.P,level:c.level,success:c.success,multiplier:c.multiplier,backlash:r.outcome==='大失败',
    });
  }
}
