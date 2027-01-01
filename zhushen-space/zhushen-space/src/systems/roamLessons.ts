import { hasRoam, roamStage, roamTrials, type RoamState } from './roam'
import { ROAM_ROUTES, ROAM_STAGES } from './roamCatalog'
import { branches, marginalia, practice, type Drill } from './roamLessonsCases'
import { mineCards, type MineReport, type MineRun } from './roamLessonsMine'

export type LessonTab='师承'|'手记'|'矿井'
export interface RoamLessonsState {
  paid?:Record<number,{amount:number,credit:number,at:number}>
  credit?:Record<number,number>
  proof?:Record<number,string>
  mine?:MineRun
  receipts?:MineReport[]
  car?:'porter'|'track'
  firstLesson?:string
  feedback?:{tab:LessonTab,message:string}
}
export interface LessonEnv {
  tier:number
  hidden:boolean
  busy:string
  world:string
  place?:string
  field:boolean
  ross:boolean
  witness?:string
  stock:number
  now:number
  eligibleWorlds:(tier:number,since:number)=>number
  pay:(count:number)=>void
}
export type LessonAction={id:string,label:string,confirm?:string,run:()=>string}
export type LessonCard={title:string,body:string,hint?:string,done?:boolean,actions:LessonAction[]}
const record=(s:RoamState,key:string)=>{if(!s.done.includes(key))s.done.push(key)}
const routeName=(index:number,hidden:boolean)=>index===2&&hidden?'潜行者':ROAM_ROUTES[index].name
const note=(title:string,body:string,hint?:string):LessonCard=>({title,body,hint,actions:[]})
const evidence:Record<number,[string,string]>={
  4:['interrupt','拆势打断'],5:['dual','双源合形'],6:['decoy','识破诱饵'],
  8:['missThenProof','落空后重新押中'],9:['source','验源'],10:['whiteWell','白沙井往返'],
  11:['regen','阻断回生'],12:['onlyBuyer','深底寻物'],13:['relay','三席交棒'],14:['returnHandover','回访交接'],
}

function drill(s:RoamState,key:string,title:string,d:Drill,complete?:(proof:string)=>void):LessonCard {
  const [scene,pass,retry,feedback]=d, done=s.done.includes(key)
  const answer=(correct:boolean):LessonAction=>({
    id:key+(correct?'.a':'.b'),label:correct?pass:retry,
    run:()=>{
      if(!correct)return '再试一次。'+feedback
      if(!done){
        record(s,key)
        complete?.('教场复训')
      }
      return title+(done?' · 复训完成。':' · 已通过。')+feedback
    }})
  const actions=[answer(true),answer(false)]
  if((key.length+scene.length)%2)actions.reverse()
  return {title,body:scene,actions,hint:done?'随时可复训，不重复授课或发放奖励。':undefined,done}
}

function common(s:RoamState,l:RoamLessonsState,n:number,key:string,title:string):LessonCard {
  const [proof,text]=evidence[n]
  const mark=(origin:string)=>{(l.proof??={})[n]=origin}
  const card=drill(s,key,title,practice[n],mark)
  if(card.done)return card
  if(s.evidence.includes(proof)){
    card.actions.unshift({id:key+'.proof',label:'提交实绩 · '+text,run:()=>{
      record(s,key)
      mark(text)
      return title+' · 已核对「'+text+'」记录。'
    }})
  }else card.hint='可以提交「'+text+'」记录，也可完成这次教场复训。'
  if(n===4||n===6)card.actions.push({id:key+'.exit',label:'放弃追击，带同伴撤走',run:()=>{
    record(s,key)
    mark('主动止损')
    return '交出一份主动止损记录。同伴平安，放弃本次取证。'
  }})
  return card
}

