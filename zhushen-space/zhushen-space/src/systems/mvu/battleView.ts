import { combatScene } from './castLoadoutView';
import { entries, matcher, object, type Row } from './contextRows';

const gear = ['背包','技能','天赋','称号'];
export interface BattleStats { items: number; outside: number; bystanders: number }

// 先裁本次投影，随后按预算分配详情。重算一律使用原行动的参战名单。
export function battleView(data: Row,input: string,story: string,recent: string,participants: string[] = []) {
  const now = input + '\n' + story;
  const actors = entries(data.在场NPC);
  const registered = new Set(participants);
  for (const [id,r] of actors) if (r.战斗中 === true) registered.add(id);
  if (/战斗结束|脱离战斗|战后清点|全体撤离|结束战斗|回归乐园|清点战利品|查看(?:全部|所有|我的)?(?:物品|装备|背包|库存)|整理背包/.test(now) ||
      (!registered.size && !combatScene(input,story,recent))) return;
  const focus = matcher(now + JSON.stringify([data.任务,data._面板已结算]));
  const view: Row = {...data};
  const stats: BattleStats = { items:0,outside:0,bystanders:0 };
  const filter = (group: string, keep: (row:Row,id:string)=>boolean) => {
    if (!data[group]) return;
    view[group] = Object.fromEntries(entries(data[group]).filter(([id,row])=>{
      if (keep(row,id)) return true;
      stats.items++;
      return false;
    }));
  };
  filter('装备',(r,id)=>!!r.已装备 || !!r._战术 || focus(id,r.名称) || /换装|换上|备用武器|备用装备|更换武器/.test(now));
  filter('背包',(r,id)=> !!r._战术 || focus(id,r.名称) || (!r._已收纳 && (
    /重要物品|消耗品|丹药|灵药|符箓|阵具/.test(String(r.类型)) ||
    /恢复|解毒|急救|爆破|炸弹|手雷|投掷|护盾|信标|弹药|替身|解除控制/.test(String(r.名称)+String(r.效果)))));
  filter('称号',(r,id)=>!!r.已佩戴 || focus(id,r.名称) || /切换称号|更换称号/.test(now));
  const outside=object(data._离场NPC);
  if (data._离场NPC) {
    const keep = Object.fromEntries(Object.entries(outside).filter(([id,name])=>focus(id,name)));
    view._离场NPC=keep;
    stats.outside=Object.keys(outside).length-Object.keys(keep).length;
    if(data._离场原卡编号) view._离场原卡编号=Object.fromEntries(Object.entries(object(data._离场原卡编号))
      .filter(([,id])=>Object.hasOwn(keep,String(id))));
  }
  // 文字不清楚谁在场出手时，宁可保留未知角色。护送、借用及点名优先于旁观判断。
  if (actors.length) view.在场NPC=Object.fromEntries(actors.map(([id,r])=>{
    if (registered.has(id) || focus(id,r.姓名) || r._羁绊 || r._好友 ||
        /支援|掩护|救援|队友|敌人|敌方|交战|重伤|濒死/.test(String(r.状态)+String(r.关系)) ||
        (!registered.size && !/旁观|围观|避难|躲在|未参战/.test(String(r.状态)))) return [id,r];
    const copy={...r};
    for (const k of gear) delete copy[k];
    stats.bystanders++;
    return [id,copy];
  }));
  view._战斗视野='仅列出当前作战相关资料。省略项仍存在，不能重建、消耗或覆盖。旁观者可随剧情参与。';
  return {view,stats};
}
