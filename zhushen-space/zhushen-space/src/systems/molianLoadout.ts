import type { CharacterData, Skill, Trait } from '../store/characterStore';
import { nameEq } from '../store/characterStore';
import type { CharTreeProgress, GrantedRef, NodeGrants, TreeDef } from '../store/skillTreeStore';
import { MOLIAN_TREE_ID, type MolianRoute } from './molian';
import { MOLIAN_STAGES } from './molianCatalog';
import { molianCourseGrants, molianGate } from './molianTree';

export type MolianArchive = Pick<CharacterData,'skills'|'traits'>;

/** 只按授予来源暂停卡片。换树、换师承、同名外部卡以及进修后的字段都可往返。 */
export function syncMolianLoadout(page:CharTreeProgress, tree:TreeDef|undefined, actor?:CharacterData) {
  const m=page.molian;
  const active=tree && page.activeTreeId===MOLIAN_TREE_ID && page.ranks.A0 && m?.eligible && m.nodes.includes('A0');
  const skills:Skill[]=[], traits:Trait[]=[];
  const archived=new Map<string,Skill>(), badges=new Map<string,Trait>();
  for(const sk of page.molianArchive?.skills??[])if(sk.molianGrant)archived.set(sk.molianGrant,sk);
  for(const tr of page.molianArchive?.traits??[])if(tr.molianGrant)badges.set(tr.molianGrant,tr);
  for(const sk of actor?.skills??[]) {
    if(sk.molianGrant)archived.set(sk.molianGrant,sk);else skills.push(sk);
  }
  for(const tr of actor?.traits??[]) {
    if(tr.molianGrant)badges.set(tr.molianGrant,tr);else traits.push(tr);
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
        let sk:Skill=prev?(prev.id===id?prev:{...prev,id}):{...g.skill,id,addedAt:Date.now(),molianGrant:k};
        if(source==='D3' && m && m.fire>=4 && sk.layerProgress!==String(m.fire)) {
          sk={...sk};
          const step=MOLIAN_STAGES[m.fire-1];
          if(step) {
            sk.desc='魔镰 · 意志黑焰 · '+step.tier+' · '+step.fire[0];
            sk.effectDetail=MOLIAN_STAGES.slice(3,m.fire).map(l=>l.tier+' · '+l.fire[0]+'　'+l.fire[2]).join('\n');
            sk.layers='14';sk.layerProgress=String(m.fire);
          }
        }
        skills.push(sk);archived.delete(k);
        refs.push({kind:'skill',name:sk.name,nodeId:source,skillId:id,molianOnly:k});
      }
    }
    if(g.trait) {
      const k='trait.'+source;
      const prev=badges.get(k);
      let tr=traits.find(v=>nameEq(v.name,prev?.name??g.trait?.name));
      if(!tr) {
        tr=prev??{...g.trait,addedAt:Date.now(),molianGrant:k};
        traits.push(tr);badges.delete(k);
      }
      refs.push({kind:'trait',name:tr.name,nodeId:source,traitAddedAt:tr.addedAt,molianOnly:tr.molianGrant});
    }
  }
  if(active && tree && m) {
    for(const n of tree.nodes) {
      if(!page.ranks[n.id]||!m.nodes.includes(n.id)||molianGate(n,m))continue;
      add(n.id,page.upgrades?.[n.id]??n.grants);
    }
    for(const star of tree.constellations??[]) {
      if(page.constellationsGranted?.includes(star.id) && star.nodeIds.every(id=>m.nodes.includes(id)))
        add('star.'+star.id,page.constellationUpgrades?.[star.id]??star.reward);
    }
    if(m.route&&page.ranks[m.route+'.G']&&m.done.includes(m.route+'.final')) {
      for(let stage=8;stage<=Math.min(m.stage,14);stage++) {
        const [common,special]=molianCourseGrants(m.route,stage);
        add('lesson.'+stage,common);
        add(m.route+'.lesson.'+stage,special);
      }
    }
  }
  const molianArchive=archived.size||badges.size?{skills:[...archived.values()],traits:[...badges.values()]}:undefined;
  return {page:{...page,molianArchive,...(active?{grantedRefs:refs}:{})},
    actor:actor||active?{id:'B1',...actor,skills,traits}:undefined};
}

/** 等价转修只搬运本树内四颗主修节点、星核和无尽，历史的实付金额不变。 */
export function reassignMolianRoute(p:CharTreeProgress, tree:TreeDef, route:MolianRoute):CharTreeProgress|undefined {
  const old=p.molian?.route;
  if(!old||old===route)return;
  const oldNodes=tree.nodes.filter(n=>n.branch===old);
  const renamed=new Map<string,string>();
  for(const n of oldNodes) {
    const id=route+n.id.slice(old.length);
    const dest=tree.nodes.find(v=>v.id===id&&v.branch===route);
    if(!dest||n.cost!==dest.cost||dest.kind!==n.kind||p.ranks[id]||p.sockets?.[id])return;
    renamed.set(n.id,id);
  }
  const move=<T>(obj:Record<string,T>)=>Object.fromEntries(Object.entries(obj).map(([id,v])=>[renamed.get(id)??id,v])) as Record<string,T>;
  return {...p,ranks:move(p.ranks),paid:p.paid&&move(p.paid),minorPaid:p.minorPaid&&move(p.minorPaid),
    sockets:p.sockets&&move(p.sockets),upgrades:Object.fromEntries(Object.entries(p.upgrades??{}).filter(([id])=>!renamed.has(id))),
    constellationsGranted:p.constellationsGranted?.map(id=>id==='molian.'+old?'molian.'+route:id),target:undefined};
}
