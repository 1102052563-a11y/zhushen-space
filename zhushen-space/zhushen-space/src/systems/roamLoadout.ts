import type { CharacterData, Skill, Trait } from '../store/characterStore';
import { nameEq } from '../store/characterStore';
import type { CharTreeProgress, GrantedRef, NodeGrants, TreeDef } from '../store/skillTreeStore';
import { ROAM_TREE_ID, roamNode } from './roam';
import { ROAM_STAGES, roamRoute } from './roamCatalog';
import { roamCourseGrants, roamGate } from './roamTree';

export type RoamArchive = Pick<CharacterData,'skills'|'traits'>;

/** 只按授予来源暂停卡片。换树、换师承、同名外部卡以及进修后的字段都可往返。 */
export function syncRoamLoadout(page:CharTreeProgress, tree:TreeDef|undefined, actor?:CharacterData) {
  const m=page.roam;
  const active=tree && page.activeTreeId===ROAM_TREE_ID && page.ranks[roamNode('A0')] && m?.enrolled && m.eligible && m.nodes.includes('A0');
  const skills:Skill[]=[], traits:Trait[]=[];
  const archived=new Map<string,Skill>(), badges=new Map<string,Trait>();
  for(const sk of page.roamArchive?.skills??[])if(sk.roamGrant)archived.set(sk.roamGrant,sk);
  for(const tr of page.roamArchive?.traits??[])if(tr.roamGrant)badges.set(tr.roamGrant,tr);
  for(const sk of actor?.skills??[]) {
    if(sk.roamGrant)archived.set(sk.roamGrant,sk);else skills.push(sk);
  }
  for(const tr of actor?.traits??[]) {
    if(tr.roamGrant)badges.set(tr.roamGrant,tr);else traits.push(tr);
  }
  if(!active&&!archived.size&&!badges.size)return {page,actor};
  const refs:GrantedRef[]=[];
  let counter=1;
  function add(source:string,g:NodeGrants) {
    if(g.skill) {
      const k='skill.'+source;
      const prev=archived.get(k);
      const match=skills.find(s=>nameEq(s.name,prev?.name??g.skill?.name));
      if(match) {
        refs.push({kind:'skill',name:match.name,nodeId:source,skillId:match.id});
      } else {
        let id=prev?.id;
        while(!id||skills.some(s=>s.id===id)) id='S_B1_'+String(counter++).padStart(2,'0');
        let sk:Skill=prev?(prev.id===id?prev:{...prev,id}):{...g.skill,id,addedAt:Date.now(),roamGrant:k};
        if(source==='roam.E3' && m) {
          const form=m.stage>=7?roamRoute(m.route)?.form:'合形';
          sk={...sk,desc:'漫游猎人 · 因果武器 · '+form,
            effectDetail:ROAM_STAGES.slice(4,m.stage).map(l=>l.tier+' · '+l.common).join('\n'),
            layers:'14',layerProgress:String(m.stage)};
        }
        skills.push(sk);archived.delete(k);
        refs.push({kind:'skill',name:sk.name,nodeId:source,skillId:id,roamOnly:k});
      }
    }
    if(g.trait) {
      const k='trait.'+source;
      const prev=badges.get(k);
      let tr=traits.find(v=>nameEq(v.name,prev?.name??g.trait?.name));
      if(!tr) {
        tr=prev??{...g.trait,addedAt:Date.now(),roamGrant:k};
        traits.push(tr);badges.delete(k);
      }
      refs.push({kind:'trait',name:tr.name,nodeId:source,traitAddedAt:tr.addedAt,roamOnly:tr.roamGrant});
    }
  }
  if(active && tree && m) {
    for(const n of tree.nodes) {
      if(!page.ranks[n.id]||!m.nodes.includes(n.id.slice(5))||roamGate(n,m))continue;
      add(n.id,page.upgrades?.[n.id]??n.grants);
    }
    for(const star of tree.constellations??[]) {
      if(page.constellationsGranted?.includes(star.id) && star.nodeIds.every(id=>m.nodes.includes(id.slice(5))))
        add('star.'+star.id,page.constellationUpgrades?.[star.id]??star.reward);
    }
    if(m.route&&page.ranks[roamNode(m.route+'.G')]&&m.done.includes(m.route+'.final')) {
      for(let stage=8;stage<=Math.min(m.stage,14);stage++) {
        const [common,special]=roamCourseGrants(m.route,stage);
        add('lesson.'+stage,common);
        add(m.route+'.lesson.'+stage,special);
      }
    }
  }
  const roamArchive=archived.size||badges.size?{skills:[...archived.values()],traits:[...badges.values()]}:undefined;
  return {page:{...page,roamArchive,...(active?{grantedRefs:refs}:{})},
    actor:actor||active?{id:'B1',...actor,skills,traits}:undefined};
}
