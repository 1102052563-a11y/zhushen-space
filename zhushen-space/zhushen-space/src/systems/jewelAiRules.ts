import { nameEq, stripRecipeLabel } from '../store/characterStore'
import { emptyBattle, type Combatant } from '../store/combatStore'
import { jewelMitigate, jewelPierce, jewelStart } from './jewelCombat'
import { JEWEL_PLANS } from './jewelCatalog'
import type { JewelFacet, JewelPlan } from './jewelTypes'

export type JewelDesign = Pick<JewelPlan, 'name'|'effect'|'description'|'color'|'facet'>
export const jewelFacets:Record<JewelFacet,string> = {guard:'护身面 · 防具生命石',pierce:'开缝面 · 武器基础攻击石',lamp:'守夜折光 · 防具生命石'}
export const jewelPattern=(id:string)=>JEWEL_PLANS.find(p=>p.id===id)
export function jewelFacetChoices(effect:string):JewelFacet[] {
  if(effect==='c3'||effect==='c5')return ['guard','pierce','lamp']
  if(effect==='c3b'||effect==='c5b')return ['lamp']
  return []
}

const impossible=/断魂影之石|灵魂宝石|星界宝石|深渊宝石|神圣宝石|意志宝石|噬魂宝石|元素宝石|奇迹宝石|伯格之心|狩环|(?:无条件|永久|必定|百分百|100[%％])(?:复活|免死|无敌)|无限(?:复活|叠加|次数|伤害|复制|充能)/u
const control=/[\p{Cc}\p{Cf}<>{}]|系统指令|伪造署名|解锁技能|习得技能|属性永久|突破上限|必定斩杀|零耗材/u
const stats=/[\d〇零一二三四五六七八九十百千万亿]+\s*[%％]|[+＋\-－]\s*\d|(?:生命|法力|力量|攻击|抗性|穿透|暴击|伤害|减免|防御|概率|属性|次数|售价)\s*(?:增加|提高|减免|提升|降低|为|乘以|翻倍|[:：=])?\s*\d|无视防御|无限耐久|永不损坏|绝对免疫/u

export function jewelBriefIssue(text:string,limit=400){
  if(typeof text!=='string'||text.length>limit||control.test(text))return '请填写 '+limit+' 字以内的工艺构想，去掉命令或特殊标记'
  if(impossible.test(text.normalize('NFKC').replace(/[\s·【】]/g,'')))return '独有物需要对应传承，工坊不能复制或承诺免死。可改成护身面抵挡一次重击，或预览高阶替碎试样。原构想已保留。'
  return ''
}
export function jewelNameIssue(name:string,names:string[]=[]){
  const err=jewelBriefIssue(name,40)
  if(err)return err
  if(!/[\p{L}\p{N}]/u.test(name)||/[×*、,，;；:：+＋/\\~～|｜]/.test(name)||stats.test(name.normalize('NFKC'))||
     stripRecipeLabel(name)!==name||/(配方|图纸|蓝图|设计图|切型图)$/.test(name))return '请填写 1 至 40 字的独立作品名，去掉图纸前后缀和增益数值'
  if(JEWEL_PLANS.some(v=>nameEq(v.name,name))||names.some(v=>nameEq(v,name)))return '与原图或已有作品重名，请另取名'
  return ''
}

export function jewelDesignIssue(d:JewelDesign,names:string[]=[]){
  const p=jewelPattern(d.effect)
  if(!p)return '图号无效，请选已验收的工艺'
  const err=jewelNameIssue(d.name,names)||jewelBriefIssue(d.description,180)
  if(err)return err
  if(!d.description.trim()||stats.test(d.description.normalize('NFKC')))return '请用 1 至 180 字描述外观与用途，效果和数值由工坊核算'
  if(d.color!==undefined&&(jewelBriefIssue(d.color,18)||stats.test(d.color.normalize('NFKC'))))return '色泽仅限 18 字的外观描述'
  const choices=jewelFacetChoices(p.id)
  if(choices.length?(!d.facet||!choices.includes(d.facet)):d.facet!==undefined)
    return '切面与母图不符，不能加上其他工艺的触发条件'
  return ''
}

