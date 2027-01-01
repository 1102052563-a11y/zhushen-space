import { beforeEach,afterEach,it,expect,vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useItems,type InventoryItem as Item } from '../store/itemStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCombat } from '../store/combatStore'
import { usePlayer } from '../store/playerStore'
import { useNpc,defaultNpcRecord } from '../store/npcStore'
import { enrollJewel,jewelActive,jewelState,jewelTransaction } from './jewel'
import { JEWEL_PLANS } from './jewelCatalog'
import { exactGem,makeCustomGem,mountPrice,safeRemoveCost } from './gemEngine'
import { settleGemRemoval,settleGemSynthesis } from './gemSettlement'
import { commitJewelWork,quoteJewelWork,type JewelOrder } from './jewelWork'
import { signalJewelEcho } from './jewelWorkEcho'
import { jewelKit } from './jewelCombat'
import { drainSceneNotices } from './allocNotice'
import { itemCoreReset,reconcileItems,seedItemsIfEmpty } from './ledger/itemCore'
import { walletReset,reconcileWallet,seedWalletIfEmpty } from './ledger/walletCore'

const bag=useItems.getState
const balance=()=>bag().currency.乐园币
const reset=[useCharacters,useItems,useCombat,usePlayer,useSubProfTree,useNpc].map(st=>{
 const init=st.getState()
 return ()=>st.setState(init as never,true)
})
const plate=(id:string):Item=>({id,addedAt:0,name:'旧甲',category:'防具',gradeDesc:'史诗级',sockets:5,
 quantity:1,equipped:false,tags:[],effect:'原效'})
const find=(id:string)=>bag().items.find(x=>x.id===id)!
const latest=(effect:string)=>bag().items.filter(x=>x.jewel?.effect===effect).at(-1)!
const add=(attr='生命',grade='蓝色',count=1)=>{
 const prev=bag().items.map(x=>x.id)
 bag().addItem({...exactGem(grade,attr,()=>0).item,quantity:count})
 return bag().items.find(x=>!prev.includes(x.id))??bag().items.find(x=>x.gemAttr===attr&&x.gradeDesc===grade)!
}
const run=(o:JewelOrder)=>commitJewelWork(quoteJewelWork(o))
const make=(plan:string,stones:string[]=[],extra:Partial<JewelOrder>={})=>run({action:'make',plan,stones,...extra})
const buy=(attr='生命')=>{run({action:'buy',attr,grade:'蓝色'});return latest('rough')}
const skill=()=>{
 enrollJewel()
 useSubProfTree.getState().addSubProfMastery('B1','宝石工艺',400)
 jewelTransaction('测试',s=>{
  s.exams=Array.from({length:10},(_,i)=>i)
  s.masters=['c','m','s']
  for(const p of JEWEL_PLANS){s.learned[p.id]=100;s.known.push(p.id)}
  return '已验收'
 })
}
beforeEach(()=>{
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useSubProfTree.setState({progress:{}})
 useNpc.setState({npcs:{C2:{...defaultNpcRecord('C2'),name:'同伴'}}})
 usePlayer.getState().setProfile({level:24,tier:'二阶',name:'学徒'})
 useItems.setState({items:[plate('a'),plate('b'),plate('c')],currency:{...bag().currency,乐园币:1e8}})
 seedItemsIfEmpty(bag().items)
 seedWalletIfEmpty({...bag().currency})
})
afterEach(()=>{
 vi.restoreAllMocks()
 reset.forEach(f=>f())
 drainSceneNotices()
 itemCoreReset();walletReset()
})
function check(){
 expect(reconcileItems(bag().items)).toEqual([])
 expect(reconcileWallet({...bag().currency})).toEqual([])
}

