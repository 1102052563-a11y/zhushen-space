import { describe, expect, it } from 'vitest'
import { newRoam, roamStage, type RoamRoute, type RoamState } from './roam'
import { actRoamLesson, roamLessonBusy, roamLessonCards, roamLessonContext, type LessonEnv, type LessonTab } from './roamLessons'
import { mineResult } from './roamLessonsMine'
import { ROAM_ROUTES } from './roamCatalog'

const env=(patch:Partial<LessonEnv>={}):LessonEnv=>{
  const e:LessonEnv={world:'mine-A',field:true,hidden:false,stock:36,now:1000,tier:14,ross:false,busy:'',
    eligibleWorlds:()=>0,pay:n=>{e.stock-=n},...patch}
  return e
}
function student():RoamState{
  return {...newRoam(),enrolled:true,eligible:true,nodes:['A0','B3','B4','C3','D3','E3','F1','F3','G1']}
}
function trained(route:RoamRoute='trace'){
  const s=student()
  s.route=route
  s.nodes.push(route+'.E',route+'.F',route+'.G')
  return s
}
const school=(s:RoamState,e:LessonEnv,tab:LessonTab)=>(id:string)=>actRoamLesson(s,e,tab,id,e.world)
function payPage(s:RoamState,e:LessonEnv){
  const pay=roamLessonCards(s,e,'手记').flatMap(c=>c.actions).find(a=>a.id.startsWith('pay.'))
  if(!pay)throw Error('不可进修')
  school(s,e,'手记')(pay.id)
  return pay.id
}

describe('漫游猎人 · 井灯班',()=>{
  it('未启用、未初醒均不可写档。只读预览不创建进度',()=>{
    for(const s of [newRoam(),{...student(),nodes:[]}]){
      const e=env()
      for(const tab of ['师承','矿井','手记'] as const){
        expect(roamLessonCards(s,e,tab).flatMap(c=>c.actions)).toEqual([])
        expect(()=>school(s,e,tab)('second.track')).toThrow()
      }
      expect(s.lessons).toBeUndefined()
      expect(roamLessonContext(s)).toBe('')
    }
  })
  it('低阶四试修无剧透，选两项不自动分道。重复练习不叠加，试修不能跳课',()=>{
    const s=student(),e=env({hidden:true,tier:3}),act=school(s,e,'师承')
    expect(()=>act('trial.dive.a')).toThrow()
    act('second.mud')
    expect(s.done).toEqual([])
    act('second.porter')
    expect(JSON.stringify(roamLessonCards(s,e,'师承'))).not.toMatch(/深渊|罗斯|元素|魔镰/)
    act('trial.snare.b')
    expect(s.done).not.toContain('trial.snare')
    act('trial.snare.a')
    act('trial.snare.a')
    act('trial.dive.a')
    expect(s.done.filter(x=>x.startsWith('trial.'))).toHaveLength(2)
    expect(s.route).toBeUndefined()
    expect(()=>act('fourth.a')).toThrow()
  })
  for(const {id} of ROAM_ROUTES)it(id+' 逐阶实绩与矿井终考',()=>{
    const s=student(),e=env(),act=school(s,e,'师承'),mine=school(s,e,'矿井')
    act('second.track')
    act('trial.trace.a')
    act('trial.snare.a')
    s.route=id
    s.evidence=['interrupt','dual','decoy']
    expect(()=>act(id+'.entry.a')).toThrow()
    act('fourth.proof')
    act('wells.proof')
    act(id+'.entry.a')
    expect(()=>act('shears.proof')).toThrow()
    s.nodes.push(id+'.E')
    act('shears.proof')
    act(id+'.mid.a')
    s.nodes.push(id+'.F')
    expect(()=>mine('mine.field')).toThrow()
    mine('mine.exam')
    mine('mine.boots')
    expect(()=>mine('mine.boots')).toThrow()
    mine('mine.still')
    expect(()=>mine('mine.pump')).toThrow()
    mine('mine.alarm')
    mine('mine.pump')
    expect(()=>mine('mine.'+id)).toThrow()
    mine('mine.stop')
    expect(s.done).toEqual(expect.arrayContaining([id+'.entry',id+'.mid',id+'.final']))
    expect(s.lessons?.receipts).toBeUndefined()
    s.nodes.push(id+'.G')
    mine('mine.replay')
    mine('mine.side')
    mine('mine.'+id)
    expect(s.lessons?.receipts).toBeUndefined()
    expect(s.evidence).toHaveLength(3)
    e.busy='交阵中'
    expect(()=>mine('mine.field')).toThrow()
    e.busy=''
    mine('mine.field')
    expect(roamLessonBusy(s)).toBeTruthy()
    expect(()=>act('second.porter')).toThrow()
    mine('mine.still')
    mine('mine.boots')
    mine('mine.alarm')
    mine(id==='dive'?'mine.pump':'mine.side')
    mine('mine.'+id)
    expect(roamLessonBusy(s)).toBe('')
    expect(s.lessons?.receipts?.[0].saved).toBe(true)
    expect(()=>mine('mine.field')).toThrow()
    mine('mine.follow.0')
    expect(s.lessons?.receipts?.[0].after).toBeTruthy()
    expect(()=>mine('mine.follow.0')).toThrow()
    expect(roamLessonContext(s,e.world,false)).toContain('第十三道脚印')
    expect(roamLessonContext(s,'elsewhere',false)).not.toContain('第十三道脚印')
  })
  it('来源不明时禁终极，交班保留后果。换世界不能续打',()=>{
    const s=trained(),e=env(),mine=school(s,e,'矿井')
    for(const key of ['field','water','boots','pump'])mine('mine.'+key)
    expect(()=>mine('mine.trace')).toThrow()
    mine('mine.handover')
    expect(s.lessons?.receipts?.[0].saved).toBe(false)
    e.world='B'
    mine('mine.field')
    e.world='C'
    expect(()=>mine('mine.boots')).toThrow()
    mine('mine.leave')
    expect(s.lessons?.receipts?.map(r=>r.world)).toEqual(['mine-A','B'])
  })
  it('人、车、源和泵房分开结算，停泵之后不能保本班产量',()=>{
    expect(mineResult('A','pump','trace')).toMatchObject({saved:false,source:true,cart:false,pump:'停机'})
    expect(mineResult('A','side','strike')).toMatchObject({saved:true,source:false,cart:false,pump:'进水'})
    expect(mineResult('A','side','snare')).toMatchObject({saved:true,source:false,cart:true,pump:'进水'})
    expect(mineResult('A','pump','dive')).toMatchObject({saved:true,pump:'停机'})
    expect(mineResult('A','side','balance')).toMatchObject({saved:true,pump:'运转'})
    expect(mineResult('A','pump','balance')).toMatchObject({saved:false,pump:'停机'})
    expect(mineResult('A','side','stop')).toMatchObject({saved:true,pump:'停机',cart:false})
  })
  it('罗斯不在场用回执，师承只能按当前环境登记',()=>{
    const s=student(),e=env(),act=school(s,e,'师承')
    expect(()=>act('ross.live.a')).toThrow()
    act('ross.note.a')
    expect(roamLessonContext(s,e.world,false)).toContain('回执')
    expect(roamLessonContext(s,e.world,true)).not.toContain('罗斯')
    e.ross=true
    expect(()=>act('ross.note.a')).toThrow()
    act('ross.live.a')
    expect(s.done).toContain('ross.live')
  })
})