function teachers(s:RoamState,l:RoamLessonsState,e:LessonEnv):LessonCard[]{
  const cards:LessonCard[]=[],route=s.route
  if(e.tier>=2&&(hasRoam(s,'B3')||hasRoam(s,'B4'))){
    const pass=(via:'track'|'porter')=>{
      l.car??=via
      record(s,'second')
      return via==='porter'?'搬运工带你找到交班的后门。交班人愿作证。':'盐库墙角的车辙突然变浅，拓下了可复验的卸货痕迹。'
    }
    const actions:LessonAction[]=[]
    if(hasRoam(s,'B4'))actions.push({id:'second.track',label:'拓下盐库墙角的浅车辙',run:()=>pass('track')})
    if(hasRoam(s,'B3'))actions.push({id:'second.porter',label:'护送肩上有盐印的搬运工换岗',run:()=>pass('porter')})
    actions.push({id:'second.mud',label:'只凭泥色扣人',run:()=>'两车都从盐滩来，这份证据分不出谁卸了货。再试一次。'})
    cards.push({title:'二阶 · 轻了的车',body:'两车带着同样的泥，只有一辆在盐库拐角忽然轻了。一个人拍打着肩头的盐粒，正要离开。',actions,done:!!l.car})
  }else cards.push(note('二阶 · 轻了的车','在星图学习拓痕或护送线后，到井灯班报到。'))

  if(!l.car||!hasRoam(s,'C3')||e.tier<3){
    cards.push(note('三阶 · 空猎场','完成《轻了的车》，并在三阶学会两处落脚。四件练习器物都能借用。'))
  }else{
    ROAM_ROUTES.forEach(({id},i)=>{
      const trial=drill(s,'trial.'+id,'试修 · '+routeName(i,e.hidden),branches[id][3])
      trial.hint='教场借用，交卷时归还。完成两项才可在五阶选择主道。'
      cards.push(trial)
    })
    if(roamTrials(s)>=2&&e.tier>=4&&hasRoam(s,'D3')){
      cards.push(common(s,l,4,'fourth','四阶 · 第三次是假动作'))
      if(s.done.includes('fourth')){
        if(e.tier>=5&&hasRoam(s,'E3')){
          cards.push(common(s,l,5,'wells','五阶 · 两口井'))
          if(s.done.includes('wells')){
            if(!route)cards.push(note('分道入门','在师承页选择主道后，回来提交入门课。'))
            else{
              const idx=ROAM_ROUTES.findIndex(r=>r.id===route),name=routeName(idx,e.hidden)
              cards.push(drill(s,route+'.entry',name+' · 入门',branches[route][5]))
              if(s.done.includes(route+'.entry')){
                if(e.tier>=6&&hasRoam(s,route+'.E')&&hasRoam(s,'F3')){
                  cards.push(common(s,l,6,'shears','六阶 · 剪绳人'))
                  if(s.done.includes('shears')){
                    cards.push(drill(s,route+'.mid',name+' · 反制',branches[route][6]))
                    if(s.done.includes(route+'.mid')){
                      cards.push(note('七阶 · 第十三道脚印',s.done.includes(route+'.final')
                        ?'终考已过。在星图点亮本路终极后可复盘，并在手记继续进修。'
                        :'点亮反制技及验源后，到「矿井」参加普通终考。'))
                    }
                  }
                }else cards.push(note('六阶 · 剪绳人','在星图点亮本路第一式、识饵与返绳后，再来上课。'))
              }
            }
          }
        }else cards.push(note('五阶 · 两口井','学习因果武器·合形后，来辨认双源。'))
      }
    }else cards.push(note('四阶 · 第三次是假动作','完成两种试修并学会拆势，再来应对追兵。'))
  }
  const mentor=cards.filter(c=>c.done)
  const open=cards.filter(c=>!c.done)
  const footnotes=marginalia.slice(0,Math.min(e.tier,3)).map((d,i)=>drill(s,'margin.'+i,
    '老漫游猎人批注 · '+['伪装','止损','辨证'][i],d))
  if(!e.hidden&&e.tier>=8){
    const name=e.ross?'罗斯当面授课':'罗斯的委托回执'
    const key=e.ross?'ross.live':'ross.note'
    footnotes.push(drill(s,key,name,
      ['原样只有一件。买家只肯在满载时付钱，接应人已经在催了。','先约定空潜费用和返还原样，再核对收绳信号','先出发，回来再谈价',
        '两下绳响就得回来。别把自己的归路和买家的赌注拴在一起。'],()=>{if(e.ross||!l.firstLesson)l.firstLesson=name}))
  }
  if(e.witness&&e.tier>=5&&!e.hidden){
    footnotes.push(drill(s,'witness.'+e.witness,e.witness+' · 见证课',
      ['同伴识破了你的伪装，守卫还在等口令。','请同伴作证，改走交接通道','借走同伴的传承冒充同门','同行者能为亲眼见过的事作证，不能代授传承。']))
  }
  return [...open,...footnotes,...mentor]
}

