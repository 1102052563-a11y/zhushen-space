import type { NodeGrants, TreeDef, TreeNode } from '../store/skillTreeStore';
import { MOLIAN_TREE_ID, type MolianRoute, type MolianState } from './molian';
import { MOLIAN_NODES, MOLIAN_ROUTES, MOLIAN_STAGES } from './molianCatalog';

export { MOLIAN_TREE_ID };
const skill = (name:string, effect:string, skillType='主动', cost?:string): NodeGrants => ({
  skill: { name, effect, skillType, cost, level:'Lv.1', desc:'魔镰传承 · '+name,
    target:skillType==='被动'?'自身':'依招式选定', rarity:skillType==='奥义'?'传说':'稀有', tags:['魔镰'] }
});
const badge = (name:string, effect:string): NodeGrants => ({
  trait:{name,effect,desc:effect,level:'Lv.1',category:'特殊异能类',rarity:'S',source:'魔镰·星座'}
});
const costs: Record<string,string> = {B1:'4% 最大法力',D1:'6% 最大法力',D3:'1 缕意志',
  'blood.F':'1 缕意志','dance.F':'1 缕意志'};
const passive = new Set(['A1','A3','B3','E1']);
const ranks = ['A0','B3','C3','D3','.E','.F','.G'];

export function buildMolianTree(): TreeDef {
  const nodes: TreeNode[] = [];
  const constellations: NonNullable<TreeDef['constellations']> = [{
    id:'molian.return', name:'回手', nodeIds:['B3','B4','C3'],
    reward:badge('回手','钩援时可对照收镰放弃的回血与当前保护对象。')
  }];
  for(const [id,t,name,cost,parents,desc,attr] of MOLIAN_NODES) {
    const prereqs=parents?parents.split(','):[];
    const branch=id.includes('.')?id.split('.')[0]:'trunk';
    const kind=cost===14?'capstone':cost===6?'major':cost===4?'medium':'minor';
    const payment=costs[id] ?? (id.endsWith('.G')?'10% 最大法力':id.endsWith('.E')?'5% 最大法力':undefined);
    nodes.push({id,branch,kind,cost,name,prereqs,desc,tierGate:MOLIAN_STAGES[t-1].tier,
      maxRank:attr?3:1, layer:1+Math.max(0,...prereqs.map(p=>nodes.find(n=>n.id===p)!.layer)),
      ptAttr:attr?{[attr]:1}:undefined,
      grants:attr?{}:skill(name,desc,passive.has(id)?'被动':cost===14?'奥义':'主动',payment)});
  }
  function extra(id:string,name:string,branch:string,parent:string,attr?:'agi'|'con'|'int'){
    const prior=nodes.find(n=>n.id===parent)!;
    nodes.push({id,name,branch,prereqs:[parent],layer:prior.layer+1,tierGate:prior.tierGate,grants:{},
      ...(attr ? {kind:'capstone' as const,sink:true,cost:4,realAttr:true,ptAttr:{[attr]:1},maxRank:999,
        desc:'修满共通和本路。每 4 点潜能提升 1 点真实'+({agi:'敏捷',con:'体质',int:'智力'})[attr]+'。'}
        : {kind:'minor' as const,cost:0,socket:true,maxRank:1,desc:'镶入星核，强化半径内已点亮的微星。'})});
  }
  extra('D.socket','守焰星核','trunk','D3');
  for(const {id,name} of MOLIAN_ROUTES) {
    extra(id+'.socket',name+'星核',id,id+'.G');
    extra(id+'.sink',name+'·无尽',id,id+'.G',id==='blood'?'con':id==='dance'?'int':'agi');
    constellations.push({id:'molian.'+id,name:name+'·复盘',nodeIds:['.E','.F','.G'].map(s=>id+s),
      reward:badge(name+'·复盘','解锁本路战斗复盘，可在攀行录继续修习。')});
  }
  return {id:MOLIAN_TREE_ID,profession:'魔镰',title:'魔镰·元素守望者',source:'builtin',version:2,layout:'trunk',
    branches:[{id:'trunk',name:'共通主干',color:'#e8ba7f',desc:'挂镰、收势与意志黑焰'},
      ...MOLIAN_ROUTES.map(({id,name,desc},i)=>({id,name,desc,color:['#f0847d','#c7a3ff','#63d7c2'][i]}))], nodes,constellations};
}

/** 门槛独立于传承折扣和通用树的等级豁免。 */
export function molianGate(n:TreeNode, m?:MolianState):string {
  if (n.id==='A0') return '';
  if (!m?.eligible || !m.nodes.includes('A0')) return '请先点亮挂镰与回镰';
  if (!m.weapon) return '请在「魔镰传承 → 入门与装备」指定实镰或领取练习镰';
  if(n.branch==='trunk') return '';
  if(m.route!==n.branch)return '请在「魔镰传承 → 师承与试修」完成两次试修，选定对应师承';
  if(!m.done.includes(n.branch+'.entry'))return '请先完成本路入门课';
  if(!n.id.endsWith('.E') && !m.done.includes(n.branch+'.mid'))return '请在「师承与试修」完成本路反制课';
  if((n.id.endsWith('.G')||n.socket||n.sink) && !m.done.includes(n.branch+'.final'))return '请在「师承与试修」完成两次死亡试炼';
  return '';
}
export function molianRequired(n:TreeNode,route?:string) {
  return !n.sink && !n.socket && (n.branch==='trunk'||n.branch===route);
}
export function molianAfterRank(m:MolianState,id:string):MolianState {
  const rank=ranks.indexOf(id.replace(/^(blood|dance|hunt)/,''))+1;
  const next={...m,nodes:[...new Set([...m.nodes,id])],stage:Math.max(m.stage,rank),fire:Math.max(m.fire,rank)};
  if (id==='A0') {
    next.eligible=true;
    next.revision++;
    // 旧档可能停在井底试炼中或等待交付。只清理已取消的入门试炼，保留师承记录。
    const intro=(key:string)=>key==='well.help'||key==='well.climb';
    if(next.trial && intro(next.trial.id)) {
      delete next.trial;
      delete next.testimony;
    }
    next.evidence=m.evidence.filter(key=>!intro(key));
    next.log=['已点亮挂镰与回镰 · 0 潜能',...m.log].slice(0,40);
  }
  return next;
}
export function molianCourseGrants(route:MolianRoute, stage:number):NodeGrants[] {
  const row=MOLIAN_STAGES[stage-1], idx=MOLIAN_ROUTES.findIndex(r=>r.id===route);
  if(!row||idx<0||stage<8)return [];
  const name=['临阵收回','分辨宿主','辨锁','封源','存在斩杀','归途','向光'][stage-8];
  return [skill(name,row.learn,'传承'),skill(row.words[idx],row.ways[idx],stage>=12?'奥义':'传承')];
}
