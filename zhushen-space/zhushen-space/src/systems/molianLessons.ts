import { type MolianRoute, type MolianState } from './molian'
import { MOLIAN_ROUTES, MOLIAN_STAGES } from './molianCatalog'

export interface MolianAction {
  id:string
  group:'入门与装备'|'师承与试修'|'意志黑焰'|'攀行录'|'罪目魔镰'|'因果与委托'
  title:string
  desc:string
  lock?:string
  cost?:string
  trial?:string
  danger?:string
  proof?:string[] // 当前追踪时，可以代替剧情回执的正式战斗标记
  apply:(s:MolianState)=>void
}
export interface MolianContext {
  tier:number
  level:number
  world:string
  round:number
  key:string
  crystals:number
  canSwitch:boolean
  canSubsidize:boolean
}
export const routeOf=(r?:MolianRoute)=>MOLIAN_ROUTES.find(b=>b.id===r)
export function mark(a:string[],k:string){ if(!a.includes(k))a.push(k) }
export function remember(s:MolianState,note:string){s.history=[note,...s.history??[]].slice(0,32)}
export const scope=(s:MolianState,key:string)=>((s.scopes??={})[key]??={})

const tutors = {
  blood:['雪停之前','辨认实刃上的血样，启动一次汲血，在对方挥刀前决定是否收镰。','预置替身承受一道直击，辨明代价是当前生命的一成。','提前换位会令命陨落空，先识别替身，再主动停止汲取。','报告何时必须收镰，保住本源或停止对宿主的伤害。','能看懂对手外放本源的时机。'],
  dance:['钟声未落','亲自预判一次进攻，观察对方是否改变行动。不要把每击都算成即死。','试穿镰形与斜刃格开，对比封锁生效前后的结果。','对方净化后即死值归零。改用镰形避开下一击。','用刃吻比较 81% 与 80% 两种结果，错失高血线后改用预判。','看出血线是否已跌出刃吻阈值。'],
  hunt:['鞋印的方向','用双短链镰分别挂住车轴和落水者，先核对谁才是本体。','在同一具机关上找出两个挂点，交叉回钩打开破绽。','主链被断后改用第二条现场证据辨认本体，不能继承旧钩。','亲自选择在追捕和救援中保住哪一方并记录后果。','能辨认一处足迹与伤口是否相符。'],
}