function handbooks(s:RoamState,l:RoamLessonsState,e:LessonEnv):LessonCard[]{
  const route=s.route
  if(!route||!hasRoam(s,route+'.G')||roamStage(s)<7)
    return [note('漫游手记','七阶终考通过并点亮当前主道终极后，从八阶开始逐页进修。','换道保留笔记和已缴课费。只有当前主道的课程生效。')]
  const idx=ROAM_ROUTES.findIndex(r=>r.id===route)
  const n=roamStage(s)+1
  const cards:LessonCard[]=[]
  if(n>14)cards.push(note('归途公证','十四阶手记已经写完。新的一页留给你要接回来的人。'))
  else {
    const row=ROAM_STAGES[n-1]
    if(e.tier<n||e.hidden){
      cards.push(note('下一页 · '+row.tier,e.hidden?'现场条件尚未开放，先用井灯班教场复训。':'达到'+row.tier+'后，可进修下一页。'))
    }else{
      const commonKey='notes.'+n,routeKey=route+'.'+n,drillKey=routeKey+'.drill'
      const way=row.ways[idx],title=row.tier+' · '+row.common+' / '+way.split('。')[0]
      cards.push(note(title,row.quest+' '+way,row.note))
      if(!s.done.includes(commonKey))cards.push(common(s,l,n,commonKey,'井灯班 · 共通课'))
      else if(!s.done.includes(drillKey))
        cards.push(drill(s,drillKey,'本路应用 · '+routeName(idx,false),branches[route][n]))
      else {
        const paid=l.paid?.[n], credit=l.credit?.[n]??0
        const cost=paid?0:Math.max(0,row.fee-credit)
        const actions:LessonAction[]=[]
        let hint='换道免重复缴费。'
        if(e.stock>=cost){
          const confirm='修习「'+row.common+'」与「'+way.split('。')[0]+'」，本次消耗 '+cost+' 颗灵魂晶魄。'
          actions.push({id:['pay',route,n,cost,e.stock].join('.'),label:'确认进修 · '+cost+' 颗',confirm,run:()=>{
            if(cost>0)e.pay(cost)
            ;(l.paid??={})[n]??={amount:cost,credit,at:e.now}
            record(s,routeKey)
            return title+' · 已写入手记，实付 '+cost+' 颗灵魂晶魄。'
          }})
          if(!paid)hint='只消耗背包中可用的灵魂晶魄，换道后重学本页不重复缴费。'
        }else {
          const since=l.paid?.[n-1]?.at??e.now
          const count=e.eligibleWorlds(n,since)
          hint=credit?'本页已使用补修抵扣，仍差 '+(cost-e.stock)+' 颗。':
            '上页结课后连续完成两个达标世界可补修，限本页抵扣最多两颗。当前 '+Math.min(count,2)+' / 2。'
          if(!credit&&count>=2){
            const amount=Math.min(2,cost-e.stock)
            cards.push(drill(s,'supplement.'+n,'补修 · 补交值班簿',
              ['后班拿到的是昨天的警报。上游并未复测，有人要按旧记录给全村撤离。','亲自复查水位，签名并注明失效时刻','照抄昨天的结论','复测表已归档。本课抵扣 '+amount+' 颗，不能折现。'],
              ()=>{(l.credit??={})[n]=amount}))
          }
        }
        cards.push({title:'结课确认 · '+(l.proof?.[n]??'共通课已通过'),body:'原价 '+row.fee+' 颗 · '+(paid?'已缴':'补修抵扣 '+credit)+' · 应付 '+cost+' · 背包可用 '+e.stock+' 颗灵魂晶魄',hint,actions})
      }
    }
  }
  const courses=ROAM_STAGES.slice(7).flatMap((row,i)=>{
    const learned=ROAM_ROUTES.map((r,j)=>s.done.includes(r.id+'.'+(i+8))?row.ways[j].split('。')[0]:'').filter(Boolean)
    if(!learned.length||e.hidden)return []
    const fee=l.paid?.[i+8]
    return [{title:row.tier+' · '+row.common,body:row.note+' '+(s.done.includes(route+'.'+(i+8))?row.ways[idx]:''),
      hint:'已修 '+learned.join('、')+' · '+(l.proof?.[i+8]??'已验课')+' · 实付 '+(fee?.amount??0)+' 颗 · 抵扣 '+(fee?.credit??0)+' 颗',done:true,actions:[]}]
  })
  return [...cards,...courses.reverse()]
}

