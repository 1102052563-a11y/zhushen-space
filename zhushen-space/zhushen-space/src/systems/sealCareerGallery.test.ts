import {afterEach,beforeEach,expect,it} from 'vitest'
import {useItems} from '../store/itemStore'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useCraft} from '../store/craftStore'
import {usePlayer} from '../store/playerStore'
import {useWorldRecord} from '../store/worldRecordStore'
import {SEAL_PROF,useSubProfTree} from '../store/subProfTreeStore'
import {enrollSeal,sealBase,sealState,sealTransaction} from './seal'
import {commitSealWork,quoteSealWork,type SealOrder} from './sealWork'
import {sealRequirements} from './sealWorkParts'
import {galleryOptions,galleryReport} from './sealCareerGallery'
import {sealCareerAct,studyVisit,VISIT} from './sealCareer'

const reset=[useSubProfTree,useCharacters,useItems,useCombat,useCraft,usePlayer,useWorldRecord].map(store=>{
  const init=store.getState()
  return ()=>store.setState(init as never,true)
})
beforeEach(()=>{
  useSubProfTree.setState({progress:{}})
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useItems.setState({items:[],recentlyDeleted:[],currency:{乐园币:90000,灵魂钱币:0,技能点:0,黄金技能点:0},panelEvents:[]})
})
afterEach(()=>reset.forEach(fn=>fn()))
const bag=()=>useItems.getState()
const devices=()=>bag().items.filter(i=>i.seal)
const state=()=>sealState()!
const order=(o:SealOrder)=>commitSealWork(quoteSealWork(o))

const buy=(...components:string[])=>order({action:'buy',components})
function teach(...names:string[]){
  enrollSeal()
  useSubProfTree.getState().addSubProfMastery('B1',SEAL_PROF,400)
  sealTransaction('验收',s=>{
    s.masters=['a','b','c']
    s.exams=Array.from({length:10},(_,i)=>i)
    for(const p of names){
      s.known.push(p);s.learned[p]=70;s.learned[p.slice(0,2)]=70
      for(let i=1;i<Number(p[1]);i++)s.learned[p[0]+i]=70
    }
    return '已通过工会试作'
  })
}
function make(plan:string,box:SealOrder['box']='bronze',layers=2,medium:SealOrder['medium']='fibre'){
  buy(...sealRequirements(sealBase(plan)!,layers))
  order({action:'make',plan,box,layers,medium})
}

it('错钥回廊逐项比对实物，错误目标、旧单、重复交验均不扣料，宗师作品留见证',()=>{
 const ids=['a1b','b1','b1b','b2','b2b','b4','b4b','b5b','c1b','c3b','c5b']
 teach(...ids)
 for(const plan of ids){
  make(plan)
  buy('印材','印材')
  const item=devices().find(i=>i.seal!.plan===plan)!
  order({action:'load',device:item.id})
  const row=galleryOptions(state()).find(x=>x.id===item.id)!
  const request={type:'gallery' as const,id:row.id,version:row.version,target:row.site.target}
  expect(()=>sealCareerAct(state().revision,{...request,target:row.site.refused})).toThrow('未消耗')
  expect(()=>sealCareerAct(state().revision,{...request,version:'stale'})).toThrow()
  expect(devices().find(i=>i.id===row.id)!.seal!.charges).toBe(2)
  expect(sealCareerAct(state().revision,request)).toContain(row.site.result)
  const d=devices().find(i=>i.id===row.id)!.seal!
  expect(d.charges).toBe(1)
  if(d.tier===4)expect(d.witness).toContain('工会观测案')
  expect(()=>sealCareerAct(state().revision,request)).toThrow()
 }
 expect(state().career!.gallery!.reports).toHaveLength(11)
 expect(galleryReport(state().career?.gallery)).toContain('安全交班')
})
it('单封安全归还后的特别借阅仅向原世界实例开放，退出不扣负担，完成只加一次',()=>{
 teach('a5')
 usePlayer.getState().setProfile({tier:'九阶',level:90})
 useWorldRecord.setState({activeId:'w1',records:[{id:'w1',name:'鸣钟镇',instanceId:1,status:'active',tier:'九阶',createdAt:1,updatedAt:1}]})
 expect(studyVisit(state())).toBeUndefined()
 sealTransaction('验证回执',s=>{
   s.career={mentors:{3:true,4:true}}
   s.story={traced:true,world:'w1',phase:'归档',contract:'查验',authorized:true,actions:0,proof:[],erosion:0,damage:0,intact:true,notes:[]}
   s.work={holds:{},night:{id:'seal-night:w1',world:'w1',source:'鸣钟厂隔离站原签 / w1',owner:'鸣钟厂保管会',location:'四号隔离间',receiver:'当班站长',cause:'保管会承担原有因果',stage:'returned',report:'完整',outcome:'安全归还'}}
   return '原件已归还'
 })
 expect(studyVisit(state())).toBe('w1')
 const answer=(i:number)=>sealCareerAct(state().revision,{type:'visit',world:'w1',answer:VISIT[i].correct})
 answer(0)
 useWorldRecord.setState({activeId:null})
 expect(()=>answer(1)).toThrow()
 sealCareerAct(state().revision,{type:'leave'})
 expect(state().strain).toBe(0)
 useWorldRecord.setState({activeId:'w1'})
 for(let i=0;i<VISIT.length;i++)answer(i)
 expect(state().strain).toBe(1)
 expect(()=>answer(0)).toThrow()
 expect(bag().items).toHaveLength(0)
})
