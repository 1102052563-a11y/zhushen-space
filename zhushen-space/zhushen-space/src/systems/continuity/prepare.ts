import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useSkillTree, acquiredMiefa } from '../../store/skillTreeStore';
import { MIEFA_TREE_ID } from '../miefaTree';
import { visitScope } from './scope';
import { activeNpcs } from '../worldScope';
import type { StoryConfig, StoryMemory, StorySummary } from '../storyMemory/types';
import type { Catalog, Selection, Route, Entry } from '../storyMemory/storyIndex';
import type { Scene } from './types';
import { peopleEvidence, past, currentRecord } from './core';
import { worldEvidence } from './world';
import { combatEvidence, isFighting } from './combat';
import { recallLinks, deedEvidence, cues } from './recall';
import { checkContinuity, readable } from './check';

interface Inputs {
  input:string; turn:number; cfg:StoryConfig; catalog:Catalog; selected:Selection; route:Route;
  recent:readonly {role:string;text:string;id:number}[];
}

export function currentScene({input,turn,recent}: Pick<Inputs,'input'|'turn'|'recent'>): Scene {
  const world = useMisc.getState().worldName || '轮回乐园';
  const {items,personalVault} = useItems.getState();
  const available = new Set(items.filter(i=>!i.archived && (i.quantity??1)>0).map(i=>i.name));
  const sealed = [...new Set(personalVault.map(i=>i.name).filter(n=>n && !available.has(n)))];
  const start = visitScope(world,turn).start ?? 0;
  const assistants=recent.filter(r=>r.role==='assistant' && r.id>start).slice(-12);
  const history=assistants.map((r,i)=>({turn:turn-assistants.length+i+1,text:r.text.slice(-4800)}));
  const latest=history.at(-1)?.text ?? '';
  return {input,world,location:usePlayer.getState().profile.location,turn,history,sealed,recent:latest,
    fighting:isFighting(input,latest)};
}

// A query about a previous visit can recover that historical record. It cannot make
// completed quests active or confer another instance's actors and items.
function relevantHistory(scene: Scene, story: StoryMemory, cfg:StoryConfig) {
  const scope=visitScope(scene.world,scene.turn);
  const explicit=past.test(scene.input);
  const accept=(s: StorySummary)=>{
    if (!currentRecord(s,scene.turn)) return false;
    if (scene.fighting) return false;
    if (s.world && scene.world && !scope.same(s.world)) {
      if (!explicit && !scene.input.includes(s.world)) return false;
    } else if (scope.reentry && !explicit && !scope.onBranch(s)) return false;
    return true;
  };
  return {...story,small:cfg.maxSmall?story.small.filter(accept):[],large:cfg.maxLarge?story.large.filter(accept):[]};
}


// Filter the directory as well as the final prompt. AI-assisted selection sees names
// and short hints before the final local check, never the contents of the vault.
export function scopedCatalog(catalog:Catalog, scene:Scene, cfg:StoryConfig):Catalog {
  const inScope=relevantHistory(scene,useMisc.getState().storyMemory,cfg);
  const sources=new Set([...inScope.small,...inScope.large].map(s=>s.id));
  const visible=(e:Entry)=>readable([e.name,e.hint,...(e.aliases??[])].join(' '),scene.sealed);
  const summary=(e:Entry)=>sources.has(e.id) && visible(e);
  const field=new Set(useItems.getState().items.filter(i=>i.tactical || i.equipped ||
    /重要物品|消耗品|丹药|灵药|符箓|阵具/.test(i.category||'') ||
    /恢复|解毒|急救|爆破|炸弹|手雷|投掷|护盾|信标|弹药|替身|解除控制/.test(i.name+(i.effect||''))).map(i=>i.id));
  const explicit=(e:Entry)=>scene.input.includes(e.name) || scene.input.includes(e.id);
  return {
    smallSummaries:catalog.smallSummaries.filter(summary),largeSummaries:catalog.largeSummaries.filter(summary),
    items:catalog.items.filter(e=>visible(e) && (!scene.fighting || explicit(e) || field.has(e.id))),
    characters:catalog.characters.filter(e=>visible(e) && (!scene.fighting || explicit(e) || e.onScene)),
    player:catalog.player.filter(e=>visible(e) && (!scene.fighting || !e.hint.startsWith('称号 · 未佩戴') || explicit(e))),
  };
}

