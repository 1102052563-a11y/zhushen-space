import { gradeToNum } from '../store/itemStore'
import { useGemSets } from '../store/gemSetStore'
import { setForGem } from './gemSets'
import { exactGem } from './gemEngine'
import { convertJewelRough, roughAttrs, roughGrades } from './jewelRough'
import { addProduct } from './manufacturingCommon'
import { charge, check, copyStone, fee, fitName, label, mark, material, ordinary, single, stone, tier,
 type Item, type Product, type Run, type Task } from './jewelWorkCommon'

// 工会只卖明示属性、固定中值的低档原石。不能在预览阶段反复随机抽副属性。
export function supplies(t:Task):Run{
 const {q,o}=t
 const grade=o.grade??''
 const attr=o.attr??''
 if(o.mode==='medium'){
  q.title='工会 · 晶脂'
  q.detail='领取晶脂 ×1，供宝石透镜制作或雾港交付'
  charge(t,'工会代购',120)
  return ()=>addProduct({name:'晶脂',category:'材料',gradeDesc:'蓝色',quantity:1,tags:['工会材料'],
   equipped:false,effect:'超凡宝石透镜介质',acquisition:'宝石工坊'})
 }
 if(!roughGrades.some(v=>v===grade)||!roughAttrs.some(v=>v===attr))throw Error('请选择工会受理的普通原石')
 tier(t,grade)
 const preview=exactGem(grade,attr,()=>.5).item
 const {lo,hi}=single(preview)
 preview.effect=attr+'+'+Math.floor((lo+hi)/2)
 q.title='工会 · '+grade+'·'+attr+'原石'
 q.detail=preview.effect+' · '+preview.gemSlot+' · 单件原石，切割后才能镶嵌'
 charge(t,'原石进价',fee(grade,1))
 return ()=>addProduct({...convertJewelRough(preview),acquisition:'宝石工坊'})
}

export function facetStat(it:Product,special:boolean){
 const z=it.jewel
 const attr=it.gemAttr
 const amount=Number(z?.normal?.split('+')[1])
 if(!z?.facet||!attr||!z.normal||z.normal!==attr+'+'+amount||!Number.isSafeInteger(amount)||amount<=0||
   amount-Math.floor(amount*.8)!==z.delta||
   (z.facet==='pierce'?attr!=='基础攻击'||it.gemSlot!=='武器':attr!=='生命'||it.gemSlot!=='防具'))
    throw Error('切面缺少原始校验值')
 single({...it,effect:z.normal,jewel:undefined})
 return special?attr+'+'+Math.floor(amount*.8):z.normal
}

