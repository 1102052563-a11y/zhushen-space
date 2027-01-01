import { useItems, ITEM_GRADES, canStackItems } from '../store/itemStore'
import { useCharacters, nameEq, SUBPROF_TIERS } from '../store/characterStore'
import { useSubProfTree, subProfMastery } from '../store/subProfTreeStore'
import { isLockedKey,lkItemField } from '../store/lockStore'
import { SMITH_PLANS, type SmithState, type SmithPlan, type SmithDraft, type SmithBlueprint } from './smithCatalog'
import { addSmithFlag, smithTier, smithJob, smithLegacy, smithMaker, smithRecipe, smithTransaction,
  smithAvailablePlans, writeSmithRecipe, SMITH_JOB, smithMaterials } from './smith'
import { settleSubProfTraining } from './skillTraining'
import { masteryCoinCost } from './skillUpgrade'
import { availableForCraft } from './craftRecipes'
import { gradeMidPark } from './itemPricing'
import { addProduct } from './manufacturingCommon'
import { consumeSmithWear, diagnoseSmithDurability } from './smithWork'
import { isLoanItem } from './mpExchangeGuard'
import { isBoundScythe } from './molianBinding'

export const EXAMS=[
  ['辨伤','一把 0/60 的旧剑仍在，刃口完整。开哪张单？','破损复原','重新打造一把同名剑'],
  ['第一件','工会寄件的护手向内弯，铜片有旧刻字。','整片熔掉换新','冷校受力位并保留铜片'],
  ['同材复现','两块试片硬度不同。怎样验证是换料所致？','固定炉温和原图，只更换一批料','同时改图并换料'],
  ['验收修复','46/80 的甲整修到满，哪份回执准确？','80/80，强化与潜力不变','80/100，重置工艺潜力'],
  ['还原残图','残甲只剩三处孔位。如何验证承力方向？','照外形复制唯一属性','按孔距做两件对照样'],
  ['改型取舍','客户同意换用破盾锤，怎样填写修改单？','覆盖旧结构，同时注明对生命伤害降低','保留全部旧工艺并加破盾'],
  ['记录工况','台架盾值 105，试刃本击削盾 100。附加工艺实际贡献？','12 点，余量伤及生命','5 点，不会穿透到生命'],
  ['保留原件','旧盔的原印与原件必须交还。','消耗旧盔后复刻原印','保持主体编号，仅换破裂内衬'],
  ['跨工种','刻纹师要求一份空白导能层。','保留接口，交由协作者刻纹并分署','代签协作者的名字'],
  ['交给学徒','怎样证明图纸可以复现？','换一批同规格料，请他依图复验','只展示本人打出的完美品']
] as const
const answers=[0,1,0,0,1,0,1,1,0,0]
const examFlag=['验损','新制','复现','repair','补图','reforge','实战','保名','合作','复验']
export const EXAM_TIER=[0,0,1,1,2,2,2,3,3,3]
export const MENTORS=[
  ['值炉人',0,'护手弯而刃口无损，是不是剑不够硬？','询问持有人怎么用的','提高整把剑硬度','辨伤与对照检验'],
  ['里德',1,'客户要把有裂纹的甲直接交货。','先整修耐久就能交付','先披露隐伤并取得授权','长期返修协议'],
  ['喔喔',1,'两件同名寄物要怎样分清？','按价值认领','核对原印与存根','转装存根与验印'],
  ['小巨人',2,'临战磨砺后，下一次整备呢？','到期复查刃口','写入永久锋利','刃油与临战磨砺'],
  ['秘纹师',2,'回路失准，不能复合。','熔掉原印','保留导能接口，分署刻纹','外协秘纹与联署'],
  ['里德 · 熔锻',3,'两件兵器冲突，如何合锻？','先指定主件和舍弃的工艺','把两套强化相加','保名熔锻笔记'],
  ['恶魔铁匠',4,'守门人要击破盾阵。','集中破盾，减弱穿盾后的杀伤','全面增加威力','定向破防'],
  ['风海矮人王',4,'一次敌方火伤能反复充能吗？','循环自充能','只储存并释放一次','收放回路'],
  ['熔火巨人',4,'穿戴者负伤时谁来决定护主？','强行切换并保留攻击','交还选择权，切换后放弃攻击','双态甲胚']
] as const
const mentorAnswers=[0,1,1,0,1,0,0,1,1]
const mentorTopics=['工会验损台','守桥人回访','铜片转装存根','临战磨砺台','刻纹接口','主副件留样','破盾','储能','双态']
export const MASTERPIECES=[
  ['断潮','兵器','领取封签断潮芯，复绘刃器母图','舍弃一次攻击，试断标记训练索','用封印作对照，确认无法斩断','交由另一工匠依图装配复验'],
  ['守夜','甲胄','按持有者尺寸试装生息甲胚','低血量转为护主，锁定下一次攻击','测试拒绝切换，确认未收护盾','换人试穿并核对两次回执'],
  ['交还','器具与修复','登记祖传盔的损伤、归属和凹痕','按残图补件，保留原印与旧痕','核验印鉴，拒绝冒名领取','由学徒复刻替换件，原主验收']
] as const
export const smithResearchCost=(s:SmithState)=>s.slots?'':'本期研究已用完。次日补至 2 次，无日历时每 5 轮正文恢复'
export const smithPrereq=(s:SmithState,tier:number)=>EXAM_TIER.some((x,i)=>x<tier&&!s.exams.includes(i))?'请完成上一档实作':''
export const planBlock=(s:SmithState,p:SmithPlan,level=smithTier())=>
  level<p.tier?'需达到'+SUBPROF_TIERS[p.tier]:p.legacy&&!smithLegacy(p)?'先在原星图点亮此图':
  p.tier===4&&!p.legacy&&!s.masters.length?'先完成一件宗师代表作':
  p.legacy?'':smithPrereq(s,p.tier)
