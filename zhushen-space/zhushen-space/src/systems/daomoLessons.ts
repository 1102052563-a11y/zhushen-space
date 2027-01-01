import { daomoReady, type MiefaAction, type MiefaContext, type MiefaState } from './miefa'
import { daomoStoryActions } from './daomoStory'

// 只认旧路线实际付过的两类精研。开页本身、模拟课以及从角色卡读到的同名技能都不作凭据。
export function daomoCredits(s:MiefaState):[number,number] {
  const paid=(name:string)=>s.done.includes('path.'+s.route+'.'+name) && s.learned.includes(name)
  switch(s.route){
    case 'duanhun': return [s.traits['魂核·黑暗']||s.traits['魂核·落雷']||s.traits['旧盘强化·黑暗']||s.traits['旧盘强化·落雷']?1:0, s.traits['魂盘扩容']?10:0]
    case 'jizhi': return [s.done.includes('path.review') && s.learned.includes('拆招复盘')?1:0,
      s.done.some(id=>id.startsWith('path.combine.')) && s.learned.includes('极之影合招')?10:0]
    case 'pokong': return [paid('截阵三步')?1:0,paid('破空止步')?10:0]
    case 'shimo': return [paid('活物锚点')?1:0,paid('界斩')?10:0]
    default:return [0,0]
  }
}
const exclusive=['破空止步','界斩','极之影合招','一息开牢']
export function daomoHeritageConflict(s:MiefaState):string {
  const bound=exclusive.filter(name=>s.traits['任务锁定·'+name])
  if(bound.length)return '请先解除任务锁定 · '+bound.join('、')
  if(s.choice.seal==='封禁'||s.vessel==='half'||s.vessel==='full'||s.form==='致命绽放')return '原有载体或永久改造不可撤销'
  return ''
}
export function daomoLessons(s:MiefaState,c:MiefaContext):MiefaAction[] {
  if(!s.eligible || !s.nodes.includes('A0'))return []
  if(s.route==='daomo')return daomoStoryActions(s,c)
  const gear='武器与魔灵', path='四道择一'
  const done=(id:string)=>s.done.includes(id)
  const choices:MiefaAction[]=[]
  if(!s.nodes.includes('B2')||s.qStage<2||c.tier<2)return []
  if(!done('daomo.trace')){
    return [{group:gear,id:'daomo.trace',title:'检查吞噬残留',desc:'多出来的一口 · 自愿查看上次样本留影。不会再次吞噬或消耗样本。',apply:x=>{
      x.done.push('daomo.trace')
      x.daomo={revealed:false,awake:false}
    }}]
  }
  if(!done('daomo.smoke')){
    const replay=s.traits['关停练习']?'调出初醒时的关停练习。':'先复演关停练习，木靶后的灯一灭，关青钢影转格挡。'
    const trial=replay+'用同一份留影观察狞笑骷髅，从拳大到球大，盆大时亲手停核并封回剩余样本。继续吸取则中止，可重演。'
    return [{group:gear,id:'daomo.smoke',title:'多出来的一口 · 收住余烟',desc:trial,trial,apply:x=>{x.traits['关停练习']=1}}]
  }
  if(!done('try.daomo')||!s.daomo?.revealed){
    const trial='余烟中有空壳、活人和残留三道轮廓。用试演提供的灵影线辨出有脉息的生者，撤回汲取，亲手关核。点错即停，能原地重演。'
    return [{group:gear,id:'try.daomo',title:'无人应答',desc:trial,trial,lock:c.tier<3||s.qStage<3?'三阶完成青钢影第三课后重演':'',
      apply:x=>{x.daomo={revealed:true,awake:false}}}]
  }
  const old=!!s.route
  const sideOnly=(old&&!s.daomoLegacy)||s.vessel==='full'||s.vessel==='half'||s.choice.seal==='封禁'||s.form==='致命绽放'
  const note=sideOnly?'现有定道或永久改造禁止改道。仅供旁修。':'仅作试演，力量不带出。'
  const trial='复演灭法之影·疯狂的一刀。以同一木偶借刃、续刀，第三手及时回鞘。不计实战或刀魔化。'
  choices.push({group:path,id:'daomo.replay',title:'刀痕 · 借刃战例',desc:note+trial,trial,apply:()=>{}})
  if(sideOnly)return choices
  if(!done('daomo.seal')){
    const trial='由原本命武器内的同一份魔灵复演。三格青钢影，两次平稳时各牵引一格，躁动时停手，余一格合封。不复制载体或重置消化。'
    choices.push({group:gear,id:'daomo.seal',title:'封刃 · 留隙试验',desc:trial,trial,apply:()=>{},
      lock:c.tier<4?'四阶开放':s.vessel!=='blade'?'先将魔灵封入本命兵器，暂存者可转封':!s.weapon||!s.nodes.includes('A4')?'先绑定本命兵器并学会至尊锋刃':''})
  }else{
    const lack=['A1','A4','B2','D2','D3'].filter(key=>!s.nodes.includes(key))
    const need=c.tier<5?'五阶开放':s.qStage<4?'先完成青钢影第四课':lack.length?'还需点亮 '+lack.join('、'):
      !done('control')?'先通过三次释放与收束的压制试炼':s.vessel!=='blade'||!c.daomo?.equipped?'需完好的本命主手与刃内魔灵':''
    if(!done('daomo.hear')){
      const trial='敌人已投降，虚影却指向他的咽喉。辨认真正威胁，亲手停刀压住魔灵。失手时从头复演。'
      choices.push({group:path,id:'daomo.hear',title:'听令者',desc:trial,trial,lock:need,apply:()=>{}})
    }else{
      const credits=daomoCredits(s)
      const transfer=c.daomo?.transfer
      const lock=need||daomoHeritageConflict(s)||(!daomoReady(s)?'请复核刀魔试道与封刃记录':old&&(!c.daomo?.finishedWorld||!c.rest)?'先完成一个正式世界，休整时可补选':
        old&&!transfer?'请重新核对原道的投入':transfer?.lock)
      const desc='灭法之影·疯狂。借刃留下永久档案，刀魔化一旦超过70%便失去长期清醒。'+
        (old?(transfer?.desc||'')+' 两页精研分别抵扣 '+credits.join(' / ')+' 碑点，考核须重做。':'定道后点满握刀，再点亮借刃才会影响实战。')
      choices.push({group:path,id:'choose.daomo.',title:old?'补选第五道 · 刀魔':'主修刀魔',lock,desc,
        danger:desc+(old?' 本次补选仅有一次。':' 普通洗点不能改道。')+' 确定亲自走上这一道？',
        apply:x=>{
          if(x.route){
            x.daomo!.from=x.route
            x.daomo!.credits=credits
            x.slots=x.slots.filter(name=>!exclusive.includes(name))
            x.loadout=x.loadout.filter(name=>!exclusive.includes(name))
          }
          x.route='daomo'
          if(x.corruption>70)x.daomo!.crossed=true
        }})
    }
  }
  return [...choices,...daomoStoryActions(s,c)]
}