export function lessons(s:MolianState,c:MolianContext):MolianAction[] {
  const a:MolianAction[]=[],group='师承与试修'
  for(const b of MOLIAN_ROUTES) {
    const r=b.id,t=tutors[r], first=r+'.try1',second=r+'.try2', entry=r+'.entry',mid=r+'.mid',final=r+'.final'
    const prefix=c.tier<5?b.name+'残影':b.mentor+' · '+t[0]
    const mine=s.route===r,switching=!!s.route&&!mine
    if(!s.done.includes(first)||!s.done.includes(second)){
      const n=s.done.includes(first)?2:1
      a.push({group,id:n===1?first:second,title:prefix+' · '+(n===1?'试招':'拆招'),desc:t[n]+' 接取后可进训练场借招，不授永久技能。正式试炼请在正文完成。',
        lock:c.tier<n+2?'需达到'+(n===1?'三阶':'四阶'):!s.nodes.includes(n===1?'C3':'D3')?'先点亮'+(n===1?'收势':'意志黑焰'):'',
        trial:'进入空庭残影演练。'+t[n]+'借招仅本次有效，离场清除，禁止发道具或永久技能。',apply:()=>{}})
      continue
    }
    if(!mine){
      const desc='可由'+b.mentor+'本人、留存记录或战场回放授课。'+t[3]
      a.push({group,id:switching?'switch.'+r:entry,title:(switching?'换修':'选择师承')+' · '+b.name,desc,
        lock:c.tier<5?'五阶确认主线':!s.nodes.includes('E3')?'先点亮封存本源':switching&&!c.canSwitch?'本次定向后须完成一次正式世界结算':'',
        trial:'回望。辨清吞食的力量与黑焰的来源，在反制中保持本心。'+t[3]+(switching?'复核已学进度。'+t[4]:'')+'导师缺席时复盘遗留记录，不强行召来本人。',
        danger:switching?'原路线的同级节点按已付潜能转入'+b.name+'，停用原路招式。晶魄不返还，既有伤势、负债和世界禁令保留。':'正式拜入'+b.name+'。另两条路线仍可演练，完成一个世界后允许换修。',
        apply:x=>{
          if(switching&&s.route){
            for(const k of ['.mid','.final'])if(s.done.includes(s.route+k))mark(x.done,r+k)
            delete x.observation
          }
          mark(x.done,entry)
          x.route=r;x.mentor=b.mentor;x.routeSince=Date.now()
        }})
      if(switching&&s.observation!==r)a.push({group,id:'watch.'+r,title:'观察课 · '+b.name,desc:t[5]+'只保留一门，不授异路技能。',apply:x=>{x.observation=r}})
      continue
    }
    if(!s.done.includes(mid))a.push({group,id:mid,title:'断线 · '+b.name,desc:t[3],
      lock:c.tier<6?'需六阶':!s.nodes.includes(r+'.E')?'先学本路主星':'',
      trial:'面对对手真实的反制，下一次行动改招。'+t[3],apply:()=>{}})
    else if(!s.done.includes(final))a.push({group,id:final,title:'两次死亡 · '+b.name,desc:t[4],
      lock:c.tier<7?'需七阶':!s.nodes.includes(r+'.F')||!s.nodes.includes('G1')?'先学六阶主星与切断再生':'',
      trial:'同一目标第一次倒下后复起。找出普通再生的来源，再以斩击或留手处理。'+t[4]+'演练不结算永久根除。',apply:()=>{}})
    if(r==='dance'&&!s.done.includes('heart'))a.push({group,id:'heart',title:'碎心演练',desc:'观察魂心从承击到碎裂的空隙。护符仅供演练。',
      trial:'使用拟造护符承接一次打击，护符破碎后亲自避开追击。不得授予真魂心、第五原罪或护符。',apply:()=>{}})
  }
  if(s.observation)a.push({group,id:'unwatch',title:'卸下观察课',desc:'保留已学记录，停止额外观察提示。',apply:x=>{delete x.observation}})
  return a
}

