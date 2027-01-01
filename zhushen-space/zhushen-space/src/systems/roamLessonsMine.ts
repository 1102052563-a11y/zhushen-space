import { hasRoam, roamEvidence, type RoamRoute, type RoamState } from './roam'
import type { RoamLessonsState, LessonCard, LessonEnv, LessonAction } from './roamLessons'

type Clue='boots'|'still'|'water'
type Move=RoamRoute|'stop'|'strike'|'handover'
type Crew='side'|'pump'
export type MineRun={
  mode:'exam'|'field'|'replay'
  route:RoamRoute
  world:string
  place?:string
  seen:Clue[]
  early?:boolean
  warned?:boolean
  crew?:Crew
}
export type MineReport={
  world:string
  place?:string
  early?:boolean
  move:Move
  crew:Crew
  saved:boolean
  pump:'停机'|'进水'|'运转'
  cart:boolean
  source:boolean
  report:string
  after?:string
}

const clues:Record<Clue,[string,string]>={
  boots:['比对靴底','十二双靴底都有鞋钉，多出的那道印痕没有。'],
  still:['让全队停步','十二个人都停住了，第十三道脚印仍在往前。'],
  water:['查低处水痕','积水逆坡流向泵房。下一股暗流就要到了。'],
}
const moves: Record<Move,[string,string]>={
  trace:['旧事重演 · 射源','回生口受创 145，普通再生中断一次。井图上的源迹露了出来。'],
  strike:['旧事重演 · 射首影','首影受创 235，追击暂缓。回生口仍在。'],
  snare:['空出一道门 · 护车','双线同时收紧，首影受创 155，伴影受创 85。车夫把证物送出了井口。'],
  dive:['把人带回来 · 拉人','回程锚收紧，首影受创 135，落井者抓住了你的手。'],
  balance:['静潮一息 · 保泵','用空槽承接这一股脉冲，偏差 −2 → −1。'],
  stop:['人工停泵，舍车拉人','矿车滑入积水，借车上的绳子把人拉回来了。'],
  handover:['交班，带其余人撤出','你拉起隔离绳，把现场情况交给下一班。'],
}
const setup:Record<RoamRoute,string>={
  trace:'已布识源锚。可在追击者与回生口中选一处。',
  snare:'已布两道有效诱线，车夫在射程外。',
  dive:'回程锚完好，尚有一次救援窗口。',
  balance:'测潮锚就位，承接槽已清空。',
}
export function mineResult(world:string,crew:Crew,move:Move):MineReport {
  const saved=crew==='side'||move==='dive'||move==='stop'
  const pump=crew==='pump'||move==='stop'?'停机':move==='balance'?'运转':'进水'
  const cart=move==='snare',source=move==='trace'
  const report=[moves[move][1],saved?'十二人平安。':'一人失联，待搜救。',cart?'证物已送达。':'证物车遗失。',
    source?'源迹入档。':'回生口未断。',pump==='运转'?'泵房保住了本班产量。':pump==='停机'?'设备完好，待复工。':'泵房进水，须先排险。'].join('')
  return {world,crew,move,saved,pump,cart,source,report}
}

function followup(r:MineReport):LessonCard {
  const paths:[string,string][]=[]
  if(!r.saved)paths.push(['组织搜救','井灯班在旧井口发现绳结。失联者尚未找到，搜救队将沿旧井继续追查。'])
  else {
    if(r.early)paths.push(['核对先手拓下的印章','印上的号与盐库的交班簿吻合。保住的只有这张拓片，车上原件仍然遗失。'])
    if(r.source)paths.push(['追查井图买家','纸背有一枚倒印的章，买家来自城南测绘所。下一班可以去查交割单。'])
    if(r.cart)paths.push(['护送证物出庭','车夫交出了没泡湿的账簿。审理员答应重审队尾矿工的证词。'])
    if(r.move==='dive')paths.push(['请生还者作证','侧井的矿工指出旧闸上刻着足印，听证会将派人检查旧闸。'])
    if(r.pump==='运转')paths.push(['与班长追查上游','上游的浮标还在向井下漂。班长在地图上圈出了倒灌口。'])
    else paths.push(r.pump==='进水'?['接下排险单','工人封住了进水口。泵房等待检修，停工损失仍在。']:['安排复工检查','值班长清点了十二盏井灯，留下次日试机的交接单。'])
  }
  return {title:'井灯班回执',body:r.report,hint:r.after||'选一件事亲自跟进，其余情况写入交接簿。',
    actions:r.after?[]:paths.map(([label,msg],i)=>({id:'mine.follow.'+i,label,run:()=>{r.after=msg;return msg}}))}
}

