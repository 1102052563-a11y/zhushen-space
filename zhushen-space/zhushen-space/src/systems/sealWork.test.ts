import {afterEach,beforeEach,expect,it} from 'vitest'
import {useItems,type InventoryItem} from '../store/itemStore'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useCraft} from '../store/craftStore'
import {usePlayer} from '../store/playerStore'
import {useWorldRecord} from '../store/worldRecordStore'
import {SEAL_PROF,useSubProfTree} from '../store/subProfTreeStore'
import {enrollSeal,sealBase,sealState,sealTransaction,pauseSeal} from './seal'
import {commitSealWork,quoteSealWork,sealStock,sealEscort,sealEscortSettle,type SealOrder} from './sealWork'
import {sealRequirements,holdMargin,sealMargin,sealComponent} from './sealWorkParts'
import {deviceItem,writeDevice} from './sealCustody'
import {pressureBook} from './sealCustodyCase'
import {isMaterialAvailable} from './materialStock'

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
const d=(n=0)=>devices()[n].seal!
const hold=()=>Object.values(state().work!.holds)[0]
const money=()=>bag().currency.乐园币
const order=(o:SealOrder)=>commitSealWork(quoteSealWork(o))
const act=(action:SealOrder['action'],extra:Partial<SealOrder>={})=>order({device:devices()[0]?.id,action,...extra})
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
function insert(){
  const sample:InventoryItem={id:'test-17',name:'未烘干的样本',category:'材料',gradeDesc:'白色',effect:'保留拓片',quantity:1,tags:['湿样'],equipped:false,addedAt:100}
  useItems.setState(s=>({items:[...s.items,sample]}))
  return sample
}
function fill(){
  const sample=insert()
  act('seal',{target:sample.id,route:'road'})
  return sample
}
it('未选无入口，工坊和剧情文字不能代授职，首单凭证分支与实际领料一致且只兑换一次',()=>{
  expect(()=>buy('印材')).toThrow(/登记/)
  expect(sealState()).toBeUndefined()
  enrollSeal()
  expect(()=>order({action:'make',plan:'a1',box:'tube',medium:'wax'})).toThrow(/验收/)
  sealTransaction('课堂',s=>{s.career={voucher:'a'};s.learned.a1=40;return '已首验'})
  const before=money()
  act('voucher')
  expect(money()).toBe(before)
  expect(()=>act('voucher')).toThrow(/重复/)
  expect(sealStock(sealRequirements(sealBase('a1')!,1),'白色').missing).toEqual([])
  order({action:'make',plan:'a1',box:'tube',layers:1,medium:'wax'})
  expect(money()).toBe(before-114)
  expect(devices()).toHaveLength(1)
  expect(d().charges).toBe(0)
})
it('工单预览不占料，伪造、改价、重复确认、角色改动、币不足时均不扣料',()=>{
  teach('a1')
  const q=quoteSealWork({action:'buy',components:['印材']})
  const cash=money()
  expect(bag().items).toHaveLength(0)
  expect(()=>commitSealWork(structuredClone(q))).toThrow()
  q.cost=0
  expect(()=>commitSealWork(q)).toThrow()
  const q2=quoteSealWork({action:'buy',components:['印材']})
  useItems.setState({items:[]})
  expect(()=>commitSealWork(q2)).toThrow()
  expect(money()).toBe(cash)
  const q3=quoteSealWork({action:'buy',components:['印材']})
  commitSealWork(q3)
  expect(()=>commitSealWork(q3)).toThrow()
  expect(bag().items).toHaveLength(1)
  useItems.setState({currency:{...bag().currency,乐园币:0}})
  expect(()=>buy('印材')).toThrow(/不足/)
  expect(bag().items[0].quantity).toBe(1)
})
it('已验图新造、加固、调印、装填和战术部署。实物不可通用消耗，暂停留档',()=>{
  teach('a2')
  make('a2')
  expect(isMaterialAvailable(devices()[0])).toBe(false)
  expect(()=>act('deploy')).toThrow()
  buy('印材','印材','印材','印材')
  act('layer');act('tune',{medium:'wire'});act('load');act('deploy')
  expect(state().deployed).toBe(d().uid)
  expect(d()).toMatchObject({medium:'wire',charges:2,layers:3})
  expect(()=>act('load')).toThrow()
  expect(()=>fill()).toThrow(/撤下/)
  const uid=d().uid
  pauseSeal(true,state().revision)
  expect(state().deployed).toBeUndefined()
  expect(d().uid).toBe(uid)
  expect(()=>act('deploy')).toThrow(/恢复/)
})
it('新造消耗精确的库存，不能凭材料名、借件、同批产出来填补缺口',()=>{
  teach('a1')
  const sample=insert()
  expect(sealComponent({...sample,name:'印材'})).toBeUndefined()
  buy('印材')
  const it=bag().items.find(i=>i.subType==='印材')!
  expect(sealComponent({...it,tags:['借件']})).toBeUndefined()
  expect(()=>order({action:'make',box:'tube',plan:'a1',medium:'wax',materials:[it.id,it.id,it.id]})).toThrow()
  expect(devices()).toHaveLength(0)
})
it('封入后只有一个原件，余量、渗漏、承压、补缝及交班相互联动',()=>{
  teach('a2b');make('a2b')
  const sample=fill()
  const r=()=>holdMargin(d(),hold())
  expect(bag().items.some(i=>i.id===sample.id)).toBe(false)
  expect(hold().item).toEqual(sample)
  expect(r()).toBe(5)
  expect(()=>act('stitch')).toThrow(/空补/)
  act('advance');expect(r()).toBe(4)
  act('advance');expect(r()).toBe(3)
  buy('印材');act('stitch');expect(r()).toBe(5)
  act('advance');expect(r()).toBe(3)
  act('inspect')
  expect(()=>act('inspect')).toThrow(/重复/)
  act('open')
  expect(bag().items.filter(i=>i.id===sample.id)).toEqual([sample])
  expect(d().hold).toBeUndefined()
})
it('硬封三层到 0 点有处置窗口，错过后须隔离。暂停仍可交还',()=>{
  teach('a2');make('a2','bronze',3,'wax')
  const sample=fill()
  act('advance');act('advance')
  expect(holdMargin(d(),hold())).toBe(0)
  expect(hold().leaked).toBe(true)
  act('advance')
  expect(hold().isolated).toBe(true)
  expect(()=>act('open')).toThrow(/隔离/)
  pauseSeal(true,state().revision)
  act('return')
  expect(bag().items.find(i=>i.id===sample.id)).toEqual(sample)
  expect(state().work?.receipts?.[0]).toContain('渗漏')
})
it('相斥样本、重复实物编号和非法移交都保留原记录',()=>{
  teach('a2');make('a2','tube',1,'wax')
  const sample=insert()
  expect(()=>act('seal',{target:sample.id,route:'road'})).toThrow(/相斥/)
  make('a2')
  const second=devices()[1]
  act('seal',{device:second.id,target:sample.id,route:'road'})
  useItems.setState(s=>({items:[...s.items,sample]}))
  expect(()=>act('return',{device:second.id})).toThrow(/冻结/)
  expect(hold().item.id).toBe(sample.id)
})
it('移封须核对空匣，战斗只能操作指定的普通单，孤立争议单不可用',()=>{
  teach('a2','a3');make('a2');make('a3','double',3,'wire')
  fill()
  act('escort')
  const before=sealEscort(state())!
  expect(before.fit).toBe(3)
  sealTransaction('战斗',s=>sealEscortSettle(s,before.id,1,1))
  expect(holdMargin(d(),hold())).toBe(2)
  act('transfer',{next:devices()[1].id})
  expect(d().hold).toBeUndefined()
  expect(d(1).hold).toBe(before.id)
  expect(hold().item.id).toBe('test-17')
  expect(sealEscort(state())).toBeUndefined()
  expect(()=>act('return')).toThrow()
})
it('同名真品不进入普通工单。空页容量与承压条件分开，初期无原罪许可',()=>{
  teach('a5')
  make('a5','signed',4,'sand')
  const fake=insert()
  bag().updateItem(fake.id,{name:'原罪之书'})
  expect(()=>act('seal',{target:fake.id,route:'road'})).toThrow()
  expect(()=>act('visit')).toThrow()
  expect(pressureBook(3,10)).toMatchObject({used:7,canReceive:false})
  expect(pressureBook(7,128).used).toBe(127)
  expect(()=>act('sign')).toThrow(/见证/)
})
function dossier(){
  teach('a5');make('a5','signed',4,'sand')
  buy('印材','印材')
  act('load')
  const item=deviceItem(devices()[0].id)
  item.seal.witness='见证接班'
  writeDevice(item.id,item.seal,'试验交班')
  act('sign')
  useWorldRecord.setState({activeId:'w1',records:[{id:'w1',name:'鸣钟镇',instanceId:1,status:'active',tier:'九阶',createdAt:1,updatedAt:1}]})
  usePlayer.setState(st=>({profile:{...st.profile,tier:'绝强'}}))
  sealTransaction('溯源',s=>{
    s.story={traced:true,world:'w1',phase:'归档',contract:'查验',authorized:true,actions:0,proof:[],erosion:0,damage:0,intact:true,notes:[]}
    s.career={mentors:{3:true}};return '归档'
  })
  act('visit')
  expect(()=>act('accept')).toThrow()
  act('examine',{answer:'内签与原存根双验，保留原持有人'})
  act('trial',{answer:'撤去外援后仍留两份独立供给'})
  act('authorize')
  expect(()=>act('deploy')).toThrow(/锁入/)
  act('accept')
  expect(d().hold).toBe(state().work?.night?.id)
  expect(()=>act('return')).toThrow()
  act('standBy')
}
it('专案剧情三更双确认，供给取自预存，三井移动前复核关系，借用真品永不进包',()=>{
  dossier()
  const cash=money()
  act('spend');act('giveBack')
  expect(d().hold).toBeUndefined()
  expect(d().charges).toBe(1)
  expect(money()).toBe(cash)
  expect(bag().items).toHaveLength(1)
  act('board');expect(()=>act('move')).toThrow()
  buy('镇守锚');act('brace');act('move')
  expect(state().work?.night?.board).toBe('handed')
  expect(()=>act('visit')).toThrow()
})
it('回潮会增加认知负担并锁场，换世界仅可托管，不得额外扣钱包或重发真品',()=>{
  dossier()
  const cash=money()
  act('delay')
  expect(state().strain).toBe(1)
  expect(state().work?.night?.stage).toBe('isolation')
  useWorldRecord.setState({activeId:null})
  expect(()=>act('giveBack')).toThrow()
  pauseSeal(true,state().revision)
  act('abandon')
  expect(state().work?.night?.archived).toBe(true)
  expect(d().hold).toBeUndefined()
  expect(money()).toBe(cash)
})
it('确认前提示返震消耗，回稳后可继续。适应性侵蚀需重验，补缝不会恢复契合',()=>{
  teach('a2')
  make('a2','bronze',3,'sand')
  buy('镇守锚','印材','印材','印材')
  act('seal',{route:'road',target:bag().items.find(i=>i.subType==='镇守锚')!.id})
  act('advance')
  const opt=quoteSealWork({action:'reverse',device:devices()[0].id})
  expect(opt.detail).toContain('返震')
  expect(hold().recoil).toBeUndefined()
  commitSealWork(opt)
  expect(()=>act('advance')).toThrow(/返震/)
  act('restLatch')
  expect(()=>act('reverse')).toThrow()
  const q=quoteSealWork({action:'advance',device:devices()[0].id})
  expect(q.detail).toContain('适应性侵蚀')
  commitSealWork(q)
  expect(holdMargin(d(),hold())).toBe(0)
  act('stitch')
  expect(holdMargin(d(),hold())).toBe(2)
  act('rematch')
  expect(holdMargin(d(),hold())).toBe(5)
  expect(hold().leaked).toBe(true)
})
it('返路图只对获准外扣复位一次，仍扣印材',()=>{
  teach('b4');make('b4')
  fill();buy('印材')
  act('advance')
  act('reverse')
  expect(hold().recoil).toBe(false)
  expect(bag().items.some(i=>i.subType==='印材')).toBe(false)
  expect(()=>act('reverse')).toThrow()
})
it('媒介选择与层数组合 48 种，潮湿样本的弱壳贴合反而更稳',()=>{
  for(const box of ['bronze','double'])for(const layers of [2,3])for(const medium of ['wire','wax','fibre'])for(const damage of [0,1])for(const e of [0,2]){
    const match=medium==='wire'?1:medium==='wax'||box==='double'?0:3
    expect(sealMargin({box,layers,medium,damage},'wet',4,e)).toBe((box==='bronze'?4:5)+layers+match-damage*2-4-e)
  }
})