export function progression(s:MolianState,c:MolianContext,pay:(qty:number)=>void):MolianAction[] {
  const a:MolianAction[]=[],group='攀行录',n=s.stage+1,stage=MOLIAN_STAGES[n-1]
  if(s.fire>=5)a.push({group:'意志黑焰',id:'lock',title:s.lockLast?'放开最后一缕':'留火 · 锁住最后一缕',desc:'最后一缕保留给救急。常规附击不再自动动用它。',apply:x=>{x.lockLast=!x.lockLast}})
  if(s.stage>=13&&s.route&&!s.scopes?.[c.key]?.retreated){
    const reserved=!!s.scopes?.[c.key]?.reserve
    a.push({group:'意志黑焰',id:'reserve',title:reserved?'解除预留':'归火 · 同行撤离',desc:reserved?'不再为同伴保留撤离位，意志上限恢复 3。':'预留一缕意志，撤离可带一名同伴。意志上限降至 2，期间不能使用存在斩杀。',apply:x=>{scope(x,c.key).reserve=!reserved}})
  }
  if(!s.route||n<8||!stage)return a
  const route=MOLIAN_ROUTES.findIndex(b=>b.id===s.route)
  const paid=Math.max(0,stage.c-(s.credit||0))
  const baseLock=c.tier<n?'需达到'+stage.tier:!s.nodes.includes(s.route+'.G')?'先掌握七阶终极':n>8&&!s.done.includes('climb.'+(n-1))?'须先交付上一课':''
  const held=s.trial?.id
  const requirement=held&&['review','findSource','firstSeal','firstEnd','mercy'].includes(held)?held:
    n===8&&!s.reports.length&&!s.done.includes('review')?'review':
    n===11&&!s.marks.includes('复起')&&!s.done.includes('findSource')?'findSource':
    n===12&&!s.marks.includes('封源')&&!s.done.includes('firstSeal')?'firstSeal':
    n===14&&!s.marks.includes('根除')&&!s.done.includes('firstEnd')?'firstEnd':
    n===14&&!s.marks.includes('主动收势')&&!s.marks.includes('救援')&&!s.done.includes('mercy')?'mercy':''
  const fixed:Record<string,[string,string,string[]]>={
    review:['空账复盘','执行一次有真实风险的护送委托，回顾能停手的一刻。须交代对手、行动与战斗结果。不能用训练战报。',['收镰','主动收势','救援','截势']],
    findSource:['再生的来路','查清同一具不灭躯壳复起的原因，亲自辨认再生来源。敌人设定属实才赋予「不灭特性」「再生源」标签。',['复起']],
    firstSeal:['封印委托','在一次正式遭遇中，剥离再生来源并实际消耗两缕意志封源。只记录临时封印，不能发永久击杀奖励。',['封源']],
    firstEnd:['最后一重再生','受理正式根除委托，只有明确具备「不灭特性」「可根除」的敌人、宿主已剥离、最后一层再生已破、本人确实耗尽三缕意志时才可根除。必须写出目标、代价及世界后果。',['根除']],
    mercy:['不落的镰','面对能够处决的对象主动改作救援，让证人活下来。写明放弃了什么。',['主动收势','救援']],
  }
  if(requirement){
    const [title,text,proof]=fixed[requirement]
    a.push({id:requirement,group,title:'补充委托 · '+title,desc:text,trial:text,proof,
      lock:baseLock||(requirement==='firstEnd'&&s.scopes?.[c.key]?.reserve?'先解除归火预留':''),
      danger:requirement==='firstEnd'?'若由正文根除，本世界黑焰自疗与分焰将被封闭。实战已结算时不重复扣除。':undefined,
      apply:x=>{
        if(requirement==='firstEnd')scope(x,c.key).noHeal=true
        remember(x,'完成正式委托 · '+title)
      }})
  }
  if(!baseLock&&c.canSubsidize&&paid>c.crystals&&!s.done.includes('aid.'+n)){
    a.push({group,id:'aid.'+n,title:'补修 · '+stage.tier,desc:'两次合格世界后仍短缺，抵本课缺额至多 2 颗，不能提现或累计。',trial:'完成同阶委托，以修习成果抵扣本次晶魄费用。不得另外发道具。',
      apply:x=>{x.credit=Math.min(2,paid-c.crystals)}})
  }
  const lock=baseLock||(requirement?'还需实战凭证或完成「'+fixed[requirement][0]+'」':'')||
    (s.trial?.id==='climb.'+n&&s.evidence.includes(s.trial.id)&&c.crystals<paid?'可用灵魂晶魄不足，收集后再交付':'')
  a.push({id:'climb.'+n,group,title:stage.tier+' · '+stage.title,desc:stage.learn+' '+stage.ways[route],
    trial:stage.quest+' 由'+s.mentor+'的战例引导，导师缺席可使用战斗记录。'+stage.fire[1]+'完成后只取得资格，回页交付再修习。',
    lock,cost:'灵魂晶魄 ×'+paid+'（可用 '+c.crystals+'）',danger:paid?'确认消耗 '+paid+' 颗灵魂晶魄，进修「'+stage.words[route]+'」与「'+stage.fire[0]+'」。':undefined,
    apply:x=>{
      pay(paid)
      x.stage=n;x.fire=n;x.lessonSince=Date.now();delete x.credit
      if(n===12||n===13)(x.avatars??=[]).push('')
    }})
  return a
}
