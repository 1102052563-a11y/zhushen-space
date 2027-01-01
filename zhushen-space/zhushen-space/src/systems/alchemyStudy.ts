import { useCharacters, nameEq, sameProf, SUBPROF_TIERS } from '../store/characterStore'
import { usePlayer } from '../store/playerStore'
import { useItems, ITEM_GRADES, type InventoryItem } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { useSubProfTree, subProfMastery, subProfTreeProgress } from '../store/subProfTreeStore'
import { acquiredMiefa } from '../store/skillTreeStore'
import { runStateTransaction } from './stateTransaction'
import { masteryCoinCost } from './skillUpgrade'
import { settleSubProfTraining } from './skillTraining'
import { pushSceneNotice } from './allocNotice'
import { availablePP } from './skillTree'
import { realAttrMult } from './derivedStats'
import { recordPanelFact } from './panelHistory'
import { addProduct, consumeMaterials, isMaterialAvailable, materialFingerprint } from './manufacturingCommon'
import { recipeParts } from './craftLearned'
import { gradeMidPark } from './itemPricing'
import { ALCHEMY_FORMULAS, alchemyFormula } from './alchemyCatalog'
import { verifyAlchemyBatch } from './alchemyCraft'
import { addFlag, alchemyCertified, alchemyDraft, BASE, entryFor, legacyPotions, PHARM, proven, recipesForExam, register, saveAlchemy, spendSortie, talents } from './alchemy'
import type { AlchemyState } from './alchemyTypes'
import { useMisc } from '../store/miscStore'
import { vitalsBaseline, syncDerivedVitals } from './playerVitals'
import { applyDose, doseBlock } from './alchemyDose'

export type Section='入门'|'课程'|'图纸'|'师承'|'秘典'|'药学'|'研究'|'出勤'|'委托'
export interface StudyAction {
  id:string
  group:Section
  title:string
  detail:string
  block:string
  subject?:string
  /** 此动作只需一份，确认时按选中编号及当时的实物核对。 */
  candidates?:InventoryItem[]
}
interface Command extends StudyAction { apply:(item?:InventoryItem)=>string|void }

const bag=()=>useItems.getState().items
const usable=(it:InventoryItem)=>isMaterialAvailable(it)
const eligible=(it:InventoryItem)=>usable(it)&&!it.alchemy
const stock=(name:string)=>bag().filter(it=>eligible(it)&&it.name.trim().normalize('NFKC')===name.normalize('NFKC')&&
  (it.category==='材料'||it.category==='特殊物品'||it.category==='重要物品'||it.category==='消耗品'))
