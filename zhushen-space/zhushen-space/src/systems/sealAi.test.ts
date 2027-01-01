import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useItems,type InventoryItem} from '../store/itemStore'
import {usePlayer} from '../store/playerStore'
import {useSettings,readRecipeAiSettings} from '../store/settingsStore'
import {sealCareerAct} from './sealCareer'
import {useSubProfTree,SEAL_PROF} from '../store/subProfTreeStore'
import * as api from './apiChat'
import {drawSeal,generateSeal,previewSealRequest,openSealDraft} from './sealAi'
import {sealState,sealJob,enrollSeal,studySeal,sealBase,sealTransaction} from './seal'
const reset=[useCharacters,usePlayer,useSubProfTree,useSettings,useItems,useCombat].map(store=>{
 const initial=store.getState()
 return ()=>store.setState(initial as never,true)
})
const settings=useSettings.getState
const base={intent:'在浓雾边缘观察入口',effect:'c3'}
const row={name:'听更',effect:'c3',shape:'铜铃下的灰线',kit:'silent' as const}
const item:InventoryItem={id:'never-send-id',name:'私藏',effect:'私有内容',subType:'封缄扣',quantity:1,gradeDesc:'蓝色',equipped:false,category:'材料',addedAt:1,tags:[]}
const reply=(...recipes:unknown[])=>({api:settings().textApi,content:JSON.stringify({recipes})})
const run=()=>generateSeal(base,new AbortController().signal)
function ready(){
 enrollSeal()
 useSubProfTree.getState().addSubProfMastery('B1',SEAL_PROF,130)
 sealTransaction('准备',s=>{s.exams=[0,1,2,3];s.learned={c1:40,c2:40};return '准备'})
 sealCareerAct(sealState()!.revision,{type:'ai',enabled:true})
 studySeal('c3','claim',sealState()!.revision)
 studySeal('c3','sample',sealState()!.revision)
 studySeal('c3','verify',sealState()!.revision,sealBase('c3')!.limit)
}
beforeEach(()=>{
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useSubProfTree.setState({progress:{}})
 usePlayer.getState().setProfile({name:'制图员'})
 useItems.setState({items:[item],panelEvents:[]})
 useSettings.setState({recipeAi:readRecipeAiSettings(),textUseSharedApi:false,apiRoutes:{},
   textApi:{...settings().textApi,baseUrl:'https://example.invalid',apiKey:'test'}})
 vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply(row))
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})
it('手绘不依赖接口，未试验不能接单，草稿与旧版分别保存',async()=>{
 expect(()=>drawSeal(row,base.intent)).toThrow()
 ready()
 await expect(run()).rejects.toThrow('配方')
 const first=drawSeal(row,base.intent)
 expect(()=>first.save(0)).toThrow('试验')
 first.save(0,true)
 expect(sealState()?.prints).toHaveLength(0)
 const restore=openSealDraft(0)
 expect(restore.test(0).blocked).toContain('错靶')
 restore.save(0)
 expect(()=>restore.save(0)).toThrow()
 const original=sealState()!.prints[0]
 expect(sealState()?.drafts).toHaveLength(0)
 expect(sealJob().recipes.find(r=>r.sealId===original.id)?.progress).toBe(40)
 expect(()=>drawSeal(row,base.intent)).toThrow()
 const next=drawSeal({...row,name:'听更二型'},base.intent,original.id)
 next.test(0);next.save(0)
 expect(sealState()!.prints[0]).toEqual(original)
 expect(sealState()!.prints[1]).toMatchObject({version:2,parent:original.id,author:'制图员'})
 expect(api.apiChatFallback).not.toHaveBeenCalled()
 expect(useItems.getState().items).toEqual([item])
})
it('只引用手选库存的类型、数量、品级，草图不发放额外效果',async()=>{
 ready()
 settings().setRecipeAi({enabled:true})
 expect(previewSealRequest({...base,stockIds:[item.id]}).stock).toBeUndefined()
 settings().setRecipeAi({inventory:true})
 const p=previewSealRequest({...base,stockIds:[item.id]})
 expect(p.stock).toEqual([{kind:'封缄扣',quantity:1,grade:'蓝色'}])
 expect(JSON.stringify(p)).not.toMatch(/私藏|私有内容|never-send-id/)
 vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply({...row,grant:5},row))
 const result=await run()
 expect(result.drafts).toHaveLength(1)
 expect(result.skipped).toHaveLength(1)
 result.test(0);result.save(0)
 expect(sealState()!.prints[0]).toMatchObject({source:'ai',kit:'silent',effect:'c3'})
 expect(useItems.getState().items).toEqual([item])
})
it('无效组件、虚构母图和越权数值不入册，切档、关开关、暂停时旧回稿过期',async()=>{
 ready()
 settings().setRecipeAi({enabled:true})
 for(const bad of [{...row,kit:'battery'},{...row,effect:'b5'},{...row,shape:'生命+99'}]){
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply(bad))
  await expect(run()).rejects.toThrow()
 }
 const request=run()
 useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...st.progress.B1}}}))
 await expect(request).rejects.toThrow()
 const pre=await run()
 settings().setRecipeAi({enabled:false})
 expect(()=>pre.test(0)).toThrow()
 settings().setRecipeAi({enabled:true})
 const pre2=await run()
 sealTransaction('暂停',s=>{s.pause=true;return '暂停'})
 expect(()=>pre2.test(0)).toThrow()
 expect(sealState()?.prints).toHaveLength(0)
})
it('AI 双开关和已验母图约束，违规结果不进入术名或描述',async()=>{
 settings().setRecipeAi({enabled:true})
 ready()
 sealCareerAct(sealState()!.revision,{type:'ai',enabled:false})
 await expect(run()).rejects.toThrow('授权')
 const local=drawSeal(row,base.intent)
 expect(local.test(0).normal).toContain('腕印')
 expect(()=>drawSeal({...row,kit:'snap'},base.intent)).toThrow()
 expect(()=>drawSeal({...row,shape:'永久封住原罪物'},base.intent)).toThrow()
 expect(api.apiChatFallback).not.toHaveBeenCalled()
 sealCareerAct(sealState()!.revision,{type:'ai',enabled:true})
 vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply({...row,shape:'无代价永久封印'}))
 await expect(run()).rejects.toThrow()
 expect(sealState()!.prints).toHaveLength(0)
})
it('同式更名共享练习次数、单图熟练，不污染旧版本',()=>{
 ready()
 const a=drawSeal(row,base.intent);a.test(0);a.save(0)
 const id=sealState()!.prints[0].id
 studySeal(id,'practice',sealState()!.revision)
 const b=drawSeal({...row,name:'听更·静'},base.intent);b.test(0);b.save(0)
 const s=sealState()!,next=s.prints[1].id
 expect(s.learned[id]).toBe(59)
 expect(s.learned[next]).toBe(59)
 expect(()=>studySeal(next,'practice',s.revision)).toThrow()
 expect(s.slots).toBe(1)
})
