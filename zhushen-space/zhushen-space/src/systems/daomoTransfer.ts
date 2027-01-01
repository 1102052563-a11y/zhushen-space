import type { CharacterData, Skill, Trait } from '../store/characterStore';
import type { CharTreeProgress, TreeDef } from '../store/skillTreeStore';
import { ROUTES, type MiefaState } from './miefa';
import { grantKey } from './miefaLoadout';
import { MIEFA_TREE_ID } from './miefaTree';
import { nodeMaxRank } from './skillTree';

export type Preview = { lock?:string; desc:string };
const branch='daomo';
const star='miefa.daomo';

// 内置升级只追加缺少的分支。旧位置、玩家改名、嵌核延伸和自创节点不随版本重置。
export function daomoTreeDelta(tree:TreeDef, standard:TreeDef) {
  if(tree.id!==MIEFA_TREE_ID)return;
  const nodes=standard.nodes.filter(n=>n.branch===branch && !tree.nodes.some(t=>t.id===n.id));
  const branches=standard.branches.filter(b=>b.id===branch && !tree.branches.some(t=>t.id===branch));
  const constellations=(standard.constellations??[]).filter(c=>c.id===star && !tree.constellations?.some(t=>t.id===star));
  const wrong=tree.nodes.find(n=>n.id.startsWith('daomo.')&&n.branch!==branch);
  const lock=wrong?'节点编号已被其他分支占用 · '+wrong.id:!tree.nodes.some(n=>n.id==='D2'&&n.branch==='trunk')?'先恢复共通 D2 刃之魔灵':undefined;
  if(!lock && !nodes.length&&!branches.length&&!constellations.length)return;
  const x=Math.max(0,...tree.nodes.map(n=>n.x??0))+320;
  const y=tree.nodes.find(n=>n.id==='D2')?.y??0;
  const origin=standard.nodes.find(n=>n.id==='D2')!;
  const center=standard.nodes.find(n=>n.id==='daomo.R1')!;
  const added=nodes.map(n=>({...n,x:x+(n.x??0)-(center.x??0),y:y+(n.y??0)-(origin.y??0)}));
  const merged:TreeDef={...tree,version:Math.max(tree.version||0,standard.version),branches:[...tree.branches,...branches],
    nodes:[...tree.nodes,...added],constellations:[...(tree.constellations??[]),...constellations]};
  const desc='保留原布局和已有内容，补入'+[...branches.map(b=>b.name+'分支'),...nodes.map(n=>n.name),...constellations.map(c=>c.name+'星座')].join('、')+'。不会选择主道或花费潜能。';
  return {lock,desc,merged};
}

export function preserveHiddenTree(old:TreeDef|undefined,next:TreeDef,owner?:MiefaState) {
  if (!old || old.id!==MIEFA_TREE_ID || owner?.daomo?.revealed) return next;
  const hidden=old.nodes.filter(n=>n.branch===branch);
  if(!hidden.length)return next;
  const ids=new Set(hidden.map(n=>n.id));
  return {...next,
    branches:[...next.branches.filter(b=>b.id!==branch),...old.branches.filter(b=>b.id===branch)],
    nodes:[...next.nodes.filter(n=>!ids.has(n.id)&&n.branch!==branch),...hidden],
    constellations:[...(next.constellations??[]).filter(c=>c.id!==star),...(old.constellations??[]).filter(c=>c.id===star)]};
}

function partition<T>(data:Record<string,T>|undefined,match:(key:string)=>boolean) {
  const archive:Record<string,T>={}, keep:Record<string,T>={};
  for(const [key,val] of Object.entries(data??{})) (match(key)?archive:keep)[key]=val;
  return [archive,keep] as const;
}