export const courseName=(t:number)=>['验损与控火','同材复现与整修','残图与应力改型','合锻与保名','原创母图与传授'][t]
const stock=()=>useItems.getState().items
function charged(amount:number,reason:string){
  const bag=useItems.getState(),n=bag.currency.乐园币
  if(!Number.isSafeInteger(amount)||!amount||n<amount)throw Error('乐园币不足或报价无效')
  bag.adjustCurrency('乐园币',-amount,reason,true)
  if(useItems.getState().currency.乐园币!==n-amount)throw Error('乐园币未结清')
}
const supply=['精铁锭','硬木','皮革','旧铜扣','铜片','硬皮','铆钉','铜扣','结构件','结构料','刃油','护具油','战地衬片']
export function smithStock(s:SmithState,level:number){
  const names=new Set([...supply.slice(0,level>=1?13:12)])
  for(const p of SMITH_PLANS)if(!p.legacy&&p.tier<=Math.min(3,level)&&s.studied.includes(p.id))
    for(const m of p.materials)names.add(m.name)
  return Array.from(names).map(name=>{
    const grade=1+2*(SMITH_PLANS.find(p=>!p.legacy&&p.materials.some(m=>nameEq(m.name,name)))?.tier??0)
    const supplyItem=workshopMaterial(name,grade)
    const available=stock().filter(it=>it.name===name&&availableForCraft(it)&&canStackItems(it,supplyItem))
      .reduce((n,it)=>n+it.quantity,0)
    return {name,grade,available,price:Math.max(20,Math.ceil(gradeMidPark(grade,'材料')*1.2))}
  })
}
function workshopMaterial(name:string,grade:number,quantity=1){
  return {category:'材料' as const,name,gradeDesc:ITEM_GRADES[grade-1],quantity,equipped:false,tags:['锻造用料'],effect:'锻造工坊用料'}
}
function material(name:string,grade:number,quantity=1){
  addProduct(workshopMaterial(name,grade,quantity))
}
const examReady=(s:SmithState,i:number)=>s.flags.includes(examFlag[i])||
  (i===1&&s.flags.includes('repair'))||(i===2&&(s.works.repair?.length??0)>1)||
  (i===7&&s.flags.includes('reforge'))||(i===9&&s.flags.includes('复现'))