it('无登记或未验收不开放加工。报价不触发随机、失效报价与双击不扣料',()=>{
 expect(()=>buy()).toThrow(/登记/)
 expect(jewelActive()).toBe(false)
 enrollJewel()
 expect(()=>make('c1')).toThrow(/验收/)
 const rand=vi.spyOn(Math,'random')
 const q=quoteJewelWork({action:'buy',attr:'生命',grade:'蓝色'})
 expect(rand).not.toHaveBeenCalled()
 rand.mockRestore()
 q.cost=1
 expect(()=>commitJewelWork(q)).toThrow(/已变更/)
 expect(balance()).toBe(1e8)
 const another=quoteJewelWork({action:'buy',attr:'生命',grade:'蓝色'})
 commitJewelWork(another)
 expect(()=>commitJewelWork(another)).toThrow(/已失效/)
 const x=latest('rough')
 expect(x.effect).toBe('生命+90')
 expect(()=>make('c1',[x.id])).toThrow(/验收/)
 check()
})
it('实切、留痕、过裂、切片、低值校正和两种透镜使用原物',()=>{
 skill()
 const raw=buy()
 make('c1',[raw.id])
 const first=latest('c1')
 expect(first.jewel?.uid).toBe(raw.jewel?.uid)
 expect(first.jewel?.margin).toBe(1)
 make('c2',[first.id])
 expect(bag().items.filter(x=>x.jewel?.effect==='c2').map(x=>x.jewel?.kind).sort()).toEqual(['rubbing','stone'])
 make('c1',[buy().id],{mode:'cross'})
 expect(latest('c1').effect).toBe('生命+102')
 expect(()=>make('c2',[latest('c1').id])).toThrow(/磨量/)
 make('c1b',[buy().id])
 expect(new Set(bag().items.filter(x=>x.jewel?.kind==='slice').map(x=>x.jewel!.uid)).size).toBe(2)
 make('c2b',[add().id])
 expect(latest('c2b').effect).toBe('生命+75')
 for(const [attr,plan,uses] of [['生命','c4',2],['智力','c4b',1]] as const){
  make('c1',[buy(attr).id])
  run({action:'buy',mode:'medium'})
  const resin=bag().items.find(x=>x.name==='晶脂')!
  make(plan,[latest('c1').id,resin.id])
  expect(latest(plan).jewel?.uses).toBe(uses)
 }
 check()
})
it('宗师作品保留可追溯署名和战前切面，拆回后保留实物。无名透镜不可换面',()=>{
 skill()
 make('c5',[add().id])
 const stone=latest('c5')
 expect(stone.jewel?.author).toBe('学徒')
 expect(jewelState()?.made.c5).toBe(1)
 make('m1',[stone.id],{body:'a'})
 const mode=(face:JewelOrder['face'])=>run({action:'switch',body:'a',slot:0,face})
 mode('guard')
 expect(find('a').effect).toContain('生命+48')
 expect(jewelKit([{...find('a'),equipped:true}]).jewelKit?.guard?.delta).toBe(12)
 mode('lamp')
 expect(jewelKit([{...find('a'),equipped:true}]).jewelKit).toBeUndefined()
 mode('normal')
 run({action:'safe',body:'a',slot:0})
 expect(latest('c5').jewel?.uid).toBe(stone.jewel?.uid)
 expect(latest('c5').effect).toBe('生命+60')
 expect(()=>settleGemSynthesis(Array(3).fill(latest('c5')),false)).toThrow(/工坊/)
 make('c5b',[add().id])
 expect(latest('c5b').jewel).toMatchObject({anonymous:true,fixed:true,face:'lamp'})
 make('m1',[latest('c5b').id],{body:'a'})
 expect(()=>mode('normal')).toThrow(/不支持/)
 check()
})
it('AI 收录图按母图而非展示文字执行，沿用署名、颜色和固定切面',()=>{
 skill()
 jewelTransaction('收录',s=>{
  s.prints.push({...JEWEL_PLANS.find(x=>x.id==='c3')!,name:'银盏',source:'ai',id:'AI-1',parent:'c3',version:3,author:'学徒',facet:'lamp',color:'青'})
  s.learned['AI-1']=40
  return '收录'
 })
 make('AI-1',[add().id],{face:'guard'})
 expect(latest('c3').name).toBe('银盏')
 expect(latest('c3').jewel).toMatchObject({author:'学徒',facet:'lamp',version:3,color:'青'})
 expect(jewelState()!.learned['AI-1']).toBeGreaterThan(40)
 check()
})
it('不扣试合样本，拒绝库存不足，支持同栈分扣、三灯与跨暗金换相',()=>{
 skill()
 const id=add('生命','蓝色',2).id
 make('s1',[id,id])
 expect(find(id).quantity).toBe(2)
 expect(()=>make('s2',[id,id,id])).toThrow()
 expect(find(id).quantity).toBe(2)
 make('s3b',[id,id])
 expect(latest('s3b').effect).toBe('生命+75')
 const three=['生命','基础防御','体质'].map(a=>add(a).id)
 make('s2',three,{mode:'three'})
 expect(latest('s2')).toMatchObject({name:'三灯合一',gradeDesc:'紫色',gemAttr:'生命'})
 const high=add('基础攻击','暗金',3)
 expect(()=>make('s2',Array(3).fill(high.id))).toThrow(/换相/)
 make('s3',Array(3).fill(high.id))
 expect(latest('s3')).toMatchObject({gradeDesc:'传说级',gemAttr:'护甲穿透'})
 check()
})
it('原位合晶只换指定孔，留座拆合另收无损费，成品不重复发',()=>{
 skill()
 const id=add('生命','蓝色',6).id
 for(let n=0;n<2;n++)make('m1',[id],{body:'a'})
 const uid=find('a').gems![0].jewel?.uid
 make('s4',[id,id],{body:'a',slot:1})
 expect(find('a').gems!.map(g=>g.tier)).toEqual(['蓝色','紫色'])
 expect(latest('s4')).toBeUndefined()
 expect(find('a').gems![0].jewel?.uid).toBe(uid)
 const old=balance()
 make('s4b',[id,id],{body:'a',slot:0})
 expect(old-balance()).toBeGreaterThan(0)
 expect(find('a').gems!).toHaveLength(1)
 expect(latest('s4b').gradeDesc).toBe('紫色')
 check()
})
it('回声需要三种穿戴事实，封定只执行一次，静默母晶不再成长',()=>{
 skill()
 const id=add('生命','蓝色',6).id
 make('s5',[id,id,id])
 make('s5b',[id,id,id])
 for(const plan of ['s5','s5b'])make('m1',[latest(plan).id],{body:'a'})
 expect(signalJewelEcho('参战')).toBe(0)
 bag().updateItem('a',{equipped:true})
 expect(signalJewelEcho('参战')).toBe(1)
 expect(signalJewelEcho('参战')).toBe(0)
 expect(signalJewelEcho('归还')).toBe(1)
 expect(signalJewelEcho('授徒')).toBe(1)
 bag().updateItem('a',{equipped:false})
 const order:JewelOrder={action:'echo',mode:'turn',attr:'基础防御',body:'a',slot:0}
 run(order)
 expect(find('a').gems![0].attr).toBe('基础防御')
 expect(()=>run(order)).toThrow(/定型/)
 check()
})
it('随件托与快拆托在普通面板同价，转镶与封存夹移动实物，暂停可补差取回',()=>{
 skill()
 const id=add('生命','蓝色',3).id
 for(const m of ['m2','m2b']){
  make(m,[id],{body:'a'})
  const price=mountPrice(find('a').gems![0])
  expect(price).toBeLessThan(safeRemoveCost('蓝色'))
  const old=balance()
  settleGemRemoval(find('a'),0,true)
  expect(old-balance()).toBe(price)
 }
 make('m1',[id],{body:'a'})
 const g=find('a').gems![0]
 make('m3',[],{body:'a',slot:0,target:'b'})
 expect(find('a').gems).toHaveLength(0)
 expect(find('b').gems![0].jewel?.uid).toBe(g.jewel?.uid)
 make('m3b',[],{body:'b',slot:0})
 expect(find('b').gems).toHaveLength(0)
 jewelTransaction('暂停',s=>{s.pause=true;return '暂停'})
 expect(()=>run({action:'unclip',target:'a'})).toThrow(/暂停/)
 run({action:'return'})
 expect(jewelState()!.work?.clip).toBeUndefined()
 expect(bag().items.filter(it=>it.jewel?.uid===g.jewel?.uid)).toHaveLength(1)
 check()
})
it('配列护持三枚真实工艺石，普通面板拆散立即失效',()=>{
 skill()
 const id=add('生命','蓝色',3).id
 for(let i=0;i<3;i++)make('m1',[id],{body:'a'})
 make('m4',[],{placements:[0,1,2].map(slot=>({body:'a',slot})),ally:'C2'})
 expect(find('a').gems![0].statText).toBe('生命+48')
 expect(jewelKit([{...find('a'),equipped:true}]).jewelKit?.guard?.ally).toBe('C2')
 settleGemRemoval(find('a'),1,true)
 expect(find('a').gems![0].jewelArray).toBeUndefined()
 expect(find('a').gems![0].statText).toBe('生命+60')
 check()
})
it('归港星盘和散列托整单检查，原件有变拒绝，移交不会赠送实物',()=>{
 skill()
 const id=add('生命','蓝色',3).id
 const placements=['a','b','c'].map(body=>({body,slot:0}))
 for(const x of placements)make('m1',[id],x)
 const ids=()=>placements.map(x=>find(x.body).gems![0].jewel!.uid)
 const before=ids()
 make('m4b',[],{placements})
 make('m5',[],{placements,layout:'travel'})
 make('m5',[],{placements,layout:'shore',sequence:[1,2,0]})
 const count=bag().items.length
 const q=quoteJewelWork({action:'scatter'})
 bag().updateItem('c',{locked:true})
 expect(()=>commitJewelWork(q)).toThrow()
 expect(ids()).toEqual(before)
 bag().updateItem('c',{locked:false})
 run({action:'scatter'})
 expect(ids()).toEqual([before[1],before[2],before[0]])
 run({action:'recall',layout:'travel'})
 expect(ids()).toEqual(before)
 make('m5b',[],{student:'C2',layout:'travel'})
 expect(jewelState()!.work!.travel).toBeUndefined()
 expect(bag().items.length).toBe(count)
 check()
})
it('自由作品可镶拆，不能刷单图熟练或通过回包洗成普通加工石',()=>{
 skill()
 bag().addItem(makeCustomGem({name:'自制石',grade:'蓝色',slot:'防具',attr:'生命',effect:'生命+66'}))
 const custom=()=>bag().items.find(x=>x.name==='自制石')!
 make('m1',[custom().id],{body:'a'})
 expect(jewelState()!.made.m1).toBeUndefined()
 run({action:'safe',body:'a',slot:0})
 expect(()=>make('c3',[custom().id])).toThrow()
 check()
})

it('普通合成不吞最高档三颗石，也不收取稳定剂费',()=>{
 const g:Item={id:'last',name:'终点',gradeDesc:'创世',category:'宝石',effect:'旧词条',addedAt:2,equipped:false,quantity:3,tags:[]}
 const old=balance()
 useItems.setState({items:[g]})
 expect(()=>settleGemSynthesis([g,g,g],true)).toThrow(/最高品级/)
 expect(balance()).toBe(old)
 expect(find('last').quantity).toBe(3)
})