export function mineCards(s:RoamState,l:RoamLessonsState,e:LessonEnv):LessonCard[] {
  const route=s.route,m=l.mine
  const ready=!!route&&e.tier>=7&&hasRoam(s,route+'.F')&&hasRoam(s,'G1')
  const mastered=ready&&hasRoam(s,route+'.G')
  const receipt=l.receipts?.find(r=>r.world===e.world)
  const actions:LessonAction[]=[]
  const title='七阶 · 第十三道脚印'
  if(!m){
    const cards:LessonCard[]=[]
    if(receipt) cards.push(followup(receipt))
    const start=(mode:MineRun['mode'],label:string)=>{
      if(!route)return
      actions.push({id:'mine.'+mode,label,confirm:mode==='field'?'本世界只能结算一次。中途交班也会留下记录，确定进井？':undefined,
        run:()=>{
          l.mine={mode,route,world:e.world,place:e.place,seen:mode==='replay'?['boots','still']:[],warned:mode==='replay'}
          return mode==='field'?'正式受托，井灯班等待指令。':mode==='replay'?'沙盘已还原上一轮的合法确证与准备。':'终考开始，教场只准使用普通手段。'
        }})
    }
    if(ready&&route)start('exam',s.done.includes(route+'.final')?'重演普通终考':'进入终考 · 无需终极')
    if(mastered){
      start('replay','固定战况 · 复盘终极')
      if(e.field&&!receipt&&!e.busy)start('field','接受本世界正式委托')
    }
    const hint=!ready?'七阶，学会验源与主道反制技后开放。':!mastered?'通过终考后，在星图点亮本路终极，解锁复盘和正式委托。':
      receipt?'本世界已结算。可反复在沙盘练习。':!e.field?'进入有记录的七阶或更高阶任务世界后可接受正式委托。':e.busy||'只有正式委托会改变本世界。'
    cards.push({title,body:'井灯班在泥地里数出了十三道脚印。十二名矿工都在，谁多走了一步？',hint,actions})
    const history=l.receipts?.filter(r=>r.world!==e.world).slice(-3).reverse()??[]
    for(const r of history)cards.push({title:'往期回执 · '+(r.place||'旧矿井'),body:r.report,hint:r.after,done:true,actions:[]})
    return cards
  }
  const field=m.mode==='field'
  const label=field?'正式委托':m.mode==='exam'?'普通终考':'终极复盘'
  const invalid=!ready||m.route!==route||(m.mode!=='exam'&&!mastered)||(field&&(m.world!==e.world||!e.field||!!receipt))
  const cluesFound=m.seen.includes('boots')&&m.seen.includes('still')
  const alarm=m.seen.includes('water')||m.warned
  const finish=(move:Move)=>{
    const report=mineResult(m.world,m.crew||'pump',move)
    report.place=m.place
    if(m.early){
      report.early=true
      report.report+='印章拓片保住了。'
    }
    delete l.mine
    if(field){
      if(l.receipts?.some(r=>r.world===m.world))throw Error('这次委托已经交过班。')
      ;(l.receipts??=[]).push(report)
      if(report.source)roamEvidence(s,'mine.source')
      if(report.cart)roamEvidence(s,'mine.cart')
      if(report.pump==='运转')roamEvidence(s,'mine.pump')
      if(report.move==='dive')roamEvidence(s,'mine.witness')
      return '井灯班结案 · '+report.report
    }
    if(m.mode==='exam'&&!s.done.includes(m.route+'.final'))s.done.push(m.route+'.final')
    return (m.mode==='exam'?'终考通过，可去星图学终极。':'沙盘复盘，不改世界。')+report.report
  }
  const quit:LessonAction={id:'mine.leave',label:field?'中止并交给下一班':'退出沙盘',
    confirm:field?'按已派出的救援班结算。未派班时由值班长保住设备，一人失联。本世界不能重接。':undefined,
    run:()=>{if(field)return finish('handover');delete l.mine;return '沙盘已归零。'}}
  if(invalid)return [{title,body:'现场或主道已变，只能交接旧案或退出沙盘。',actions:[quit]}]
  const summarize=m.seen.map(key=>clues[key][1]).join('')+(m.warned?'警铃已报泵房将受冲击。':'')+(m.early?'车上的印章已拓下。':'')
  let body:string
  if(m.seen.length<2){
    body='第一幕 · 十二盏灯。车夫要求处理队尾那人，他却说自己踩的是弟弟的脚印。还够查 '+(2-m.seen.length)+' 处。'
    for(const id of ['boots','still','water'] as const){
      if(!m.seen.includes(id))actions.push({id:'mine.'+id,label:clues[id][0],run:()=>{m.seen.push(id);return clues[id][1]}})
    }
  }else if(!alarm){
    body='两份独立证据都指向回声。低处的水声越来越响。'
    actions.push({id:'mine.alarm',label:'让出先手，听警铃',run:()=>{m.warned=true;return '泵房告急。等警铃响完，首影已经动手。'}})
  }else if(!m.crew){
    body='第二幕 · 只剩一手。首影拖走一名矿工，伴影扑向证物车。救援班只有一队。'+(cluesFound?'回生口已核实。':'来源未核实，不能动用终极。')
    if(m.seen.includes('water')&&!m.early&&hasRoam(s,'B4')){
      actions.push({id:'mine.copy',label:'抢在暗流前拓下车上的印章',run:()=>{
        m.early=true
        return '你从低处的水痕预知了暗流，抢先拓下印章。拓片无法代替井图原件。'
      }})
    }
    for(const crew of ['side','pump'] as const)actions.push({id:'mine.'+crew,label:crew==='side'?'派往侧井救人':'派往泵房停机',run:()=>{
      m.crew=crew
      return crew==='side'?'救援班守住侧井，泵房交给你了。':'泵机将停，落井者仍在求救。'
    }})
  }else{
    body='第三幕 · 有人必须留下。'+(m.crew==='side'?'救援班去了侧井。':'救援班去了泵房。')
    const add=(move:Move)=>actions.push({id:'mine.'+move,label:moves[move][0],
      confirm:field?'本次结算会改变井灯班和矿井的后续，确定出手？':undefined,run:()=>finish(move)})
    if(m.mode!=='exam'&&cluesFound&&mastered){
      body+='上一轮的同源确证仍有效，首影再次拖拽。法力 83，标准直击 100。'+setup[m.route]
      add(m.route)
      if(m.route==='trace')add('strike')
    }
    add('stop')
    add('handover')
  }
  if(!field||!m.crew)actions.push(quit)
  return [{title:label+' · 第十三道脚印',body,hint:summarize,actions}]
}