function send(it:Product){
 addProduct({...it,acquisition:'宝石工坊'})
}
function trinket(t:Task,it:Item,kind:'lens'|'rubbing'|'slice',effect:string,uses=1){
 const z=mark(t,[it.jewel?.uid??it.id],kind)
 return {name:fitName(t,t.p!.name),category:'工具' as const,gradeDesc:it.gradeDesc,quantity:1,tags:['宝石工坊','工艺样件'],
    equipped:false,effect,jewel:{...z,uses}}
}
function finish(t:Task,it:Item,effect:string){
 const z=mark(t,[it.jewel?.uid??it.id],'stone',it.jewel)
 const v=copyStone(it)
 return {...v,category:'宝石' as const,effect,name:fitName(t,it.name),jewel:z}
}
export function polish(t:Task,it:Item):Run{
 if(it.jewel&&(it.jewel.margin!==1||it.jewel.facet||it.jewel.echo||it.jewel.sealed))throw Error('这颗宝石没有可用磨量')
 if(it.tags?.some(v=>/保留刻痕|见证物|不可抹痕/.test(v)))throw Error('寄件不允许抹去刻痕')
 const {attr,lo,hi,value}=single(it)
 const next=lo+Math.floor((hi-lo)/4)
 if(value>=next)throw Error('现有属性已达校正线 '+next+'，不收工费')
 charge(t,'低值校正',fee(it.gradeDesc,.12))
 t.q.detail='原石不升品 · '+it.effect+' → '+attr+'+'+next
 t.q.loss='磨去旧刻线，耗尽磨量'+(t.p?.effect==='s3b'?'；另耗一颗同档同属石，第三颗不动':'')
 return ()=>{
  const product=finish(t,it,attr+'+'+next)
  product.jewel.margin=0
  delete product.jewel.line
  send(product)
 }
}
export function cutting(t:Task):Run{
 const {o,p,q}=t
 const code=p!.effect
 const raw=code.startsWith('c1')
 const it=stone(t,0,raw)
 ordinary(it)
 const grade=it.gradeDesc
 t.inputs.push(material(it))
 if(code==='c1b'){
  charge(t,'切成灯芯',fee(grade,.08))
  q.detail='两枚独立薄片，只能照明和交货'
  q.loss='耗尽原石，不能同时获得整石'
  return ()=>{for(let i=0;i<2;i++)send(trinket(t,it,'slice','薄片灯芯 · 一次委托照明'))}
 }
 if(code==='c4'||code==='c4b'){
  const resin=check(t,o.stones?.[1])
  if(resin.name!=='晶脂'||resin.category!=='材料'||resin.jewel)throw Error('需要一份真实晶脂材料')
  const attr=it.gemAttr
  const affinity=it.jewel?.affinity??(['生命','活力','自然'].includes(attr??'')?'生命':
    ['火焰','地脉','烈焰附魔'].includes(attr??'')?'火焰':['幽邃','黑暗'].includes(attr??'')?'幽邃':undefined)
  if(!affinity)throw Error('这颗宝石没有可核验的晶脂亲和记录')
  if((code==='c4b')!==(affinity==='幽邃'))throw Error('暗箱镜须用幽邃料，澄明透镜须用生命或火焰料')
  const uses=affinity==='生命'?2:1
  q.rows.push(label(resin)+' ×1')
  q.detail=affinity==='幽邃'?'暗箱镜 · 遮蔽一次追踪光':affinity==='生命'?'澄明透镜 · 两段侵蚀防护':'微热透镜 · 一段侵蚀防护'
  q.loss='消耗原石与晶脂，不返成石'
  t.inputs.push(material(resin))
  charge(t,'透镜工费',fee(grade,.20))
  return ()=>send(trinket(t,it,'lens',q.detail,uses))
 }
 if(code==='c2b')return polish(t,it)
 const {attr,value,lo,hi}=single(it)
 if(it.jewel&&(it.jewel.margin!==1||it.jewel.facet||it.jewel.echo||it.jewel.sealed))throw Error('该石不能再切，或没有可用磨量')
 if(code==='c1'){
  const high=Math.min(hi,value+Math.floor((hi-lo)*.2))
  const cross=o.mode==='cross'
  if(cross&&high===value)throw Error('过裂不会提高数值，请改走顺纹')
  const val=cross?high:value
  q.detail='顺纹 '+value+'，留 1 磨量 · 过裂 '+high+'，余量归零。本次 '+(cross?'过裂':'顺纹')+' → '+attr+'+'+val+' · '+it.gemSlot
  q.loss='耗尽原石，只获得一颗成石'
  charge(t,'切割',fee(grade,.08))
  return ()=>{
   const result=finish(t,it,attr+'+'+val)
   result.name=fitName(t,grade+'·'+attr+'晶石')
   result.gemSet=it.gemSet||setForGem(attr,useGemSets.getState().sets)||undefined
   result.jewel.margin=cross?0:1
   result.tags=['宝石','基础','工艺石']
   result.subType='基础宝石'
   result.intro='工艺石 · '+it.gemSlot+' · '+attr
   send(result)
  }
 }
 if(code==='c2'){
  q.detail='保留 '+it.effect+'、套属和见证线。另得拓片 ×1'
  q.loss='耗尽磨量，不再允许改切'
  charge(t,'留线',fee(grade,.08))
  return ()=>{
   const result=finish(t,it,it.effect!)
   result.jewel.margin=0
   result.jewel.line??='刻线 '+result.jewel.uid.slice(-7)
   send(result)
   const r=trinket(t,it,'rubbing','见证拓片 · '+result.jewel.line)
   r.jewel.source=[result.jewel.uid]
   r.jewel.line=result.jewel.line
   r.name=fitName(t,'留痕拓片')
   send(r)
  }
 }
 if(!['c3','c3b','c5','c5b'].includes(code))throw Error('未知切型')
 const fixed=code.endsWith('b')
 const facet=fixed?'lamp':p!.facet??o.face??(attr==='生命'?'guard':'pierce')
 if(facet!=='guard'&&facet!=='pierce'&&facet!=='lamp')throw Error('请选择切型')
 if((facet==='pierce'?attr!=='基础攻击':attr!=='生命')||gradeToNum(grade)>8)
  throw Error(facet==='pierce'?'开缝面需要基础攻击武器石':'护身或隐灯需要生命防具石')
 const delta=value-Math.floor(value*.8)
 q.detail='常态 '+it.effect+'，特殊面 '+attr+'+'+(value-delta)+' · '+(
  facet==='guard'?'首个重击抵消至多 '+delta:facet==='pierce'?'命中后最多追加削盾 '+2*delta:'雾中核对近岸灯号')
 q.loss='耗尽磨量。'+(fixed?'锁定场景面，不可切回常态':'初始为常态，装入装备后可离战切面')+
   (code==='c5b'?' · 隐名交付，放弃传授':'')
 charge(t,'特殊切面',fee(grade,.2))
 return ()=>{
  const result=finish(t,it,it.effect!)
  result.jewel={...result.jewel,margin:0,facet,restricted:!!p!.facet,face:fixed?'lamp':'normal',fixed,delta,normal:it.effect,
   anonymous:code==='c5b',line:it.jewel?.line??'见证线 '+result.jewel.uid.slice(-7)}
  if(code.startsWith('c5'))result.name=fitName(t,p!.name)
  result.effect=facetStat(result,fixed)
  send(result)
 }
}