describe('漫游手记',()=>{
  it('七页逐阶复训，四道独修，晶魄总支出 36 颗，换道不重复缴课费',()=>{
    const s=trained(),e=env(),act=school(s,e,'手记')
    expect(()=>act('notes.14.a')).toThrow()
    for(const {id} of ROAM_ROUTES){
      s.route=id
      s.nodes=trained(id).nodes
      expect(roamStage(s)).toBe(7)
      for(let n=8;n<=14;n++){
        if(id==='trace')act('notes.'+n+'.a')
        expect(()=>payPage(s,e)).toThrow()
        act(id+'.'+n+'.drill.a')
        const key=payPage(s,e)
        expect(()=>act(key)).toThrow()
        expect(roamStage(s)).toBe(n)
      }
      expect(e.stock).toBe(0)
    }
  })
  it('高阶实绩可抵共通课，不能越级、跳过本路题或在库存变化后直接缴付',()=>{
    const s=trained(),e=env({tier:7}),act=school(s,e,'手记')
    s.evidence=['missThenProof','source']
    expect(()=>act('notes.8.proof')).toThrow()
    e.tier=9
    act('notes.8.proof')
    act('trace.8.drill.a')
    payPage(s,e)
    act('notes.9.proof')
    act('trace.9.drill.a')
    const key=roamLessonCards(s,e,'手记').flatMap(c=>c.actions).find(a=>a.id.startsWith('pay.'))!.id
    e.stock=0
    expect(()=>act(key)).toThrow()
    expect(roamStage(s)).toBe(8)
    expect(()=>act('supplement.9.a')).toThrow()
    e.eligibleWorlds=()=>2
    act('supplement.9.a')
    expect(()=>act('supplement.9.a')).toThrow()
    payPage(s,e)
    expect(e.stock).toBe(0)
    expect(s.lessons?.paid?.[9]).toMatchObject({amount:0,credit:2})
  })
})