export function smithExam(s:SmithState,i:number){
  const t=EXAM_TIER[i]
  return {real:examReady(s,i),block:s.exams.includes(i)?'已通过':smithTier()<t?'需达到'+SUBPROF_TIERS[t]:smithPrereq(s,t)}
}
function spendSlot(s:SmithState){
  if(!s.slots)throw Error(smithResearchCost(s))
  s.slots--
}
function studyPlan(s:SmithState,p:SmithPlan,mode:string){
  const block=planBlock(s,p)
  if(block||s.studied.includes(p.id))throw Error(block||'本图已定型')
  if(mode==='start'){
    if(s.research)throw Error('已有待验样件')
    s.research={id:p.id,step:1,test:p.category==='武器'?'目标与伤害':p.category==='防具'?'防护与受力':'装配与用途'}
    return '领取封签练料，建立《'+p.name+'》试样。此件不可入库。'
  }
  if(!s.research||s.research.id!==p.id)throw Error('缺少这份试样')
  if(mode==='test'&&s.research.step===1){
    s.research.step++
    addSmithFlag(s,'验损')
    return '《'+p.name+'》实测对照 · '+s.research.test+'。'+p.description
  }
  if(mode!=='accept'||s.research.step!==2)throw Error('先完成试样验证')
  if(!p.legacy){
    const b:SmithBlueprint={name:p.name,description:p.description,category:p.category,effect:p.effect,id:p.id,materials:p.materials,
      maker:'工会教材',source:'manual',version:1}
    writeSmithRecipe(b,p.tier)
    s.blueprints.push(b)
  }
  s.studied.push(p.id)
  delete s.research
  return '工会收回样品，已验收《'+p.name+'》工艺。原件可在合成工坊按图自费制作。'
}
export function smithMentorBlock(s:SmithState,i:number){
  const [name,tier]=MENTORS[i]
  if((s.mentors[name]??0)>=3)return '已获认可'
  if(smithTier()<tier)return '需达到'+SUBPROF_TIERS[tier]
  if(i>=6)return s.masters.length?'':'请先完成一件宗师代表作'
  if(i===0)return s.exams.length||s.studied.length?'':'先交一份实作或试样'
  if(i===1&&!s.flags.includes('回访')&&!s.flags.includes('repair'))return '需要返修记录或守桥回访'
  if([2,5].includes(i)&&s.mentors['里德']!==3)return '先完成里德的退修课'
  if(i===4&&!s.studied.some(id=>SMITH_PLANS.find(p=>p.id===id)?.category==='饰品'))return '请先验收一张器具图'
  return ''
}
export function smithMasterBlock(s:SmithState,i:number){
  if(smithTier()<4)return '需达到宗师'
  if(s.exams.length<10)return '请补齐十份实作'
  if(s.masters.includes(MASTERPIECES[i][0]))return '已认定'
  if(s.project&&s.project.id!==MASTERPIECES[i][0])return '请先完成在制代表作'
  return ''
}
export function smithAct(rev:number,kind:string,key='',value='',extra=''){
  return smithTransaction('锻造研习',s=>{
    const level=smithTier(),n=Number(key)
    const mark=(k:string)=>addSmithFlag(s,k)
    if(kind==='pause'){s.pause=!s.pause;return s.pause?'暂停接单及剧情提示，原有器物继续可用':'已恢复工坊委托'}
    if(kind==='train'){
      const j=smithJob()!
      const fee=masteryCoinCost(subProfMastery(j.name).spent,1)
      if(key!=='points'&&key!=='coin'||String(fee)!==value)throw Error('进修档位已变动')
      const after=settleSubProfTraining(j.name,1,key)
      return '锻造进修 +20 · '+after.tier+' '+after.spent
    }
    if(kind==='exam'){
      if(!EXAMS[n])throw Error('无此考核')
      const {real,block}=smithExam(s,n)
      if(block)throw Error(block)
      const lab='试台'+n
      if(!real&&!s.flags.includes(lab)){
        if(value!=='lab')throw Error('先进行封签试验')
        mark(lab);return '工会封签试验 · '+EXAMS[n][1]+' 寄件留在台架，不产生实物或战绩。'
      }
      if(String(answers[n])!==value)throw Error('验收不通过，复核工况后可原样再试')
      const before=subProfMastery(SMITH_JOB).spent
      useSubProfTree.getState().addSubProfMastery('B1',SMITH_JOB,20)
      if(subProfMastery(SMITH_JOB).spent!==before+20)throw Error('熟练记账失败')
      s.exams.push(n)
      if(n===4)mark('补图')
      return (real?'实物复核':'工会台架')+' · '+EXAMS[n][0]+'合格，锻造职业熟练 +20。'+EXAMS[n][2+answers[n]]
    }
    if(kind==='plan'){
      const p=SMITH_PLANS.find(x=>x.id===key)
      if(p)return studyPlan(s,p,value)
    }
    if(kind==='cancel-study'){delete s.research;return '试样及余料已交还，未消耗私人材料'}
    if(kind==='buy'){
      const m=smithStock(s,level).find(x=>x.name===key),qty=Number(value)
      if(!m||![1,3,5].includes(qty)||String(m.price)!==extra)throw Error('供料报价变化')
      charged(m.price*qty,'工坊采购')
      material(m.name,m.grade,qty)
      return '购入'+key+' ×'+qty+'，支出 '+m.price*qty+' 乐园币'
    }
    if(kind==='mentor'){
      const mentor=MENTORS[n]
      if(!mentor)throw Error('未知师承')
      const [name]=mentor,block=smithMentorBlock(s,n),step=s.mentors[name]??0
      if(block)throw Error(block)
      if(step===0){s.mentors[name]=1;return name+' · 提交'+mentorTopics[n]+'的工会样卷，等待审阅。'}
      if(step===1){
        if(value!==String(mentorAnswers[n]))throw Error('评语未采纳，请据使用者的实际需要重做。')
        s.mentors[name]=2
        return name+' · 采纳退修建议，'+mentor[3+mentorAnswers[n]]
      }
      s.mentors[name]=3
      mark(mentor[5])
      if(n===0)material('结构料',1)
      if(n===3){material('刃油',1);material('战地衬片',1)}
      if(n===4)mark('合作')
      if(n===5)mark('保名')
      s.credit++
      return name+' · 改作复验通过，工会认可「'+mentor[5]+'」。'+(n===0?'领取结构料一份。':n===3?'领取刃油和战地衬片各一份。':n===1?'每份常规维修工费减免一成。':n===5?'双件熔锻的工费减免一成。':'不授予亲传身份。')
    }
    if(kind==='master'){
      const m=MASTERPIECES[n]
      if(!m)throw Error('未知代表作')
      const block=smithMasterBlock(s,n)
      if(block)throw Error(block)
      const step=s.project?.step??0
      if(step>0)spendSlot(s)
      const note=m[0]+' · '+m[step+2]
      if(step<3){s.project={id:m[0],step:step+1};return note}
      s.masters.push(m[0]);delete s.project;s.credit+=3
      mark('复验')
      const core=['断潮芯','生息甲胚','旧主印鉴'][n]
      material(core,9)
      return note+'。工会收回样品，登记宗师代表作《'+m[0]+'》，委托报酬 '+core+' ×1。开放三家评议。'
    }
    if(kind==='derive'){
      const p=SMITH_PLANS.find(x=>x.id===key&&x.legacy)
      const r=p&&smithLegacy(p)
      if(!p||!r||!s.studied.includes(p.id)||(r.progress??0)<40||level<1)throw Error('先验收原工艺，达到熟练档与单图 40')
      const id='edit-'+p.id
      if(s.blueprints.some(b=>b.id===id))throw Error('已保留一版研究副本')
      spendSlot(s)
      const b:SmithBlueprint={id,category:p.category,name:p.name+'·研制',parent:r.id,version:1,description:p.description,
        materials:p.materials.map(part=>({...part})),source:'manual',effect:p.effect,maker:smithMaker()}
      writeSmithRecipe(b,p.tier)
      s.blueprints.push(b)
      const copy=smithRecipe(id)
      if(!copy)throw Error('研究副本未写入')
      useCharacters.getState().bumpRecipe('B1',smithJob()!.name,copy.id,40)
      return '从原星图誊出《'+b.name+'》研究副本，继承 40 点单图熟练。原图、专精与质变均保留。'
    }
    if(kind==='research'){
      const b=s.blueprints.find(x=>x.id===key),r=smithRecipe(key)
      if(!b||!r)throw Error('请先定型本图')
      const progress=r.progress??0
      if(value==='verify'){
        if(!s.made[key]||s.verified.includes(key))throw Error('需有一件未复验的合格新作')
        const sample=stock().find(it=>it.smith?.blueprintId===key&&it.smith.revision===b.version&&it.smith.effect===b.effect&&
          !it.archived&&!isLoanItem(it)&&diagnoseSmithDurability(it)?.current)
        if(!sample)throw Error('背包中缺少当前版本的合格作品')
        spendSlot(s)
        s.verified.push(key);mark('复验')
        return '样件「'+sample.name+'」负载台复验通过。记录为工会测试，不计实战。'
      }
      if(value==='sketch'){
        if(!s.made[key]||!s.verified.includes(key)||level<2||s.flags.includes('测绘'+key))throw Error('需专家、已制成且通过复验的图纸，每图一次')
        spendSlot(s)
        mark('补图');mark('测绘'+key)
        useCharacters.getState().bumpRecipe('B1',smithJob()!.name,r.id,10)
        return '根据实物与复验记录补绘残页「'+b.name+'」，单图熟练 +10（上限 100）'
      }
      if(value==='switch'){
        const next=b.alt
        if(!next)throw Error('请先登记修订稿')
        const prev:SmithDraft={name:b.name,materials:b.materials,category:b.category,effect:b.effect,source:b.source,description:b.description,intent:b.intent}
        Object.assign(b,next,{alt:prev,version:b.version+1})
      }else{
        if(b.alt)throw Error('已有并行版本，可切换或先归档旧稿')
        const next:SmithDraft={name:b.name,materials:b.materials,category:b.category,effect:b.effect,source:b.source,description:b.description,intent:b.intent}
        if(value==='replace'){
          const rows=stock().filter(x=>x.id===extra),it=rows[0]
          if(progress<40||level<1||rows.length!==1||!availableForCraft(it)||it.category!=='材料'||!isSubstitute(b,it.name))
            throw Error('熟练档及单图 40 可换用一种同系主材')
          // 改型记住玩家选定的材料规格，后续同规格库存允许补充、换组。
          next.materials=b.materials.map((m,i)=>i===0?{name:it.name,qty:m.qty,category:it.category,
            gradeDesc:it.gradeDesc??'',subType:it.subType??'',effect:it.effect??''}:m)
        }else if(value==='variant'||value==='seal'){
          const p=smithAvailablePlans().find(x=>x.effect===extra&&x.category===b.category&&b.effect!==x.effect)
          if(!p||level<2||progress<70)throw Error('专家及单图 70 后可选同部位的已学工艺')
          if(value==='seal'){
            const i=6+['武器','饰品','防具'].indexOf(b.category),name=MENTORS[i][0]
            if(s.mentors[name]!==3||!s.verified.includes(b.id))throw Error('需取得该学派评议并完成实物复验')
            s.seals[key]=name
          }
          next.effect=extra;next.description=p.description
          next.materials=p.materials.map(x=>({...x}))
        }else if(value==='archive'){
          throw Error('没有可归档的旧稿')
        }else throw Error('未知研究方向')
        spendSlot(s)
        b.alt=next
        return b.name+' · 已保存平行版，采用'+next.effect+'，'+smithMaterials(next.materials)+'。切换后用于下一炉。'
      }
      writeSmithRecipe(b,level,r)
      s.verified=s.verified.filter(k=>k!==key)
      return b.name+' · 生效版 v'+b.version+'，'+b.effect+'。旧作品保持不变。'
    }
    if(kind==='archive'){
      const b=s.blueprints.find(x=>x.id===key)
      if(!b?.alt)throw Error('没有待归档的稿件')
      const note=b.name+' · 收起备选「'+b.alt.effect+'」，保留现行版本。'
      delete b.alt
      return note
    }
    if(kind==='teach'){
      const b=s.blueprints.find(x=>x.id===key)
      if(!b||level<4||!s.masters.length||!s.verified.includes(key)||s.flags.includes('传授'+key))throw Error('宗师需先取得代表作并复验该图')
      spendSlot(s)
      mark('传授'+key);s.credit++
      s.seals[key]=smithMaker()+' · 母图 v'+b.version
      return '宗师母图《'+b.name+'》已署名。学徒按 v'+b.version+' 复现封签样件，教学留档，未复制装备。'
    }
    if(kind==='commission')return commission(s,key,value)
    throw Error('工坊项目无效')
  },rev,!['buy','train','pause'].includes(kind))
}
export function isSubstitute(b:SmithDraft,name:string){
  if(b.materials.some(m=>nameEq(name,m.name)))return false
  const groups=[/锭|钢|回收坯|金属|铜片|银丝/,/硬木|木材|木板/,/皮革|韧皮|硬皮|蜡皮/]
  return groups.some(g=>g.test(name)&&g.test(b.materials[0].name))&&!/核心|印鉴|胚|星辉|断潮|旧主/.test(b.materials[0].name)
}
export const BRIDGE=[
  ['原样修复','整修并保留铜片和试刃。首个持盾敌人多受削盾，守闸仍要另找杠杆。'],
  ['加固护手','客户同意覆盖试刃，原件保留铜片。用护手撬闸，找到异色锯屑。'],
  ['铜片转装','制作巡桥短剑，旧剑交还。刻字随新剑转移，守势后首次还击增强。'],
  ['守约转单','完整退回寄件。保留线索，不领取制作者报酬。']
] as const
export const FIELD=[
  ['活节带扣','卸下卡死的货架，省去解扣动作，落下的货物已登记原地待取。'],
  ['雨巷刀鞘','雨蚀路段已通过，本次武器环境磨损被刀鞘抵消。'],
  ['界线轮座','导索已改为救援绳，同伴安全返回，放弃用导索绊敌。'],
  ['回声誓印','获持有人同意，验明存根，转交见证人复核。'],
  ['加固护手','借护手撬开水闸，节省一次取工具动作。']
] as const
export function fieldItems(){
  return stock().filter(i=>i.equipped&&(i.smith?.effect||i.smith?.care)&&i.quantity===1&&!i.archived&&!isLoanItem(i)&&!isBoundScythe(i)&&
    diagnoseSmithDurability(i)?.current&&!isLockedKey(lkItemField(i.id,'durability')))
}
function commission(s:SmithState,action:string,value:string){
  if(s.pause)throw Error('委托已暂停')
  const order=s.order,mark=(k:string)=>addSmithFlag(s,k)
  if(action==='bridge'&&!order&&!s.flags.includes('回访')){
    s.order={type:'守桥人的铜片',stage:1,advance:0}
    return '守桥人寄存一把 42/60 的旧剑，护手内弯，铜片刻有女儿的字。工会托管，未动玩家背包。'
  }
  if(action==='ask'&&order?.stage===1){
    order.stage=2
    return '追问得知闸柄被锯断，护手用来撬闸才弯曲。客户要求保留铜片，并授权维修或转装。'
  }
  if(action==='choose'&&order?.stage===2){
    const n=Number(value)
    if(!BRIDGE[n])throw Error('请选择有效工单')
    order.choice=BRIDGE[n][0];order.stage=3;order.advance=n===3?0:800
    return '客户签字 · '+order.choice+'。'+(n===3?'退还寄件。':'合同总额 2,000，预付 800 入托管，余款验收后结清。')
  }
  if(action==='deliver'&&order?.stage===3){
    const n=BRIDGE.findIndex(x=>x[0]===order.choice)
    if(n<0)throw Error('缺少工单')
    if(n!==3){
      const assisted=smithTier()<[1,2,0][n]||(n===2&&!s.studied.includes('forge-01'))
      const net=assisted?250:[910,660,750][n]
      charged(-net,'守桥人委托 · 净报酬')
      if(!assisted){mark(n===0?'repair':n===1?'reforge':'新制');mark('保名')}
      if(n===1&&!assisted)mark('独立加固')
      s.credit++
      order.stage=4;order.advance=0
      return order.choice+' · 已归还客户装备，托管与尾款合计 2,000，扣工料与'+(assisted?'代工':'自制')+'费用后，净收入 '+net+' 乐园币。'
    }
    order.stage=4;return '原物已退还，委托转交同行。'
  }
  if(action==='visit'&&order?.stage===4){
    const path=BRIDGE.find(x=>x[0]===order.choice)!
    mark('回访');mark(order.choice!)
    delete s.order
    return '东闸战后客户回访 · '+path[1]+'工会提供锯痕报告，开启第二枚匠印。'
  }
  if(action==='stamp'&&s.flags.includes('回访')&&!s.flags.includes('验印')&&['鉴别','纠正','追偿'].includes(value)){
    const trace=s.flags.includes('铜片转装')?'核对铜片转装记录':s.mentors['喔喔']===3?'比对工坊存根':'请原持有人作证'
    mark('验印')
    if(value==='追偿')charged(-300,'验印追偿')
    else if(value==='纠正'){s.credit++;mark('合作')}
    else {s.credit+=2;mark('复验')}
    return '第二枚匠印 · '+trace+'，已'+value+'。'+(value==='追偿'?'追回 300 乐园币。':value==='纠正'?'同行协作，信誉 +1。':'公开鉴别法，信誉 +2。')
  }
  if(action==='field'){
    const list=fieldItems(),it=list.find(i=>i.id===value),sign=it?.smith?.effect,scene=FIELD.find(f=>f[0]===sign)
    if(!scene||!it||!sign||s.flags.includes('出勤'+sign))throw Error('需穿戴对应器物且未完成该委托')
    if(sign==='雨巷刀鞘'){
      const weapon=list.find(x=>x.category==='武器')
      if(!weapon||!consumeSmithWear(weapon,5,true).blocked)throw Error('需同时装备一件可维护的锻造武器')
    }
    mark('出勤'+sign)
    if(!s.verified.includes(it.smith!.blueprintId))s.verified.push(it.smith!.blueprintId)
    s.credit++
    return '工坊护送回执 · '+it.name+' · '+scene[1]+'信誉 +1。'
  }
  if(action==='load'){
    const item=fieldItems().find(i=>i.id===value&&i.smith?.care)
    if(!item||!item.smith?.care)throw Error('需穿戴已护理的工坊装备')
    if(isLockedKey(lkItemField(item.id,'smith'))||item.locked)throw Error('请先解除物品或工艺锁定')
    const out=consumeSmithWear(item,5)
    if(out.item===item||out.blocked<=0)throw Error('保护层不适用')
    useItems.getState().updateItem(item.id,{smith:out.item.smith,durability:out.item.durability,equipped:out.item.equipped,equipSlot:out.item.equipSlot})
    if(stock().find(i=>i.id===item.id)?.smith?.care)throw Error('护理扣减失败')
    if(!s.flags.includes('耐候'+item.id)){mark('耐候'+item.id);s.credit++}
    return '耐候试验 · '+item.name+' 环境磨损 5，护理抵消 '+out.blocked+'，耐久 '+out.item.durability+'。'
  }
  if(action==='scar'&&smithTier()>=3&&!s.flags.includes('原伤样件')){
    const effect='折沿护肩'
    const id=SMITH_PLANS.find(p=>p.effect===effect)!.id
    addProduct({category:'防具',name:'旧坊遗作·裂纹护肩',gradeDesc:ITEM_GRADES[0],quantity:1,tags:['旧坊遗作'],equipped:false,durability:'20/50',
      effect:'旧坊传承试件，原防护结构破损。',smith:{maker:'旧坊',blueprintId:id,revision:1,effect:'',history:['留存原伤 · 折沿断裂'],
        scar:{name:'折沿断裂',effect,material:'同源肩片'}}})
    material('同源肩片',1)
    mark('原伤样件')
    return '领取一次性旧坊遗作与同源肩片。原伤可在修复台按存根复原，整修耐久不会代替复原。'
  }
  throw Error('工单状态已变化')
}
