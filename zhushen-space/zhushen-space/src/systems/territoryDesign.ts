import { tNorm, useTerritory, type Building } from '../store/territoryStore';
import type { Blueprint, TerritoryProposal } from '../store/territoryTypes';
import { runStateTransaction } from './stateTransaction';
import { buildingBusy, startConstruction } from './territoryIndustry';

export const blankPlan = ():Blueprint => ({
  name:'',kind:'剧情',appearance:'',effect:'',cost:0,hours:0,cycle:4,branches:[],
});

export function revisePlan(b:Building, upgrade:boolean, branch=''):Blueprint {
  const next = {...blankPlan(), ...b.plan, name:branch || b.name, appearance:b.appearance, effect:b.effect, description:b.description || ''};
  if (upgrade) return { ...next, upgradeId:b.id, upgradeFromLevel:b.level, cost:Math.max(100*b.level,next.cost), hours:Math.max(2,next.hours),
    branches:next.branches?.filter(n=>n!==branch), reason:branch ? b.name+' 的进化方向 · '+branch : b.name+' 升级' };
  return {...next, upgradeId:undefined, upgradeFromLevel:undefined};
}

export function finishProposal(id:string, choice?:number) {
  useTerritory.setState(s=>({proposals:s.proposals.flatMap(p=>{
    if (p.id!==id) return [p];
    if (choice==null) return [];
    const blueprints=p.blueprints.filter((_,i)=>i!==choice);
    return blueprints.length || p.event || p.name || p.form || p.appearance ? [{...p,blueprints}] : [];
  })}));
}

export interface PlanSource { id:string; index:number; original:Blueprint }
export function commitPlan(plan:Blueprint, original?:Building, source?:PlanSource) {
  const T = useTerritory.getState();
  if (!T.unlocked) return '请先开辟领地。';
  const name=plan.name.trim();
  if(!tNorm(name)) return '请填写建筑名称。';
  if(original && !T.buildings.includes(original)) return '建筑已变化，请重新打开。';
  if(source && T.proposals.find(p=>p.id===source.id)?.blueprints[source.index]!==source.original) return '蓝图已变化，请重新选择。';
  if(plan.upgradeId && !T.buildings.some(b=>b.id===plan.upgradeId)) return '原建筑已不存在，不能升级。';
  if(['生产','生态','研究'].includes(plan.kind)) {
    if(!plan.output?.trim()) return plan.kind==='研究'?'请填写研究方向。':'请填写产物名称。';
    if(!Number.isSafeInteger(plan.cycle) || Number(plan.cycle)<1) return '每轮工时请填写正整数。';
  }
  if(![plan.cost,plan.hours].every(n=>Number.isSafeInteger(n)&&n>=0)) return '费用和工时必须是非负整数。';
  if(plan.material?.trim() && !(Number.isSafeInteger(plan.amount)&&Number(plan.amount)>0)) return '请填写有效的建造材料数量。';
  const blueprint:Blueprint = {...plan,name,material:plan.material?.trim() || undefined, amount:plan.material?.trim()?plan.amount:undefined,
    output:plan.output?.trim(),input:plan.input?.trim(),branches:[...new Set(plan.branches?.map(x=>x.trim()).filter(Boolean))]};
  return runStateTransaction('领地蓝图确认',()=>{
    if(original){
      if (buildingBusy(original.id)) return '请先完成该建筑的工作。';
      if(T.buildings.some(b=>b.id!==original.id && tNorm(b.name)===tNorm(name))) return '已有同名建筑。';
      if (name!==original.name && T.industry?.jobs.some(job=>tNorm(job.name)===tNorm(name))) return '同名建筑正在施工。';
      useTerritory.setState({buildings:T.buildings.map(b=>b===original ? {...b,name,appearance:blueprint.appearance,
        description:blueprint.description, effect:blueprint.effect,plan:blueprint}:b),
        effects:T.effects.map(e=>e.source===original.name ? {...e,source:name}:e)});
      T.recordLog('编辑建筑「'+name+'」的档案。');
    }else{
      const error=startConstruction(blueprint);
      if(error) return error;
    }
    if(source) finishProposal(source.id,source.index);
    return undefined;
  });
}

export function archiveLandEvent(p:TerritoryProposal, accept:boolean) {
  if(!useTerritory.getState().proposals.includes(p)) return;
  runStateTransaction('领地事务',()=>{
    if(accept) useTerritory.getState().recordLog('领地纪事 · '+(p.event || p.summary));
    if(p.blueprints.length && accept) useTerritory.setState(s=>({proposals:s.proposals.map(x=>x===p?{...p,event:undefined}:x)}));
    else finishProposal(p.id);
  });
}