function consume(it:InventoryItem){
  consumeMaterials([{itemId:it.id,name:it.name,gradeDesc:it.gradeDesc,category:it.category,
    itemFingerprint:materialFingerprint(it),qty:1}],false)
}
function spend(amount:number){
  const w=useItems.getState(), prev=w.currency.乐园币
  if(prev<amount||!Number.isSafeInteger(amount)||amount<=0)throw Error('乐园币不足')
  w.adjustCurrency('乐园币',-amount,'炼金研习',true)
  if(useItems.getState().currency.乐园币!==prev-amount)throw Error('扣款失败')
}
function grant(name:string,gradeDesc:string,quantity:number){
  addProduct({name,gradeDesc,quantity,category:'材料',equipped:false,effect:'工坊材料 · 炼金原典',tags:['炼金材料']})
}
export const ALCHEMY_TREE='subtree_alchemy_v1'
function charter(prof:string){
  const jobs=register().filter(j=>sameProf(j.name,prof))
  if(jobs.length>1)throw Error('有同名职业，需先在已学配方核对')
  if(!jobs.length)useCharacters.getState().addSubProfession('B1',{name:prof,tier:'新手',category:'制造',recipeLabel:'图纸'})
}
function gain(prof:string,n:number) {
  const before=subProfMastery(prof).spent
  useSubProfTree.getState().addSubProfMastery('B1',prof,n)
  if(subProfMastery(prof).spent!==before+n)throw Error('熟练进度未写入')
}
const stages=[
  [32,93,198,275],[1],[120,327],[230,527],[212,442,680,853],[473,925,1057]
]
export const pages=['海洋原液','神秘之眼','活力原液','上古秘药','沉默仆从','隧掘仆从']
export const maxMarks=(page:number)=>stages[page-1]?.at(-1)??0
const bomb1='低级精神力炸弹',bomb4='特级精神力炸弹',raven='炼金渡鸦',med1='低级炼金秘药'
const examQuestions=[
  ['错方识别','把林荫药剂给昏迷者灌下，还是随身携带？','随身携带','灌服'],
  ['复方定价','外用版的主要代价是什么？','急救量降低','可多领一瓶'],
  ['异派替代','旧世界的药材断供，使用哪份记录？','已核验的替代方','随意同名材料'],
  ['独立署名','哪一项能证明药学独立？','停用炼金增益后重现','再买一本炼金卷轴'],
  ['无符文救援','原术式失效时，先校验什么？','独立药理和适用窗口','强行提升药瓶品阶']
]
const duel=[
  ['恢复方是永久药吗','活力原液主治急救','活力药液主治急救'],
  ['失去符文增益后','改用异派药学复现','继续照抄原式'],
  ['第二页真正的难题','核对遗失核心','再刷一组刻印'],
  ['谁不能服用生命特性·01号','生命质变者','所有普通人'],
  ['上古终考的条件','上古阵式','因果符文加成']
]
function commands(s:AlchemyState) {
  const list:Command[]=[]
  function offer(group:Section,id:string,title:string,detail:string,block:string|false|undefined,fn:Command['apply'],subject?:string,candidates?:InventoryItem[]) {
    list.push({group,id,title,detail,block:block||'',apply:fn,subject,candidates})
  }
  const has=(flag:string)=>s.flags.includes(flag), mark=(flag:string)=>addFlag(s,flag)
  const prof=usePlayer.getState().profile
  const cash=useItems.getState().currency.乐园币
  const pp=availablePP(undefined,{charId:'B1',level:prof.level,tier:prof.tier})
  const int=prof.attrs.int+(prof.realAttrs?.int??0)
  const realInt=realAttrMult(prof.tier,prof.level)>1?int:0
  const level=subProfMastery(BASE).idx, drug=subProfMastery(PHARM).idx
  const levelP=s.apprentice||s.pharmacy?Math.max(drug,s.original?level:0):level
  const empty=!s.slots&&'研究时段用尽，等待一个游戏日、切换世界或推进五轮正文'
  const issued=bag().filter(i=>alchemyCertified(i)&&usable(i))
  const products=(id:string)=>issued.filter(i=>i.alchemy?.id===id)
  const made=(id:string)=>!!s.made[id]
  const registered=(id:string)=>entryFor(id,s)
  const legacy=legacyPotions()
  const checked=legacy.filter(({r})=>has('复核'+r.id))
  const proofs=recipesForExam(s)
  const matches=(a:string)=>Object.keys(s.made).some(id=>alchemyFormula(id)?.branch===a)
  const shortage=(v:number)=>cash<v?'还需 '+(v-cash).toLocaleString()+' 乐园币':''
  function course(group:Section,key:string,title:string,detail:string,block:string|false|undefined,effect?:()=>void,candidates?:InventoryItem[]){
    if(!has(key))offer(group,'course:'+key,title,detail+' · 研究 1 时段',block||empty,()=>{s.slots--;mark(key);effect?.()},undefined,candidates)
  }
  if(!s.original)offer('入门','enter','研习炼金原典','免费点亮「炼金入门」，开启原典课程、导师与委托。保留已有星图和配方。','',()=>{
    charter(BASE);s.original=true
    const tree=useSubProfTree.getState(),alch=tree.trees[ALCHEMY_TREE]
    if(alch?.nodes.some(n=>n.id==='core'&&n.cost===0&&!n.grants?.recipe)&&sameProf(alch.profession,BASE)
      &&!subProfTreeProgress('B1',ALCHEMY_TREE)?.ranks.core){
      tree.setActiveTree('B1',ALCHEMY_TREE)
      if(!tree.rankUpNode('B1','core'))throw Error('炼金入门未能点亮，请核对旧星图归属')
    }
  })
  if(!s.apprentice&&!s.pharmacy)offer('入门','mentor','随师研药','只开药剂见习，独立进修。无需点炸弹或生物。已有同名药剂学沿用已有进度。','',()=>{
    charter(PHARM);s.apprentice=true
  })
  if(!s.original&&!s.apprentice&&!s.pharmacy)return list
  offer('入门','pause',s.pause?'恢复剧情提示':'暂停剧情提示','保留已学图纸、在场造物与已付费用。','',()=>{s.pause=!s.pause})
  for(const name of [BASE,PHARM]){
    if(name===BASE?!s.original:!(s.apprentice||s.pharmacy))continue
    const m=subProfMastery(name)
    if(m.idx<4)for(const pay of ['coin','points'] as const){
      const fee=masteryCoinCost(m.spent,1)
      const price=pay==='coin'?fee.toLocaleString()+' 乐园币':'1 技能点'
      const actual=register().find(j=>sameProf(j.name,name))?.name
      offer(name===BASE?'课程':'药学','study:'+name+pay,'进修 · '+price,name+' '+m.spent+' → '+(m.spent+20),
        !actual?'需恢复职业登记':pay==='coin'?shortage(fee):useItems.getState().currency.技能点<1?'技能点不足':'',
        ()=>{settleSubProfTraining(actual!,1,pay)})
    }
  }
  for(const {prof:name,r} of legacy)if(!has('复核'+r.id)){
    const good=proven(r)
    const samples=bag().filter(i=>eligible(i)&&i.name===r.name&&i.tags?.includes('按图制作'))
    offer('课程','review:'+r.id,'旧方复核 · '+r.name,name+' · '+(good?'已有实作记录，免费抵修':'提交一件按图制作的同名作品'),
      !good&&!samples.length&&'需按图成功入库或提交作品',()=>{
        mark('复核'+r.id);mark('药学实作')
        if(/治疗|回复|不朽/.test(r.name))mark('药剂基础')
      },undefined,good?undefined:samples)
  }
  if(s.original){
    if(!has('原典基础'))offer('课程','primer','精神力印记','第一层基本功 · 消耗 1 潜能',pp<1&&'需要 1 潜能',()=>{
      s.pp++;gain(BASE,1);mark('原典基础')
    })
    if(!has('择敌'))offer('课程','target','靶场 · 标出空通道','低级作品入库后训练择敌，不消耗正式货。',!made(bomb1)&&'先制作低级精神力炸弹',()=>mark('择敌'))
    if(!has('撤销指令'))offer('课程','abort','靶场 · 撤销预警','发现友军进入时中止演练。',!has('择敌')&&'先练习择敌',()=>mark('撤销指令'))
    if(!has('药剂基础')){
      const pass=has('择敌')&&has('撤销指令')
      for(const paid of [false,true]){
        const choices=paid?stock('灵魂结晶（小）'):products(bomb1)
        offer('课程','second:'+paid,paid?'付费开启第二层':'前哨委托 · 开第二层',paid?'10,000 乐园币与灵魂结晶（小）×1':'交付一件低级精神力炸弹，抵扣研究费用',
          !pass?'需先练习择敌和撤销':paid?shortage(10000)||(!choices.length&&'缺小灵魂结晶'):!choices.length&&'缺低级作品',
          ()=>{if(paid)spend(10000);mark('药剂基础')},undefined,choices)
      }
    }
    if(!has('生物基础')){
      const ok=(registered(med1)?.r.progress??0)>=40||checked.some(({r})=>/治疗|不朽/.test(r.name)&&(r.progress||0)>=40)
      const samples=products(med1).concat(bag().filter(i=>eligible(i)&&i.tags?.includes('按图制作')&&checked.some(({r})=>r.name===i.name&&/治疗|不朽/.test(r.name))))
      if(!has('药剂救援'))offer('课程','rescue','救援站 · 转运伤员','提交一瓶合格恢复药，完成一次实际救援。',!samples.length&&'需要按图制作的恢复药',()=>mark('药剂救援'),undefined,samples)
      for(const paid of [false,true]){
        const choices=paid?stock('灵魂结晶（中）'):samples
        offer('课程','third:'+paid,paid?'付费开启第三层':'救援委托 · 开第三层',paid?'10,000 乐园币与灵魂结晶（中）×1':'再交一瓶合格恢复药抵费',
          !has('药剂基础')||!ok||!has('药剂救援')?'需要第二层、恢复方熟练 40 与救援记录':paid?shortage(10000)||(!choices.length&&'缺中灵魂结晶'):!choices.length&&'缺恢复作品',
          ()=>{if(paid)spend(10000);mark('生物基础')},undefined,choices)
      }
    }
    course('课程','改型评审','阿波罗 · 比较改良试验','核对原型、复现与改型三份合格记录，试验仅在实验室进行',
      !s.bomb||!has('制成变体太阳神·阿波罗')||(s.made['太阳神·阿波罗']||0)<3?'先制作三件阿波罗，其中至少一件为研究改良版':'')
    if(!s.bomb)for(const [i,t] of talents.entries())offer('课程','talent:'+i,'专长 · '+t,
      ['每日首件常规炸弹手工费八折','普通范围作品增加受影响人数','普通直接伤害提高 15%','可中止延时作品，或排除一个普通范围目标'][i],
      level<2||!made(bomb4)||!has('撤销指令')?'专家、特级作品和撤销训练':'',()=>{s.bomb=t})
    if(s.bomb)offer('课程','retire','重新研习专长','保留图纸与历史，消耗两段时间与两份新实战记录。',s.slots<2||s.battle<(s.evidence.change||0)+2?'需要两段时间和两次新实战':'',()=>{s.evidence.change=s.battle;s.slots=0;delete s.bomb})
    const i=level,stamp='首验'+i
    if(!has(stamp)){
      const achievements=[
        checked.length>0||made(bomb1)||made(med1),
        made('特级精神力炸弹')||made('林荫药剂')||has('渡鸦复盘'),
        made('太阳神·阿波罗')||has('药剂进阶')||made('监督者')||made('巴泽尔')||made('死亡爪'),
        made('烈阳之怒·阿波罗')||made('活力原液')||made('沉默仆从')||has('车队归来'),
        made('太阳圣剑')||made('隧掘仆从')||has('原创方')||has('造物协约')
      ]
      const task=['复核旧方或完成低级作品','特级炸弹、林荫药剂或渡鸦复盘','阿波罗、药剂进阶或三类职能造物之一','烈阳之怒、活力原液、沉默仆从或撤离委托','太阳圣剑、隧掘仆从、原创方或造物协约'][i]
      offer('课程','pass:'+i,SUBPROF_TIERS[i]+'作品验收',task+(i<4?' · 熟练 +'+20*(i+1):' · 宗师署名'),
        !achievements[i]&&'缺少代表作',()=>{mark(stamp);if(i<4)gain(BASE,20*(i+1));else mark('炼金宗师')})
    }
  }

  // 三科进阶使用作品回执。旧药方、独立药师的原有处方均可抵修。
  const jobDrug=s.pharmacy||s.apprentice
  if(s.original){
    if(level>=2)for(const b of ['炸弹','药剂','生物']){
      if(b!==s.main)offer('师承','main:'+b,'主修 · '+b,'主修第二门课程可沿用当期的第一份复盘，每期节约一段。',s.evidence.focus===s.day+1&&'下个研究日可换主修',()=>{
        s.minor=s.main;s.main=b;s.evidence.focus=s.day+1
      })
    }
    course('师承','树贤者','树贤者 · 借阅《炼金生物起源》','通过研究室公开考核，借阅基础图纸，不视为亲传',!has('生物基础')&&'先开启第三层')
    course('师承','生物进阶','树贤者 · 渡鸦失联复盘','用实地最后一帧和重连回执复核，授三张职能图纸鉴读权',level<2||!has('渡鸦复盘')?'专家档并派渡鸦侦查、重连':'')
    course('师承','植物调和篇','进阶卷 · 植物调和篇','研读高阶知识，保留生命属性窗口',
      !has('生物进阶')||!has('药剂进阶')?'需要药剂与生物进阶证明':realInt<90?'真实智力需达到 90':'')
    course('师承','科因笔记','科因·莫尔伯 · 晚年笔记','按一门主修整理经验，解锁生命研究与跨科答辩',level<3||!s.main?'大师档，先定主修':'')
    course('师承','城防','城防研究室 · 攻坚评估','只对受委托的设施开火，先核对平民和撤离线',!made('液态阿波罗')&&'需有液态阿波罗合格作品')
    course('师承','造物意愿','特异核心 · 意愿复核','记录拒绝与协商权，取得魔鹰图纸线索',!has('生物进阶')&&'先通过生物进阶')
    course('师承','眼之仪式','吞噬者 · 追查眼之仪式','比对原型、隔离异常核心。只保留调查线索，不能复制有主个体',!has('造物意愿')||!has('科因笔记')?'需要意愿复核和科因笔记':'')
    const actualCore=acquiredMiefa()&&useCharacters.getState().characters.B1?.skills.some(x=>x.name==='吞噬之核')
    if(actualCore)course('师承','灵压课题','魂灵药 · 灵压课题','在对应世界验证吞噬之核与本地药理',!has('药剂进阶')||!/死神|尸魂界|虚圈|灵压/.test(useMisc.getState().worldName||'')?'需对应世界与药剂进阶':'')
    course('秘典','借阅秘典','研究室 · 公证借阅','借阅炼金秘典。首次精神研读后需要休息五日',level<2||!s.main||!Object.keys(s.made).length?'专家档，已选主修并有合格实作':'')
    const pagesInBag=stock('树生之页')
    if(!has('借阅秘典')&&pagesInBag.length)offer('秘典','barter','茂生之狂乱 · 换取研读权','消耗树生之页 ×1 换取本次公证的研读权',level<2&&'需专家档',()=>mark('借阅秘典'),undefined,pagesInBag)
    if(has('借阅秘典')){
      const ready=has('生物进阶')&&has('药剂进阶')&&has('植物调和篇')&&!!s.bomb&&matches('植物')
      const gate=s.page===5&&s.marks===442&&!has('整合')
      if((gate||has('同行旁证'))&&!has('整合')){
        course('秘典','整合','442 印 · 整合四科笔记','解锁联合研究，保留四科独立作品和进度；不提前发沉默仆从',!ready&&'需要炸弹专长、药剂及生物进阶、植物调和实作')
        course('秘典','同行旁证','借用同行旁证','可继续翻页，仅得图纸鉴读权，补齐本人记录再整合',false)
      }
      if(s.page<=6){
        const next=stages[s.page-1].find(n=>n>s.marks)!
        const wait=s.lastRead===undefined?0:(s.page===1&&s.marks===32?5:1)-(s.day-s.lastRead)
        const tier=s.page<=2?2:s.page<=5?3:4
        offer('秘典','read:'+s.page+':'+next,s.page===2?'凝视幽蓝眼睛':'解读至 '+next+' 印','第 '+s.page+' 页 · '+(s.page===2?'脱页取得不完全神秘之眼':'整理本段知识')+' · 研究 1 时段',
          level<tier?'需'+SUBPROF_TIERS[tier]+'档':wait>0?'精神疲劳，还需 '+wait+' 个游戏日或一次回归':gate&&!has('同行旁证')?'先完成整合或借旁证':empty,()=>{
            s.slots--;s.marks=next;s.lastRead=s.day
            if(s.page===1&&next===32)mark('初读笔记')
            if(next===maxMarks(s.page)){
              const prize=pages[s.page-1];mark('典'+s.page);s.page++;s.marks=0
              return '秘典翻页 · '+prize+(prize==='神秘之眼'?'脱页，尚缺核心':'图纸可鉴读，仍需手动研习')
            }
          })
      }
      if(has('典2')){
        course('秘典','遗失核心','神秘之眼 · 追索遗失核心','初示 50% 并不可信，凭渡鸦现场记录或同行核对核心',!has('渡鸦复盘')&&!has('科因笔记')&&'需侦查复盘或导师笔记')
        course('秘典','完整之眼','第二纪契约 · 确认归属','复核至 90%，可独立核对车站视野，辨别异常样品',!has('遗失核心')&&'缺少核心')
      }
    }
  }
  if(!has('拒用')&&levelP>=1)for(const yes of [false,true])offer('师承','case:'+yes,yes?'拒售并改约':'直接交付','公会考题 · 来客的普通体力已达 25，要求活力药液。',empty,()=>{
    s.slots--
    if(yes){mark('拒用');s.reputation++;return '识别超出体力窗口，转介适用者。公会认可 +1'}
    return '复核未通过 · 体力达到 20 后不适用。没有交付药品，下次可重考'
  })
  course('师承','药剂进阶','药师公会 · 五族审方','恢复、增益或携带、其他用途各至少一种，至少一方达到 70。已核验 '+proofs.count+'/5 族',
    levelP<2?'需专家档':!proofs.ready?'还缺 '+[proofs.count<5?'五个处方家族':'',!proofs.heal?'恢复':'',!proofs.buff?'增益':'',!proofs.other?'其他用途':'',!proofs.high?'一张 70 熟练方':''].filter(Boolean).join('、'):!has('拒用')?'先完成一次正确拒用':'')
  if(!s.pharmacy)offer('药学','split','开立独立药剂学','单独计算药学档位，共用已学处方、专精和受用史，保留原有进度。',!has('药剂进阶')||!has('药学实作')?'需五族审方与一次合格药剂实作':'',()=>{
    charter(PHARM);s.pharmacy=true
  })
  if(jobDrug){
    for(let i=0;i<=drug;i++){
      if(has('考'+i))continue
      const q=examQuestions[i], requirement=[
        !has('药学实作')&&'先完成一瓶合格药剂或复核旧方',
        !Object.keys(s.made).some(id=>s.made[id]>=2&&alchemyFormula(id)?.branch==='药剂')&&'同一张药剂图纸提交两次合格作品',
        !s.pharmacy&&'先开立独立药剂学',
        (!has('进阶篇')||(!made('灵魂甘露')&&!made('奇迹药泉')))&&'需要进阶篇与一份跨学派处方作品',
        !has('原创方')&&'先完成鲜红秘药改方、验证与署名'
      ][i]
      for(const a of [1,0])offer('药学','exam:'+i+':'+a,q[a+2],q[0]+' · '+q[1]+' · 研究 1 时段',requirement||empty,()=>{
        s.slots--
        if(a)return '未通过 · '+q[1]+' 请回看配方与禁忌后重试'
        mark('考'+i)
        if(i===3)mark('独立署名')
        if(i===4)s.rank=95
        if(drug===i&&i<4)gain(PHARM,20*(i+1))
        return '通过「'+q[0]+'」'+(drug===i&&i<4?'，药学熟练 +'+20*(i+1):'，完成资格核验')
      })
      break
    }
    course('师承','书库节选','灵魂书库 · 波波利的校勘单','校勘三种不同功效，为查阅进阶篇准备',!has('考2')&&'先通过异派替代')
    course('师承','进阶篇','《药剂大师·进阶篇》','完成校勘抵阅费。书目共 127 方，已核实的方逐张研习',!has('书库节选')||drug<3?'药学大师档与书库节选':'')
    const dew=products('灵魂甘露')
    course('药学','留样','灵魂甘露 · 异时留样','留存一瓶，比较保存期限、恢复曲线和受用上限',!dew.length&&'需要合格母方样品',undefined,dew)
    course('药学','同行复验','灵魂甘露 · 同行复现','提交第二瓶留样并公开代价，解锁鲜红秘药',!has('留样')||!dew.length?'需第一份留样与新样品':'',undefined,dew)
    if(has('独立署名')&&!s.title)for(const title of ['白塔药师','渡鸦药房','林间调和师'])offer('师承','name:'+title,'署名 · '+title,'采用独立商号接单，不占用原著圣焰身份。','',()=>{s.title=title})
    course('师承','短课','指导学徒 · 公开基础方','以基础恢复为例授一节短课，不公开秘密配方。取得复核见证',!s.title&&'先通过署名考核并选择商号',()=>{s.reputation++})
    if(s.rank>=95&&s.rank<99){
      const rank=s.rank
      const question=['恢复随访','异界复现','盲评取舍','无符文救援'][rank-95]
      const samples=issued.filter(it=>it.alchemy?.review==='巅峰'&&!has('答辩'+it.alchemy.id)&&
        (rank!==95||alchemyFormula(it.alchemy.id)?.use==='饮用'))
      offer('药学','break:'+rank,question+' · '+rank+' → '+(rank+1),samples.length?'提交一份巅峰样品':'每次提交一份不同的永恒级巅峰药剂，首次须为恢复品',
        !samples.length&&'在出勤页提交样品评审',sample=>{mark('答辩'+sample!.alchemy!.id);s.rank++;mark('巅峰之作')},undefined,samples)
    }
    if(s.rank>=99&&s.evidence.rescue!==s.returns+1){
      for(const id of [med1,'中级炼金秘药','高级炼金秘药','特级炼金秘药']){
        if(!made(id))continue
        offer('药学','recover:'+id,'药学反哺 · '+id,'本次世界一次，复原配方，解除该方制作时的研究瓶颈。消耗一段研究，提升该方熟练 10 并保留改良版。',empty,()=>{
          const entry=registered(id)
          if(!entry)throw Error('需先恢复原图')
          s.evidence.rescue=s.returns+1;s.slots--
          useCharacters.getState().bumpRecipe('B1',entry.prof,entry.r.id,10)
          mark('笔记'+id);mark('改良'+id);s.variant[id]='改良'
        },id)
      }
    }
    if(s.rank===99&&!has('交锋')){
      const [prompt,...answers]=duel[s.exam]
      for(const i of [0,1])offer('药学','duel:'+s.exam+':'+i,answers[i],'科因 · 第 '+(s.exam+1)+'/5 轮，已胜 '+s.wins+' 轮。'+prompt+'？',s.exam===0&&empty,()=>{
        if(!s.exam)s.slots--
        s.exam++;if(i===0)s.wins++
        if(s.exam===5){
          const won=s.wins>=3
          s.exam=0;s.wins=0
          if(won)mark('交锋')
          return won?'通过知识交锋，开放五份难题与上古阵式':'交锋失利，笔记已保留，复盘后可重试'
        }
        return '知识交锋 · '+(i?'失分。参考「'+answers[0]+'」':'本轮胜出')
      })
    }
    if(has('交锋')&&!has('阵式'))for(const topic of ['恢复上限','永久适应','灵魂舍取','风险审方','体壳承载'])
      offer('药学','apex:'+topic,'深研 · '+topic,'五择一。因果增益已失效，以此为题完成上古阵式，开放极之体壳终考。',empty,()=>{s.slots--;mark('阵式');mark('难题'+topic)})
  }

  for(const f of ALCHEMY_FORMULAS) {
    const id=f.id, entry=registered(id)
    const drugOnly=f.branch==='药学'||(f.branch==='药剂'&&!s.original)
    const owner=drugOnly?PHARM:BASE
    const tier=f.branch==='药剂'?levelP:drugOnly?drug:level
    const old=register().find(j=>sameProf(j.name,owner))?.recipes.find(r=>nameEq(r.name,id))
    const needPage=pages.indexOf(id)+1
    const req=f.requires?.find(n=>!registered(n))
    const conflict=!!old&&!entry
    const cost=id===bomb1&&!s.known[id]?4:0
    let lock=''
    if(f.branch==='药学'&&(!s.pharmacy||!has('进阶篇')))lock='开立药学并研读进阶篇'
    else if(f.branch!=='药剂'&&!drugOnly&&!s.original)lock='需主动选择原典'
    else if(f.branch==='药剂'&&!has('药剂基础')&&!jobDrug)lock='先开第二层或随师研药'
    else if(f.branch==='生物'&&!has('树贤者'))lock='借阅炼金生物起源'
    else if(f.branch==='植物'&&!has('植物调和篇'))lock='先修植物调和篇'
    else if(tier<f.tier)lock='需'+SUBPROF_TIERS[f.tier]+'档'
    else if(req)lock='先学'+req
    else if(f.progress&&(registered(f.requires![0])?.r.progress||0)<f.progress)lock=f.requires![0]+'熟练 '+f.progress
    else if(needPage&&(!has('典'+needPage)||(needPage>=5&&!has('整合'))))lock='需读完秘典第 '+needPage+' 页'+(needPage>=5?'并通过整合':'')
    else if(f.branch==='炸弹'&&id===bomb1&&!has('原典基础'))lock='先学精神力印记'
    else if(f.branch==='炸弹'&&f.tier>=2&&!s.bomb)lock='先选择炸弹专长'
    else if(f.branch==='生物'&&id!==raven&&!has('生物进阶'))lock='先完成渡鸦失联复盘'
    else if(id==='剧毒魔鹰'&&!has('造物意愿'))lock='先完成造物意愿复核'
    else if(id==='凛冬牛头人'&&int<70)lock='智力需达到 70'
    else if(id==='太阳圣剑'&&!has('城防'))lock='先完成攻坚评估'
    else if(id==='烈阳之怒·阿波罗'&&!has('改型评审'))lock='先通过阿波罗改型评审'
    else if(id==='液态阿波罗'&&!made('烈阳之怒·阿波罗'))lock='需烈阳之怒成品记录'
    else if(id==='生命特性·01号'&&!has('科因笔记'))lock='需科因笔记'
    else if(id==='魂灵药'&&!has('灵压课题'))lock='需吞噬之核及灵压课题'
    else if(id==='远古秘药'&&(!has('药剂进阶')||realInt<85||cash<200000))lock='需药剂进阶、真实智力 85、20 万乐园币'
    else if(id==='鲜红秘药'&&!has('同行复验'))lock='先完成母方异时留样与同行复验'
    else if(id==='极之体壳'&&!has('阵式'))lock='需药学 99，完成知识交锋与上古阵式'
    else if(f.branch==='药学'&&f.tier===4&&!has('独立署名'))lock='先通过大师独立署名考核'
    else if(cost>pp&&cost)lock='需要 '+cost+' 潜能'
    if(!entry){
      const conflictName=old?.name||id
      offer('图纸','learn:'+id,'研习 · '+id,f.source+(cost?' · '+cost+' 潜能':'')+(id==='远古秘药'?' · 20 万乐园币':''),lock||
        (conflict?'旧档有同名方，请先核对并在已学配方给原方改名，保留其进度':''),
        ()=>{
          charter(owner)
          if(cost){s.pp+=cost;gain(BASE,cost)}
          if(id==='远古秘药')spend(200000)
          const rid=s.known[id]||'alch:'+id
          useCharacters.getState().addRecipe('B1',owner,{
            id:rid,alchemyId:id,name:conflictName,materials:f.materials,output:id+'：'+f.effect,
            desc:f.source,tier:SUBPROF_TIERS[f.tier],progress:f.tier<2?30:f.tier<4?15:6
          })
          s.known[id]=rid
          if(!registered(id))throw Error('原图登记失败，请检查同名方')
        },id)
      continue
    }
    const r=entry.r
    if(r.materials!==f.materials||r.name!==id){
      offer('图纸','restore:'+id,'按原典校正','只恢复原配比与名称，不重置进度。','',()=>{
        useCharacters.getState().addRecipe('B1',entry.prof,{...r,name:id,materials:f.materials,craftSpec:undefined})
      },id)
      continue
    }
    const standard=[1,2,4,7,10][f.tier]
    // 兑换仅按确定的单炉整数配比进行，高品材料另计公允价，不低价制造高品原料。
    const parts=recipeParts(r)
    const count=parts.reduce((n,p)=>n+p.qty,0)
    const grades=drugOnly&&drug===4?[standard,14]:[standard]
    if(!has('教学包')&&[bomb1,med1].includes(id))
      offer('图纸','gift:'+id,'领入门材料','两种课共用一次教学包，含一炉白色材料，不含手工费。','',()=>{
        parts.forEach(p=>grant(p.name,'白色',p.qty));mark('教学包')
      },id)
    for(const g of grades){
      const grade=ITEM_GRADES[g-1], amount=gradeMidPark(g,'材料')*count
      const rare=/(日冕徽记|特异核心|黑枫叶|阵式印记|神树果实)/.test(f.materials)
      const limit='quota'+id
      offer('图纸','buy:'+g+':'+id,'购一炉 · '+grade,'全套 '+amount.toLocaleString()+' 乐园币'+(rare?' · 每个研究日一份':''),
        rare&&s.evidence[limit]===s.day+1?'本期稀有额度已用':shortage(amount),()=>{
          spend(amount)
          for(const p of parts)grant(p.name,grade,p.qty)
          if(rare)s.evidence[limit]=s.day+1
          return '已补给「'+id+'」一炉'+grade+'材料，支付 '+amount+' 乐园币'
        },id)
    }
    if((r.progress||0)>=40&&!has('笔记'+id))
      offer('研究','log:'+id,'整理笔记 · '+id,'记录一次真实工坊结果。',!made(id)&&'需要合格样品',()=>mark('笔记'+id),id)
    if(has('笔记'+id)){
      const bonus=(s.main===f.branch&&s.evidence.major!==s.day+1)||has('初读笔记')&&!has('用笔记')
      const joint=has('整合')&&has('渡鸦复盘')&&s.evidence.cross!==s.day+1
      const available=bonus||joint
      if(!has('改良'+id))offer('研究','improve:'+id,'改良 · '+id,
        (id==='活力原液'?'解锁捏碎外用和抗性版':'登记节省法力的改良版，基础版与改良版可切换')+
        (available?' · 可使用复盘或笔记抵本段':' · 研究 1 时段'),
        (r.progress||0)<70?'单方需熟练 70':!available&&empty,()=>{
          if(joint)s.evidence.cross=s.day+1
          else if(bonus){if(s.main===f.branch)s.evidence.major=s.day+1;else mark('用笔记')}
          else s.slots--
          s.variant[id]=id==='活力原液'?'外用':'改良';mark('改良'+id)
        },id)
      else for(const v of (id==='活力原液'?['','外用','抗性']:['','改良']))if(v!==(s.variant[id]||''))
        offer('研究','variant:'+id+':'+v,id+' · '+(v||'原版'),'仅影响后续炉次，已入库成品不变。','',()=>{
          if(v)s.variant[id]=v;else delete s.variant[id]
        },id)
    }
    if(id==='鲜红秘药'&&made(id)&&!has('原创方'))
      course('药学','原创方','首次原创 · 鲜红秘药','在同行见证下署名，保留灵魂甘露原方',!s.title||!has('短课')?'确认商号并完成公开短课':'')
  }
  // 独立药学做指定项目的实物评审，不重掷物品品阶。
  for(const it of issued){
    const p=it.alchemy!,id=p.id,f=alchemyFormula(id)!, key=it.id
    const ctx=id+' · '+(p.review||'合格')+' · '+it.gradeDesc
    const cooling=id==='鲜红秘药'&&s.day<(s.evidence['冷却'+p.batch]??0)&&'样品需要自然冷却一个游戏日'
    const take=()=>{consume(it);delete s.batches[p.batch]}
    if(f.use==='永久'){
      offer('出勤','take:'+key,'服用 · '+id,ctx+'。'+f.effect,doseBlock(it,s),()=>{
        const report=applyDose(it,s);take();return report
      },id)
    }
    if(f.use==='造物'){
      offer('出勤','equip:'+key,'激活 · '+id,'独占一个出勤位，剩余 '+(p.uses??3)+' 次。',!!s.companion&&'先召回当前造物',()=>{
        consume(it)
        s.active=id;s.companion={...p};s.evidence['阶'+p.batch]=Math.max(0,ITEM_GRADES.findIndex(x=>x===it.gradeDesc))
      },id)
    }
    if(f.use==='携带'){
      offer('出勤','rest:'+key,'行军 · '+id,'消耗一次携带效果，缓解疲劳并恢复一段研究时间。剩余 '+p.uses+' 次。',s.slots>=2&&'当前时段已满',()=>{
        if((p.uses??1)<=1)take()
        else useItems.getState().updateItem(key,{alchemy:{...p,uses:p.uses!-1}})
        s.slots++
      },id)
    }
    if(f.use==='场景'){
      const scene:Record<string,string>={'极之体壳':'交还终考样品 · 成为上古药剂师 EX','液态阿波罗':'照明 · 削弱黑暗并暴露队伍','太阳圣剑':'城防委托 · 疏散后攻坚','古龙秘药':'揭发隐藏副作用 · 公会信任提高','魂灵药':'履行灵压研究委托'}
      offer('出勤','scene:'+key,scene[id]||id,ctx+' · 消耗一件。'+f.effect,
        id==='太阳圣剑'&&!has('车队归来')?'完成撤离任务后可执行':id==='极之体壳'&&s.rank!==99?'需完成上古终考准备':'',()=>{
          take();mark('场景'+id);s.reputation++
          if(id==='极之体壳')s.rank=100
          return '已完成 · '+scene[id]
        },id)
    }
    if(!['药学','植物','药剂'].includes(f.branch))continue
    if(id==='极之体壳')continue
    const steps=['合格','完美','奇迹','巅峰'], index=steps.indexOf(p.review||'合格')
    if(index>=0&&index<3&&jobDrug){
      const review=steps[index+1]
      const rule=[!has('拒用')||s.made[id]<2?'需正确拒用记录并成功复现同方两次':'',
        !has('考2')||!has('笔记'+id)?'需通过异派考核并整理本方笔记':'',
        s.rank<95||it.gradeDesc!=='永恒'||!has('同行复验')||!has('短课')?'药学 95、永恒级成品、同行复验与授业见证':''][index]
      offer('出勤','quality:'+key+':'+index,id+' · 评为'+review,ctx+' · '+['适用与复现','异派交叉验证','来源、复现、功效、禁忌四项核验'][index]+' · 研究 1 时段',
        cooling||rule||empty,()=>{
          s.slots--
          useItems.getState().updateItem(key,{alchemy:{...p,review}})
          if(bag().find(i=>i.id===key)?.alchemy?.review!==review)throw Error('批次评审未能写入')
        },id)
    }
    if(f.use==='饮用'||f.use==='外用')offer('出勤','deliver:'+key,'救援站交付 · '+id,ctx+' · 转介合适受用者，换取一次救援记录与公会声誉。',cooling||s.orders>=2&&'本期已交两单',()=>{
      take();mark('药剂救援');s.orders++;s.reputation++
    },id)
  }

  if(s.active&&s.companion){
    const active=s.active
    const left=s.companion.uses??3
    offer('出勤','recall','召回 · '+active,'保留同一批号与剩余 '+left+' 次出勤。','',()=>{
      const p=s.companion!
      if(bag().some(i=>i.alchemy?.batch===p.batch))throw Error('造物批号已在背包，不能重复召回')
      const gradeDesc=ITEM_GRADES[s.evidence['阶'+p.batch]||0]
      addProduct({name:p.id,category:'特殊物品',subType:'休眠造物',gradeDesc,
        effect:alchemyFormula(p.id)!.effect,quantity:1,equipped:false,tags:['按图制作'],alchemy:p})
      verifyAlchemyBatch(p,gradeDesc)
      delete s.active;delete s.companion
    })
    if(active===raven||active==='监督者'){
      offer('出勤','scout','查看西门','消耗一次出勤，只记录最后一帧，无法侦知隐蔽者。','',()=>{
        spendSortie(s);mark('西门情报')
        return active+'发现追兵后面还有人，信号随后中断。西门暂时无人，不能确定其后仍然安全'
      })
      if(active===raven&&has('西门情报')&&!has('渡鸦复盘'))offer('出勤','reconnect','重连并核对路线','消耗一次出勤，提交树贤者所需复盘。','',()=>{
        spendSortie(s);mark('渡鸦复盘');return '重连发现巡逻换岗，撤回旧情报，改走东门'
      })
    }
    if(active==='沉默仆从'||active==='隧掘仆从'){
      const mining=active==='隧掘仆从'
      const liquid=stock('液金')
      offer('出勤','mine',mining?'按勘探标记开采':'勘探与标记','消耗一格出勤、液金 ×1 和一个研究时段。矿区每次世界行程只结算一次。',
        empty||(!liquid.length?'缺液金':mining&&!has('矿权')?'先救援车队获准采矿':mining&&s.evidence.survey!==s.returns+1?'先完成本次勘探':s.evidence.mine===s.returns+1?'本区已采尽':''),
        ()=>{
          spendSortie(s);s.slots--
          if(mining){s.evidence.mine=s.returns+1;grant('探脉石','金色',2);return '按矿权开采，剩余量归零，带回探脉石 ×2'}
          s.evidence.survey=s.returns+1;return '沉默仆从已核对矿脉，剩余两份探脉石。无矿权时仅带回报告'
        },undefined,liquid)
    }
    if(active==='剧毒魔鹰'&&!has('造物协约')){
      offer('出勤','free','接受离去','尊重个体选择。永久释放该个体，保留记忆档案。','',()=>{
        delete s.batches[s.companion!.batch];delete s.companion;delete s.active;mark('独立意志')
      })
      offer('出勤','pact','缔结同行协约','需要共同出战。保留造物位，只确认协作意愿，不复制永久从者。',!has('并肩'+s.companion.batch)&&'需本个体一次共同出战',()=>mark('造物协约'))
    }
  }
  if(s.original&&level>=3&&!has('车队归来')){
    const vials=products('活力原液')
    if(!s.station)for(const pick of ['守门人','自留','研究'])offer('委托','order:'+pick,'配额 · '+pick,
      '末班车还没来 · 两队人、一个车位。'+(pick==='守门人'?'提交活力原液换备用车。':pick==='自留'?'保留补给，亲自断后。':'放弃救援配额，换同行研究线索。'),
      pick!=='研究'&&!vials.length?'缺活力原液':'',()=>{
        s.station=pick
        s.evidence.station=s.battle
        return '撤离委托确认，配额去向 · '+pick+'。追兵正在接近，应核实敌后是否有平民'
      },undefined,pick==='守门人'?vials:undefined)
    else if(!has('撤离线')){
      const vision=has('西门情报')||has('完整之眼')||has('场景液态阿波罗')
      offer('委托','halt','放弃轰击，组织疏散',vision?'已确认追兵后有平民。':'请向导核实，消耗一段研究时间。',!vision&&empty,()=>{
        if(!vision)s.slots--;mark('撤离线')
      })
      const apollo=products('太阳神·阿波罗')
      offer('委托','strike','强行攻坚','消耗一枚阿波罗。敌方退却但传家货损毁，公会信任降低，失去矿权引荐。',!apollo.length&&'缺少阿波罗',()=>{
        mark('撤离线');mark('货损');s.reputation-=2
      },undefined,apollo)
    }else{
      const escort=s.station!=='守门人'&&!has('货损')&&s.battle===s.evidence.station
      const hades=products('冥界之焰·哈迪斯')
      offer('委托','escape','交接车队',escort?'需要一次新炼金实战或交一件哈迪斯封路，掩护第二队。':'完成撤离并核对损失。',escort&&!hades.length&&'尚缺掩护',()=>{
        if(!has('货损')){mark('矿权');s.reputation+=2}
        if(s.station==='研究')mark('初读笔记')
        mark('车队归来');s.station='已结算 · '+s.station
        return '车队归来 · '+(has('货损')?'货损未获引荐':'获矿区引荐')+'，配额'+s.station
      },undefined,escort?hades:undefined)
    }
  }
  if(has('车队归来')&&!has('矿权'))course('委托','矿权','补偿货损 · 申请矿权','交付两千乐园币赔偿并重新核实矿区',shortage(2000),()=>spend(2000))
  return list
}