function cards(s:RoamState,l:RoamLessonsState,e:LessonEnv,tab:LessonTab):LessonCard[]{
  if(!hasRoam(s,'A0'))return [note('尚未初醒','请先在技能树免费点亮「踏线」，成为漫游猎人。')]
  if(tab==='矿井'){
    if(e.busy&&!l.mine)return [note('井灯班等待交班',e.busy)]
    return mineCards(s,l,e)
  }
  if(roamLessonBusy(s)||e.busy)return [note('课堂暂停','请先完成正在进行的委托或交班。')]
  return tab==='师承'?teachers(s,l,e):handbooks(s,l,e)
}
export function roamLessonCards(s:RoamState,e:LessonEnv,tab:LessonTab){
  return cards(s,s.lessons??{},e,tab).map(c=>({...c,actions:c.actions.map(({id,label,confirm})=>({id,label,confirm}))}))
}
// 重新核对当前账户、地点和课程。调用方在 roamRun 事务中重建环境，禁止直接复用渲染时的闭包。
export function actRoamLesson(s:RoamState,e:LessonEnv,tab:LessonTab,id:string,world:string):string {
  if(world!==e.world)throw Error('所在地已经改变，请重新打开课程。')
  const l=s.lessons??{}
  const option=cards(s,l,e,tab).flatMap(c=>c.actions).find(a=>a.id===id)
  if(!option)throw Error('课程、库存或现场条件已变，请重新核对。')
  const message=option.run()
  l.feedback={tab,message}
  s.lessons=l
  return message
}
export function roamLessonBusy(s:RoamState){
  return s.lessons?.mine?.mode==='field'?'请先在矿井完成《第十三道脚印》或交班。':''
}
export function roamLessonContext(s:RoamState,world?:string,hidden=true){
  if(!hasRoam(s,'A0')||!s.lessons)return ''
  const l=s.lessons,m=l.mine,r=l.receipts?.find(item=>item.world===world)
  const facts=[
    l.car?'柳绳与井灯班教场《轻了的车》已交'+(l.car==='track'?'车辙拓痕':'搬运工证词')+'。':'',
    s.done.includes('margin.2')?'读过老猎人的无署名辨证批注。':'',
    l.proof?.[6]==='主动止损'?'剪绳人课中舍证物保住同伴，未截获诱饵。':'',
    !hidden&&l.firstLesson?'学过'+l.firstLesson+'，空潜须归还原样。':'',
    !hidden&&s.done.some(k=>k.startsWith('witness.'))?'见证课只认可亲眼所见，不能借走其他传承。':'',
    !hidden&&s.stage>=8&&l.proof?.[s.stage]?'当前手记验课依据为'+l.proof[s.stage]+'。':'',
    m?.mode==='field'&&m.world===world?'井灯班正式委托中。已查 '+m.seen.length+' 处，'+(m.crew?m.crew==='side'?'班组救侧井。':'班组去停泵。':'尚未派班。')+'结算等玩家在矿井选择。':'',
    r?'本世界《第十三道脚印》已结算。'+r.report+(r.after||'等待玩家选定后续。')+'不可重复发奖。':''
  ]
  return facts.filter(Boolean).join('')
}
