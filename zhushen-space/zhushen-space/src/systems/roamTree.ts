import type { NodeGrants, TreeDef, TreeNode } from '../store/skillTreeStore';
import { ROAM_TREE_ID, roamNode, type RoamRoute, type RoamState } from './roam';
import { ROAM_NODES, ROAM_ROUTES, ROAM_STAGES } from './roamCatalog';

export { ROAM_TREE_ID };
const skill = (name:string, effect:string, skillType='主动', cost?:string): NodeGrants => ({
  skill: { name, effect, skillType, cost, level:'Lv.1', desc:'漫游猎人传承 · '+name,
    target:skillType==='被动'?'自身':'依招式选定', rarity:skillType==='奥义'?'传说':'稀有', tags:['漫游猎人'] }
});
const badge = (name:string, effect:string): NodeGrants => ({
  trait:{name,effect,desc:effect,level:'Lv.1',category:'特殊异能类',rarity:'S',source:'漫游猎人·星座'}
});
const costs: Record<string,string> = {A1:'3%',A3:'4%',B3:'4%',C4:'2%',D1:'3%',D3:'5%',E3:'6%'};
const passive = new Set(['B1','B4','C1','C3','E1']);
export function buildRoamTree(): TreeDef {
  const nodes: TreeNode[] = [];
  const constellations: NonNullable<TreeDef['constellations']> = [{
    id:'roam.return', name:'有人同行', nodeIds:['B3','B4','C3'].map(roamNode),
    reward:badge('有人同行','记录护送线与拓痕的见证，双锚各有保护对象。')
  }];
  for(const [key,t,name,cost,parents,desc,attr,branch] of ROAM_NODES) {
    const id=roamNode(key), prereqs=parents?parents.split(',').map(roamNode):[];
    const kind=cost===14?'capstone':cost===6?'major':cost===4?'medium':'minor';
    const mp=costs[key]??(key.endsWith('.E')?'5%':key.endsWith('.F')?'6%':'');
    const payment=mp?mp+' 最大法力':key.endsWith('.G')?'10% 最大法力、确证与本路条件':undefined;
    nodes.push({id,branch,kind,cost,name,prereqs,desc,tierGate:ROAM_STAGES[t-1].tier,
      maxRank:attr?3:1, layer:1+Math.max(0,...prereqs.map(p=>nodes.find(n=>n.id===p)!.layer)),
      ptAttr:attr?{[attr]:1}:undefined,
      grants:attr?{}:skill(name,desc,passive.has(key)?'被动':cost===14?'奥义':'主动',payment)});
  }
  function extra(id:string,name:string,branch:string,parent:string,attr?:'agi'|'con'|'int'){
    id=roamNode(id); parent=roamNode(parent);
    const prior=nodes.find(n=>n.id===parent)!;
    nodes.push({id,name,branch,prereqs:[parent],layer:prior.layer+1,tierGate:prior.tierGate,grants:{},
      ...(attr ? {kind:'capstone' as const,sink:true,cost:4,realAttr:true,ptAttr:{[attr]:1},maxRank:999,
        desc:'修满共通和本路。每 4 点潜能提升 1 点真实'+({agi:'敏捷',con:'体质',int:'智力'})[attr]+'。'}
        : {kind:'minor' as const,cost:0,socket:true,maxRank:1,desc:'镶入星核，强化半径内已点亮的微星。'})});
  }
  extra('D.socket','回程星核','trunk','D3');
  for(const {id,name,attr} of ROAM_ROUTES) {
    extra(id+'.socket',name+'星核',id,id+'.G');
    extra(id+'.sink',name+'·无尽',id,id+'.G',attr);
    constellations.push({id:'roam.'+id,name:name+'·归途',nodeIds:['.E','.F','.G'].map(s=>roamNode(id+s)),
      reward:badge(name+'·归途','解锁本路战斗复盘，可在漫游手记继续修习。')});
  }
  return {id:ROAM_TREE_ID,profession:'漫游猎人',title:'漫游猎人·循迹归途',source:'builtin',version:1,layout:'trunk',
    branches:[{id:'trunk',name:'共通主干',color:'#e8ba7f',desc:'预判、留证与因果武器'},
      ...ROAM_ROUTES.map(({id,name,desc,color})=>({id,name,desc,color}))], nodes,constellations};
}

export function roamGate(n:TreeNode, m?:RoamState):string {
  if (!m?.enrolled || !m.eligible) return '请在漫游猎人页完成引导并亲自确认主修';
  if (n.id!=='roam.A0' && !m.nodes.includes('A0')) return '请先点亮踏线';
  if (n.branch==='trunk') return '';
  if (m.route!==n.branch) return '完成两种试修，在师承页选择这条主道';
  if (!m.done.includes(n.branch+'.entry')) return '请先在师承页完成本路入门课';
  if (!n.id.endsWith('.E') && !m.done.includes(n.branch+'.mid')) return '需完成本路反制课';
  if ((n.id.endsWith('.G')||n.socket||n.sink) && !m.done.includes(n.branch+'.final')) return '请先通过矿井终考';
  return '';
}
export function roamRequired(n:TreeNode,route?:string) {
  return !n.sink && !n.socket && (n.branch==='trunk'||n.branch===route);
}
export function roamCourseGrants(route:RoamRoute, step:number):NodeGrants[] {
  const row=ROAM_STAGES[step-1], idx=ROAM_ROUTES.findIndex(r=>r.id===route);
  if(!row||idx<0||step<8)return [];
  return [skill(row.common,row.note,'传承'),skill(row.ways[idx].split('。')[0],row.ways[idx],step>=12?'奥义':'传承')];
}
export function isRoamSkill(sk:{tags?:string[];name?:string;roamGrant?:string}) {
  return !!sk.roamGrant || !!sk.tags?.includes('漫游猎人');
}