// 迁移与预览共用同一份计算。只拆原道实体的来源编号，同名的外来技能不会被归档。
export function planDaomoTransfer(p:CharTreeProgress,tree:TreeDef,owner:CharacterData) {
  const route=p.miefa!.route!;
  const socket=route+'.socket';
  const keys=new Set([...tree.nodes.filter(n=>n.branch===route).map(n=>n.id),...p.sockets?.[socket]?.chainNodeIds??[]]);
  const belongs=(id:string)=>id.startsWith(route+'.')||keys.has(id);
  const oldStar=(id:string)=>id==='miefa.'+route||!!tree.constellations?.find(c=>c.id===id&&c.nodeIds.some(belongs));
  const refs=p.grantedRefs.filter(r=>r.nodeId?belongs(r.nodeId):!!r.miefaOnly&&oldStar(r.miefaOnly.replace(/^star\.(skill|trait)\./,'')));
  const stamps=new Set(refs.map(r=>r.miefaOnly).filter(Boolean));
  const owned=(card:Skill|Trait)=>!!grantKey(card)&&stamps.has(grantKey(card));
  const [r,ranks]=partition(p.ranks,belongs), [paid,keptPaid]=partition(p.paid,belongs);
  const [minorPaid,keptMinor]=partition(p.minorPaid,belongs), [sockets,keptSockets]=partition(p.sockets,belongs);
  const [upgrades,keptUpgrades]=partition(p.upgrades,belongs), [constellationUpgrades,keptStars]=partition(p.constellationUpgrades,oldStar);
  const cards={ skills:owner.skills.filter(owned),traits:owner.traits.filter(owned) };
  const credit:Record<string,number[]>={};
  const detail:string[]=[];
  let lock='',frozen=0;
  for(const [id,count] of Object.entries(r)) {
    if(!count)continue;
    const receipt=paid[id]??minorPaid[id]??[];
    if(!Number.isSafeInteger(count)||count<0||receipt.length<count||!receipt.slice(0,count).every(n=>Number.isSafeInteger(n)&&n>=0)){
      lock='原道 '+id+' 缺少实际扣点记录，请先核对旧档'; continue;
    }
    const total=receipt.slice(0,count).reduce((sum,v)=>sum+v,0);
    frozen+=total;
    if(!/^\w+\.R[1-5]$/.test(id))continue;
    const next='daomo.'+id.split('.')[1], node=tree.nodes.find(n=>n.id===next);
    if(!node){lock='先在技能树管理中合入第五道';continue}
    credit[next]=receipt.slice(0,Math.min(count,nodeMaxRank(node,tree)));
    const usable=credit[next].reduce((sum,v)=>sum+Math.min(v,node.cost),0);
    const gap=credit[next].length*node.cost-usable;
    detail.push(node.name+'×'+credit[next].length+' 已付'+total+' 可抵'+usable+(gap?' 原价补差'+gap:''));
  }
  if(frozen>(p.treeSpent??p.spent))lock='原道投入超过本树账本，请先核对存档';
  const page={ranks:r,paid,minorPaid,sockets,upgrades,constellationUpgrades,treeSpent:frozen,grantedRefs:refs,
    constellationsGranted:p.constellationsGranted?.filter(oldStar)};
  const past={route,credit,cards,page};
  const after:CharTreeProgress={...p,daomoPast:past,ranks,paid:keptPaid,minorPaid:keptMinor,sockets:keptSockets,upgrades:keptUpgrades,
    constellationUpgrades:keptStars,constellationsGranted:p.constellationsGranted?.filter(id=>!oldStar(id)),
    grantedRefs:p.grantedRefs.filter(ref=>!refs.includes(ref)),target:p.target?.treeId===MIEFA_TREE_ID&&belongs(p.target.nodeId)?undefined:p.target};
  const desc='封存'+ROUTES[route]+'已投 '+frozen+' 点及原道能力、星座与无尽。'+
    (detail.length?detail.join('，')+'。零差额按考核进度自动转入，补差须手动点亮。超额留档，洗点只退实付差额。':'')+
    (sockets[socket]?'解绑原星核「'+(sockets[socket].itemName||sockets[socket].name||'原物')+'」，原物留在背包。':'');
  return { lock:lock||undefined,desc,after,belongs,
    hero:{...owner,skills:owner.skills.filter(v=>!owned(v)),traits:owner.traits.filter(v=>!owned(v))} };
}
