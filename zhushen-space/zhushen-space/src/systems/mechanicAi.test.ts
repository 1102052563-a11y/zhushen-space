import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useItems,type InventoryItem} from '../store/itemStore'
import {usePlayer} from '../store/playerStore'
import {useSettings,readRecipeAiSettings} from '../store/settingsStore'
import {useSubProfTree} from '../store/subProfTreeStore'
import * as api from './apiChat'
import {drawMech,generateMech,previewMechRequest,openMechDraft} from './mechanicAi'
import {mechState,mechJob,enrollMech,studyMech,mechBase,mechTransaction} from './mechanic'
const reset=[useCharacters,usePlayer,useSubProfTree,useSettings,useItems,useCombat].map(store=>{
 const initial=store.getState()
 return ()=>store.setState(initial as never,true)
})
const settings=useSettings.getState
const base={intent:'在浓雾边缘观察入口',effect:'s1'}
const row={name:'铁燕',effect:'s1',shape:'青灰色尾羽',kit:'standard' as const}
const item:InventoryItem={id:'never-send-id',name:'私藏',effect:'私有内容',subType:'结构件',quantity:1,gradeDesc:'蓝色',equipped:false,category:'材料',addedAt:1,tags:[]}
const reply=(...recipes:unknown[])=>({api:settings().textApi,content:JSON.stringify({recipes})})
const run=()=>generateMech(base,new AbortController().signal)
function ready(){
 enrollMech()
 studyMech('s1','sample',mechState()!.revision)
 studyMech('s1','verify',mechState()!.revision,mechBase('s1')!.limit)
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
it('手绘不依赖接口，未试机不能接单，草稿与旧版分别保存',async()=>{
 expect(()=>drawMech(row,base.intent)).toThrow()
 ready()
 await expect(run()).rejects.toThrow('配方')
 const first=drawMech(row,base.intent)
 expect(()=>first.save(0)).toThrow('试机')
 first.save(0,true)
 expect(mechState()?.prints).toHaveLength(0)
 const restore=openMechDraft(0)
 expect(restore.test(0).blocked).toContain('过热')
 restore.save(0)
 expect(()=>restore.save(0)).toThrow()
 const original=mechState()!.prints[0]
 expect(mechState()?.drafts).toHaveLength(0)
 expect(mechJob().recipes.find(r=>r.mechanicId===original.id)?.progress).toBe(40)
 expect(()=>drawMech(row,base.intent)).toThrow()
 const next=drawMech({...row,name:'铁燕二型'},base.intent,original.id)
 next.test(0);next.save(0)
 expect(mechState()!.prints[0]).toEqual(original)
 expect(mechState()!.prints[1]).toMatchObject({version:2,parent:original.id,author:'制图员'})
 expect(api.apiChatFallback).not.toHaveBeenCalled()
 expect(useItems.getState().items).toEqual([item])
})
it('只引用手选库存的类型、数量、品级，草图不发放额外效果',async()=>{
 ready()
 settings().setRecipeAi({enabled:true})
 expect(previewMechRequest({...base,stockIds:[item.id]}).stock).toBeUndefined()
 settings().setRecipeAi({inventory:true})
 const p=previewMechRequest({...base,stockIds:[item.id]})
 expect(p.stock).toEqual([{kind:'结构件',quantity:1,grade:'蓝色'}])
 expect(JSON.stringify(p)).not.toMatch(/私藏|私有内容|never-send-id/)
 vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply({...row,grant:5},row))
 const result=await run()
 expect(result.drafts).toHaveLength(1)
 expect(result.skipped).toHaveLength(1)
 result.test(0);result.save(0)
 expect(mechState()!.prints[0]).toMatchObject({source:'ai',cost:1,heat:1,effect:'s1'})
 expect(useItems.getState().items).toEqual([item])
})
it('无效动力、虚构母图和越权数值不入册，切档、关开关、暂停时旧回稿过期',async()=>{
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
 mechTransaction('暂停',s=>{s.pause=true;return '暂停'})
 expect(()=>pre2.test(0)).toThrow()
 expect(mechState()?.prints).toHaveLength(0)
})