function career(scene:Scene) {
  const profile=usePlayer.getState().profile;
  const state=useSkillTree.getState();
  const progress=state.progress.B1;
  const tree=progress?.activeTreeId ? state.trees[progress.activeTreeId] : undefined;
  const active=tree && (tree.id!==MIEFA_TREE_ID || acquiredMiefa()) ? tree.title||tree.profession : '';
  const job=profile.profession;
  if ((!active && !job) || !(/职业|传承|转职|师门|流派|修习|拜师|主修/.test(scene.input) ||
      (active && scene.input.includes(active)) || (job && scene.input.includes(job)))) return [];
  return [{scope:'core' as const,source:'B1',score:96,text:[job && '当前职业·'+job,active && '当前主修·'+active].filter(Boolean).join('，')}];
}

function relevantActorOrItem(entry:Entry, scene:Scene) {
  return scene.input.includes(entry.name) || scene.input.includes(entry.id) || entry.onScene ||
    !scene.fighting && !past.test(scene.input);
}

export function prepareContinuity(args:Inputs, scene=currentScene(args)) {
  const {cfg,route,catalog,selected}=args;
  if (cfg.continuity===false || cfg.mode==='off' || args.turn<=0) return;
  const {profile}=usePlayer.getState();
  const history=relevantHistory(scene,useMisc.getState().storyMemory,cfg);
  const links=recallLinks(scene,history,cfg,selected,route,profile.name);
  const choice=links.selected;
  const find=(entries:Entry[],ids:string[],max:number,explicit:Set<string>)=>{
    if (!max) return [];
    const named=entries.filter(e=>e.name.length>1 && (explicit.has(e.name) || scene.input.includes(e.name))).map(e=>e.id);
    const valid=new Set(entries.filter(e=>relevantActorOrItem(e,scene)).map(e=>e.id));
    return [...new Set([...named,...ids.filter(id=>valid.has(id))])].slice(0,max);
  };
  choice.characters=find(catalog.characters,selected.characters,cfg.maxNpcs,links.actors);
  choice.items=find(catalog.items,selected.items,cfg.maxItems,links.items);
  const people=activeNpcs();
  const allowed = new Set([...choice.characters]);
  const ordered = peopleEvidence(scene,people,links.names,cfg.maxNpcs);
  const core=ordered.filter(e=>{
    if (allowed.size>=cfg.maxNpcs && !allowed.has(e.source)) return false;
    allowed.add(e.source);
    return true;
  });
  const evidence = [...core, ...(cfg.maxPlayer ? career(scene) : []), ...combatEvidence(scene),
    ...worldEvidence(scene).filter(e=>cfg.maxSmall || !e.source.startsWith('伏笔')),
    ...(cfg.maxPlayer && (cfg.maxSmall || cfg.maxLarge) ? deedEvidence(scene,profile.deedLog??[],links.names):[])];
  const review=checkContinuity(scene,cfg,history,choice,links.matched,evidence);
  const keys=cues(scene.input);
  // Only carry a live unresolved hint from this world. In a retrospective, older
  // plans must never be mistaken for current consent, equipment or unpaid bills.
  const scope=visitScope(scene.world,scene.turn);
  const pending = scene.fighting ? () => false : scope.pending;
  const threadIds=new Set<string>();
  const rows=new Map(history.small.map(s=>[s.id,s]));
  if (!scene.fighting && cfg.trackThreads) for (const t of history.threads) {
    const row=rows.get(t.source);
    if (!row || t.status==='done' || !scope.onBranch(row) || !readable(t.text,scene.sealed)) continue;
    const promise = /约定|誓言|承诺|欠[下款账债]|履约|还[给债]|未了|答应/.test(scene.input);
    if (past.test(scene.input) && !promise && !keys.some(k=>t.text.includes(k))) continue;
    threadIds.add(t.id);
  }
  const remaining={...choice,smallSummaries:choice.smallSummaries.filter(id=>!review.moved.has(id)),
    largeSummaries:choice.largeSummaries.filter(id=>!review.moved.has(id))};
  return {review, selected:remaining, cfg:{...cfg,budget:cfg.budget-review.content.length},
    filter:{threadIds,pending,moved:review.moved,sealed:scene.sealed}};
}