export function studyOptions() {
  const s=alchemyDraft()
  const actions:StudyAction[]=commands(s).map(({apply:_,...a})=>a)
  return {s,actions}
}
export function commitStudy(id:string,revision:number,selected?:InventoryItem|null) {
  return runStateTransaction('炼金研习',()=>{
    if(useCombat.getState().battle.active)throw Error('战斗结束后再调整研习与出勤')
    const s=alchemyDraft()
    if(s.revision!==revision)throw Error('研究进度已变化，请重新确认')
    const a=commands(s).find(a=>a.id===id)
    if(!a||a.block)throw Error(a?.block||'该项目当前不可用')
    const before=id.startsWith('take:')?vitalsBaseline():undefined
    // 确认期间背包可能变动，不能按名称重找并扣掉另一组。旧调用只允许自动用等价库存。
    const choices=a.candidates
    if((selected===null&&choices)||(selected&&!choices?.includes(selected)))throw Error('待提交物品已变化，请重新选择')
    let item=selected
    if(choices){
      if(!item){
        const signature=(i:InventoryItem)=>materialFingerprint({...i,alchemy:i.alchemy&&{...i.alchemy,batch:'',day:0}})
        if(!choices.length||new Set(choices.map(signature)).size!==1)throw Error('有多组可用物品，请选择要提交的编号')
        item=choices[0]
      }
      consume(item)
    }
    const note=a.apply(item??undefined)||a.title
    saveAlchemy(s,note)
    if(before)syncDerivedVitals(before)
    recordPanelFact('炼金研习',note)
    if(!s.pause&&['委托','出勤','师承','药学','秘典'].includes(a.group))
      pushSceneNotice('【炼金研习·已结算】'+note+'。授课和演练只记学习经历，不改变所在世界。请承接实际后果，勿重复发放或扣除。')
    return note
  })
}