// 仅使用预设封签样。对照试件不持有背包对象，不触发正式结算。
const trials:Record<string,[string,string]>={
  c1:['顺纹取芯得整石一颗，标明磨量。','取过整石的坯料不可再做灯芯。'],
  c1b:['从原石切取两枚照明薄片。','薄片装入武器被拒绝。'],
  c2:['旧刻线拓片与原物相符，耗一次磨量。','磨量用尽时停止加工。'],
  c2b:['蓝色生命值 61 校正到 75。','同档生命值 90 已过校正线，不收费。'],
  c4:['生命料与晶脂相合，可净化两段。','幽邃料用于净化会失败，提示换料。'],
  c4b:['幽邃料制暗镜，可遮蔽一次追踪光。','用暗镜照路无效。'],
  s1:['两枚同档普通石比较主属性，不耗石。','两份拓样不足以三合一。'],
  s1b:['异档样本立即停止，保留原物。','不明属性不许冒充相容。'],
  s2:['三颗蓝色生命石定向升紫，免稳定剂。','只有两颗时停单，不改数量。'],
  s2b:['限定武器，从可用方向取一项。','不承诺连同主属性一起锁定。'],
  s3:['三枚暗金基础攻击石换相为传说级护甲穿透。','不保留原攻击值，无映射停单。'],
  s3b:['两颗同档同属低值石合磨，主石留原档。','第三颗未参与，不得扣除。'],
  s4:['原孔一颗加背包两颗，原孔只留一颗新石。','新石不适配原部位则全单不动。'],
  s4b:['三颗结为一颗入包，原孔留空。','安全费不足时原石仍在原孔。'],
  s5:['三种互异回声可定型一次。','同一次交货反复提交不积累回声。'],
  s5b:['固定取中值，定型后不再等回声。','不可再转入成长路线。'],
  m1:['防具空孔试装生命石，核对套数。','武器专用石不能嵌进防具。'],
  m1b:['纸上推演首孔费用与成功率。','纸孔不能佩戴或计算属性。'],
  m2:['新空孔预付护托费，退件时抵扣。','已镶旧石不得补签护托。'],
  m2b:['预付拆费后，委托中转至灯座一次。','战斗中不能临时拆下。'],
  m3:['源孔清空，目标空孔装入原石。','目标已满时原物仍留源孔。'],
  m3b:['封存夹保管一颗，原孔失去套组贡献。','夹满不能再存，夹内不算穿戴。'],
  m4b:['跨件预排并复核换座次序。','散列不能触发挡潮。'],
  m5:['两套位置切换，只核销一套实物。','少一件目标装备就停止整单。'],
  m5b:['学徒取得装配图，须另备所用宝石。','学徒没有领到师傅的实物。'],
}
// 固定战场副本使用正式判定。先跑反例，若错误耗掉一次触发，正例会一起失败。
function battleTrial(d:JewelDesign):[string,string]{
  const b=emptyBattle()
  const ally=d.effect==='m4'?'B2':undefined
  const pierce=d.facet==='pierce'
  const value=pierce?20:90,paid=Math.floor(value*.8)
  const face={uid:'sample',name:d.name,delta:value-paid,ally}
  const block={
    name:'守夜人',side:'player' as const,maxHp:500,maxEp:50,level:1,tier:'一阶',bioStrength:'T1',
    patk:10,pdef:10,matk:10,mdef:10,attrs:{str:5,agi:5,con:5,int:5,cha:5,luck:5},
    jewelKit:pierce?{pierce:face}:{guard:face},
  }
  b.initialState.B1=block
  const actor:Combatant={id:'B1',side:'player',initiative:1,curHp:500,curEp:50,curShield:0,maxShield:0,
    status:[],cooldowns:{},...jewelStart(block)}
  b.participants.B1=actor
  if(pierce){
    const target:Combatant={...actor,jewel:undefined,id:'enemy',side:'enemy',curShield:12,maxShield:20}
    const miss=jewelPierce(b,actor,target,0,[])
    const cut=jewelPierce(b,actor,target,8,[])
    return ['攻击 +20 改 +'+paid+'，命中后余 12 盾，额外削 '+cut+'，剩 '+target.curShield+'。本场已用一次。',
      '未打中护盾时额外削 '+miss+'，伤害不转向生命。']
  }
  if(ally){
    b.initialState[ally]={...block,name:'拉绳人',jewelKit:undefined}
    b.participants[ally]={...actor,id:ally,jewel:undefined}
  }
  const target=b.participants[ally??'B1']
  const skipped=jewelMitigate(b,target,ally?120:99,!ally,[])
  const hit=jewelMitigate(b,target,120,true,[])
  return ['生命 +90 改 +'+paid+'。'+(ally?'同伴':'自身')+'上限 500，单体余伤 120 抵去 '+(120-hit)+'，实际 '+hit+'。本场已用一次。',
    (ally?'余伤 120 为群体伤害':'余伤 99 未达门槛')+'，实际 '+skipped+'，保留本场次数。']
}

export function jewelTrial(d:JewelDesign):[string,string]{
  if(d.facet==='guard'||d.facet==='pierce'||d.effect==='m4')return battleTrial(d)
  if(d.facet==='lamp')return ['生命 +90 改 +72，有灯号且已探明近岸时辨光一次。','没有灯号不能辨路，受击不触发战斗抵扣。']
  return trials[d.effect]??['缺失试样','请重新选择工艺']
}
