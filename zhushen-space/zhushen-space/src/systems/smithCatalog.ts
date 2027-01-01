import type { Recipe } from '../store/characterStore'

export type SmithSlot = '武器'|'防具'|'饰品'
export interface SmithDraft {
  name:string
  category:SmithSlot
  effect:string
  description:string
  materials:NonNullable<Recipe['craftSpec']>['inputs']
  source:'ai'|'custom'|'manual'
  intent?:string
}
export interface SmithPlan extends Omit<SmithDraft,'source'|'intent'> {
  id:string
  tier:number
  legacy?:boolean
}
export const SMITH_PLANS:SmithPlan[] = [
  {"id":"r2","name":"精铁长剑","category":"武器","tier":0,"effect":"精铁长剑","description":"试刃。首个有效直击遇到有盾目标，额外削盾等于该击基础伤害的 12%，不溢出到生命。每战一次","materials":[{"name":"精铁锭","qty":3},{"name":"硬木","qty":1}],"legacy":true},
  {"id":"r8","name":"铁甲胸铠","category":"防具","tier":0,"effect":"铁甲胸铠","description":"护心。首次主动防御后获得最大生命 4% 的短盾，至下次本人行动开始","materials":[{"name":"精铁锭","qty":4},{"name":"皮革","qty":2}],"legacy":true},
  {"id":"r4","name":"寒锋利刃","category":"武器","tier":2,"effect":"寒锋利刃","description":"寒滞。首个造成生命伤害的直击使目标下一次直接攻击伤害降低 10%，最多保留到其下次行动结束。寒冷免疫无效","materials":[{"name":"玄铁锭","qty":2},{"name":"寒铁芯","qty":1},{"name":"淬冰液","qty":1}],"legacy":true},
  {"id":"r10","name":"玄铁重铠","category":"防具","tier":2,"effect":"玄铁重铠","description":"坐铠。选择架稳时，本轮放弃主动攻击，下一笔可防御的物理或元素直伤再减 15%。每战最多两次","materials":[{"name":"玄铁锭","qty":4},{"name":"龙筋","qty":1},{"name":"强化符","qty":1}],"legacy":true},
  {"id":"r6","name":"屠龙巨刃","category":"武器","tier":4,"effect":"屠龙巨刃","description":"斩鳞。明示为龙类或巨型且有装甲的目标，首次有效重击忽略 15% 可穿透护甲。匹配两类也只触发一次","materials":[{"name":"陨铁锭","qty":4},{"name":"龙骨","qty":1},{"name":"星辉结晶","qty":2},{"name":"宗师锻油","qty":1}],"legacy":true},
  {"id":"r12","name":"不灭战甲","category":"防具","tier":4,"effect":"不灭战甲","description":"余烬。首次可拦截的致命直击按共用免死顺序保留 1 生命，同时反震，不超过自身最大生命的 3%。每战一次，反震不连锁","materials":[{"name":"陨铁锭","qty":4},{"name":"不灭核心","qty":1},{"name":"星辉结晶","qty":3},{"name":"宗师锻油","qty":2}],"legacy":true},
  {"id":"forge-01","name":"巡桥短剑","category":"武器","tier":0,"effect":"巡桥短剑","description":"守势后首次还击伤害 +6%，限一次。可保留委托人的旧铜扣","materials":[{"name":"精铁锭","qty":2},{"name":"硬木","qty":1},{"name":"旧铜扣","qty":1}]},
  {"id":"forge-02","name":"折沿护肩","category":"防具","tier":0,"effect":"折沿护肩","description":"首次承受远程直击减伤 8%，近战无效","materials":[{"name":"精铁锭","qty":2},{"name":"皮革","qty":1}]},
  {"id":"forge-03","name":"活节带扣","category":"饰品","tier":0,"effect":"活节带扣","description":"一次护送中可快速卸下卡死的负重，省去解扣这一动作，遗弃的货物仍在现场","materials":[{"name":"铜片","qty":2},{"name":"硬皮","qty":1}]},
  {"id":"forge-04","name":"回钩短槊","category":"武器","tier":1,"effect":"回钩短槊","description":"放弃本次伤害，尝试打断非霸体敌人的蓄力。每战一次，沿用控制抵抗","materials":[{"name":"精铁锭","qty":3},{"name":"韧藤","qty":2},{"name":"兽筋","qty":1}]},
  {"id":"forge-05","name":"分片胸甲","category":"防具","tier":1,"effect":"分片胸甲","description":"开战前选近防或远防，对应类型第一击减伤 12%，另一类不受益","materials":[{"name":"精铁锭","qty":3},{"name":"韧皮","qty":2},{"name":"铜扣","qty":2}]},
  {"id":"forge-06","name":"雨巷刀鞘","category":"饰品","tier":1,"effect":"雨巷刀鞘","description":"持有者穿越雨蚀地段时，替刀挡一次环境磨损。普通攻击、战损无效","materials":[{"name":"硬木","qty":2},{"name":"蜡皮","qty":1},{"name":"铜片","qty":1}]},
  {"id":"forge-07","name":"叩盾锤","category":"武器","tier":2,"effect":"叩盾锤","description":"声明破盾重击，本击对盾 +25%，对生命伤害 −15%。每战一次","materials":[{"name":"玄铁锭","qty":2},{"name":"共鸣骨","qty":1},{"name":"硬木","qty":1}]},
  {"id":"forge-08","name":"驻潮臂铠","category":"防具","tier":2,"effect":"驻潮臂铠","description":"防御时实际挡住冲击后，抵消本次的一次普通击退。无法免疫强制场景移动","materials":[{"name":"玄铁锭","qty":2},{"name":"潮汐膜","qty":1},{"name":"铆钉","qty":3}]},
  {"id":"forge-09","name":"余温环","category":"饰品","tier":2,"effect":"余温环","description":"吃到可防御火伤后，下次防御得 3% 最大生命的盾。入战只记一份热量，不跨战","materials":[{"name":"银丝","qty":2},{"name":"余烬晶","qty":1},{"name":"绝缘陶","qty":1}]},
  {"id":"forge-10","name":"折光仪剑","category":"武器","tier":3,"effect":"折光仪剑","description":"队友成功施加元素标记后，消耗该标记使下一击转换对应属性。保留原伤害预算，不重复结算","materials":[{"name":"星纹钢","qty":3},{"name":"镜砂","qty":2},{"name":"刻纹芯","qty":1}]},
  {"id":"forge-11","name":"沉钟内甲","category":"防具","tier":3,"effect":"沉钟内甲","description":"本次防御不反击，改为将守护目标受到的下一次可拦截冲击转给自己并减免转移量的 15%","materials":[{"name":"陨铁锭","qty":2},{"name":"龙筋","qty":1},{"name":"吸震层","qty":2}]},
  {"id":"forge-12","name":"界线轮座","category":"饰品","tier":3,"effect":"界线轮座","description":"把一次可用导索改为救援绳。成功拉回失足同伴后，本场不能再用此物绊敌","materials":[{"name":"星纹钢","qty":1},{"name":"回转轴","qty":1},{"name":"导索","qty":2}]},
  {"id":"forge-13","name":"静海断锋","category":"武器","tier":4,"effect":"静海断锋","description":"可牺牲一次本方攻击切断带有「可斩断」标识的战场连接。对剧情封印、灵魂契约与不可解除效果无效","materials":[{"name":"陨铁锭","qty":4},{"name":"断潮芯","qty":1},{"name":"星辉结晶","qty":2}]},
  {"id":"forge-14","name":"守夜活铠","category":"防具","tier":4,"effect":"守夜活铠","description":"一场一次，在主人低于 25% 生命时询问是否把攻击辅助切换成掩护，换 8% 最大生命短盾，放弃下一次主动攻击","materials":[{"name":"生息甲胚","qty":1},{"name":"陨铁锭","qty":3},{"name":"韧脉","qty":2},{"name":"星辉结晶","qty":1}]},
  {"id":"forge-15","name":"回声誓印","category":"饰品","tier":4,"effect":"回声誓印","description":"经同意记录一份履约证明。下一次同一势力验货时可请见证人复核来历，不替代信誉、检定或所有权","materials":[{"name":"旧主印鉴","qty":1},{"name":"星纹钢","qty":2},{"name":"记忆晶","qty":1}]},
]
export function smithMaterialIssue(plan:SmithPlan, materials:SmithPlan['materials']) {
  if(!Array.isArray(materials)||materials.length<2||materials.length>7)return '需要 2 至 7 种材料，首项为结构主材'
  if(materials.some(m=>!m||typeof m.name!=='string'||!m.name.trim()||m.name.length>40||/[\n\r×|]/.test(m.name)||!Number.isSafeInteger(m.qty)||m.qty<1||m.qty>99))return '材料需要有效名称及 1 至 99 的整数数量'
  if(new Set(materials.map(m=>m.name.trim().normalize('NFKC').toLowerCase())).size!==materials.length)return '材料不可重名，请合并数量'
  const min=Math.ceil(plan.materials.reduce((n,m)=>n+m.qty,0)/2)
  if(materials.reduce((n,m)=>n+m.qty,0)<min)return '材料总量至少 '+min+' 份'
  return ''
}
export const smithDescription=(effect:string)=>effect==='加固护手'?'可替代撬闸杠杆一次，失去试刃。':SMITH_PLANS.find(p=>p.effect===effect)?.description||'无可用工艺'
export interface SmithMark {
  blueprintId:string
  effect:string
  maker:string
  revision:number
  history:string[]
  care?:{kind:'刃油'|'护具油'|'战地衬片';points:number}
  scar?:{name:string;effect:string;material:string}
}
export interface SmithBlueprint extends SmithDraft {
  id:string
  maker:string
  version:number
  alt?:SmithDraft
  parent?:string
}
export interface SmithState {
  version:1
  revision:number
  pause:boolean
  flags:string[]
  notes:string[]
  blueprints:SmithBlueprint[]
  studied:string[]
  made:Record<string,number>
  verified:string[]
  receipts:string[]
  exams:number[]
  mentors:Record<string,number>
  clock:{turn:number;day:number|null;world:string}
  slots:number
  project?:{id:string;step:number;choice?:string}
  order?:{type:string;stage:number;choice?:string;advance:number}
  masters:string[]
  seals:Record<string,string>
  research?:{id:string;step:number;test:string}
  works:Record<string,string[]>
  credit:number
}
